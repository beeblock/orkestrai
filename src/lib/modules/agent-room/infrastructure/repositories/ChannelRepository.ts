import { uuidv7 } from '@beeblock/svelar/support';
import { Connection } from '@beeblock/svelar/database';
import { AgentChannelMessage } from '../../domain/models/AgentChannelMessage.js';
import type { ChannelAuthorKind, ChannelMessage, ChannelMessageKind, ChannelHistoryChange } from '../../domain/channels.js';

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
}

function parseMeta(value: unknown): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function mapChannelMessage(model: AgentChannelMessage): ChannelMessage {
  const answeredAt = model.getAttribute('answered_at');
  return {
    id: model.getAttribute('id'),
    workspaceId: model.getAttribute('workspace_id'),
    channel: model.getAttribute('channel'),
    authorKind: model.getAttribute('author_kind') as ChannelAuthorKind,
    authorNodeId: model.getAttribute('author_node_id') ?? null,
    kind: model.getAttribute('kind') as ChannelMessageKind,
    body: model.getAttribute('body'),
    meta: parseMeta(model.getAttribute('meta_json')),
    replyToId: model.getAttribute('reply_to_id') ?? null,
    answeredAt: answeredAt ? toIso(answeredAt) : null,
    createdAt: toIso(model.getAttribute('created_at')),
    ...(model.getAttribute('hidden_at') ? { hiddenAt: toIso(model.getAttribute('hidden_at')) } : {}),
  };
}

export type SaveChannelMessageInput = {
  workspaceId: string;
  channel: string;
  authorKind: ChannelAuthorKind;
  authorNodeId?: string | null;
  kind?: ChannelMessageKind;
  body: string;
  meta?: Record<string, unknown>;
  replyToId?: string | null;
  createdAt?: string;
};

export class ChannelRepository {
  /** Bounded outbox grouping without loading historic message bodies. */
  async replyOrigins(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await AgentChannelMessage.query().select('id', 'reply_to_id').whereIn('id', ids.slice(0, 50)).get();
    return new Map(rows.map(row => [String(row.getAttribute('id')), String(row.getAttribute('reply_to_id') ?? '')]));
  }

  /** Hide local history only. Durable rows still protect attachment ownership,
   * external deduplication, approvals and already accepted work after restart. */
  async hideHistory(workspaceId: string, channel: string, messageId: string, clear: boolean): Promise<ChannelHistoryChange> {
    return Connection.transaction(async () => {
      const target = await this.find(workspaceId, messageId);
      if (!target || target.channel !== channel) throw new Error('BOT_HISTORY_MESSAGE_NOT_FOUND');
      const hiddenAt = new Date().toISOString();
      const query = AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at');
      if (!clear) {
        if (target.kind === 'question' && !target.answeredAt) throw new Error('BOT_HISTORY_QUESTION_OPEN');
        await query.where('id', messageId).update({ hidden_at: hiddenAt, updated_at: hiddenAt });
        return { workspaceId, channel, deletedId: target.id, hiddenAt };
      }
      query.whereNested(before => before.where('created_at', '<', target.createdAt)
        .orWhereNested(same => same.where('created_at', target.createdAt).where('id', '<=', target.id)));
      query.whereNested(removable => removable.where('kind', '!=', 'question').orWhereNotNull('answered_at'));
      await query.update({ hidden_at: hiddenAt, updated_at: hiddenAt });
      return { workspaceId, channel, hiddenAt, through: { createdAt: target.createdAt, id: target.id } };
    });
  }

  async findStructuredReply(workspaceId: string, nodeId: string, key: string, messageId: string): Promise<ChannelMessage | null> {
    const message = await this.find(workspaceId, messageId);
    if (!message) return null;
    if (message.authorNodeId !== nodeId || message.meta.structuredReply !== key) throw new Error('BOT_REPLY_ID_CONFLICT');
    return message;
  }
  async save(input: SaveChannelMessageInput, fixedId?: string): Promise<ChannelMessage> {
    const now = new Date().toISOString();
    const model = await AgentChannelMessage.create({
      id: fixedId ?? uuidv7(),
      workspace_id: input.workspaceId,
      channel: input.channel,
      author_kind: input.authorKind,
      author_node_id: input.authorNodeId ?? null,
      kind: input.kind ?? 'text',
      body: input.body,
      meta_json: input.meta && Object.keys(input.meta).length ? JSON.stringify(input.meta) : null,
      reply_to_id: input.replyToId ?? null,
      answered_at: null,
      created_at: input.createdAt ?? now,
      updated_at: now,
    });
    return mapChannelMessage(model);
  }

