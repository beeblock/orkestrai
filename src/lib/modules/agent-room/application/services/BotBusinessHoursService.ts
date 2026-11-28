import { Connection } from '@beeblock/svelar/database';
import { uuidv7 } from '@beeblock/svelar/support';
import { botBusinessHoursSchema, defaultBotBusinessHours, type BotBusinessHours } from '../../contracts/schemas/bot-business-hours.schema.js';
import { closedBusinessPeriod } from '../../domain/bot-business-hours.js';
import { directChannel, type ChannelBinding, type ChannelMessage } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';

const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const RELEASE_BATCH = 50;

/**
 * Per-bot service hours for customer conversations. Closed periods never call a
 * model: the fixed owner message is sent at most once per conversation and
 * period, or the messages wait for the next opening. Owner and trusted commands
 * bypass this gate in `ChannelService.postExternal`.
 */
export class BotBusinessHoursService {
  /** Overridable clock for deterministic tests. */
  now: () => Date = () => new Date();
  private releasing = false;

  settings(value: unknown): BotBusinessHours {
    const parsed = botBusinessHoursSchema.safeParse(value ?? {});
    return parsed.success ? parsed.data : defaultBotBusinessHours();
  }

  closed(payload: TerminalNodePayload | undefined, at = this.now()) {
    return closedBusinessPeriod(this.settings(payload?.botBusinessHours), at);
  }

  /**
   * Called inside the inbound message transaction (database work only). Returns
   * whether the message was handled by the closed-hours rule and the queued
   * fixed notice, if one was created. Side effects run after the commit.
   */
  async inbound(saved: ChannelMessage, binding: ChannelBinding, payload: TerminalNodePayload): Promise<{ handled: boolean; notice: ChannelMessage | null }> {
    const settings = this.settings(payload.botBusinessHours);
    const period = closedBusinessPeriod(settings, this.now());
    if (!period) return { handled: false, notice: null };
    const closed = { periodKey: period.key, opensAt: period.opensAt, behavior: settings.outsideHours };
    if (settings.outsideHours === 'silent') {
      await channelRepository.mergeMeta(saved.workspaceId, saved.id, { businessHoursClosed: closed, businessHoursHeld: true });
      const state = await channelBindingRepository.hoursState(binding.id);
      if (!state.heldSince) await channelBindingRepository.update(binding.id, { heldSince: saved.createdAt });
      return { handled: true, notice: null };
    }
    await channelRepository.mergeMeta(saved.workspaceId, saved.id, { businessHoursClosed: closed });
    const state = await channelBindingRepository.hoursState(binding.id);
    if (state.closedNoticePeriod === period.key) return { handled: true, notice: null };
    const notice = await channelRepository.save({ workspaceId: saved.workspaceId, channel: saved.channel, authorKind: 'agent', authorNodeId: binding.nodeId,
      replyToId: saved.id, body: settings.closedMessage, meta: { bindingId: binding.id, ...(saved.meta.simulation === true ? { simulation: true } : {}),
        businessHoursNotice: { sourceId: saved.id, bindingScope: saved.meta.bindingScope, periodKey: period.key } } }, uuidv7());
    await channelRepository.mergeMeta(saved.workspaceId, saved.id, { businessHoursNoticeId: notice.id });
    await channelBindingRepository.update(binding.id, { closedNoticePeriod: period.key });
    await botDeliveryRepository.create(saved.workspaceId, binding.nodeId, binding.id, notice.id);
    return { handled: true, notice };
  }

  /**
   * The fixed notice bypasses model review only while it is still exact: bound to
   * its persisted source, the current binding scope, destination and bot, the
   * same closed period, the currently configured text, and sent at most once.
   */
  async approvedNotice(workspaceId: string, nodeId: string, sourceId: string, body: string, turnId: string, saved: ChannelMessage, source: ChannelMessage | null) {
    const stamp = object(saved.meta.businessHoursNotice);
    if (saved.authorKind !== 'agent' || saved.authorNodeId !== nodeId || saved.replyToId !== sourceId || saved.id !== turnId || saved.body !== body
      || stamp.sourceId !== sourceId || typeof stamp.periodKey !== 'string' || typeof saved.meta.bindingId !== 'string') throw new Error('BOT_PUBLIC_REPLY_UNAPPROVED');
    const [binding, node, workspace] = await Promise.all([channelBindingRepository.find(workspaceId, saved.meta.bindingId), workspaceRepository.getNode(nodeId), workspaceRepository.getWorkspace(workspaceId)]);
    const payload = node?.payload as TerminalNodePayload | undefined;
    const { botSafetyService } = await import('./BotSafetyService.js');
    if (!binding?.enabled || binding.nodeId !== nodeId || node?.workspaceId !== workspaceId || !payload?.personalBot
      || source?.authorKind !== 'external' || source.channel !== directChannel(nodeId) || source.meta.bindingId !== binding.id
      || source.meta.businessHoursNoticeId !== turnId || stamp.bindingScope !== botSafetyService.bindingScope(binding)
      || source.meta.bindingScope !== stamp.bindingScope || !workspace || workspace.suspendedAt) throw new Error('BOT_PUBLIC_REPLY_UNAPPROVED');
    if (binding.humanTakeoverAt) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    const settings = this.settings(payload.botBusinessHours);
    if (!settings.enabled || settings.outsideHours !== 'notice' || settings.closedMessage !== body
      || closedBusinessPeriod(settings, this.now())?.key !== stamp.periodKey
      || (await channelBindingRepository.hoursState(binding.id)).closedNoticePeriod !== stamp.periodKey) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    const { autonomyPolicyService } = await import('./AutonomyPolicyService.js');
    if (!(await autonomyPolicyService.runWindow(workspaceId, 'bot_status')).allowed) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    return { bindingId: binding.id, artifacts: [] };
  }

