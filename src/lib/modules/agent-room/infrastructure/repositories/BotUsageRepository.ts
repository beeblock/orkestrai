import { uuidv7 } from '@beeblock/svelar/support';
import { AgentBotUsageRecord } from '../../domain/models/AgentBotUsageRecord.js';
import { AgentChannelMessage } from '../../domain/models/AgentChannelMessage.js';
import { BOT_TURN_KINDS, type BotTurnKind } from '../../contracts/schemas/bot-service-desk.schema.js';
import { HUMAN_REPLY_SQL } from './channel-message-projections.js';

export type BotUsageInput = {
  workspaceId: string; nodeId: string; provider: string; kind: BotTurnKind; conversationKey: string | null;
  outcome: 'completed' | 'failed'; inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null;
  createdAt?: string;
};
export type BotUsageAggregate = { turns: number; failedTurns: number; reportedTurns: number; inputTokens: number; outputTokens: number; cachedInputTokens: number; cachedReported: number; byKind: Record<BotTurnKind, number> };

const count = (value: unknown) => { const number = Number(value ?? 0); return Number.isFinite(number) && number > 0 ? Math.trunc(number) : 0; };

export class BotUsageRepository {
  /** Identifiers and counters only; callers never pass prompts or replies. */
  async record(input: BotUsageInput): Promise<string> {
    const id = uuidv7();
    await AgentBotUsageRecord.create({ id, workspace_id: input.workspaceId, node_id: input.nodeId, provider: input.provider.slice(0, 40),
      turn_kind: input.kind, conversation_key: input.conversationKey?.slice(0, 120) ?? null, outcome: input.outcome,
      input_tokens: input.inputTokens, output_tokens: input.outputTokens, cached_input_tokens: input.cachedInputTokens,
      created_at: input.createdAt ?? new Date().toISOString() });
    return id;
  }

  /** Deletes at most `limit` records older than `before`; returns how many. */
  async prune(before: string, limit = 500): Promise<number> {
    const ids = await AgentBotUsageRecord.query().select('id').where('created_at', '<', before).orderBy('created_at', 'asc').limit(limit).pluck('id') as string[];
    if (!ids.length) return 0;
    await AgentBotUsageRecord.query().whereIn('id', ids).delete();
    return ids.length;
  }

  /** One grouped aggregate over the window; SQL counts and sums, never row-by-row reads. */
  async aggregate(workspaceId: string, nodeId: string, since: string): Promise<BotUsageAggregate> {
    const rows = await AgentBotUsageRecord.query().select('turn_kind', 'outcome')
      .selectRaw('COUNT(*) AS turn_count').selectRaw('COUNT(input_tokens) AS reported_count').selectRaw('COUNT(cached_input_tokens) AS cached_count')
      .selectRaw('SUM(input_tokens) AS input_sum').selectRaw('SUM(output_tokens) AS output_sum').selectRaw('SUM(cached_input_tokens) AS cached_sum')
      .where('workspace_id', workspaceId).where('node_id', nodeId).where('created_at', '>=', since)
      .groupBy('turn_kind', 'outcome').limit(64).get();
    const result: BotUsageAggregate = { turns: 0, failedTurns: 0, reportedTurns: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cachedReported: 0,
      byKind: Object.fromEntries(BOT_TURN_KINDS.map(kind => [kind, 0])) as Record<BotTurnKind, number> };
    for (const row of rows) {
      const turns = count(row.getAttribute('turn_count'));
      const kind = String(row.getAttribute('turn_kind')) as BotTurnKind;
      result.turns += turns;
      if (row.getAttribute('outcome') === 'failed') result.failedTurns += turns;
      result.byKind[BOT_TURN_KINDS.includes(kind) ? kind : 'other'] += turns;
      result.reportedTurns += count(row.getAttribute('reported_count'));
      result.cachedReported += count(row.getAttribute('cached_count'));
      result.inputTokens += count(row.getAttribute('input_sum'));
      result.outputTokens += count(row.getAttribute('output_sum'));
      result.cachedInputTokens += count(row.getAttribute('cached_sum'));
    }
    return result;
  }

  /** Distinct chats (owner conversation and connected chats) with a model turn in the window, capped. */
  async conversations(workspaceId: string, nodeId: string, since: string, cap = 1_000): Promise<number> {
    const rows = await AgentBotUsageRecord.query().select('conversation_key').distinct()
      .where('workspace_id', workspaceId).where('node_id', nodeId).where('created_at', '>=', since)
      .whereNested(chat => chat.where('conversation_key', 'owner').orWhere('conversation_key', 'like', 'binding:%'))
      .limit(cap).get();
    return rows.length;
  }

  async firstRecordAt(workspaceId: string, nodeId: string): Promise<string | null> {
    const first = await AgentBotUsageRecord.query().select('created_at').where('workspace_id', workspaceId).where('node_id', nodeId).orderBy('created_at', 'asc').first();
    return first ? String(first.getAttribute('created_at')) : null;
  }

  /** Messages received from the owner/customers and sent by the bot in its own conversation. */
  async messageCounts(workspaceId: string, nodeId: string, since: string): Promise<{ in: number; out: number }> {
    const channel = `dm:${nodeId}`;
    const [inbound, outbound] = await Promise.all([
      AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).where('created_at', '>=', since)
        .whereIn('author_kind', ['owner', 'external']).whereRaw(`${HUMAN_REPLY_SQL} = 0`).count(),
      AgentChannelMessage.query().where('workspace_id', workspaceId).where('channel', channel).where('created_at', '>=', since)
        .whereNested(sent => sent.whereNested(bot => bot.where('author_kind', 'agent').where('author_node_id', nodeId))
          .orWhereRaw(`${HUMAN_REPLY_SQL} = 1`)).count(),
    ]);
    return { in: inbound, out: outbound };
  }
}
export const botUsageRepository = new BotUsageRepository();