  async find(workspaceId: string, id: string): Promise<ChannelMessage | null> {
    const model = await AgentChannelMessage.find(id);
    if (!model || model.getAttribute('workspace_id') !== workspaceId) return null;
    return mapChannelMessage(model);
  }

  /** Transactional deduplication survives concurrent readers and app restarts. */
  async saveTranscriptUpdate(input: SaveChannelMessageInput & { transcriptKey: string }): Promise<ChannelMessage | null> {
    return Connection.transaction(async () => {
      const existing = await AgentChannelMessage.query().where('workspace_id', input.workspaceId)
        .where('channel', input.channel).where('author_node_id', input.authorNodeId!)
        .where('meta_json', 'like', `%"transcriptKey":"${input.transcriptKey}"%`).first();
      if (existing) return null;
      // An explicit bridge post may have already published this exact text.
      const posted = await AgentChannelMessage.query().where('workspace_id', input.workspaceId)
        .where('channel', input.channel).where('author_kind', 'agent').where('author_node_id', input.authorNodeId!)
        .where('body', input.body).where('created_at', '>=', new Date(Date.parse(input.createdAt!) - 10_000).toISOString())
        .where('created_at', '<=', new Date(Date.parse(input.createdAt!) + 10_000).toISOString()).first();
      if (posted) return null;
      return this.save({ ...input, meta: { ...input.meta, transcriptKey: input.transcriptKey } });
    });
  }

