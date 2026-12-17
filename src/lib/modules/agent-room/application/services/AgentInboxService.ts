import { taskExecutionService } from './TaskExecutionService.js';
import { taskExecutionRepository } from '../../infrastructure/repositories/TaskExecutionRepository.js';
import { uuidv7 } from '@beeblock/svelar/support';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { Event } from '@beeblock/svelar/events';
import type { AgentMessageEnvelope } from '../../domain/types.js';
import { AutomationTriggerReceived } from '../../domain/events/AutomationTriggerReceived.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { controlCenterRepository } from '../../infrastructure/repositories/ControlCenterRepository.js';
import { ptySessionManager, type PtySessionInfo } from '../../infrastructure/pty/PtySessionManager.js';
import { agentSessionTracker } from '../../infrastructure/pty/AgentSessionTracker.js';
import {
  findPromptInTranscript,
  findReplyToPrompt,
  latestTurnComplete,
  interactiveRequestPending,
  latestTurnBoundary,
  type TranscriptLookupOptions,
} from '../../infrastructure/transcript/AgentTranscript.js';
import { getAgentAdapter, hasAgentAdapter } from '../adapters/registry.js';
import { agentTerminalDeliveryService } from './AgentTerminalDeliveryService.js';
import { controlCenterService } from './ControlCenterService.js';
import { floorService } from './FloorService.js';
import { agentLearningService } from './AgentLearningService.js';
import { providerProfileService } from './ProviderProfileService.js';
import { agentStorageRoots } from '../../infrastructure/transcript/AgentStorageRoots.js';
import { resolveWslTrackingContext, terminalExecutionRuntime, wslHostPath } from '../../infrastructure/WslRuntime.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { hasReplyRecipient, savedExternalReply } from '../../infrastructure/ExternalReplyReceipt.js';
import { botFailureKind } from '../../domain/bot-failure.js';

/**
 * Asynchronous per-agent inbox.
 *
 * Agent TUIs only read a typed prompt between model turns, and turns last
 * minutes. Typing one message per sender into a busy terminal kept the
 * session's delivery barrier closed until the provider persisted the prompt,
 * so every other message to that agent expired behind it. The inbox instead:
 * - persists every message (envelope state `queued`);
 * - delivers everything pending as ONE prompt at the recipient's next turn
 *   boundary (idle PTY and a completed transcript turn);
 * - lets a busy agent read pending items from any bridge call (`claim`);
 * - routes replies back to the waiting caller or to the sender's own inbox, so
 *   a timeout never loses an answer and a reply is never injected twice.
 */

export type InboxKind =
  | 'leadership_change' | 'leadership_review' | 'leadership_findings' | 'leadership_criteria'
  | 'ask'
  | 'reply'
  | 'task'
  | 'task_created'
  | 'task_completion'
  | 'task_recovery'
  | 'leader_supervision'
  | 'task_stopped'
  | 'handoff'
  | 'owner'
  | 'owner_question'
  | 'bot_group'
  | 'owner_copy';

export type InboxEnqueueInput = {
  workspaceId: string;
  toNodeId: string;
  fromNodeId?: string | null;
  kind: InboxKind;
  content: string;
  taskId?: string | null;
  messageId?: string;
  /** Skips the enqueue when an identical undelivered item is already pending. */
  dedupKey?: string | null;
  replyTo?: string | null;
  metadata?: Record<string, unknown>;
};

export type InboxItem = {
  messageId: string;
  kind: string;
  fromNodeId: string | null;
  fromTitle: string | null;
  taskId: string | null;
  replyTo: string | null;
  content: string;
  createdAt: string;
};

export type InboxReplyResult =
  | { state: 'replied'; text: string; source: string }
  | { state: 'failed'; error: string; cancelled: boolean }
  | { state: 'queued' | 'sent' | 'delivered' };

type RelevanceCheck = (envelope: AgentMessageEnvelope) => Promise<boolean>;
type DeliveredHook = (envelope: AgentMessageEnvelope) => Promise<void>;
type Restorer = (workspaceId: string, nodeId: string) => Promise<string | null>;

type BatchTracking = {
  workspaceId: string;
  nodeId: string;
  sessionId: string;
  prompt: string;
  since: number;
  messageIds: string[];
  deadline: number;
  /** Typed while the agent's turn ran, as a person types into a working CLI. */
  duringTurn?: boolean;
  /** When an unconfirmed batch is next matched against its transcript. */
  nextCheckAt?: number;
};

/** Notices that exist to restart an idle agent; a working one needs neither. */
const TURN_BOUNDARY_KINDS = new Set(['leader_supervision', 'task_recovery']);

type TranscriptContext = {
  provider: string | null;
  cwd: string;
  agentSessionId: string | null;
  options: TranscriptLookupOptions;
};

const SWEEP_MS = 1_500;
const MAX_BATCH_ITEMS = 8;
const MAX_BATCH_CHARS = 20_000;
const MAX_ATTEMPTS = 5;
const REPLY_WATCH_MS = 3 * 60 * 60_000;
const CONFIRMATION_WINDOW_MS = 10 * 60_000;

/**
 * How long an unconfirmed batch waits before its next transcript match. A late
 * receipt is still recognized, but batches that never confirm must not re-read
 * every large transcript on each sweep and slow the whole server down.
 */
export function confirmationCheckDelay(ageMs: number): number {
  return ageMs < 2 * 60_000 ? 0 : ageMs < 10 * 60_000 ? 15_000 : 60_000;
}
const RESTORE_RETRY_MS = 60_000;
/** How long a customer message waits before its next try while the owner fixes the bot's model. */
const OWNER_FIXABLE_HOLD_MS = 3 * 60_000;

/**
 * Failures the owner fixes on their side (a model limit or signed-out account,
 * a CLI release that did not pass isolation). The customer's message is kept
 * and answered once the model works again; the customer never reads them.
 */
export function ownerFixableBotFailure(code: string | undefined): boolean {
  if (!code) return false;
  return code === 'BOT_PUBLIC_RUNTIME_UNVERIFIED' || code === 'BOT_PUBLIC_MANAGED_SETTINGS_UNSUPPORTED' || ['quota', 'account'].includes(botFailureKind(code));
}
const PENDING_HORIZON_MS = 48 * 60 * 60_000;
const CLAIM_LIMIT = 10;
/** Simultaneous terminal submissions; transcript reads and receipts use no submission slot. */
const MAX_PARALLEL_DELIVERIES = 6;
const FORWARD_PAGE_SIZE = 200;
const CLAIM_CHARS = 24_000;

const UNCERTAIN_DELIVERY = /Transcript confirmation timed out|não confirmou o envio|did not confirm/i;

