import { botUsageRepository, type BotUsageRepository } from '../../infrastructure/repositories/BotUsageRepository.js';
import { BOT_USAGE_RETENTION_DAYS, BOT_USAGE_WINDOWS, type BotTurnKind, type BotUsageSummary } from '../../contracts/schemas/bot-service-desk.schema.js';
import type { StructuredTurnUsage } from '../../infrastructure/pty/StructuredAgentProcess.ts';

export type BotTurnRecord = {
  workspaceId: string;
  nodeId: string;
  provider: string;
  /** Native turn identity (the inbox batch), used only to classify the turn. */
  turnId: string;
  conversationKey: string;
  audience: 'owner' | 'public';
  sourceId?: string | null;
  usage: StructuredTurnUsage | null;
  outcome: 'completed' | 'failed';
};
type Hint = { workflowResult: boolean; sourceId: string | null };

const PRUNE_EVERY_MS = 60 * 60_000;
const UUID = /^[0-9a-f-]{36}$/i;
const safe = (value: number | null | undefined) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** Stores identifiers only: `owner`, `binding:<id>`, `group:<id>`, `routine:<id>`, `workflow:<id>` or `peer`. */
export function usageConversationKey(key: string): string | null {
  if (key === 'owner') return 'owner';
  const match = /^(binding|group|routine|workflow):([0-9a-f-]{36})/i.exec(key);
  if (match) return `${match[1]}:${match[2]}`;
  return key.startsWith('peer:') || key.startsWith('delegated:') ? 'peer' : null;
}
export function usageTurnKind(key: string, audience: 'owner' | 'public', workflowResult = false): BotTurnKind {
  // Organizing long-term memory is bot upkeep, not a conversation turn.
  if (key === 'memory') return 'other';
  if (key.startsWith('routine:')) return 'routine';
  if (key.startsWith('workflow:') || workflowResult) return 'workflow';
  if (key.startsWith('group:')) return 'group';
  if (key.startsWith('peer:') || key.startsWith('delegated:')) return 'other';
  return audience === 'public' ? 'public' : 'owner';
}

/**
 * Compact per-turn usage for personal bots. Written after a native turn ends,
 * outside any transaction, and never with prompts, replies or file names.
 */
export class BotUsageService {
  private readonly hints = new Map<string, Hint>();
  private lastPrune = 0;
  constructor(private readonly repository: BotUsageRepository = botUsageRepository) {}

  /** The inbox announces what a batch is before the provider runs it. */
  expect(turnId: string, hint: Hint): void {
    this.hints.set(turnId, hint);
    while (this.hints.size > 512) this.hints.delete(this.hints.keys().next().value!);
  }

  async recordTurn(input: BotTurnRecord): Promise<string> {
    const hint = this.hints.get(input.turnId);
    this.hints.delete(input.turnId);
    let kind = usageTurnKind(input.conversationKey, input.audience, hint?.workflowResult);
    const sourceId = input.sourceId ?? hint?.sourceId ?? null;
    if ((kind === 'owner' || kind === 'public') && sourceId && UUID.test(sourceId)) {
      const { botWorkflowRepository } = await import('../../infrastructure/repositories/BotWorkflowRepository.js');
      const run = await botWorkflowRepository.find(sourceId);
      if (run?.nodeId === input.nodeId && run.acknowledgmentId === input.turnId) kind = 'workflow_ack';
    }
    const usage = input.usage;
    const tokens = usage && safe(usage.inputTokens) !== null && safe(usage.outputTokens) !== null ? usage : null;
    const id = await this.repository.record({ workspaceId: input.workspaceId, nodeId: input.nodeId, provider: input.provider, kind,
      conversationKey: usageConversationKey(input.conversationKey), outcome: input.outcome,
      inputTokens: tokens ? safe(tokens.inputTokens) : null, outputTokens: tokens ? safe(tokens.outputTokens) : null,
      cachedInputTokens: tokens ? safe(tokens.cachedInputTokens) : null });
    await this.prune();
    return id;
  }

  /** Bounded retention: at most one small delete batch per hour. */
  async prune(now = Date.now(), force = false): Promise<number> {
    if (!force && now - this.lastPrune < PRUNE_EVERY_MS) return 0;
    this.lastPrune = now;
    return this.repository.prune(new Date(now - BOT_USAGE_RETENTION_DAYS * 86_400_000).toISOString());
  }

  async summary(workspaceId: string, nodeId: string, now = Date.now(), metered = true): Promise<BotUsageSummary> {
    const windows = [];
    for (const window of BOT_USAGE_WINDOWS) {
      const since = new Date(now - window.hours * 3_600_000).toISOString();
      const [aggregate, conversations, messages] = await Promise.all([
        this.repository.aggregate(workspaceId, nodeId, since),
        this.repository.conversations(workspaceId, nodeId, since),
        this.repository.messageCounts(workspaceId, nodeId, since),
      ]);
      const reported = aggregate.reportedTurns > 0;
      windows.push({ window: window.id, since, conversations, messagesIn: messages.in, messagesOut: messages.out,
        turns: aggregate.turns, failedTurns: aggregate.failedTurns, reportedTurns: aggregate.reportedTurns,
        inputTokens: reported ? aggregate.inputTokens : null, outputTokens: reported ? aggregate.outputTokens : null,
        cachedInputTokens: aggregate.cachedReported > 0 ? aggregate.cachedInputTokens : null, byKind: aggregate.byKind });
    }
    return { nodeId, generatedAt: new Date(now).toISOString(), retentionDays: BOT_USAGE_RETENTION_DAYS,
      firstRecordAt: await this.repository.firstRecordAt(workspaceId, nodeId), metered, windows };
  }
}
const usageGlobal = globalThis as unknown as { __orkestraiBotUsage?: BotUsageService };
export const botUsageService = (usageGlobal.__orkestraiBotUsage ??= new BotUsageService());