  async latestDeliveredOwner(workspaceId: string, channel: string, nodeId?: string): Promise<ChannelMessage | null> {
    const rows = await AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel)
      .where('author_kind', 'owner').where('meta_json', 'like', '%"deliveredAt":%')
      .orderBy('created_at', 'desc').orderBy('id', 'desc').limit(nodeId ? 50 : 1).get();
    return rows.map(mapChannelMessage).find(message => !nodeId || Array.isArray(message.meta.deliveredNodes) && message.meta.deliveredNodes.includes(nodeId)) ?? null;
  }

  /**
   * Newest first, by time and then id. `before` with `beforeId` pages back
   * from exactly that message, even past others written in the same
   * millisecond; `before` alone pages back from that instant, which
   * `includeInstant` keeps for readers that drop the messages they hold.
   */
  async list(
    workspaceId: string,
    channel: string,
    input: { before?: string | null; beforeId?: string | null; includeInstant?: boolean; limit?: number; excludeSimulation?: boolean } = {},
  ): Promise<ChannelMessage[]> {
    const query = AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at');
    // The in-app "test as a customer" chat has its own view; it never mixes into the bot's conversation.
    if (input.excludeSimulation) query.whereNested(real => real.whereNull('meta_json').orWhere('meta_json', 'not like', '%"simulation":true%'));
    const { before, beforeId } = input;
    if (before && beforeId) {
      query.whereNested((older) => {
        older.where('created_at', '<', before).orWhereNested((same) => same.where('created_at', before).where('id', '<', beforeId));
      });
    } else if (before) query.where('created_at', input.includeInstant ? '<=' : '<', before);
    const rows = await query.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(Math.min(200, Math.max(1, input.limit ?? 80))).get();
    return rows.map(mapChannelMessage);
  }

  /**
   * One connected conversation (a binding) inside a bot's direct channel: inbound
   * messages, reviewed bot replies, fixed notices and the owner's own replies.
   * Newest first; binding ids are UUIDs, so the pattern needs no escaping.
   */
  async listForBinding(workspaceId: string, channel: string, bindingId: string, limit = 60): Promise<ChannelMessage[]> {
    if (!/^[0-9a-f-]{36}$/i.test(bindingId)) return [];
    const rows = await AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at')
      .where('meta_json', 'like', `%"bindingId":"${bindingId}"%`).orderBy('created_at', 'desc').orderBy('id', 'desc')
      .limit(Math.min(200, Math.max(1, limit))).get();
    return rows.map(mapChannelMessage).filter(message => message.meta.bindingId === bindingId);
  }

  /** Customer messages kept for the next opening of one conversation, oldest first. */
  async listHeldExternal(workspaceId: string, channel: string, bindingId: string, since: string, limit = 50): Promise<ChannelMessage[]> {
    if (!/^[0-9a-f-]{36}$/i.test(bindingId)) return [];
    const rows = await AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).where('author_kind', 'external')
      .where('created_at', '>=', since).where('meta_json', 'like', '%"businessHoursHeld":true%').where('meta_json', 'like', `%"bindingId":"${bindingId}"%`)
      .orderBy('created_at', 'asc').orderBy('id', 'asc').limit(Math.min(200, Math.max(1, limit))).get();
    return rows.map(mapChannelMessage).filter(message => message.meta.bindingId === bindingId && message.meta.businessHoursHeld === true);
  }

  /** Hides one conversation's local history (the in-app test chat reset). */
  async hideBinding(workspaceId: string, channel: string, bindingId: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(bindingId)) return;
    const hiddenAt = new Date().toISOString();
    await AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at')
      .where('meta_json', 'like', `%"bindingId":"${bindingId}"%`).update({ hidden_at: hiddenAt, updated_at: hiddenAt });
  }

  /** A message a Telegram or Slack chat delivered, found by its identity in that chat at any age. */
  async findExternal(workspaceId: string, channel: string, bindingId: string, externalId: string): Promise<ChannelMessage | null> {
    const rows = await AgentChannelMessage.query()
      .where('workspace_id', workspaceId)
      .where('channel', channel)
      .where('author_kind', 'external')
      .where('meta_json', 'like', `%${JSON.stringify({ externalId }).slice(1, -1)}%`)
      .orderBy('created_at', 'desc')
      .limit(50)
      .get();
    return rows.map(mapChannelMessage).find((message) => message.meta.bindingId === bindingId && message.meta.externalId === externalId) ?? null;
  }

  /** Whether a stored message of the workspace carries this attachment: then its file belongs to that message. */
  async referencesAttachment(workspaceId: string, attachmentId: string): Promise<boolean> {
    const rows = await AgentChannelMessage.query()
      .where('workspace_id', workspaceId)
      .where('meta_json', 'like', `%${JSON.stringify({ id: attachmentId }).slice(1, -1)}%`)
      .limit(50)
      .get();
    return rows.map(mapChannelMessage).some((message) => Array.isArray(message.meta.attachments)
      && message.meta.attachments.some((attachment) => (attachment as { id?: unknown } | null)?.id === attachmentId));
  }

  /** The newest message of every channel in the workspace, for the channel list. */
  async latestByChannel(workspaceId: string, limit = 400): Promise<Map<string, ChannelMessage>> {
    const rows = await AgentChannelMessage.query()
      .where('workspace_id', workspaceId)
      .whereNull('hidden_at')
      .orderBy('created_at', 'desc')
      .limit(limit)
      .get();
    const latest = new Map<string, ChannelMessage>();
    for (const row of rows) {
      const message = mapChannelMessage(row);
      if (!latest.has(message.channel)) latest.set(message.channel, message);
    }
    return latest;
  }

  async openQuestions(workspaceId: string): Promise<ChannelMessage[]> {
    const rows = await AgentChannelMessage.query()
      .where('workspace_id', workspaceId)
      .where('kind', 'question')
      .whereNull('answered_at')
      .orderBy('created_at', 'desc')
      .limit(100)
      .get();
    return rows.map(mapChannelMessage);
  }

  /**
   * Marks a question answered once; returns false when it already was. The
   * conditional update decides: of two answers at the same moment, one wins.
   */
  /** Owner decisions (approval requests) of one bot, newest first, answered or not. */
  async ownerRequests(workspaceId: string, nodeId: string, limit = 200): Promise<ChannelMessage[]> {
    const rows = await AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', `dm:${nodeId}`).where('kind', 'question')
      .where('meta_json', 'like', '%"ownerRequest"%').orderBy('created_at', 'desc').orderBy('id', 'desc').limit(Math.min(500, Math.max(1, limit))).get();
    return rows.map(mapChannelMessage);
  }

  /** Unanswered owner decisions announced on one linked WhatsApp account, in any workspace that reuses it. */
  async openOwnerRequests(connectionId: string): Promise<ChannelMessage[]> {
    if (!/^[0-9a-f-]{36}$/i.test(connectionId)) return [];
    const rows = await AgentChannelMessage.query().where('kind', 'question').whereNull('answered_at')
      .where('meta_json', 'like', '%"ownerRequest"%').where('meta_json', 'like', `%"connectionId":"${connectionId}"%`)
      .orderBy('created_at', 'desc').orderBy('id', 'desc').limit(50).get();
    return rows.map(mapChannelMessage);
  }

  /** Bounded keyset pages of messages waiting for sender approval, independent of recent chat activity. */
  async heldForBinding(workspaceId: string, channel: string, bindingId: string, afterId?: string): Promise<ChannelMessage[]> {
    const query = AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel)
      .where('author_kind', 'external').whereNull('hidden_at').where('meta_json', 'like', '%"accessHeld":true%')
      .where('meta_json', 'like', `%${JSON.stringify({ bindingId }).slice(1, -1)}%`);
    if (afterId) query.where('id', '>', afterId);
    return (await query.orderBy('id', 'asc').limit(100).get()).map(mapChannelMessage);
  }

  async markAnswered(workspaceId: string, id: string): Promise<boolean> {
    const now = new Date().toISOString();
    const changed = await AgentChannelMessage.query()
      .where('id', id)
      .where('workspace_id', workspaceId)
      .whereNull('answered_at')
      .update({ answered_at: now, updated_at: now });
    return Number(changed) > 0;
  }

  /** Merges fields into a message's meta; null when it is not in this workspace. */
  async mergeMeta(workspaceId: string, id: string, patch: Record<string, unknown>): Promise<ChannelMessage | null> {
    const model = await AgentChannelMessage.find(id);
    if (!model || model.getAttribute('workspace_id') !== workspaceId) return null;
    const message = mapChannelMessage(model);
    await AgentChannelMessage.query().where('id', id).update({ meta_json: JSON.stringify({ ...message.meta, ...patch }), updated_at: new Date().toISOString() });
    const updated = await AgentChannelMessage.find(id);
    return updated ? mapChannelMessage(updated) : null;
  }

  /** Records once when an owner message reached its agent; null when it already had. */
  async markDelivered(workspaceId: string, id: string, at: string, nodeId?: string): Promise<ChannelMessage | null> {
    return Connection.transaction(async () => {
      const model = await AgentChannelMessage.find(id);
      if (!model || model.getAttribute('workspace_id') !== workspaceId) return null;
      const message = mapChannelMessage(model);
      const deliveredNodes = Array.isArray(message.meta.deliveredNodes) ? message.meta.deliveredNodes : [];
      const deliveryReceipts = message.meta.deliveryReceipts && typeof message.meta.deliveryReceipts === 'object'
        ? message.meta.deliveryReceipts as Record<string, unknown> : {};
      if (message.authorKind !== 'owner' || message.meta.deliveredAt && (!nodeId || deliveredNodes.includes(nodeId))) return null;
      await AgentChannelMessage.query().where('id', id).update({ meta_json: JSON.stringify({ ...message.meta,
        deliveredAt: message.meta.deliveredAt ?? at, ...(message.meta.modelFailure ? { modelFailure: null } : {}), ...(nodeId ? {
          deliveredNodes: [...deliveredNodes, nodeId], deliveryReceipts: { ...deliveryReceipts, [nodeId]: at },
        } : {}),
      }), updated_at: new Date().toISOString() });
      const updated = await AgentChannelMessage.find(id);
      return updated ? mapChannelMessage(updated) : null;
    });
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    await AgentChannelMessage.query().where('workspace_id', workspaceId).delete();
  }
}

export const channelRepository = new ChannelRepository();