  /** Answers messages kept by the `silent` rule once their bot is open again. */
  async releaseDue(): Promise<number> {
    if (this.releasing) return 0;
    this.releasing = true;
    let released = 0;
    try {
      for (const binding of await channelBindingRepository.listHeld()) {
        try { released += await this.releaseBinding(binding); } catch { /* The next refresh retries this conversation. */ }
      }
    } finally { this.releasing = false; }
    return released;
  }

  private async releaseBinding(binding: ChannelBinding & { heldSince: string | null }): Promise<number> {
    if (!binding.heldSince) return 0;
    const [node, workspace] = await Promise.all([workspaceRepository.getNode(binding.nodeId), workspaceRepository.getWorkspace(binding.workspaceId)]);
    const payload = node?.payload as TerminalNodePayload | undefined;
    const channel = directChannel(binding.nodeId);
    // A removed bot or a human takeover drops the wait: nobody answers those messages later.
    const drop = node?.workspaceId !== binding.workspaceId || !payload?.personalBot || Boolean(binding.humanTakeoverAt);
    // A paused route or suspended workspace keeps waiting, as does a bot that is still closed.
    if (!drop && (workspace?.suspendedAt || !binding.enabled || this.closed(payload))) return 0;
    const held = await channelRepository.listHeldExternal(binding.workspaceId, channel, binding.id, binding.heldSince, RELEASE_BATCH);
    const { channelService } = await import('./ChannelService.js');
    let released = 0;
    for (const source of held) {
      if (drop) await channelRepository.mergeMeta(binding.workspaceId, source.id, { businessHoursHeld: false, businessHoursDropped: true });
      else if (await channelService.releaseHeldExternal(binding.workspaceId, source.id)) released++;
    }
    if (held.length < RELEASE_BATCH) {
      await Connection.transaction(async () => {
        const remaining = await channelRepository.listHeldExternal(binding.workspaceId, channel, binding.id, binding.heldSince!, 1);
        if (!remaining.length) await channelBindingRepository.update(binding.id, { heldSince: null });
      });
    }
    return released;
  }

  /** Drops the wait for one conversation (human takeover): its messages are not answered later. */
  async dropHeld(workspaceId: string, binding: ChannelBinding): Promise<void> {
    const state = await channelBindingRepository.hoursState(binding.id);
    if (!state.heldSince) return;
    for (;;) {
      const held = await channelRepository.listHeldExternal(workspaceId, directChannel(binding.nodeId), binding.id, state.heldSince, RELEASE_BATCH);
      for (const source of held) await channelRepository.mergeMeta(workspaceId, source.id, { businessHoursHeld: false, businessHoursDropped: true });
      if (held.length < RELEASE_BATCH) break;
    }
    await channelBindingRepository.update(binding.id, { heldSince: null });
  }

  /** Compare-and-swap on the bot's own revision; a stale draft cannot overwrite a newer schedule. */
  async update(workspaceId: string, nodeId: string, revision: number, value: BotBusinessHours, actorNodeId: string | null): Promise<void> {
    const settings = botBusinessHoursSchema.parse(value);
    const { botSafetyService } = await import('./BotSafetyService.js');
    try { botSafetyService.validateOutboundBody(settings.closedMessage); } catch { throw new Error('BOT_PUBLIC_COPY_CONTAINS_SECRET'); }
    const commit = () => Connection.transaction(async () => {
      const node = await workspaceRepository.getNode(nodeId);
      const payload = node?.payload as TerminalNodePayload | undefined;
      if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal' || !payload?.personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
      if ((payload.botBusinessHoursRevision ?? 0) !== revision) throw new Error('BOT_BUSINESS_HOURS_CONFLICT');
      await workspaceRepository.updateNode(node.id, { payload: { ...payload, botBusinessHours: settings, botBusinessHoursRevision: revision + 1 } as never });
    });
    if (actorNodeId) {
      // An agent configuring a fixed public text (sent without a model review)
      // goes through the workspace's existing publication gate.
      const { autonomyPolicyService } = await import('./AutonomyPolicyService.js');
      await autonomyPolicyService.execute({ workspaceId, capability: 'agent', operation: 'bot.business_hours_update', target: nodeId, mutation: true,
        ...(settings.enabled && settings.outsideHours === 'notice' ? { risk: 'external_publication' as const } : {}),
        actorType: 'agent', actorId: actorNodeId, input: { nodeId, revision }, certainty: 'semantic' }, commit);
    } else await commit();
    void this.releaseDue().catch(() => undefined);
  }
}

const hoursGlobal = globalThis as unknown as { __orkestraiBotBusinessHours?: BotBusinessHoursService };
export const botBusinessHoursService = (hoursGlobal.__orkestraiBotBusinessHours ??= new BotBusinessHoursService());
