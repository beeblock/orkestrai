import { getAgentAdapter, hasAgentAdapter } from '../adapters/registry.js';
import { uuidv7 } from '@beeblock/svelar/support';
import type {
  AgentActivity,
  AgentActivityCategory,
  AgentActivitySeverity,
  AgentActivityState,
  AgentMessageDeliveryEvent,
  AgentMessageDeliveryState,
  AgentMessageThread,
  ControlCenterSnapshot,
} from '../../domain/types.js';
import { AgentBoardTask } from '../../domain/models/AgentBoardTask.js';
import { AgentFloor } from '../../domain/models/AgentFloor.js';
import { controlCenterRepository } from '../../infrastructure/repositories/ControlCenterRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { ptySessionManager } from '../../infrastructure/pty/PtySessionManager.ts';
import { attentionService } from './AttentionService.js';
import { latestTurnBoundary } from '../../infrastructure/transcript/AgentTranscript.js';

const OBSERVED_TURN_STORAGES = new Set(['orkestrai-jsonl', 'claude-project-jsonl', 'codex-rollout-jsonl', 'kimi-session-dir']);
const TURN_REFRESH_MS = 5_000;

const ACTIVITY_STATES: AgentActivityState[] = [
  'starting',
  'working',
  'waiting_input',
  'waiting_permission',
  'blocked',
  'idle',
  'done',
  'error',
  'disconnected',
];

type RecordActivityInput = {
  workspaceId: string;
  nodeId: string;
  state: AgentActivityState;
  action?: string | null;
  taskId?: string | null;
  metadata?: Record<string, unknown>;
  category?: AgentActivityCategory;
  verb?: string;
  objectType?: string | null;
  objectId?: string | null;
  objectTitle?: string | null;
  outcome?: string | null;
  severity?: AgentActivitySeverity;
  correlationId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  attentionRequired?: boolean;
};

type RecordDeliveryInput = {
  messageId?: string;
  workspaceId: string;
  fromNodeId?: string | null;
  toNodeId: string;
  state: AgentMessageDeliveryState;
  content: string;
  reply?: string | null;
  error?: string | null;
  metadata?: Record<string, unknown>;
};

type BlockedTaskRecovery = {
  workspaceId: string;
  nodeId: string;
  taskId: string;
  sessionId: string | null;
  previousState: AgentActivityState;
  previousAction: string | null;
};