function broadcast(payload: Record<string, unknown>): void {
  const send = (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast;
  send?.(payload);
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

/**
 * One automatic recovery per card and terminal session. The canvas resume
 * prompt and the recovery both tell a restored agent to continue its cards;
 * this key lets whichever arrives first cover the other.
 */
export const taskRecoveryKey = (taskId: string, sessionId: string): string => `task-recovery:${taskId}:${sessionId}`;

export function structuredConversation(envelope: AgentMessageEnvelope): string {
  if (typeof envelope.metadata.botRoutineId === 'string') return `routine:${envelope.metadata.botRoutineId}`;
  if (typeof envelope.metadata.botWorkflowRunId === 'string' && !envelope.metadata.botWorkflowResult) return `workflow:${envelope.metadata.botWorkflowRunId}:${envelope.id}`;
  if (typeof envelope.metadata.returnConversationKey === 'string') return envelope.kind === 'ask'
    ? `delegated:${envelope.fromNodeId}:${envelope.metadata.returnConversationKey}` : envelope.metadata.returnConversationKey;
  if (typeof envelope.metadata.bindingId === 'string') return `binding:${envelope.metadata.bindingId}`;
  if (typeof envelope.metadata.botGroupId === 'string') return `group:${envelope.metadata.botGroupId}`;
  if (envelope.fromNodeId) return `peer:${envelope.fromNodeId}`;
  return 'owner';
}

export class AgentInboxService {
  private timer: ReturnType<typeof setInterval> | null = null;
  private sweeping = false;
  private restored = false;
  private readonly recipients = new Map<string, string>();
  private readonly locks = new Map<string, Promise<void>>();
  private readonly redrain = new Set<string>();
  private readonly drainRuns = new Map<string, Promise<void>>();
  private readonly drainStarted = new Map<string, number>();
  private lastSweepAt: number | null = null;
  private lastHealthReportAt: number | null = null;
  private readonly confirmations = new Map<string, BatchTracking>();
  private readonly replyWatches = new Map<string, BatchTracking>();
  private readonly waiters = new Map<string, Set<(result: InboxReplyResult) => void>>();
  private readonly relevance = new Map<string, RelevanceCheck>();
  private readonly deliveredHooks = new Map<string, DeliveredHook>();
  private readonly restoreAttempts = new Map<string, number>();
  private activeDeliveries = 0;
  private forwardsPending = false;
  private structuredPending = false;
  private structuredSignals = 0;
  /** Bumped by every pending-forward signal, so a recovery pass never clears a newer one. */
  private forwardSignals = 0;
  private readonly deliverySlots: Array<() => void> = [];
  private restorer: Restorer | null = null;

  registerRelevance(kind: InboxKind, check: RelevanceCheck): void {
    this.relevance.set(kind, check);
  }

  onDelivered(kind: InboxKind, hook: DeliveredHook): void {
    this.deliveredHooks.set(kind, hook);
  }

  /** Restores a resumable agent conversation; returns the live PTY id. */
  setRestorer(restorer: Restorer): void {
    this.restorer = restorer;
  }

  start(): void {
    this.ensureTimer();
    if (this.restored) return;
    this.restored = true;
    void this.restorePending().catch(() => console.warn('[agent-inbox] Pending messages could not be restored; new messages still flow.'));
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.lastSweepAt = null;
  }

  /** Clears in-memory dispatch state (timers, watches, waiters). Persisted envelopes are untouched. */
  reset(): void {
    this.stop();
    this.recipients.clear();
    this.locks.clear();
    this.redrain.clear();
    this.drainRuns.clear();
    this.drainStarted.clear();
    this.lastHealthReportAt = null;
    this.confirmations.clear();
    this.replyWatches.clear();
    this.waiters.clear();
    this.restoreAttempts.clear();
    this.activeDeliveries = 0;
    for (const next of this.deliverySlots.splice(0)) next();
    this.restored = false;
    this.structuredPending = false;
  }

  /** One dispatcher pass: deliveries, confirmations and reply capture. */
  async sweepNow(): Promise<void> {
    await this.sweep(true);
    await Promise.allSettled([...this.drainRuns.values()]);
  }

  async enqueue(input: InboxEnqueueInput): Promise<AgentMessageEnvelope> {
    const { envelope, release } = await this.enqueueDeferred(input);
    release();
    return envelope;
  }

  /**
   * Queues a message without announcing or delivering it yet, for a caller
   * that writes it inside its own database transaction: `release`, called
   * after the commit, tells the screens and wakes the dispatcher. A rolled
   * back transaction never shows or types a message that does not exist.
   */
  async enqueueDeferred(input: InboxEnqueueInput): Promise<{ envelope: AgentMessageEnvelope; release: () => void }> {
    const content = input.content.trim();
    if (!content) throw new Error('A mensagem está vazia.');
    if (input.dedupKey) {
      const pending = await controlCenterRepository.inboxEnvelopes(input.toNodeId, ['queued', 'sent']);
      const duplicate = pending.find((envelope) => envelope.metadata.dedupKey === input.dedupKey);
      if (duplicate) return { envelope: duplicate, release: () => undefined };
    }
    const messageId = input.messageId ?? uuidv7();
    const metadata: Record<string, unknown> = {
      ...input.metadata,
      inbox: true,
      kind: input.kind,
      ...(input.taskId ? { taskId: input.taskId, correlationId: `task:${input.taskId}` } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(input.dedupKey ? { dedupKey: input.dedupKey } : {}),
    };
    const event = await controlCenterRepository.appendDelivery({
      messageId,
      workspaceId: input.workspaceId,
      fromNodeId: input.fromNodeId ?? null,
      toNodeId: input.toNodeId,
      state: 'queued',
      content,
      metadata,
    });
    const envelope = await controlCenterRepository.findEnvelope(messageId);
    if (!envelope) throw new Error('A mensagem não foi registrada.');
    return {
      envelope,
      release: () => {
        controlCenterService.announceDelivery(event);
        this.kick(input.workspaceId, input.toNodeId);
      },
    };
  }

  /**
   * Records a message that already reached its recipient through another
   * channel (for example as the return value of a blocked ask), so it can be
   * answered with `reply` without being typed into the terminal again.
   */
  async recordDirect(input: InboxEnqueueInput & { via: string }): Promise<AgentMessageEnvelope> {
    const messageId = input.messageId ?? uuidv7();
    const metadata: Record<string, unknown> = {
      ...input.metadata,
      inbox: true,
      kind: input.kind,
      via: input.via,
      ...(input.taskId ? { taskId: input.taskId, correlationId: `task:${input.taskId}` } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    };
    const base = { messageId, workspaceId: input.workspaceId, fromNodeId: input.fromNodeId ?? null, toNodeId: input.toNodeId, content: input.content.trim(), metadata };
    await controlCenterService.recordDelivery({ ...base, state: 'queued' });
    await controlCenterService.recordInboxTransition(messageId, { state: 'delivered', metadata });
    return (await controlCenterRepository.findEnvelope(messageId))!;
  }

  kick(workspaceId: string, nodeId: string): void {
    this.recipients.set(nodeId, workspaceId);
    this.ensureTimer();
    queueMicrotask(() => { void this.drain(workspaceId, nodeId); });
  }

  /** The owner changed the bot's model or account: messages waiting for it are tried now. */
  async releaseHeld(workspaceId: string, nodeId: string): Promise<number> {
    let released = 0;
    for (const envelope of await controlCenterRepository.inboxCandidates(workspaceId, nodeId)) {
      if (envelope.workspaceId !== workspaceId || typeof envelope.metadata.heldUntil !== 'string') continue;
      const metadata: Record<string, unknown> = { ...envelope.metadata };
      delete metadata.heldUntil;
      if (await controlCenterService.recordInboxTransition(envelope.id, { state: 'queued', metadata, fromStates: ['queued'] })) released++;
    }
    if (released) this.kick(workspaceId, nodeId);
    return released;
  }

  /** Keeps a customer message queued, not failed, while the owner fixes the bot's model. */
  private async hold(envelope: AgentMessageEnvelope, code: string): Promise<void> {
    const current = await controlCenterRepository.findEnvelope(envelope.id);
    if (!current || !['queued', 'sent', 'delivered', 'acknowledged'].includes(current.state)) return;
    const metadata: Record<string, unknown> = { ...current.metadata, unconfirmed: false, heldFor: code.slice(0, 200), heldUntil: new Date(Date.now() + OWNER_FIXABLE_HOLD_MS).toISOString() };
    delete metadata.batchPrompt;
    if (typeof metadata.executionId === 'string') await taskExecutionRepository.releaseUnsubmitted(metadata.executionId).catch(() => undefined);
    await controlCenterService.recordInboxTransition(envelope.id, { state: 'queued', error: code.slice(0, 200), metadata });
    this.recipients.set(envelope.toNodeId, envelope.workspaceId);
    this.ensureTimer();
    const { botStatusService } = await import('./BotStatusService.js');
    await botStatusService.waiting(envelope.workspaceId, envelope.toNodeId, code).catch(() => undefined);
  }

  async pendingCount(nodeId: string): Promise<number> {
    return controlCenterRepository.countInbox(nodeId, ['queued']);
  }

  /**
   * Hands pending items to a busy agent through any bridge call. Claimed items
   * are delivered: the dispatcher will not type them into the terminal again.
   */
  async claim(workspaceId: string, nodeId: string, limit = CLAIM_LIMIT): Promise<{ items: InboxItem[]; remaining: number }> {
    // Native input and completion are correlated by turn and conversation.
    // Appending another chat through a tool-response header would bypass that
    // correlation and could leak its reply into the active conversation.
    if (ptySessionManager.listLiveForNode(workspaceId, nodeId).some(session => session.transport === 'structured')) {
      return { items: [], remaining: 0 };
    }
    return this.withLock(nodeId, async () => {
      const queued = await controlCenterRepository.inboxCandidates(workspaceId, nodeId, Math.max(1, Math.min(limit, 50)));
      const titles = await this.titles(workspaceId);
      const items: InboxItem[] = [];
      let chars = 0;
      for (const envelope of queued) {
        if (envelope.workspaceId !== workspaceId) continue;
        if (!(await this.isRelevant(envelope))) {
          await this.cancel(envelope, 'obsolete');
          continue;
        }
        if (items.length >= Math.max(1, Math.min(limit, 50)) || (items.length && chars + envelope.content.length > CLAIM_CHARS)) break;
        if (!await taskExecutionService.admit(envelope, null)) continue;
        chars += envelope.content.length;
        const delivered = await controlCenterService.recordInboxTransition(envelope.id, {
          state: 'delivered',
          metadata: { ...envelope.metadata, via: 'inbox' },
        });
        items.push(this.toItem(envelope, titles));
        if (delivered) {
          if (typeof delivered.metadata.executionId === 'string') await taskExecutionRepository.accepted(delivered.metadata.executionId);
          await this.fireDelivered(delivered);
        }
      }
      const remaining = await controlCenterRepository.countInbox(nodeId, ['queued']);
      return { items, remaining };
    });
  }

  /**
   * Waits for the answer to one ask. A recipient that is still busy after
   * `busyGraceMs` returns `queued`: the caller keeps working and the answer is
   * routed to its inbox later. A timeout never discards the eventual answer.
   */
  async awaitReply(messageId: string, options: { timeoutMs: number; busyGraceMs?: number; signal?: AbortSignal; cancelQueuedOnAbort?: boolean }): Promise<InboxReplyResult> {
    const current = await controlCenterRepository.findEnvelope(messageId);
    if (current?.state === 'replied') return { state: 'replied', text: current.reply ?? '', source: String(current.metadata.replySource ?? 'inbox') };
    if (current?.state === 'failed') return { state: 'failed', error: current.error ?? 'Falha na entrega.', cancelled: current.metadata.cancelled === true };
    return new Promise<InboxReplyResult>((resolvePromise, reject) => {
      let settled = false;
      const waiters = this.waiters.get(messageId) ?? new Set();
      const finish = (result: InboxReplyResult | Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearTimeout(busyCheck);
        waiters.delete(onReply);
        if (!waiters.size) this.waiters.delete(messageId);
        options.signal?.removeEventListener('abort', onAbort);
        if (result instanceof Error) reject(result);
        else resolvePromise(result);
      };
      const onReply = (result: InboxReplyResult) => finish(result);
      const settleWithState = async () => {
        const envelope = await controlCenterRepository.findEnvelope(messageId).catch(() => null);
        if (envelope?.state === 'replied') return finish({ state: 'replied', text: envelope.reply ?? '', source: String(envelope.metadata.replySource ?? 'inbox') });
        if (envelope?.state === 'failed') return finish({ state: 'failed', error: envelope.error ?? 'Falha na entrega.', cancelled: envelope.metadata.cancelled === true });
        const state = envelope?.state === 'queued' || envelope?.state === 'sent' ? envelope.state : 'delivered';
        finish({ state });
      };
      const onAbort = () => {
        void (async () => {
          const envelope = await controlCenterRepository.findEnvelope(messageId).catch(() => null);
          // An undelivered message is withdrawn with its caller; a delivered one cannot be unsent.
          if (options.cancelQueuedOnAbort !== false && envelope?.state === 'queued') await this.cancel(envelope, 'caller_cancelled').catch(() => undefined);
          finish(new Error('Agent request cancelled.'));
        })();
      };
      waiters.add(onReply);
      this.waiters.set(messageId, waiters);
      const timeout = setTimeout(() => { void settleWithState(); }, Math.max(1, options.timeoutMs));
      timeout.unref?.();
      const busyCheck = setTimeout(() => {
        void controlCenterRepository.findEnvelope(messageId).then((envelope) => {
          if (envelope?.state === 'queued') finish({ state: 'queued' });
        }).catch(() => undefined);
      }, Math.max(1, options.busyGraceMs ?? 4_000));
      busyCheck.unref?.();
      if (options.signal?.aborted) onAbort();
      else options.signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  hasWaiter(messageId: string): boolean {
    return Boolean(this.waiters.get(messageId)?.size);
  }

  /** Reattach a saved ask on demand, including after a long Core restart. */
  async watchSavedReply(messageId: string): Promise<void> {
    const envelope = await controlCenterRepository.findEnvelope(messageId);
    if (!envelope || envelope.kind !== 'ask' || !hasReplyRecipient(envelope) || envelope.state !== 'delivered') return;
    if ([...this.replyWatches.values()].some(watch => watch.deadline > Date.now() && watch.messageIds.includes(messageId))) return;
    const batchId = asString(envelope.metadata.batchId) ?? envelope.id;
    const lead = typeof envelope.metadata.batchPrompt === 'string' ? envelope : await controlCenterRepository.batchLead(batchId);
    if (!lead || typeof lead.metadata.batchPrompt !== 'string') return;
    const deliveredAt = Date.parse(lead.deliveredAt ?? envelope.deliveredAt ?? '');
    if (!Number.isFinite(deliveredAt)) return;
    const key = `result:${messageId}`;
    const watch: BatchTracking = { workspaceId: envelope.workspaceId, nodeId: envelope.toNodeId,
      sessionId: asString(lead.metadata.sessionId) ?? '', prompt: lead.metadata.batchPrompt,
      since: typeof lead.metadata.batchSince === 'number' ? lead.metadata.batchSince : deliveredAt - CONFIRMATION_WINDOW_MS,
      messageIds: [messageId], deadline: Date.now() + REPLY_WATCH_MS };
    this.replyWatches.set(key, watch);
    await this.checkReply(key, watch);
    if (this.replyWatches.has(key)) this.ensureTimer();
  }

  /** Open asks from `askerNodeId` to `responderNodeId` whose caller is still blocked. */
  async waitingAsk(askerNodeId: string, responderNodeId: string): Promise<AgentMessageEnvelope | null> {
    const since = new Date(Date.now() - 6 * 60 * 60_000).toISOString();
    const open = await controlCenterRepository.openAsks(askerNodeId, responderNodeId, since);
    return open.find((envelope) => this.hasWaiter(envelope.id)) ?? null;
  }

  /**
   * Records the answer to an ask exactly once and delivers it to the blocked
   * caller, or to the asker's inbox when nobody is waiting anymore.
   */
  async routeReply(messageId: string, text: string, input: { source: string; responderNodeId?: string | null; metadata?: Record<string, unknown> }): Promise<{ routed: boolean; via: 'waiter' | 'inbox' | 'external' | 'none'; envelope: AgentMessageEnvelope | null }> {
    // Concurrent answers (an explicit reply racing the transcript capture, two
    // reply calls) are serialized per message: exactly one is recorded and forwarded.
    return this.withLock(`reply:${messageId}`, () => this.routeReplyOnce(messageId, text, input));
  }

  private async routeReplyOnce(messageId: string, text: string, input: { source: string; responderNodeId?: string | null; metadata?: Record<string, unknown> }): Promise<{ routed: boolean; via: 'waiter' | 'inbox' | 'external' | 'none'; envelope: AgentMessageEnvelope | null }> {
    const envelope = await controlCenterRepository.findEnvelope(messageId);
    if (!envelope) throw new Error('Mensagem não encontrada.');
    if (input.responderNodeId && envelope.toNodeId !== input.responderNodeId) {
      throw new Error('Somente o destinatário pode responder a esta mensagem.');
    }
    if (typeof envelope.metadata.botWorkflowRunId === 'string' && typeof envelope.metadata.taskId === 'string') {
      const { taskBoardService } = await import('./TaskBoardService.js');
      const card = await taskBoardService.read(envelope.workspaceId, envelope.metadata.taskId);
      if (card.status !== 'done') {
        if (input.source === 'explicit') throw new Error('BOT_WORKFLOW_CARD_NOT_ACCEPTED: complete and validate the stage card before sending its final reply.');
        return { routed: false, via: 'none', envelope };
      }
    }
    const answer = text.trim();
    if (!answer) throw new Error('A resposta está vazia.');
    // An answer recorded earlier whose forward never reached the asker's inbox
    // (a failed write, a crash) is forwarded now instead of being lost.
    if (envelope.state === 'replied' && envelope.metadata.forwardPending === true) return this.forwardAnswer(envelope);
    if (envelope.state === 'replied' || envelope.state === 'failed') return { routed: false, via: 'none', envelope };
    const waiting = this.waiters.get(messageId)?.size ?? 0;
    const forward = !waiting && !envelope.metadata.botWorkflowRunId && Boolean(envelope.fromNodeId && envelope.fromNodeId !== envelope.toNodeId);
    const updated = await controlCenterService.recordInboxTransition(messageId, {
      state: 'replied',
      reply: answer,
      // The forward is recorded with the answer: its id makes retries idempotent.
      metadata: { ...envelope.metadata, replySource: input.source, ...input.metadata, ...(forward ? { forwardId: uuidv7(), forwardPending: true } : {}) },
      fromStates: ['queued', 'sent', 'delivered', 'acknowledged'],
    });
    if (!updated) {
      const current = await controlCenterRepository.findEnvelope(messageId);
      return { routed: false, via: 'none', envelope: current };
    }
    const titles = await this.titles(envelope.workspaceId);
    await controlCenterService.recordActivity({
      workspaceId: envelope.workspaceId,
      nodeId: envelope.toNodeId,
      state: await controlCenterService.currentState(envelope.workspaceId, envelope.toNodeId),
      action: 'system:message_replied',
      metadata: { ...envelope.metadata, toTitle: envelope.fromNodeId ? titles.get(envelope.fromNodeId) ?? null : null },
      category: 'message',
      verb: 'replied',
      objectType: 'message',
      objectId: messageId,
      objectTitle: envelope.content.slice(0, 120),
      outcome: answer.slice(0, 240),
      severity: 'success',
      correlationId: asString(envelope.metadata.correlationId) ?? `message:${messageId}`,
      sourceType: 'bridge',
      sourceId: messageId,
    }).catch(() => undefined);
    broadcast({ type: 'agentReply', workspaceId: envelope.workspaceId, to: envelope.toNodeId, from: envelope.fromNodeId ? titles.get(envelope.fromNodeId) ?? null : null, text: answer });
    await Event.dispatch(new AutomationTriggerReceived(envelope.workspaceId, 'message', 'received', `message:${messageId}`, {
      message: envelope.content,
      reply: answer,
      fromNodeId: envelope.fromNodeId,
      fromTitle: envelope.fromNodeId ? titles.get(envelope.fromNodeId) ?? null : null,
      toNodeId: envelope.toNodeId,
      toTitle: titles.get(envelope.toNodeId) ?? null,
    })).catch(() => undefined);

    const waiters = this.waiters.get(messageId);
    if (waiters?.size) {
      for (const waiter of [...waiters]) waiter({ state: 'replied', text: answer, source: input.source });
      return { routed: true, via: 'waiter', envelope: updated };
    }
    // Any message from an agent can be answered, including a reply to a reply:
    // an explicit answer is part of the conversation and must reach its sender.
    if (updated.metadata.forwardPending === true) {
      try {
        return await this.forwardAnswer(updated);
      } catch (error) {
        // The answer is recorded with a pending forward: a retry or the sweep delivers it.
        this.markForwardsPending();
        throw error;
      }
    }
    if (savedExternalReply(updated.metadata)) return { routed: true, via: 'external', envelope: updated };
    return { routed: false, via: 'none', envelope: updated };
  }

  /** Puts a recorded answer in the asker's inbox exactly once (fixed id), then clears the pending mark. */
  private async forwardAnswer(envelope: AgentMessageEnvelope): Promise<{ routed: boolean; via: 'inbox'; envelope: AgentMessageEnvelope | null }> {
    const forwardId = asString(envelope.metadata.forwardId) ?? uuidv7();
    if (envelope.fromNodeId && !(await controlCenterRepository.findEnvelope(forwardId))) {
      const titles = await this.titles(envelope.workspaceId);
      await this.enqueue({
        messageId: forwardId,
        workspaceId: envelope.workspaceId,
        fromNodeId: envelope.toNodeId,
        toNodeId: envelope.fromNodeId,
        kind: 'reply',
        replyTo: envelope.id,
        dedupKey: `reply-forward:${envelope.id}`,
        taskId: asString(envelope.metadata.taskId),
        metadata: {
          ...(typeof envelope.metadata.botGroupId === 'string' ? { botGroupId: envelope.metadata.botGroupId } : {}),
          ...(typeof envelope.metadata.returnChannelMessageId === 'string' ? { returnChannelMessageId: envelope.metadata.returnChannelMessageId } : {}),
          ...(typeof envelope.metadata.returnConversationKey === 'string' ? { returnConversationKey: envelope.metadata.returnConversationKey } : {}),
        },
        content: `Resposta de ${titles.get(envelope.toNodeId) ?? 'agente'} à sua mensagem ${envelope.id}: ${envelope.reply ?? ''}`,
      });
    }
    await controlCenterRepository.updateEnvelopeMetadata(envelope.id, { ...envelope.metadata, forwardId, forwardPending: false });
    return { routed: true, via: 'inbox', envelope: await controlCenterRepository.findEnvelope(envelope.id) };
  }

  /**
   * Forwards left pending by a failure or a restart, page by page. The flag is
   * cleared only after a complete pass without errors, so a failed query or
   * a failed item is retried by the next sweep.
   */
  private async recoverForwards(pageSize = FORWARD_PAGE_SIZE): Promise<void> {
    const generation = this.forwardSignals;
    const since = new Date(Date.now() - PENDING_HORIZON_MS).toISOString();
    let after: string | null = null;
    let failed = false;
    try {
      for (;;) {
        const page = await controlCenterRepository.pendingForwards(since, after, pageSize);
        for (const envelope of page) {
          await this.withLock(`reply:${envelope.id}`, async () => {
            const current = await controlCenterRepository.findEnvelope(envelope.id);
            if (current?.state === 'replied' && current.metadata.forwardPending === true) await this.forwardAnswer(current);
          }).catch(() => { failed = true; });
        }
        if (page.length < pageSize) break;
        after = page[page.length - 1].id;
      }
    } catch {
      failed = true;
    }
    if (failed) this.markForwardsPending();
    // A forward that failed while this pass ran (a newer signal) keeps the flag.
    else if (this.forwardSignals === generation) this.forwardsPending = false;
  }

  private markForwardsPending(): void {
    this.forwardSignals += 1;
    this.forwardsPending = true;
    this.ensureTimer();
  }

  /** Provider finals are durable before any reply forwarding or channel fan-out. */
  private async keepStructuredResult(batch: BatchTracking, text: string, batchId: string): Promise<void> {
    if (!text.trim()) return;
    const { botResultRepository } = await import('../../infrastructure/repositories/BotResultRepository.js');
    await botResultRepository.save({ id: batchId, workspaceId: batch.workspaceId, nodeId: batch.nodeId, messageIds: batch.messageIds, body: text });
    this.structuredSignals++;
    this.structuredPending = true;
    this.ensureTimer();
    await this.recoverStructuredResults();
  }

  private async recoverStructuredResults(): Promise<void> {
    const { botResultRepository } = await import('../../infrastructure/repositories/BotResultRepository.js');
    const generation = this.structuredSignals;
    let after: string | null = null, failed = false;
    try {
      for (;;) {
        const page = await botResultRepository.pending(after);
        for (const result of page) await this.withLock(`structured-result:${result.id}`, async () => {
          const node = await workspaceRepository.getNode(result.nodeId);
          if (node?.workspaceId === result.workspaceId) {
            for (const envelope of await controlCenterRepository.findEnvelopes(result.messageIds)) {
              if (envelope.workspaceId !== result.workspaceId || envelope.toNodeId !== result.nodeId) continue;
              if (envelope.kind === 'ask' && hasReplyRecipient(envelope)) await this.routeReply(envelope.id, result.body, { source: 'provider' });
              else {
                const source = envelope.kind === 'owner' || typeof envelope.metadata.botGroupId === 'string'
                  ? envelope.metadata.channelMessageId ?? envelope.metadata.returnChannelMessageId : envelope.kind === 'reply' ? envelope.metadata.returnChannelMessageId : null;
                if (typeof source === 'string') {
                  const { channelService } = await import('./ChannelService.js');
                  try { await channelService.postStructuredResult(result.workspaceId, result.nodeId, source, result.body, result.id); }
                  catch (error) {
                    if (!(error instanceof Error) || !(/^BOT_PUBLIC_/.test(error.message) || error.message === 'BOT_ATTACHMENT_OUTPUT_UNAVAILABLE')) throw error;
                    // An old/unapproved draft is permanently quarantined. Do
                    // not retry it on every sweep or restart the model.
                    await channelService.modelFailure(result.workspaceId, source, 'turn', error.message);
                    const original = await channelRepository.find(result.workspaceId, source);
                    if (typeof original?.meta.bindingId === 'string' && /^BOT_PUBLIC_/.test(error.message)) {
                      const { botSafetyService } = await import('./BotSafetyService.js');
                      await botSafetyService.notice(result.workspaceId, result.nodeId, original.meta.bindingId, error);
                    }
                  }
                }
              }
            }
          }
          await botResultRepository.finish(result.id);
        }).catch(() => { failed = true; });
        if (page.length < 50) break;
        after = page[page.length - 1].id;
      }
    } catch { failed = true; }
    if (failed || generation !== this.structuredSignals) { this.structuredPending = true; this.ensureTimer(); }
    else this.structuredPending = false;
  }

  // -- Dispatcher ---------------------------------------------------------------

  private ensureTimer(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { this.reportHealth(); void this.sweep(); }, SWEEP_MS);
    this.timer.unref?.();
  }

  /** Bounded numeric evidence for exported desktop logs, never message data. */
  private reportHealth(now = Date.now()): void {
    const loopDelayMs = this.lastSweepAt === null ? 0 : Math.max(0, now - this.lastSweepAt - SWEEP_MS);
    this.lastSweepAt = now;
    let oldestDrainMs = 0;
    for (const started of this.drainStarted.values()) oldestDrainMs = Math.max(oldestDrainMs, now - started);
    if ((oldestDrainMs < 30_000 && loopDelayMs < 1_000)
      || (this.lastHealthReportAt !== null && now - this.lastHealthReportAt < 60_000)) return;
    this.lastHealthReportAt = now;
    console.log(`[orkestrai:orchestration-health] ${JSON.stringify({
      pendingRecipients: this.recipients.size, activeDrains: this.drainRuns.size,
      submitting: this.activeDeliveries, waitingForWriter: this.deliverySlots.length,
      confirmationWatches: this.confirmations.size, replyWatches: this.replyWatches.size,
      oldestDrainMs: Math.round(oldestDrainMs), loopDelayMs: Math.round(loopDelayMs), rssBytes: process.memoryUsage().rss,
    })}`);
  }

  private async restorePending(): Promise<void> {
    const horizon = new Date(Date.now() - PENDING_HORIZON_MS).toISOString();
    for (const recipient of await controlCenterRepository.pendingInboxRecipients(horizon)) {
      this.recipients.set(recipient.nodeId, recipient.workspaceId);
      const sent = await controlCenterRepository.inboxEnvelopes(recipient.nodeId, ['sent']);
      const batches = new Map<string, AgentMessageEnvelope[]>();
      for (const envelope of sent) {
        const batchId = asString(envelope.metadata.batchId) ?? envelope.id;
        batches.set(batchId, [...(batches.get(batchId) ?? []), envelope]);
      }
      for (const [batchId, envelopes] of batches) {
        const lead = envelopes.find((envelope) => typeof envelope.metadata.batchPrompt === 'string')
          ?? await controlCenterRepository.batchLead(batchId);
        const sessionId = asString(lead?.metadata.sessionId);
        if (lead && sessionId) {
          this.confirmations.set(batchId, {
            workspaceId: recipient.workspaceId,
            nodeId: recipient.nodeId,
            sessionId,
            prompt: String(lead.metadata.batchPrompt),
            since: typeof lead.metadata.batchSince === 'number' ? lead.metadata.batchSince : Date.parse(lead.updatedAt) - 5_000,
            messageIds: envelopes.map((envelope) => envelope.id),
            deadline: Date.now() + CONFIRMATION_WINDOW_MS,
          });
        } else {
          for (const envelope of envelopes) await this.requeue(envelope, 'Delivery state was lost before confirmation.');
        }
      }
    }
    await this.recoverForwards();
    await this.recoverStructuredResults();
    // Questions delivered before a restart still get their answer captured
    // from the transcript; the prompt is never typed again.
    const watchHorizon = new Date(Date.now() - REPLY_WATCH_MS).toISOString();
    const delivered = new Map<string, AgentMessageEnvelope[]>();
    for (const envelope of await controlCenterRepository.awaitingReplies(watchHorizon)) {
      if (envelope.metadata.confirmation === 'provider') continue;
      const batchId = asString(envelope.metadata.batchId) ?? envelope.id;
      delivered.set(batchId, [...(delivered.get(batchId) ?? []), envelope]);
    }
    for (const [batchId, envelopes] of delivered) {
      // The prompt lives on the batch's first item, which can be a notice or an
      // already answered question: look it up by batch, whatever its state.
      const lead = envelopes.find((envelope) => typeof envelope.metadata.batchPrompt === 'string')
        ?? await controlCenterRepository.batchLead(batchId);
      const deliveredAt = Date.parse(lead?.deliveredAt ?? envelopes[0]?.deliveredAt ?? '');
      if (!lead || !Number.isFinite(deliveredAt) || this.replyWatches.has(batchId)) continue;
      this.replyWatches.set(batchId, {
        workspaceId: lead.workspaceId,
        nodeId: lead.toNodeId,
        sessionId: asString(lead.metadata.sessionId) ?? '',
        prompt: String(lead.metadata.batchPrompt),
        since: deliveredAt - CONFIRMATION_WINDOW_MS,
        // Only the questions still waiting; answered ones and notices are done.
        messageIds: envelopes.map((envelope) => envelope.id),
        deadline: deliveredAt + REPLY_WATCH_MS,
      });
    }
    this.ensureTimer();
  }

  /** `force` matches every unconfirmed batch now, ignoring `confirmationCheckDelay`. */
  private async sweep(force = false): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      // Every agent drains on its own (bounded by delivery slots): a terminal
      // slow to accept or confirm a prompt never delays the other inboxes.
      for (const [nodeId, workspaceId] of [...this.recipients]) {
        if (!this.drainRuns.has(nodeId)) void this.drain(workspaceId, nodeId);
      }
      const now = Date.now();
      await Promise.all([...this.confirmations].filter(([, tracking]) => force || (tracking.nextCheckAt ?? 0) <= now).map(([batchId, tracking]) => {
        tracking.nextCheckAt = now + confirmationCheckDelay(now - tracking.since);
        return this.checkConfirmation(batchId, tracking).catch(() => undefined);
      }));
      await Promise.all([...this.replyWatches].map(([batchId, tracking]) => this.checkReply(batchId, tracking).catch(() => undefined)));
      if (this.forwardsPending) await this.recoverForwards();
      if (this.structuredPending) await this.recoverStructuredResults();
      if (!this.recipients.size && !this.confirmations.size && !this.replyWatches.size && !this.waiters.size && !this.forwardsPending && !this.structuredPending) this.stop();
    } catch {
      console.warn('[agent-inbox] Sweep failed; the next tick retries.');
    } finally {
      this.sweeping = false;
    }
  }

  private async withLock<T>(nodeId: string, run: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(nodeId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolvePromise) => { release = resolvePromise; });
    const tail = previous.catch(() => undefined).then(() => gate);
    this.locks.set(nodeId, tail);
    await previous.catch(() => undefined);
    try {
      return await run();
    } finally {
      release();
      if (this.locks.get(nodeId) === tail) this.locks.delete(nodeId);
    }
  }

  /**
   * Delivers everything pending for one agent when it reaches a turn boundary.
   * A call during a running pass waits for it and for one follow-up pass.
   */
  drain(workspaceId: string, nodeId: string): Promise<void> {
    const running = this.drainRuns.get(nodeId);
    if (running) {
      this.redrain.add(nodeId);
      return running.then(() => this.drainRuns.get(nodeId));
    }
    const run = this.drainOnce(workspaceId, nodeId).finally(() => {
      this.drainRuns.delete(nodeId);
      this.drainStarted.delete(nodeId);
      if (this.redrain.delete(nodeId)) void this.drain(workspaceId, nodeId);
    });
    this.drainRuns.set(nodeId, run);
    this.drainStarted.set(nodeId, Date.now());
    return run;
  }

  private async drainOnce(workspaceId: string, nodeId: string): Promise<void> {
    try {
      const prepared = await this.withLock(nodeId, () => this.prepareBatch(workspaceId, nodeId));
      if (!prepared) return;
      // A slow native/UNC readiness read belongs to this agent. It must not
      // reserve one of the six terminal writers before there is any input.
      await this.acquireDeliverySlot();
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        this.releaseDeliverySlot();
      };
      try {
        // Enter ends the submission, not its transcript confirmation. Keeping
        // six slots until receipts arrive parked every other agent for minutes.
        await this.deliverBatch(prepared, release);
      } finally {
        release();
      }
    } catch {
      console.warn('[agent-inbox] Delivery attempt failed; it will be retried.');
    }
  }

  private async acquireDeliverySlot(): Promise<void> {
    if (this.activeDeliveries < MAX_PARALLEL_DELIVERIES) {
      this.activeDeliveries++;
      return;
    }
    await new Promise<void>((resolvePromise) => this.deliverySlots.push(resolvePromise));
  }

  private releaseDeliverySlot(): void {
    const next = this.deliverySlots.shift();
    if (next) next();
    else this.activeDeliveries = Math.max(0, this.activeDeliveries - 1);
  }

  private async prepareBatch(workspaceId: string, nodeId: string): Promise<(BatchTracking & { envelopes: AgentMessageEnvelope[]; batchId: string; context: TranscriptContext }) | null> {
    const queued = await controlCenterRepository.inboxCandidates(workspaceId, nodeId);
    if (!queued.length) {
      const sent = await controlCenterRepository.countInbox(nodeId, ['sent']);
      if (!sent) this.recipients.delete(nodeId);
      return null;
    }
    const live: AgentMessageEnvelope[] = [];
    for (const envelope of queued) {
      if (envelope.workspaceId !== workspaceId) continue;
      const takeover = await this.humanTakeover(envelope);
      // A finished workflow's result waits for "Devolver ao bot"; it is not lost.
      if (takeover === 'hold') continue;
      // Waiting for the owner to fix the bot's model: retried later, or at once when it changes.
      if (typeof envelope.metadata.heldUntil === 'string' && Date.parse(envelope.metadata.heldUntil) > Date.now()) continue;
      if (takeover !== 'obsolete' && await this.isRelevant(envelope)) live.push(envelope);
      else await this.cancel(envelope, 'obsolete');
    }
    if (!live.length) return null;

    const node = await workspaceRepository.getNode(nodeId);
    if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal') {
      for (const envelope of live) await this.fail(envelope, 'O agente de destino não existe mais.');
      return null;
    }
    // Notices never wake an offline agent; questions and work may restore it.
    const session = await this.liveSession(workspaceId, nodeId, live.some((envelope) => envelope.metadata.wake !== false));
    if (!session) return null;
    // The PTY's receipt checker owns release of an unconfirmed composer.
    // Another completed turn is not proof that its paste left the input.
    // A working agent whose CLI takes typed input mid-turn need not wait for
    // the turn to end: it reads the message at its next step, as from a person.
    const idle = ptySessionManager.canAcceptAutomaticMessage(session.id);
    if (!idle && !ptySessionManager.canAcceptAutomaticMessageDuringTurn(session.id)) return null;
    const context = await this.transcriptContext(workspaceId, nodeId, session);
    let duringTurn = !idle;
    if (context.provider && session.transport !== 'structured') {
      const boundary = await latestTurnBoundary(context.provider, context.cwd, context.agentSessionId, context.options);
      if (boundary.ready === false) {
        if (!ptySessionManager.canAcceptAutomaticMessageDuringTurn(session.id)) return null;
        duringTurn = true;
      }
      // An open question to the person has the input focus; typing would answer it.
      if (duringTurn && await interactiveRequestPending(context.provider, context.cwd, context.agentSessionId, context.options)) return null;
    }
    if (!(duringTurn ? ptySessionManager.canAcceptAutomaticMessageDuringTurn(session.id) : ptySessionManager.canAcceptAutomaticMessage(session.id))) return null;

    const batch: AgentMessageEnvelope[] = [];
    let chars = 0;
    for (const envelope of live) {
      // One external return address per structured prompt. A combined final
      // answer must never be copied into another external caller's receipt.
      if (batch.length && (savedExternalReply(batch[0].metadata) || savedExternalReply(envelope.metadata))) break;
      if (session.transport === 'structured' && batch.length) break;
      if (duringTurn && TURN_BOUNDARY_KINDS.has(envelope.kind)) continue;
      if (batch.length >= MAX_BATCH_ITEMS) break;
      if (batch.length && chars + envelope.content.length > MAX_BATCH_CHARS) break;
      if (!await taskExecutionService.admit(envelope, session.id)) continue;
      batch.push(envelope);
      chars += envelope.content.length;
    }
    if (!batch.length) return null;
    const titles = await this.titles(workspaceId);
    const ownerBatch = batch.every(envelope => envelope.kind === 'owner' && !['telegram', 'slack', 'whatsapp', 'simulator'].includes(String(envelope.metadata.via)));
    const learningContext = ownerBatch
      ? await agentLearningService.contextForDelivery(workspaceId, nodeId, batch.map(envelope => envelope.content).join('\n').slice(0, 4000))
      : '';
    const prompt = [this.compose(batch, titles, session.transport === 'structured'), learningContext].filter(Boolean).join('\n\n');
    const batchId = uuidv7();
    const since = Date.now();
    for (const [index, envelope] of batch.entries()) {
      await controlCenterService.recordInboxTransition(envelope.id, {
        state: 'sent',
        countAttempt: true,
        metadata: {
          ...envelope.metadata,
          batchId,
          batchSize: batch.length,
          batchSince: since,
          sessionId: session.id,
          ...(duringTurn ? { duringTurn: true } : {}),
          ...(index === 0 ? { batchPrompt: prompt } : {}),
        },
      });
    }
    return {
      workspaceId,
      nodeId,
      sessionId: session.id,
      prompt,
      since,
      messageIds: batch.map((envelope) => envelope.id),
      deadline: since + CONFIRMATION_WINDOW_MS,
      duringTurn,
      envelopes: batch,
      batchId,
      context,
    };
  }

  private async deliverBatch(batch: BatchTracking & { envelopes: AgentMessageEnvelope[]; batchId: string; context: TranscriptContext }, onSubmitted: () => void): Promise<void> {
    let submitted = false;
    let submissionWrites: Promise<unknown> = Promise.resolve();
    const lead = batch.envelopes[0];
    let originBindingId = typeof lead.metadata.bindingId === 'string' ? lead.metadata.bindingId : null;
    let originMessageId = typeof lead.metadata.channelMessageId === 'string' ? lead.metadata.channelMessageId : null;
    // A specialist's asynchronous reply must resume the authenticated original
    // chat, including envelopes persisted before this repair. Never accept the
    // return address alone as proof of owner authority.
    try {
      if (lead.kind === 'reply' && typeof lead.metadata.returnChannelMessageId === 'string') {
        const source = await channelRepository.find(batch.workspaceId, lead.metadata.returnChannelMessageId);
        if (source?.authorKind === 'external' && source.channel === `dm:${batch.nodeId}` && typeof source.meta.bindingId === 'string') {
          originBindingId = source.meta.bindingId; originMessageId = source.id;
        }
      }
      if (ptySessionManager.get(batch.sessionId)?.transport === 'structured') {
        // Identifiers only: lets the bot usage record name a workflow result turn.
        const { botUsageService } = await import('./BotUsageService.js');
        botUsageService.expect(batch.batchId, { workflowResult: batch.envelopes.some(envelope => envelope.metadata.botWorkflowResult === true), sourceId: originMessageId });
      }
      await agentTerminalDeliveryService.deliver({
        conversationKey: structuredConversation(batch.envelopes[0]),
        ...((originBindingId || ['telegram', 'slack', 'whatsapp', 'simulator'].includes(String(lead.metadata.via))) ? {
          publicOrigin: { type: 'external' as const,
            bindingId: originBindingId,
            channelMessageId: originMessageId },
        } : {}),
        messageId: batch.batchId,
        onAccepted: async () => {
          await submissionWrites;
          await this.markDelivered(batch.batchId, batch, 'provider');
          if (batch.envelopes.some(envelope => typeof envelope.metadata.heldFor === 'string')) {
            const { botStatusService } = await import('./BotStatusService.js');
            await botStatusService.answeredWaiting(batch.workspaceId, batch.nodeId).catch(() => undefined);
          }
        },
        onCompleted: text => this.keepStructuredResult(batch, text, batch.batchId),
        onFailed: async (error) => {
          const code = error instanceof Error ? error.message : undefined;
          // A chat customer must not read "the account hit a limit": the message
          // waits and is answered when the owner switches or the limit renews.
          if (originBindingId && ownerFixableBotFailure(code)) {
            for (const envelope of batch.envelopes) await this.hold(envelope, code!);
            return;
          }
          const { channelService } = await import('./ChannelService.js');
          for (const envelope of batch.envelopes) {
            const sourceId = typeof envelope.metadata.channelMessageId === 'string' ? envelope.metadata.channelMessageId : envelope.kind === 'reply' && typeof envelope.metadata.returnChannelMessageId === 'string' ? envelope.metadata.returnChannelMessageId : null;
            if (sourceId) await (await import('./BotWorkflowService.js')).botWorkflowService.failedTurn(batch.workspaceId, batch.nodeId, sourceId, batch.batchId);
            if (sourceId) await channelService.modelFailure(batch.workspaceId, sourceId, 'turn', error instanceof Error ? error.message : undefined);
          }
          const publicBinding = originBindingId;
          if (typeof publicBinding === 'string') {
            const { botSafetyService } = await import('./BotSafetyService.js');
            await botSafetyService.notice(batch.workspaceId, batch.nodeId, publicBinding, error);
          }
          await controlCenterService.recordActivity({ workspaceId: batch.workspaceId, nodeId: batch.nodeId,
            state: typeof publicBinding === 'string' ? 'idle' : 'error', action: 'system:structured_turn_failed', category: 'system', verb: 'failed',
            sourceType: 'structured_agent', sourceId: batch.batchId });
        },
        workspaceId: batch.workspaceId,
        nodeId: batch.nodeId,
        sessionId: batch.sessionId,
        message: batch.prompt,
        submitDelayMs: 120,
        queueTimeoutMs: 30_000,
        duringTurn: batch.duringTurn,
        onSubmitted: () => {
          submitted = true;
          const at = new Date().toISOString();
          onSubmitted();
          submissionWrites = Promise.all(batch.envelopes.map(envelope => typeof envelope.metadata.executionId === 'string'
            ? taskExecutionRepository.submitted(envelope.metadata.executionId, at) : Promise.resolve()));
          // Confirmation may take minutes; handle an early write failure immediately
          // while preserving its rejection for the awaited uncertain-delivery path.
          void submissionWrites.catch(() => undefined);
        },
        isStillRelevant: async () => {
          for (const envelope of batch.envelopes) {
            const takeover = await this.humanTakeover(envelope);
            if (takeover === 'hold') throw new Error('BOT_PUBLIC_HUMAN_TAKEOVER');
            if (takeover !== 'obsolete' && await this.isRelevant(envelope)) return true;
          }
          return false;
        },
      });
      await submissionWrites;
      const verified = ptySessionManager.get(batch.sessionId)?.transport === 'structured'
        || batch.context.provider && hasAgentAdapter(batch.context.provider) && getAgentAdapter(batch.context.provider).sessionStorage;
      await this.markDelivered(batch.batchId, batch, ptySessionManager.get(batch.sessionId)?.transport === 'structured' ? 'provider' : verified ? 'transcript' : 'unverified');
    } catch (error) {
      await submissionWrites.catch(() => undefined);
      const message = error instanceof Error ? error.message : String(error);
      if (message === 'BOT_PUBLIC_HUMAN_TAKEOVER') {
        // Takeover can start after a batch was prepared. Keep an unsent workflow
        // result for release; ordinary customer messages now belong to the human.
        for (const envelope of batch.envelopes) {
          const current = await controlCenterRepository.findEnvelope(envelope.id);
          if (current?.state === 'sent' && current.kind === 'owner' && current.metadata.botWorkflowResult === true) await this.requeue(current, message);
          else if (current?.state === 'sent') await this.cancel(current, 'human_takeover');
        }
        return;
      }
      if (ownerFixableBotFailure(message) && ((await workspaceRepository.getNode(batch.nodeId))?.payload as TerminalNodePayload | undefined)?.personalBot) {
        for (const envelope of batch.envelopes) await this.hold(envelope, message);
        return;
      }
      if (/^BOT_PUBLIC_[A-Z_]+$/.test(message)) {
        const { botSafetyService } = await import('./BotSafetyService.js');
        for (const envelope of batch.envelopes) {
          await this.fail(envelope, message);
          if (typeof envelope.metadata.bindingId === 'string') await botSafetyService.notice(batch.workspaceId, batch.nodeId, envelope.metadata.bindingId, error);
        }
        return;
      }
      if ((error as { code?: string }).code === 'PTY_DELIVERY_OBSOLETE') {
        for (const envelope of batch.envelopes) await this.cancel(envelope, 'obsolete');
        return;
      }
      if (submitted || UNCERTAIN_DELIVERY.test(message) || (error as { code?: string }).code === 'PTY_DELIVERY_UNCONFIRMED') {
        const provider = batch.context.provider;
        if (!provider || !hasAgentAdapter(provider) || !getAgentAdapter(provider).sessionStorage) {
          // Nothing can prove consumption later; typing it again risks a duplicate turn.
          await this.markDelivered(batch.batchId, batch, 'unverified');
          return;
        }
        // Submitted but not yet visible in the transcript: never type it again
        // while it may still be consumed. The sweep reconciles it.
        for (const envelope of batch.envelopes) {
          const current = await controlCenterRepository.findEnvelope(envelope.id);
          if (current) await controlCenterService.recordInboxTransition(envelope.id, { state: 'sent', metadata: { ...current.metadata, unconfirmed: true } });
        }
        this.confirmations.set(batch.batchId, batch);
        this.ensureTimer();
        return;
      }
      for (const envelope of batch.envelopes) {
        const current = await controlCenterRepository.findEnvelope(envelope.id);
        if (current) {
          if (typeof current.metadata.executionId === 'string') await taskExecutionRepository.releaseUnsubmitted(current.metadata.executionId);
          await this.requeue(current, message);
        }
      }
    }
  }

  private async markDelivered(batchId: string, batch: BatchTracking, confirmation: 'transcript' | 'provider' | 'unverified' = 'transcript'): Promise<void> {
    this.confirmations.delete(batchId);
    const envelopes: AgentMessageEnvelope[] = [];
    for (const messageId of batch.messageIds) {
      const current = await controlCenterRepository.findEnvelope(messageId);
      if (!current || current.state !== 'sent') continue;
      const delivered = await controlCenterService.recordInboxTransition(messageId, {
        state: 'delivered',
        metadata: { ...current.metadata, unconfirmed: confirmation === 'unverified', confirmation, via: confirmation === 'provider' ? 'structured' : 'terminal' },
      });
      if (delivered) {
        envelopes.push(delivered);
        if (typeof delivered.metadata.executionId === 'string') await taskExecutionRepository.accepted(delivered.metadata.executionId, confirmation !== 'unverified');
        await controlCenterService.recordActivity({
          workspaceId: delivered.workspaceId,
          nodeId: delivered.toNodeId,
          state: 'working',
          action: 'system:message_received',
          metadata: { ...delivered.metadata },
          category: 'message',
          verb: 'received',
          objectType: 'message',
          objectId: delivered.id,
          objectTitle: delivered.content.slice(0, 120),
          correlationId: asString(delivered.metadata.correlationId) ?? `message:${delivered.id}`,
          sourceType: 'bridge',
          sourceId: delivered.id,
        }).catch(() => undefined);
        await this.fireDelivered(delivered);
      }
    }
    // Only questions from agents expect an automatic answer. Replies,
    // handoffs and notices never do, which rules out reply ping-pong.
    if (confirmation !== 'provider' && envelopes.some((envelope) => envelope.kind === 'ask' && hasReplyRecipient(envelope))) {
      this.replyWatches.set(batchId, { ...batch, deadline: Date.now() + REPLY_WATCH_MS });
      this.ensureTimer();
    }
  }

  private async checkConfirmation(batchId: string, tracking: BatchTracking): Promise<void> {
    const session = ptySessionManager.get(tracking.sessionId);
    if (session?.transport === 'structured' && ptySessionManager.structuredReceipt(tracking.sessionId, batchId)) {
      await this.markDelivered(batchId, tracking, 'provider');
      return;
    }
    // Ctrl+C or replacement can remove the PTY after the provider saved the
    // prompt. Consult the saved conversation before deciding to send again.
    const context = await this.transcriptContext(tracking.workspaceId, tracking.nodeId, session);
    const found = context?.provider
      ? await findPromptInTranscript(context.provider, context.cwd, context.agentSessionId, tracking.prompt, tracking.since, context.options).catch(() => null)
      : null;
    if (found) {
      await this.markDelivered(batchId, tracking);
      return;
    }
    const alive = Boolean(session && !session.exited);
    if (alive && Date.now() < tracking.deadline) return;
    if (alive) {
      // Time passing is not a receipt. Retain the same pending delivery so a
      // late exact transcript match can still confirm it, without retyping.
      tracking.deadline = Date.now() + CONFIRMATION_WINDOW_MS;
      for (const messageId of tracking.messageIds) {
        const current = await controlCenterRepository.findEnvelope(messageId);
        if (current?.state === 'sent') await controlCenterService.recordInboxTransition(messageId, {
          state: 'sent', metadata: { ...current.metadata, batchSince: tracking.since, unconfirmed: true, confirmation: 'pending' },
        });
      }
      return;
    }
    // The terminal died before the provider recorded the prompt: the next
    // session never saw it, so it is safe to deliver again at its boundary.
    this.confirmations.delete(batchId);
    for (const messageId of tracking.messageIds) {
      const current = await controlCenterRepository.findEnvelope(messageId);
      if (current?.state === 'sent') await this.requeue(current, 'The terminal exited before the provider recorded the submitted prompt.');
    }
  }

  private async checkReply(batchId: string, tracking: BatchTracking): Promise<void> {
    if (Date.now() > tracking.deadline) {
      this.replyWatches.delete(batchId);
      return;
    }
    // After a restart the conversation continues in a new terminal (or none
    // yet): the answer is read from the same transcript either way.
    const tracked = ptySessionManager.get(tracking.sessionId);
    const node = tracked && !tracked.exited ? null : await workspaceRepository.getNode(tracking.nodeId);
    const currentId = (node?.payload as { sessionId?: string } | undefined)?.sessionId;
    const current = currentId ? ptySessionManager.get(currentId) : null;
    const session = tracked && !tracked.exited ? tracked : current && !current.exited ? current : null;
    if (session && !session.waiting) return;
    const context = await this.transcriptContext(tracking.workspaceId, tracking.nodeId, session);
    if (!context.provider || !context.agentSessionId) {
      if (!session) return;
      this.replyWatches.delete(batchId);
      return;
    }
    const complete = await latestTurnComplete(context.provider, context.cwd, context.agentSessionId, context.options).catch(() => null);
    if (complete === false) return;
    const match = await findReplyToPrompt(context.provider, context.cwd, context.agentSessionId, tracking.prompt, tracking.since, context.options).catch(() => null);
    if (!match?.complete || !match.text.trim()) return;
    this.replyWatches.delete(batchId);
    for (const messageId of tracking.messageIds) {
      const envelope = await controlCenterRepository.findEnvelope(messageId);
      if (!envelope || envelope.kind !== 'ask' || !hasReplyRecipient(envelope) || envelope.state === 'replied') continue;
      await this.routeReply(messageId, match.text, {
        source: 'transcript',
        metadata: tracking.messageIds.length > 1 ? { batchReply: true } : {},
      }).catch(() => undefined);
    }
  }

  private async requeue(envelope: AgentMessageEnvelope, error: string): Promise<void> {
    if (envelope.attempts >= MAX_ATTEMPTS) {
      await this.fail(envelope, error);
      return;
    }
    const metadata: Record<string, unknown> = { ...envelope.metadata, unconfirmed: false };
    delete metadata.batchPrompt;
    await controlCenterService.recordInboxTransition(envelope.id, { state: 'queued', error, metadata });
    this.recipients.set(envelope.toNodeId, envelope.workspaceId);
    this.ensureTimer();
  }

  private async fail(envelope: AgentMessageEnvelope, error: string): Promise<void> {
    await controlCenterService.recordInboxTransition(envelope.id, { state: 'failed', error, metadata: envelope.metadata });
    this.resolveWaiters(envelope.id, { state: 'failed', error, cancelled: false });
    if (typeof envelope.metadata.channelMessageId === 'string') {
      const node = await workspaceRepository.getNode(envelope.toNodeId);
      if ((node?.payload as TerminalNodePayload | undefined)?.personalBot) {
        const { channelService } = await import('./ChannelService.js');
        await channelService.modelFailure(envelope.workspaceId, envelope.metadata.channelMessageId, 'start', error);
      }
    }
  }

  private async cancel(envelope: AgentMessageEnvelope, reason: string): Promise<void> {
    if (reason === 'obsolete' && ['owner', 'bot_group'].includes(envelope.kind) && typeof envelope.metadata.channelMessageId === 'string') {
      const { channelRepository } = await import('../../infrastructure/repositories/ChannelRepository.js');
      const source = await channelRepository.find(envelope.workspaceId, envelope.metadata.channelMessageId);
      if (source?.hiddenAt && source.kind === 'text') reason = 'history_hidden';
    }
    const error = reason === 'obsolete'
      ? 'Agent message delivery was cancelled because its task is no longer active.'
      : 'Message withdrawn before delivery.';
    await controlCenterService.recordInboxTransition(envelope.id, {
      state: 'failed',
      error,
      metadata: { ...envelope.metadata, cancelled: true, cancelReason: reason },
    });
    this.resolveWaiters(envelope.id, { state: 'failed', error, cancelled: true });
  }

  private resolveWaiters(messageId: string, result: InboxReplyResult): void {
    const waiters = this.waiters.get(messageId);
    if (!waiters) return;
    for (const waiter of [...waiters]) waiter(result);
  }

  /** "Assumir conversa": withdraw this chat's queued customer messages now, not at the next drain. */
  async withdrawTakenOver(workspaceId: string, nodeId: string, bindingId: string): Promise<number> {
    let withdrawn = 0;
    for (const envelope of await controlCenterRepository.inboxEnvelopes(nodeId, ['queued'])) {
      if (envelope.workspaceId !== workspaceId || envelope.metadata.bindingId !== bindingId || await this.humanTakeover(envelope) !== 'obsolete') continue;
      await this.cancel(envelope, 'human_takeover');
      withdrawn++;
    }
    return withdrawn;
  }

  /**
   * The owner took this chat over: its queued customer messages never reach the
   * model (they stay visible in Orkestrai); a workflow result waits for release.
   */
  private async humanTakeover(envelope: AgentMessageEnvelope): Promise<'obsolete' | 'hold' | null> {
    if (envelope.kind !== 'owner' || typeof envelope.metadata.bindingId !== 'string') return null;
    const binding = await channelBindingRepository.find(envelope.workspaceId, envelope.metadata.bindingId);
    if (!binding?.humanTakeoverAt) return null;
    return envelope.metadata.botWorkflowResult === true ? 'hold' : 'obsolete';
  }

  private async isRelevant(envelope: AgentMessageEnvelope): Promise<boolean> {
    if (envelope.kind === 'ask' && envelope.fromNodeId === envelope.toNodeId && !envelope.metadata.botRoutineId && !envelope.metadata.botWorkflowRunId) {
      const node = await workspaceRepository.getNode(envelope.toNodeId);
      if ((node?.payload as { personalBot?: boolean } | undefined)?.personalBot) return false;
    }
    if (typeof envelope.metadata.botRoutineId === 'string' && typeof envelope.metadata.botRoutineRunId === 'string') {
      const { botRoutineService } = await import('./BotRoutineService.js');
      if (!await botRoutineService.relevant(envelope.workspaceId, envelope.toNodeId, envelope.metadata.botRoutineId, envelope.metadata.botRoutineRunId, envelope.metadata.botRoutineRevision)) return false;
    }
    if (typeof envelope.metadata.botWorkflowRunId === 'string') {
      const { botWorkflowRepository } = await import('../../infrastructure/repositories/BotWorkflowRepository.js');
      const run = await botWorkflowRepository.find(envelope.metadata.botWorkflowRunId);
      if (!run || run.workspaceId !== envelope.workspaceId || !['queued', 'running', 'waiting'].includes(run.state)) return false;
      if (run.intake) {
        try {
          if (!await (await import('./BotWorkflowService.js')).botWorkflowService.relevant(envelope.workspaceId, run.id)) return false;
        } catch (error) {
          // Revoked approved work is obsolete, not a transient read failure that should hold later owner messages.
          if (typeof envelope.metadata.botOwnerRequestId === 'string' && error instanceof Error
            && ['BOT_PUBLIC_GRANT_REVOKED', 'BOT_PUBLIC_HUMAN_TAKEOVER'].includes(error.message)) return false;
          throw error;
        }
      }
    }
    if (['owner', 'bot_group'].includes(envelope.kind) && typeof envelope.metadata.channelMessageId === 'string') {
      const { channelRepository } = await import('../../infrastructure/repositories/ChannelRepository.js');
      const source = await channelRepository.find(envelope.workspaceId, envelope.metadata.channelMessageId);
      // History cleanup withdraws new requests, never an already recorded
      // owner decision, task assignment or specialist's completed result.
      if (source?.hiddenAt && source.kind === 'text') return false;
    }
    // These records carry role/review authority. A failed state read defers the
    // delivery (the drain retries), rather than sending or discarding a stale grant.
    if (envelope.kind === 'leadership_change') {
      const { workspaceLeadershipService } = await import('./WorkspaceLeadershipService.js');
      return workspaceLeadershipService.envelopeRelevant(envelope);
    }
    if (['leadership_review', 'leadership_findings', 'leadership_criteria'].includes(envelope.kind)) {
      const { leadershipReviewService } = await import('./LeadershipReviewService.js');
      return leadershipReviewService.envelopeRelevant(envelope);
    }
    const check = this.relevance.get(envelope.kind);
    if (!check) return true;
    try {
      return await check(envelope);
    } catch {
      return true;
    }
  }

  private async fireDelivered(envelope: AgentMessageEnvelope): Promise<void> {
    const hook = this.deliveredHooks.get(envelope.kind);
    if (hook) await hook(envelope).catch(() => undefined);
  }

  private async liveSession(workspaceId: string, nodeId: string, allowRestore = true): Promise<PtySessionInfo | null> {
    const node = await workspaceRepository.getNode(nodeId);
    const sessionId = (node?.payload as { sessionId?: string } | undefined)?.sessionId;
    const session = sessionId ? ptySessionManager.get(sessionId) : null;
    if (session && !session.exited) return session;
    if (!this.restorer || !allowRestore) return null;
    const lastAttempt = this.restoreAttempts.get(nodeId) ?? 0;
    if (Date.now() - lastAttempt < RESTORE_RETRY_MS) return null;
    this.restoreAttempts.set(nodeId, Date.now());
    const restoredId = await this.restorer(workspaceId, nodeId).catch(() => null);
    const restored = restoredId ? ptySessionManager.get(restoredId) : null;
    return restored && !restored.exited ? restored : null;
  }

  /** Whether this session already received the automatic recovery of one card. */
  async recoveryDelivered(nodeId: string, taskId: string, sessionId: string): Promise<boolean> {
    const envelopes = await controlCenterRepository.inboxByDedupKey(nodeId, taskRecoveryKey(taskId, sessionId));
    return envelopes.some((envelope) => ['sent', 'delivered', 'replied'].includes(envelope.state));
  }

  /** Withdraws a queued recovery that a direct resume prompt already covered. */
  async withdrawRecovery(nodeId: string, taskId: string, sessionId: string): Promise<boolean> {
    return this.withLock(nodeId, async () => {
      const queued = (await controlCenterRepository.inboxByDedupKey(nodeId, taskRecoveryKey(taskId, sessionId)))
        .find((envelope) => envelope.state === 'queued');
      if (!queued) return false;
      await this.cancel(queued, 'superseded');
      return true;
    });
  }

  /**
   * True when this agent's conversation ends in a turn left open by a process
   * that no longer runs: the agent was mid-task when Orkestrai quit or crashed,
   * and its resumed CLI sits idle until someone tells it to continue.
   */
  async interruptedTurn(workspaceId: string, nodeId: string, sessionId: string): Promise<boolean> {
    const session = ptySessionManager.get(sessionId);
    if (!session || session.exited) return false;
    const context = await this.transcriptContext(workspaceId, nodeId, session);
    if (!context.provider) return false;
    const { processStartedAt: _live, ...lookup } = context.options;
    const [open, released] = await Promise.all([
      latestTurnComplete(context.provider, context.cwd, context.agentSessionId, lookup).catch(() => null),
      latestTurnComplete(context.provider, context.cwd, context.agentSessionId, context.options).catch(() => null),
    ]);
    return open === false && released === true;
  }

  /** Where an agent's conversation is recorded, without waking or restoring it. */
  async transcriptFor(workspaceId: string, nodeId: string): Promise<TranscriptContext> {
    return this.transcriptContext(workspaceId, nodeId, await this.liveSession(workspaceId, nodeId, false));
  }

  private async transcriptContext(workspaceId: string, nodeId: string, session: PtySessionInfo | null): Promise<TranscriptContext> {
    const node = await workspaceRepository.getNode(nodeId);
    const payload = (node?.payload ?? {}) as TerminalNodePayload;
    if (!session) {
      // No live terminal: the saved conversation of the node, in its own folder.
      const workspace = await workspaceRepository.getWorkspace(workspaceId);
      let cwd = workspace?.workingDir ?? '';
      if (node?.floorId) {
        const floor = await floorService.get(node.floorId).catch(() => null);
        if (floor?.path) cwd = floor.path;
      }
      let options: TranscriptLookupOptions = {};
      if (workspace && payload.provider) {
        const runtime = terminalExecutionRuntime(workspace, payload);
        const context = runtime.kind === 'wsl'
          ? await resolveWslTrackingContext({ runtime, hostCwd: cwd, workspaceRoot: workspace.workingDir }) : null;
        if (context) cwd = context.linuxWorkingDir;
        const env = payload.profileId ? await providerProfileService.resolveEnv(payload.profileId, payload.provider,
          { runtimeHome: context?.linuxHomePath }) : {};
        options = { homeDir: context?.homeHostPath, posixCwd: runtime.kind === 'wsl',
          ...agentStorageRoots({ ...(runtime.kind === 'native' ? process.env : {}), ...payload.env, ...env }, cwd,
            runtime.kind === 'wsl' ? path => wslHostPath(runtime.distribution, path) : null) };
      }
      return { provider: payload.provider ?? null, cwd, agentSessionId: payload.agentSessionId ?? null, options };
    }
    let cwd = session.transcriptCwd ?? null;
    if (!cwd) {
      const workspace = await workspaceRepository.getWorkspace(workspaceId);
      cwd = workspace?.workingDir ?? session.cwd;
      if (node?.floorId) {
        const floor = await floorService.get(node.floorId).catch(() => null);
        if (floor?.path) cwd = floor.path;
      }
    }
    return {
      provider: session.provider ?? payload.provider ?? null,
      cwd,
      agentSessionId: session.agentSessionId ?? agentSessionTracker.agentSessionIdForPty(session.id) ?? payload.agentSessionId ?? null,
      options: {
        ...ptySessionManager.transcriptStorageRoots(session.id),
        homeDir: session.transcriptHome ?? undefined,
        posixCwd: session.runtimeKey.startsWith('wsl:'),
        processStartedAt: Date.parse(session.createdAt) || undefined,
      },
    };
  }

  private async titles(workspaceId: string): Promise<Map<string, string>> {
    const nodes = await workspaceRepository.listBoardNodeSummaries(workspaceId, { includeArchived: true, terminalsOnly: true });
    return new Map(nodes.filter((node) => node.type === 'terminal').map((node) => [node.id, node.title ?? 'agente']));
  }

  private toItem(envelope: AgentMessageEnvelope, titles: Map<string, string>): InboxItem {
    return {
      messageId: envelope.id,
      kind: envelope.kind,
      fromNodeId: envelope.fromNodeId,
      fromTitle: envelope.fromNodeId ? titles.get(envelope.fromNodeId) ?? null : null,
      taskId: asString(envelope.metadata.taskId),
      replyTo: asString(envelope.metadata.replyTo),
      content: envelope.content,
      createdAt: envelope.createdAt,
    };
  }

  private itemPrompt(envelope: AgentMessageEnvelope, titles: Map<string, string>): string {
    const marker = `[orkestrai:message:${envelope.id}]`;
    if (envelope.kind !== 'ask') return `${marker} ${envelope.content}`;
    if (!envelope.fromNodeId) {
      const external = savedExternalReply(envelope.metadata);
      return external ? `${marker} Mensagem de external:${external.clientId.slice(0, 8)}: ${envelope.content}` : `${marker} ${envelope.content}`;
    }
    const from = titles.get(envelope.fromNodeId) ?? 'agente';
    const taskId = asString(envelope.metadata.taskId);
    return `${marker} Mensagem de ${from}${taskId ? ` (tarefa ${taskId})` : ''}: ${envelope.content}`;
  }

  private compose(batch: AgentMessageEnvelope[], titles: Map<string, string>, structured = false): string {
    if (structured) return `${this.itemPrompt(batch[0], titles)}\n\nFinal-answer delivery is automatic to this exact conversation. Do not post or reply the final answer again. Other native inbox messages are delivered as separate turns; do not poll inbox waiting for another chat.`;
    const asks = batch.filter((envelope) => envelope.kind === 'ask' && hasReplyRecipient(envelope));
    let footer = asks.length
      ? ` -- Para responder a uma pergunta: orkestrai reply ${asks.length === 1 ? asks[0].id : '<messageId>'} "<resposta>" (tool MCP reply). Sua resposta final neste turno também é encaminhada. Não peça reenvio.`
      : '';
    if (batch.some((envelope) => envelope.kind === 'reply')) {
      footer += ' -- Respostas informativas nao exigem outra confirmacao, salvo pedido explicito. Evite responder apenas recebido/ciente/ok; responda perguntas ou decisoes concretas e continue a tarefa.';
    }
    if (batch.length === 1) return `${this.itemPrompt(batch[0], titles)}${footer}`;
    const items = batch.map((envelope, index) => `[${index + 1}/${batch.length}] ${this.itemPrompt(envelope, titles)}`);
    const order = batch.some(envelope => envelope.kind === 'owner' && !['telegram', 'slack'].includes(String(envelope.metadata.via)))
      ? 'responda primeiro ao dono na Conversa e depois trate as demais, mais antigas primeiro'
      : 'trate todas, mais antigas primeiro';
    return `[orkestrai:inbox] ${batch.length} mensagens chegaram enquanto você trabalhava; ${order}. ${items.join(' ')}${footer}`;
  }
}

const globalRef = globalThis as unknown as { __orkestraiAgentInboxService?: AgentInboxService };
export const agentInboxService = (globalRef.__orkestraiAgentInboxService ??= new AgentInboxService());