function broadcast(payload: Record<string, unknown>): void {
  const send = (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast;
  send?.(payload);
}

function emptyCounts(): Record<AgentActivityState, number> {
  return Object.fromEntries(ACTIVITY_STATES.map((state) => [state, 0])) as Record<AgentActivityState, number>;
}

function projectMessages(
  events: AgentMessageDeliveryEvent[],
  titles: Map<string, string>,
  projection: 'compact' | 'full',
): AgentMessageThread[] {
  const threads = new Map<string, AgentMessageThread>();
  for (const event of events) {
    // State-history dots do not need hundreds of repeated prompts and batch
    // metadata. Keep the full current message/reply/error once on the thread.
    const projectedEvent = projection === 'compact'
      ? { ...event, content: '', reply: null, error: null,
        metadata: typeof event.metadata.kind === 'string' ? { kind: event.metadata.kind.slice(0, 80) } : {} }
      : event;
    const existing = threads.get(event.messageId);
    if (!existing) {
      threads.set(event.messageId, {
        messageId: event.messageId,
        workspaceId: event.workspaceId,
        fromNodeId: event.fromNodeId,
        fromTitle: event.fromNodeId ? titles.get(event.fromNodeId) ?? null : null,
        toNodeId: event.toNodeId,
        toTitle: titles.get(event.toNodeId) ?? event.toNodeId.slice(0, 8),
        state: event.state,
        content: event.content,
        reply: event.reply,
        error: event.error,
        createdAt: event.createdAt,
        updatedAt: event.createdAt,
        events: [projectedEvent],
        ...(projection === 'compact' ? { eventDetailsOmitted: true } : {}),
      });
      continue;
    }
    existing.state = event.state;
    existing.reply = event.reply ?? existing.reply;
    existing.error = event.error ?? existing.error;
    existing.updatedAt = event.createdAt;
    existing.events.push(projectedEvent);
  }
  return [...threads.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 100);
}

export class ControlCenterService {
  private latest = new Map<string, AgentActivity>();
  private writes = new Map<string, Promise<AgentActivity | null>>();
  private turnReads = new Map<string, { at: number; identity: string; pending: boolean; value: Promise<'idle' | 'working' | null> }>();
  private activeTurnReads = 0;
  private activityQueue = new Set<string>();
  private activityChecks = new Set<string>();

  queueTerminalActivity(sessionId: string): void {
    if (!this.activityChecks.has(sessionId)) this.activityQueue.add(sessionId);
    while (this.activityQueue.size > 128) this.activityQueue.delete(this.activityQueue.values().next().value!);
    this.drainActivityQueue();
  }

  private drainActivityQueue(): void {
    while (this.activityChecks.size < 4 && this.activityQueue.size) {
      const sessionId = this.activityQueue.values().next().value!;
      this.activityQueue.delete(sessionId);
      this.activityChecks.add(sessionId);
      void this.reconcileTerminalActivity(sessionId).catch(() => undefined).finally(() => {
        this.activityChecks.delete(sessionId);
        this.drainActivityQueue();
      });
    }
  }

  /** Background reconciliation also sees completions that produce no terminal redraw.
   * Never put transcript I/O in the status HTTP request or change composer readiness. */
  async reconcileTerminalActivity(sessionId: string): Promise<void> {
    const session = ptySessionManager.get(sessionId);
    if (!session || session.exited || !session.waiting || !session.workspaceId || !session.nodeId
      || !session.provider || !session.agentSessionId || !hasAgentAdapter(session.provider)
      || !OBSERVED_TURN_STORAGES.has(getAgentAdapter(session.provider).sessionStorage ?? '')) return;
    const current = await this.currentState(session.workspaceId, session.nodeId);
    if (!['working', 'idle', 'starting', 'done'].includes(current)) return;
    await this.recordLifecycleActivity({ workspaceId: session.workspaceId, nodeId: session.nodeId,
      state: 'idle', metadata: { sessionId, transcriptPoll: true } });
  }

  private async quietTurnState(input: RecordActivityInput): Promise<'idle' | 'working' | null> {
    const sessionId = input.metadata?.sessionId;
    if (typeof sessionId !== 'string') return 'idle';
    const session = ptySessionManager.get(sessionId);
    if (!session || session.exited || session.workspaceId !== input.workspaceId || session.nodeId !== input.nodeId) return null;
    if (!session.waiting) return null;
    // A native turn reports its own completion. A saved terminal transcript
    // can be older, incomplete or absent and must not override that receipt.
    if (session.transport === 'structured') return 'idle';
    if (!session.provider || !session.agentSessionId || !hasAgentAdapter(session.provider)
      || !OBSERVED_TURN_STORAGES.has(getAgentAdapter(session.provider).sessionStorage ?? '')) return 'idle';
    const roots = ptySessionManager.transcriptStorageRoots(session.id);
    const identity = JSON.stringify([session.createdAt, session.agentSessionId, session.provider,
      session.transcriptCwd ?? session.cwd, session.transcriptHome, session.runtimeKey, roots]);
    const cached = this.turnReads.get(sessionId);
    let value: Promise<'idle' | 'working' | null>;
    if (cached?.identity === identity && (cached.pending || Date.now() - cached.at < TURN_REFRESH_MS)) value = cached.value;
    else {
      // UNC storage may be slow or unavailable. Bound real outstanding I/O,
      // including timed-out callers, instead of spawning a read per status poll.
      if (this.activeTurnReads >= 4) return null;
      this.activeTurnReads++;
      const entry = { at: Date.now(), identity, pending: true, value: null as unknown as Promise<'idle' | 'working' | null> };
      value = latestTurnBoundary(session.provider, session.transcriptCwd ?? session.cwd, session.agentSessionId, {
        ...roots, homeDir: session.transcriptHome ?? undefined, posixCwd: session.runtimeKey.startsWith('wsl:'),
        processStartedAt: Date.parse(session.createdAt),
      }).then(boundary => boundary.ready === null ? null : boundary.ready ? 'idle' as const : 'working' as const)
        .catch(() => null).finally(() => { this.activeTurnReads--; entry.pending = false; });
      entry.value = value;
      this.turnReads.delete(sessionId);
      this.turnReads.set(sessionId, entry);
      while (this.turnReads.size > 128) this.turnReads.delete(this.turnReads.keys().next().value!);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const state = await Promise.race([value, new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 1_500);
      timer.unref?.();
    })]).finally(() => { if (timer) clearTimeout(timer); });
    const live = ptySessionManager.get(sessionId);
    const node = await workspaceRepository.getNode(input.nodeId);
    if (!live || live.exited || !live.waiting || live.createdAt !== session.createdAt
      || live.agentSessionId !== session.agentSessionId || live.lastActivityAt !== session.lastActivityAt
      || node?.workspaceId !== input.workspaceId || (node.payload as { sessionId?: string }).sessionId !== sessionId) return null;
    return state;
  }

  /**
   * PTY lifecycle events do not know which Kanban card owns the terminal.
   * Enrich them here so a resumed session supersedes stale task-scoped
   * blocked/error events in Workbench and resolves obsolete attention items.
   */
  async recordLifecycleActivity(input: RecordActivityInput): Promise<AgentActivity | null> {
    input = { ...input, metadata: { ...input.metadata, lifecycle: true } };
    if (input.state === 'idle') {
      const state = await this.quietTurnState(input);
      // Missing/partial evidence preserves the last observed state; silence
      // alone must never announce that an exact provider turn is finished.
      if (state === null) return null;
      input = { ...input, state };
      // The periodic observer must not re-query every card or erase a useful
      // semantic action just because an unchanged turn was checked again.
      if (input.metadata?.transcriptPoll) {
        const current = await this.currentState(input.workspaceId, input.nodeId);
        if (state === current || state === 'idle' && current === 'done') return null;
      }
    }
    if (input.taskId) return this.recordActivity(input);
    const { taskExecutionRepository } = await import('../../infrastructure/repositories/TaskExecutionRepository.js');
    const execution = await taskExecutionRepository.activeForNode(input.workspaceId, input.nodeId);
    const candidates = await AgentBoardTask.query()
      .where('workspace_id', input.workspaceId)
      .where('assignee_node_id', input.nodeId)
      .orderBy('updated_at', 'desc')
      .get();
    const task = candidates.find(candidate => candidate.getAttribute('id') === execution?.taskId) ?? candidates.find((candidate) => {
      const status = String(candidate.getAttribute('status'));
      return !candidate.getAttribute('archived_at') && status !== 'todo' && status !== 'done';
    });
    if (!task) return this.recordActivity(input);
    const taskId = String(task.getAttribute('id'));
    const previous = await controlCenterRepository.latestSemanticTaskActivity(input.nodeId, taskId);
    const event = await this.recordActivity({
      ...input,
      taskId,
      metadata: {
        ...input.metadata,
        taskTitle: String(task.getAttribute('title')),
        lifecycle: true,
      },
    });
    if (
      event
      && input.state === 'starting'
      && previous?.taskId === taskId
      // `working` covers an agent cut off mid-task by a quit or crash; the
      // recovery checks its transcript before nudging it.
      && ['blocked', 'waiting_permission', 'error', 'working'].includes(previous.state)
    ) {
      const sessionId = typeof input.metadata?.sessionId === 'string' ? input.metadata.sessionId : null;
      const lifecycle = globalThis as unknown as {
        __orkestraiRecoverBlockedTask?: (recovery: BlockedTaskRecovery) => void;
        __orkestraiPendingTaskRecoveries?: BlockedTaskRecovery[];
      };
      const recovery: BlockedTaskRecovery = {
        workspaceId: input.workspaceId,
        nodeId: input.nodeId,
        taskId,
        sessionId,
        previousState: previous.state,
        previousAction: previous.action,
      };
      if (lifecycle.__orkestraiRecoverBlockedTask) {
        lifecycle.__orkestraiRecoverBlockedTask(recovery);
      } else {
        const pending = lifecycle.__orkestraiPendingTaskRecoveries ?? [];
        if (!pending.some((item) => item.taskId === taskId && item.sessionId === sessionId)) pending.push(recovery);
        lifecycle.__orkestraiPendingTaskRecoveries = pending.slice(-100);
      }
    }
    return event;
  }

  /**
   * The agent's state once its pending writes have landed, for events that
   * leave it as it is: read straight from the table, a reply recorded right
   * after a `working` write could copy the older `idle` over it.
   */
  async currentState(workspaceId: string, nodeId: string): Promise<AgentActivity['state']> {
    const key = `${workspaceId}:${nodeId}`;
    await this.writes.get(key)?.catch(() => null);
    return (this.latest.get(key) ?? await controlCenterRepository.latestActivity(nodeId))?.state ?? 'idle';
  }

  async recordActivity(input: RecordActivityInput): Promise<AgentActivity | null> {
    const key = `${input.workspaceId}:${input.nodeId}`;
    const previousWrite = this.writes.get(key) ?? Promise.resolve(null);
    const write = previousWrite.then(async () => {
      const previous = this.latest.get(key) ?? await controlCenterRepository.latestActivity(input.nodeId);
      if (input.metadata?.lifecycle && ['idle', 'working'].includes(input.state)
        && previous && !previous.metadata?.lifecycle
        && ['blocked', 'waiting_permission', 'waiting_input', 'error'].includes(previous.state)) return null;
      const action = input.action?.trim() || null;
      const taskId = input.taskId ?? null;
      if (
        previous?.state === input.state
        && previous.action === action
        && previous.taskId === taskId
        && previous.category === (input.category ?? previous.category)
        && previous.verb === (input.verb ?? previous.verb)
        && previous.outcome === (input.outcome ?? previous.outcome)
        && previous.severity === (input.severity ?? previous.severity)
        && previous.attentionRequired === (input.attentionRequired ?? previous.attentionRequired)
      ) return null;
      const node = await workspaceRepository.getNode(input.nodeId);
      if (!node || node.workspaceId !== input.workspaceId) return null;
      let event: AgentActivity;
      try {
        event = await controlCenterRepository.appendActivity({ ...input, action, taskId });
      } catch (error) {
        if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_FOREIGNKEY') return null;
        throw error;
      }
      this.latest.set(key, event);
      void import('./TaskExecutionService.js').then(({ taskExecutionService }) => taskExecutionService.activity(event)).catch(() => undefined);
      if (input.metadata?.lifecycle && input.state === 'idle') void import('./TaskExecutionService.js')
        .then(({ taskExecutionService }) => taskExecutionService.observeStop(input.workspaceId, input.nodeId)).catch(() => undefined);
      if (input.metadata?.lifecycle && input.state === 'idle' && typeof input.metadata.sessionId === 'string') {
        const session = ptySessionManager.get(input.metadata.sessionId);
        if (session && !session.exited && session.provider && hasAgentAdapter(session.provider)
          && session.nodeId === input.nodeId && session.workspaceId === input.workspaceId) void import('./RoleService.js')
          .then(({roleService}) => roleService.applyToTerminal(input.workspaceId,input.nodeId,'resume')).catch(() => undefined);
      }
      try {
        await attentionService.syncActivity(event);
      } finally {
        // The state is recorded: the screens hear of it even if its Needs you item failed.
        broadcast({ type: 'controlCenterChanged', workspaceId: input.workspaceId, nodeId: input.nodeId, event });
      }
      return event;
    }).finally(() => {
      if (this.writes.get(key) === write) this.writes.delete(key);
    });
    this.writes.set(key, write);
    return write;
  }

  async recordDelivery(input: RecordDeliveryInput): Promise<AgentMessageDeliveryEvent> {
    const event = await controlCenterRepository.appendDelivery({
      ...input,
      messageId: input.messageId ?? uuidv7(),
    });
    this.announceDelivery(event);
    if (event.state === 'failed' && event.metadata.cancelled !== true) await this.recordMessageFailure(event);
    return event;
  }

  /** Tells the screens about a delivery event, such as one written in a transaction that has now committed. */
  announceDelivery(event: AgentMessageDeliveryEvent): void {
    broadcast({
      type: 'messageDelivery',
      workspaceId: event.workspaceId,
      messageId: event.messageId,
      state: event.state,
      event,
    });
  }

  /**
   * Audited inbox state change. Unlike recordDelivery, a message may return to
   * the queue after an attempt that never reached the provider.
   */
  async recordInboxTransition(messageId: string, input: {
    state: AgentMessageDeliveryState;
    error?: string | null;
    reply?: string | null;
    metadata?: Record<string, unknown>;
    countAttempt?: boolean;
    fromStates?: AgentMessageDeliveryState[];
  }) {
    const result = await controlCenterRepository.transitionEnvelope(messageId, input);
    if (!result) return null;
    broadcast({
      type: 'messageDelivery',
      workspaceId: result.envelope.workspaceId,
      messageId,
      state: result.event.state,
      event: result.event,
    });
    if (result.event.state === 'failed' && result.event.metadata.cancelled !== true) await this.recordMessageFailure(result.event);
    return result.envelope;
  }

  /**
   * A transport failure belongs to the conversation, not to the recipient's
   * work: marking the recipient as error hid its real progress and suspended
   * leader supervision. Keep the sender's state and only annotate the failure.
   */
  private async recordMessageFailure(event: AgentMessageDeliveryEvent): Promise<void> {
    const correlationId = typeof event.metadata.correlationId === 'string' ? event.metadata.correlationId : `message:${event.messageId}`;
    // The owner still sees the undelivered message, linked to its recipient.
    await attentionService.raise({
      workspaceId: event.workspaceId,
      nodeId: event.toNodeId,
      taskId: typeof event.metadata.taskId === 'string' ? event.metadata.taskId : null,
      category: 'message',
      severity: 'warning',
      title: event.content.slice(0, 120),
      body: event.error,
      sourceType: 'bridge',
      sourceId: event.messageId,
      correlationId: `message-failure:${event.messageId}`,
    }).catch(() => undefined);
    if (!event.fromNodeId) return;
    const current = this.latest.get(`${event.workspaceId}:${event.fromNodeId}`)
      ?? await controlCenterRepository.latestActivity(event.fromNodeId);
    await this.recordActivity({
      workspaceId: event.workspaceId,
      nodeId: event.fromNodeId,
      state: current?.state ?? 'idle',
      action: 'system:message_failed',
      taskId: current?.taskId ?? null,
      category: 'message',
      verb: 'failed',
      objectType: 'message',
      objectId: event.messageId,
      objectTitle: event.content.slice(0, 120),
      outcome: event.error,
      severity: 'warning',
      correlationId,
      sourceType: 'bridge',
      sourceId: event.messageId,
      metadata: { ...event.metadata, lifecycle: current?.metadata?.lifecycle === true },
    });
  }

  async settleWorkspace(workspaceId: string): Promise<void> {
    const prefix = `${workspaceId}:`;
    while (true) {
      const pending = [...this.writes.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([, write]) => write);
      if (pending.length === 0) break;
      await Promise.allSettled(pending);
    }
    for (const key of this.latest.keys()) {
      if (key.startsWith(prefix)) this.latest.delete(key);
    }
  }

  async snapshot(workspaceId: string, includeCommunications = true, projection: 'compact' | 'full' = 'full'): Promise<ControlCenterSnapshot> {
    const [nodes, activeFloors, activityEvents, deliveryEvents, taskModels] = await Promise.all([
      workspaceRepository.listTerminalNodes(workspaceId),
      AgentFloor.query().where('workspace_id', workspaceId).where('status', 'active').get(),
      controlCenterRepository.listActivity(workspaceId),
      includeCommunications ? (projection === 'compact'
        ? controlCenterRepository.listDeliveries(workspaceId, 1_200, 'compact')
        : controlCenterRepository.listDeliveries(workspaceId)) : Promise.resolve([]),
      AgentBoardTask.query().where('workspace_id', workspaceId).get(),
    ]);
    const terminalNodes = nodes.filter((node) => node.type === 'terminal');
    const floorNames = new Map(activeFloors.map((floor) => [
      String(floor.getAttribute('id')),
      String(floor.getAttribute('name')),
    ]));
    const titles = new Map(terminalNodes.map((node) => [node.id, node.title ?? 'Terminal']));
    const latestByNode = new Map<string, AgentActivity>();
    for (const event of activityEvents) latestByNode.set(event.nodeId, event);

    const tasks = taskModels
      .filter((task) => !task.getAttribute('archived_at') && task.getAttribute('status') !== 'done')
      .map((task) => ({
        id: String(task.getAttribute('id')),
        title: String(task.getAttribute('title')),
        status: String(task.getAttribute('status')),
        assigneeNodeId: task.getAttribute('assignee_node_id') as string | null,
        updatedAt: String(task.getAttribute('updated_at')),
      }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const counts = emptyCounts();
    const agents = terminalNodes.map((node) => {
      const payload = node.payload as {
        provider?: string;
        profileId?: string | null;
        role?: string | null;
        sessionId?: string;
        agentRuntimeMode?: 'interactive' | 'on_demand' | 'persistent';
      };
      const session = payload.sessionId ? ptySessionManager.get(payload.sessionId) : null;
      const alive = Boolean(session && !session.exited);
      const latest = latestByNode.get(node.id);
      const recorded: AgentActivityState = alive
        ? latest?.state ?? (session?.waiting ? 'idle' : 'working')
        : 'disconnected';
      // A plain shell printing server logs is a running tool, not a teammate at work.
      const isAgent = Boolean(payload.provider ?? session?.provider);
      const state: AgentActivityState = !isAgent && (recorded === 'working' || recorded === 'starting') ? 'idle' : recorded;
      counts[state] += 1;
      const task = tasks.find((candidate) => candidate.assigneeNodeId === node.id) ?? null;
      return {
        nodeId: node.id,
        title: node.title ?? 'Terminal',
        provider: payload.provider ?? session?.provider ?? null,
        profileId: typeof payload.profileId === 'string' ? payload.profileId : null,
        role: payload.role ?? null,
        floorId: node.floorId,
        floorName: node.floorId ? floorNames.get(node.floorId) ?? null : null,
        state,
        stateSince: latest?.createdAt ?? node.updatedAt,
        lastAction: latest?.action ?? null,
        lastActionData: latest?.metadata ?? {},
        currentTask: task ? { id: task.id, title: task.title, status: task.status } : null,
        sessionAlive: alive,
        runtimeMode: payload.agentRuntimeMode ?? 'interactive',
      };
    });

    return {
      workspaceId,
      counts,
      agents,
      activity: [...activityEvents].reverse().slice(0, 300),
      communications: projectMessages(deliveryEvents, titles, projection),
      communicationsProjection: includeCommunications ? projection : 'none',
      generatedAt: new Date().toISOString(),
    };
  }

  async summaries(): Promise<Record<string, ControlCenterSnapshot>> {
    const workspaces = await workspaceRepository.listWorkspaces();
    const entries = await Promise.all(workspaces.map(async (workspace) => [workspace.id, await this.snapshot(workspace.id, false)] as const));
    return Object.fromEntries(entries);
  }
}

export const controlCenterService = new ControlCenterService();

const lifecycle = globalThis as unknown as {
  __orkestraiRecordActivity?: (input: RecordActivityInput) => void;
};
lifecycle.__orkestraiRecordActivity = (input) => {
  void controlCenterService.recordLifecycleActivity(input).catch((error) => {
    console.error('[orkestrai:activity] Falha ao registrar estado do agente:', error);
  });
};
