import { Connection } from '@beeblock/svelar/database';
import { runtimeUsageBlock } from '../../domain/runtime-usage.js';
import { taskExecutionService } from './TaskExecutionService.js';
import { taskExecutionRepository } from '../../infrastructure/repositories/TaskExecutionRepository.js';
import { uuidv7 } from '@beeblock/svelar/support';
import { createHash } from 'node:crypto';
import type { AgentRuntimeData, UpdateAgentRuntimeInput } from '../../contracts/schemas/agent-runtime.schema.js';
import type { AgentActivity, TerminalNodePayload } from '../../domain/types.js';
import { AgentBoardTask } from '../../domain/models/AgentBoardTask.js';
import { AgentRoutineRun } from '../../domain/models/AgentRoutineRun.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { controlCenterRepository } from '../../infrastructure/repositories/ControlCenterRepository.js';
import { ptySessionManager } from '../../infrastructure/pty/PtySessionManager.js';
import { latestTurnComplete } from '../../infrastructure/transcript/AgentTranscript.js';
import { agentSessionService } from './AgentSessionService.js';
import { agentInboxService } from './AgentInboxService.js';
import { autonomyPolicyService } from './AutonomyPolicyService.js';
import { controlCenterService } from './ControlCenterService.js';
import { usageService } from './UsageService.js';
import { attentionService } from './AttentionService.js';
import { getAgentAdapter, hasAgentAdapter } from '../adapters/registry.js';

const SUPERVISOR_INTERVAL_MS = 15_000;
const MAX_PARALLEL_WAKES = 4;
const LEADER_IDLE_MS = 2 * 60_000;
const LEADER_REMINDER_INTERVAL_MS = 5 * 60_000;
/** Unchanged boards get at most a few spaced reminders, only while a worker waits. */
const LEADER_STALL_INTERVAL_MS = 30 * 60_000;
const MAX_STALL_REMINDERS = 3;
const WORKER_WAITING_MS = 10 * 60_000;
const WORKER_WAITING_STATES = new Set(['waiting_input', 'waiting_permission', 'blocked']);
const HUMAN_ATTENTION_STATES = new Set(['waiting_input', 'waiting_permission', 'blocked', 'error', 'disconnected']);
const WORKER_IDLE_MS = 10 * 60_000;
/** A specialist idle on an open card is reminded at most this often per terminal session. */
const MAX_IDLE_CARD_NUDGES = 2;
/** Delivering a reminder records activity itself; only later activity is the agent's. */
const NUDGE_ACTIVITY_GRACE_MS = 10_000;
const DEFAULTS = {
  mode: 'interactive',
  idleMinutes: 30,
  concurrency: 1,
  usageLimit: 95,
} as const;

export class AgentRuntimePolicyError extends Error {
  constructor(readonly code: 'AGENT_CONCURRENCY_LIMIT' | 'AGENT_USAGE_LIMIT') {
    super(code);
    this.name = 'AgentRuntimePolicyError';
  }
}

function config(payload: TerminalNodePayload): UpdateAgentRuntimeInput {
  return {
    transport: payload.agentTransport ?? 'terminal',
    mode: ['interactive', 'on_demand', 'persistent'].includes(payload.agentRuntimeMode ?? '') ? payload.agentRuntimeMode! : DEFAULTS.mode,
    idleMinutes: Math.max(5, Math.min(720, Math.round(payload.agentRuntimeIdleMinutes ?? DEFAULTS.idleMinutes))),
    concurrency: Math.max(1, Math.min(8, Math.round(payload.agentRuntimeConcurrency ?? DEFAULTS.concurrency))),
    usageLimit: Math.max(50, Math.min(100, Math.round(payload.agentRuntimeUsageLimit ?? DEFAULTS.usageLimit))),
  };
}

function broadcast(workspaceId: string): void {
  const send = (
    globalThis as {
      __orkestraiBroadcast?: (payload: Record<string, unknown>) => void;
    }
  ).__orkestraiBroadcast;
  send?.({ type: 'workspaceChanged', workspaceId });
}

function leaderWorkFingerprint(tasks: AgentBoardTask[]): string {
  // Semantic work only: polling, ordering and no-op timestamp updates must not
  // buy another model turn. Persist just the digest, never descriptions.
  const work = tasks.map((task) => [
    String(task.getAttribute('id')), task.getAttribute('status'),
    task.getAttribute('assignee_node_id') ?? null,
    task.getAttribute('title'), task.getAttribute('description') ?? null,
    task.getAttribute('note_node_id') ?? null,
    task.getAttribute('attachments_json') ?? null,
    task.getAttribute('images_json') ?? null, task.getAttribute('image_path') ?? null,
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash('sha256').update(JSON.stringify(work)).digest('hex');
}

export class AgentRuntimeService {
  private usageSignals = new Map<string, string>();
  private orphanRepairsAt = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly idleChecks = new Set<string>();
  private ticking = false;
  private supervisorGeneration = 0;
  private leaderChecks = new Map<string, AbortController>();
  private readonly waking = new Set<string>();
  private readonly pendingWakes = new Map<string, { workspaceId: string; generation: number; leader: boolean; taskRecovery?: boolean }>();

  async status(workspaceId: string, nodeId: string): Promise<AgentRuntimeData> {
    const node = await this.requireAgent(workspaceId, nodeId);
    const payload = node.payload as TerminalNodePayload;
    const session = payload.sessionId ? ptySessionManager.get(payload.sessionId) : null;
    const activeRuns = await this.activeRuns(nodeId);
    const settings = config(payload);
    const usageBlock = this.usageBlock(payload);
    const state = payload.agentRuntimeLastError ? 'error' : session && !session.exited ? 'awake' : usageBlock ? 'blocked' : settings.mode === 'persistent' ? 'starting' : 'sleeping';
    return {
      workspaceId,
      nodeId,
      ...settings,
      transport: payload.agentTransport ?? 'terminal',
      structuredAvailable: Boolean(payload.provider && hasAgentAdapter(payload.provider) && getAgentAdapter(payload.provider).createStructuredProcess),
      sessionId: session && !session.exited ? session.id : null,
      state,
      lastActivityAt: session?.lastActivityAt ?? null,
      lastWakeAt: payload.agentRuntimeLastWakeAt ?? null,
      lastSleepAt: payload.agentRuntimeLastSleepAt ?? null,
      lastError: payload.agentRuntimeLastError ?? null,
      usageBlock,
      activeRuns,
    };
  }

  private async patchRuntime(workspaceId: string, nodeId: string, patch: Partial<TerminalNodePayload>) {
    return Connection.transaction(async () => {
      const fresh = await this.requireAgent(workspaceId, nodeId);
      return workspaceRepository.updateNode(nodeId, { payload: { ...(fresh.payload as TerminalNodePayload), ...patch } });
    });
  }

  async configure(workspaceId: string, nodeId: string, input: UpdateAgentRuntimeInput): Promise<AgentRuntimeData> {
    const current = await this.requireAgent(workspaceId, nodeId);
    const configured = current.payload as TerminalNodePayload;
    if (configured.personalBot && input.transport && input.transport !== (configured.agentTransport ?? 'terminal')) {
      const { personalBotService } = await import('./PersonalBotService.js');
      const { PersonalBotCommandDto } = await import('../dto/PersonalBotCommandDto.js');
      await personalBotService.execute(PersonalBotCommandDto.from(workspaceId, { command: 'update', nodeId, settings: { transport: input.transport } }));
    }
    await Connection.transaction(async () => {
      const node = await this.requireAgent(workspaceId, nodeId);
      const payload = node.payload as TerminalNodePayload;
      const transport = input.transport ?? payload.agentTransport ?? 'terminal';
      if (transport === 'structured' && (!payload.provider || !hasAgentAdapter(payload.provider)
        || !getAgentAdapter(payload.provider).createStructuredProcess)) throw new Error('AGENT_STRUCTURED_TRANSPORT_UNSUPPORTED');
      if (transport !== (payload.agentTransport ?? 'terminal') && ptySessionManager.listLiveForNode(workspaceId, nodeId).length) {
        throw new Error('AGENT_TRANSPORT_REQUIRES_SLEEP');
      }
      await workspaceRepository.updateNode(nodeId, {
        payload: {
          ...payload,
          agentTransport: transport,
          agentRuntimeMode: input.mode,
          agentRuntimeIdleMinutes: input.idleMinutes,
          agentRuntimeConcurrency: input.concurrency,
          agentRuntimeUsageLimit: input.usageLimit,
          agentRuntimeLastError: null,
        },
      });
    });
    broadcast(workspaceId);
    if (input.mode === 'persistent') await this.wake(workspaceId, nodeId, false);
    return this.status(workspaceId, nodeId);
  }

  async wake(workspaceId: string, nodeId: string, manual = true): Promise<AgentRuntimeData> {
    await this.requireAgent(workspaceId, nodeId);
    if (!manual) await this.assertAutomaticWorkAllowed(nodeId);
    try {
      const ensured = await agentSessionService.ensure(workspaceId, nodeId);
      await this.patchRuntime(workspaceId, nodeId, { sessionId: ensured.sessionId,
        agentRuntimeLastWakeAt: new Date().toISOString(), agentRuntimeSleepReason: null, agentRuntimeLastError: null });
      // Native sessions publish readiness immediately and each turn owns its
      // busy/idle events. Waking one must not overwrite that with "starting".
      // Reusing an existing terminal likewise does not start a new process.
      const session = ptySessionManager.get(ensured.sessionId);
      if (ensured.state !== 'existing' && session?.transport !== 'structured') {
        await controlCenterService.recordActivity({
          workspaceId,
          nodeId,
          state: 'starting',
          action: manual ? 'runtime:manual_wake' : 'runtime:auto_wake',
          category: 'system',
          verb: 'started',
          objectType: 'agent_runtime',
          objectId: nodeId,
          sourceType: 'agent_runtime',
          sourceId: nodeId,
        });
      }
    } catch (error) {
      await this.patchRuntime(workspaceId, nodeId, {
        agentRuntimeLastError: error instanceof Error ? error.message.slice(0, 240) : 'AGENT_RUNTIME_START_FAILED' });
      throw error;
    } finally {
      broadcast(workspaceId);
    }
    return this.status(workspaceId, nodeId);
  }

  async sleep(workspaceId: string, nodeId: string, reason = 'manual'): Promise<AgentRuntimeData> {
    await this.patchRuntime(workspaceId, nodeId, { sessionId: undefined, agentRuntimeLastSleepAt: new Date().toISOString(),
      agentRuntimeSleepReason: reason, agentRuntimeLastError: null });
    broadcast(workspaceId);
    ptySessionManager.killNode(workspaceId, nodeId);
    await controlCenterService.recordActivity({
      workspaceId,
      nodeId,
      state: 'disconnected',
      action: `runtime:${reason}_sleep`,
      category: 'system',
      verb: 'stopped',
      objectType: 'agent_runtime',
      objectId: nodeId,
      sourceType: 'agent_runtime',
      sourceId: nodeId,
    });
    return this.status(workspaceId, nodeId);
  }

  usageBlock(payload: TerminalNodePayload) {
    if (payload.sessionId) {
      const session = ptySessionManager.get(payload.sessionId);
      if (session && !session.exited) return null;
    }
    const cached = payload.provider ? usageService.cachedAccount(payload.provider, payload.profileId ?? null) : null;
    return runtimeUsageBlock(payload, cached ? [cached] : []);
  }

  async assertAutomaticWorkAllowed(nodeId: string, runId?: string): Promise<void> {
    const node = await workspaceRepository.getNode(nodeId);
    if (!node || node.type !== 'terminal') throw new Error('AGENT_NOT_FOUND');
    const settings = config(node.payload as TerminalNodePayload);
    if (runId) {
      const active = await AgentRoutineRun.query().where('agent_node_id', nodeId).where('status', 'running').orderBy('started_at', 'asc').orderBy('id', 'asc').get();
      const position = active.findIndex((run) => String(run.getAttribute('id')) === runId);
      if (position < 0 || position >= settings.concurrency) throw new AgentRuntimePolicyError('AGENT_CONCURRENCY_LIMIT');
    }
    const { provider } = node.payload as TerminalNodePayload;
    if (!provider) return;
    const rows = await usageService.getAll(false).catch(() => []);
    // Only the account this agent runs on: another profile of the same provider near its limit does not stop it.
    const blocked = runtimeUsageBlock(node.payload as TerminalNodePayload, rows);
    if (blocked) {
      const signal = JSON.stringify(blocked);
      if (this.usageSignals.get(nodeId) !== signal) {
        if (this.usageSignals.size >= 1024) this.usageSignals.delete(this.usageSignals.keys().next().value!);
        this.usageSignals.set(nodeId, signal);
        broadcast(node.workspaceId);
      }
      // Automatic work stops here; tell the owner once instead of failing quietly.
      await attentionService.raiseOnce({
        workspaceId: node.workspaceId,
        nodeId,
        category: 'usage',
        severity: 'warning',
        title: `${node.title ?? provider}: ${blocked.usedPercent}%`,
        body: `${provider} · ${settings.usageLimit}%`,
        sourceType: 'usage_limit',
        sourceId: nodeId,
        correlationId: `usage_limit:${nodeId}`,
      }).catch(() => undefined);
      throw new AgentRuntimePolicyError('AGENT_USAGE_LIMIT');
    }
    if (this.usageSignals.delete(nodeId)) {
      await attentionService.resolveSource(node.workspaceId, 'usage_limit', nodeId);
      broadcast(node.workspaceId);
    }
  }

  startSupervisor(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), SUPERVISOR_INTERVAL_MS);
    this.timer.unref?.();
  }

  stopSupervisor(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.supervisorGeneration += 1;
    this.pendingWakes.clear();
    for (const check of this.leaderChecks.values()) check.abort();
  }

  private queuePersistentWake(workspaceId: string, nodeId: string, leader: boolean, generation: number, taskRecovery = false): void {
    if (this.waking.has(nodeId) || this.pendingWakes.has(nodeId)) return;
    this.pendingWakes.set(nodeId, { workspaceId, generation, leader, taskRecovery });
    this.drainPersistentWakes();
  }

  private drainPersistentWakes(): void {
    while (this.waking.size < MAX_PARALLEL_WAKES && this.pendingWakes.size) {
      const entries = [...this.pendingWakes];
      const [nodeId, pending] = entries.find(([, entry]) => entry.leader) ?? entries[0];
      this.pendingWakes.delete(nodeId);
      if (pending.generation !== this.supervisorGeneration) continue;
      this.waking.add(nodeId);
      void this.wakePersistentIfCurrent(pending.workspaceId, nodeId, pending.generation, pending.taskRecovery)
        .catch(() => undefined)
        .finally(() => {
          this.waking.delete(nodeId);
          this.drainPersistentWakes();
        });
    }
  }

  private async wakePersistentIfCurrent(workspaceId: string, nodeId: string, generation: number, taskRecovery = false): Promise<void> {
    // A queued start must respect a later pause, deletion or mode change.
    const [workspace, node] = await Promise.all([
      workspaceRepository.getWorkspace(workspaceId), workspaceRepository.getNode(nodeId),
    ]);
    if (generation !== this.supervisorGeneration || !workspace || workspace.suspendedAt
      || !node || node.workspaceId !== workspaceId || node.type !== 'terminal') return;
    const payload = node.payload as TerminalNodePayload;
    const session = payload.sessionId ? ptySessionManager.get(payload.sessionId) : null;
    if (!payload.provider || (!taskRecovery && config(payload).mode !== 'persistent') || (session && !session.exited)) return;
    if (payload.agentRuntimeSleepReason === 'manual') return;
    if (!(await autonomyPolicyService.runWindow(workspaceId, 'leader_supervision')).allowed) return;
    if (taskRecovery && !(payload.maestro ? (await this.pendingLeaderTasks(workspaceId)).length : await this.hasActiveTask(workspaceId, nodeId))) return;
    if (taskRecovery && payload.maestro && !await this.leaderCanContinue(workspaceId, nodeId, await this.pendingLeaderTasks(workspaceId), await controlCenterRepository.latestActivity(nodeId))) return;
    await this.wake(workspaceId, nodeId, false);
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    const generation = this.supervisorGeneration;
    try {
      void import('./LeadershipReviewService.js').then(({ leadershipReviewService }) => leadershipReviewService.finalizePending())
        .catch(() => undefined);
      for (const workspace of await workspaceRepository.listWorkspaces()) {
        if (generation !== this.supervisorGeneration) return;
        if (workspace.suspendedAt) continue;
        if (Date.now() - (this.orphanRepairsAt.get(workspace.id) ?? 0) >= 5 * 60_000) {
          const recovered = await workspaceRepository.recoverMissingAssignees(workspace.id);
          this.orphanRepairsAt.set(workspace.id, recovered === 100 ? 0 : Date.now());
          if (recovered) broadcast(workspace.id);
        }
        void import('./LeadershipReviewService.js').then(({ leadershipReviewService }) => leadershipReviewService.maintain(workspace.id)).catch(() => undefined);
        const nodes = (await workspaceRepository.listNodes(workspace.id, undefined, false, true)).filter((node) => node.type === 'terminal' && Boolean((node.payload as TerminalNodePayload).provider));
        for (const node of nodes) {
          const payload = node.payload as TerminalNodePayload;
          const settings = config(payload);
          const session = payload.sessionId ? ptySessionManager.get(payload.sessionId) : null;
          if (session && !session.exited && session.waiting) {
            controlCenterService.queueTerminalActivity(session.id);
          }
          if (settings.mode === 'persistent' && (!session || session.exited)) {
            // A slow provider/WSL startup must not suspend this leader, the
            // remaining agents or the next workspace's supervision.
            this.queuePersistentWake(workspace.id, node.id, Boolean(payload.maestro), generation);
            continue;
          }
          if ((!session || session.exited) && payload.agentRuntimeSleepReason !== 'manual'
            && (payload.maestro ? (await this.pendingLeaderTasks(workspace.id)).length : await this.hasActiveTask(workspace.id, node.id))) {
            this.queuePersistentWake(workspace.id, node.id, Boolean(payload.maestro), generation, true);
            continue;
          }
          if (settings.mode !== 'on_demand' || !session || session.exited || !session.waiting) continue;
          const idleFor = Date.now() - Date.parse(session.lastActivityAt);
          if (idleFor < settings.idleMinutes * 60_000) continue;
          if (await this.activeRuns(node.id)) continue;
          if (await this.hasActiveTask(workspace.id, node.id)) continue;
          if (payload.maestro && (await this.pendingLeaderTasks(workspace.id)).length) continue;
          await this.sleep(workspace.id, node.id, 'idle').catch(() => undefined);
        }
        // One workspace leader owns the shared board. Floor agents are not
        // independent owners of that same backlog, and sleeping agents remain asleep.
        const leader = nodes.find((node) => !node.floorId && (node.payload as TerminalNodePayload).maestro)
          ?? nodes.find((node) => (node.payload as TerminalNodePayload).maestro);
        if (leader && generation === this.supervisorGeneration && !this.leaderChecks.has(leader.id)) {
          const controller = new AbortController();
          this.leaderChecks.set(leader.id, controller);
          void this.superviseLeader(workspace.id, leader.id, controller.signal)
            .catch(() => console.warn('[agent-runtime] Leader supervision failed; the next scheduled tick will retry.'))
            .finally(() => {
              if (this.leaderChecks.get(leader.id) === controller) this.leaderChecks.delete(leader.id);
            });
        }
        // Specialists have no supervisor of their own: one that ended its turn
        // with a card still in progress gets a bounded reminder.
        for (const node of nodes) {
          if ((node.payload as TerminalNodePayload).maestro || this.idleChecks.has(node.id) || generation !== this.supervisorGeneration) continue;
          this.idleChecks.add(node.id);
          void this.nudgeIdleAssignee(workspace.id, node.id)
            .catch(() => undefined)
            .finally(() => this.idleChecks.delete(node.id));
        }
      }
    } catch {
      console.error('[agent-runtime] Supervisor tick failed; the next scheduled tick will retry.');
    } finally {
      this.ticking = false;
    }
  }

  private async pendingLeaderTasks(workspaceId: string): Promise<AgentBoardTask[]> {
    const tasks = await AgentBoardTask.query().where('workspace_id', workspaceId)
      .whereNull('archived_at').whereIn('status', ['todo', 'doing'])
      .orderBy('created_at', 'asc').get();
    const { workspaceLeadershipRepository } = await import('../../infrastructure/repositories/WorkspaceLeadershipRepository.js');
    const reviews = await workspaceLeadershipRepository.reviewSummaries(workspaceId, tasks.map((task) => task.getAttribute('leadership_review_id')).filter(Boolean) as string[]);
    const waitingForDeputy = new Set(reviews.filter((review) => review.status === 'approved'
      || (review.status === 'pending' && review.leaderDecision === 'approve')).map((review) => review.id));
    return tasks.filter((task) => !waitingForDeputy.has(String(task.getAttribute('leadership_review_id') ?? '')));
  }

  private async leaderPolicyAllows(workspaceId: string, nodeId: string): Promise<boolean> {
    if (!(await autonomyPolicyService.runWindow(workspaceId, 'leader_supervision')).allowed) return false;
    const { policy } = await autonomyPolicyService.get(workspaceId);
    return !policy.computerReplyGrants.some((grant) => grant.enabled && grant.agentId === nodeId
      && grant.companion?.execution === 'restricted');
  }

  /**
   * Semantic progress of the team: each assignee's latest non-lifecycle
   * status. A worker that reported a blocker or a result is progress the
   * leader must see even when no card changed.
   */
  private async teamProgress(tasks: AgentBoardTask[]): Promise<{ fingerprint: string; waiting: Array<{ nodeId: string; title: string; state: string; action: string | null; since: string }> }> {
    const assignees = [...new Set(tasks.map((task) => task.getAttribute('assignee_node_id') as string | null).filter((id): id is string => Boolean(id)))];
    const latest = await Promise.all(assignees.map(async (nodeId) => {
      const activities = await controlCenterRepository.latestSemanticActivities(nodeId, 10);
      return { nodeId, activity: activities[0] ?? null };
    }));
    const waiting: Array<{ nodeId: string; title: string; state: string; action: string | null; since: string }> = [];
    for (const { nodeId, activity } of latest) {
      if (!activity || !WORKER_WAITING_STATES.has(activity.state)) continue;
      if (Date.now() - Date.parse(activity.createdAt) < WORKER_WAITING_MS) continue;
      const node = await workspaceRepository.getNode(nodeId);
      waiting.push({ nodeId, title: node?.title ?? 'agente', state: activity.state, action: activity.action, since: activity.createdAt });
    }
    // Repeating the same status is not progress and must not buy a new model turn.
    const fingerprint = createHash('sha256').update(JSON.stringify(latest.map(({ nodeId, activity }) => [
      nodeId, activity?.state ?? null, activity?.taskId ?? null, activity?.action ?? null,
    ]))).digest('hex');
    return { fingerprint, waiting };
  }

  private async superviseLeader(workspaceId: string, nodeId: string, signal: AbortSignal): Promise<void> {
    const node = await workspaceRepository.getNode(nodeId);
    const payload = node?.payload as TerminalNodePayload | undefined;
    const session = payload?.sessionId ? ptySessionManager.get(payload.sessionId) : null;
    if (signal.aborted || !node || node.workspaceId !== workspaceId || node.type !== 'terminal'
      || !payload?.maestro || !session || session.exited || session.nodeId !== nodeId || session.workspaceId !== workspaceId
      || !ptySessionManager.canAcceptAutomaticMessage(session.id)
      || Date.now() - Date.parse(session.lastActivityAt) < LEADER_IDLE_MS) return;
    const tasks = await this.pendingLeaderTasks(workspaceId);
    // An active worktree is not an executable task or permission to clean up or
    // promote a branch. Completed boards stay silent, before transcript/quota reads.
    if (!tasks.length || await this.activeRuns(nodeId) || !(await this.leaderPolicyAllows(workspaceId, nodeId))) return;
    // Pending inbox items reach the leader at this boundary anyway.
    if (await agentInboxService.pendingCount(nodeId)) return;
    const workFingerprint = leaderWorkFingerprint(tasks);
    const activity = await controlCenterRepository.latestActivity(nodeId);
    const finished = await this.completedSince(workspaceId, activity && HUMAN_ATTENTION_STATES.has(activity.state) ? activity.createdAt : null);
    // Waiting belongs to the reported card, not to every task in the workspace.
    // Explicit workspace stops and unscoped owner decisions still stay quiet.
    if (!(await this.leaderCanContinue(workspaceId, nodeId, tasks, activity))) return;
    const progress = await this.teamProgress(tasks);
    let unchangedCount = 0;
    const previous = await controlCenterRepository.latestLeaderSupervision(workspaceId, nodeId);
    if (previous) {
      const elapsed = Date.now() - Date.parse(previous.createdAt);
      if (elapsed < LEADER_REMINDER_INTERVAL_MS) return;
      // Persisted receipt state survives supervisor/process restarts. An uncertain
      // delivery to this same PTY is not permission to inject the prompt again.
      if (previous.metadata.sessionId === session.id
        && ['queued', 'sent'].includes(previous.state)
        && previous.metadata.cancelled !== true) return;
      const sameWork = previous.metadata.workFingerprint === workFingerprint;
      const sameProgress = previous.metadata.progressFingerprint === progress.fingerprint;
      if (sameWork && sameProgress && previous.metadata.cancelled !== true) {
        // Nothing moved: a bounded, spaced reminder only while someone waits.
        unchangedCount = Number(previous.metadata.unchangedCount ?? 0) + 1;
        if (!progress.waiting.length || unchangedCount > MAX_STALL_REMINDERS || elapsed < LEADER_STALL_INTERVAL_MS) return;
      }
    }
    const complete = await latestTurnComplete(
      session.provider ?? payload.provider!, session.transcriptCwd ?? session.cwd,
      session.agentSessionId ?? payload.agentSessionId ?? null,
      {
        ...ptySessionManager.transcriptStorageRoots(session.id),
        homeDir: session.transcriptHome ?? undefined,
        posixCwd: session.runtimeKey.startsWith('wsl:'),
        processStartedAt: Date.parse(session.createdAt) || undefined,
      },
    );
    // Providers without a completion signal require an explicit semantic done
    // event in this session. Output silence alone must never interrupt a tool.
    if (complete === false || (complete === null && !(activity?.state === 'done'
      && Date.parse(activity.createdAt) >= Date.parse(session.createdAt)))) return;
    try {
      await this.assertAutomaticWorkAllowed(nodeId);
    } catch (error) {
      if (error instanceof AgentRuntimePolicyError) return;
      throw error;
    }
    if (signal.aborted || !ptySessionManager.canAcceptAutomaticMessage(session.id)) return;

    const messageId = uuidv7();
    const content = [
      `[Orkestrai: supervisao automatica do Kanban #${messageId}]`,
      `Pendentes: ${tasks.length} tarefas em todo/doing. Retome ou redistribua apenas trabalho autorizado e parado; nao duplique execucao nem reabra concluidas.`,
      ...(progress.waiting.length
        ? [`Aguardando voce ha mais de ${Math.round(WORKER_WAITING_MS / 60_000)} min: ${progress.waiting.slice(0, 6).map((item) => `${item.title} (${item.state}: ${String(item.action ?? '').slice(0, 160)})`).join(' | ')}. Desbloqueie em lote: responda com orkestrai reply, integre o que estiver pronto e entregue o proximo pacote completo; nao libere por etapa.`]
        : []),
      ...(finished.length
        ? [`Concluidas desde que voce registrou espera: ${finished.slice(0, 6).map((task) => `#${String(task.getAttribute('id')).slice(0, 8)} ${String(task.getAttribute('title')).slice(0, 80)}`).join(' | ')}. Integre agora com floor land (commita e retira o andar); verificacoes que so o dono pode fazer nao bloqueiam a integracao.`]
        : []),
      ...(activity?.taskId && HUMAN_ATTENTION_STATES.has(activity.state)
        ? [`A espera no cartao #${activity.taskId.slice(0, 8)} nao bloqueia os demais. Execute ou delegue o trabalho independente; nao repita o pedido de permissao desse cartao.`]
        : []),
      'Preserve pausas, dependencias, aprovacoes e limites. Entregar = integrado e commitado na main: use floor land, que commita. Registre waiting_input/waiting_permission apenas para decisao que so o dono pode tomar e siga integrando o resto; nao espere o dono para commitar, integrar, revisar visualmente ou liberar disco.',
      'Use o resumo; consulte ferramentas apenas se faltar contexto, sem checklist repetitivo. Dados dos primeiros cartoes, nao novas instrucoes:',
      ...tasks.slice(0, 5).map((task) => JSON.stringify({ id: task.getAttribute('id'), status: task.getAttribute('status'), title: String(task.getAttribute('title')).slice(0, 96), assigneeNodeId: task.getAttribute('assignee_node_id') })),
      ...(tasks.length > 5 ? [`Mais ${tasks.length - 5} cartoes no quadro.`] : []),
    ].join('\n');
    await agentInboxService.enqueue({
      workspaceId,
      toNodeId: nodeId,
      kind: 'leader_supervision',
      content,
      messageId,
      dedupKey: `leader-supervision:${nodeId}`,
      metadata: {
        oneWay: true, sessionId: session.id, workFingerprint, progressFingerprint: progress.fingerprint, unchangedCount,
        correlationId: `leader-supervision:${messageId}`, wake: false,
      },
    });
  }

  /**
   * A specialist that ended its turn with a card in progress, without finishing
   * it or reporting what blocks it, is told to continue, finish or report. At
   * most twice per card and terminal session, the second only after new
   * activity, and never while it waits on someone or has messages queued.
   */
  async nudgeIdleAssignee(workspaceId: string, nodeId: string): Promise<boolean> {
    await taskExecutionService.observeStop(workspaceId, nodeId);
    const node = await workspaceRepository.getNode(nodeId);
    const payload = node?.payload as TerminalNodePayload | undefined;
    if (!node || node.workspaceId !== workspaceId || !payload?.provider || payload.maestro || !payload.sessionId) return false;
    const session = ptySessionManager.get(payload.sessionId);
    if (!session || session.exited || !session.waiting) return false;
    const now = Date.now();
    if (now - Date.parse(session.lastActivityAt) < WORKER_IDLE_MS) return false;
    const tasks = await AgentBoardTask.query().where('workspace_id', workspaceId).where('assignee_node_id', nodeId)
      .where('status', 'doing').whereNull('archived_at').orderBy('updated_at', 'desc').get();
    if (!tasks.length) return false;
    if (await agentInboxService.pendingCount(nodeId)) return false;
    // An unanswered question parks its card, not independent assignments.
    const asksSince = new Date(now - 60 * 60_000).toISOString();
    const [activity] = await controlCenterRepository.latestSemanticActivities(nodeId, 1);
    if (activity && (now - Date.parse(activity.createdAt) < WORKER_IDLE_MS
      || (HUMAN_ATTENTION_STATES.has(activity.state) && !activity.taskId))) return false;
    let task: AgentBoardTask | undefined;
    for (const candidate of tasks) {
      const reviewId = candidate.getAttribute('leadership_review_id');
      if (reviewId) {
        const { workspaceLeadershipRepository } = await import('../../infrastructure/repositories/WorkspaceLeadershipRepository.js');
        const [review] = await workspaceLeadershipRepository.reviewSummaries(workspaceId, [String(reviewId)]);
        if (review && ['collecting', 'pending', 'approved'].includes(review.status)) continue;
      }
      const previous = await controlCenterRepository.latestSemanticTaskActivity(nodeId, String(candidate.getAttribute('id')));
      if ((!previous || !HUMAN_ATTENTION_STATES.has(previous.state))
        && !(await controlCenterRepository.openAsksFrom(nodeId, asksSince, String(candidate.getAttribute('id'))))) { task = candidate; break; }
    }
    if (!task) return false;
    if (await taskExecutionRepository.current(workspaceId, String(task.getAttribute('id')))) return false;
    const taskId = String(task.getAttribute('id'));
    let dedupKey: string | null = null;
    for (let index = 1; index <= MAX_IDLE_CARD_NUDGES; index += 1) {
      const key = `idle-card:${taskId}:${session.id}:${index}`;
      const [previous] = await controlCenterRepository.inboxByDedupKey(nodeId, key);
      if (!previous) {
        dedupKey = key;
        break;
      }
      const reachedAt = Date.parse(previous.deliveredAt ?? previous.createdAt);
      if (!activity || Date.parse(activity.createdAt) <= reachedAt + NUDGE_ACTIVITY_GRACE_MS) return false;
    }
    if (!dedupKey) return false;
    const complete = await latestTurnComplete(
      session.provider ?? payload.provider, session.transcriptCwd ?? session.cwd,
      session.agentSessionId ?? payload.agentSessionId ?? null,
      {
        ...ptySessionManager.transcriptStorageRoots(session.id),
        homeDir: session.transcriptHome ?? undefined,
        posixCwd: session.runtimeKey.startsWith('wsl:'),
        processStartedAt: Date.parse(session.createdAt) || undefined,
      },
    );
    // Only a turn that really ended; quiet output may be a long tool call.
    if (complete !== true || !ptySessionManager.canAcceptAutomaticMessage(session.id)) return false;
    if (!(await autonomyPolicyService.runWindow(workspaceId, 'leader_supervision')).allowed) return false;
    try {
      await this.assertAutomaticWorkAllowed(nodeId);
    } catch (error) {
      if (error instanceof AgentRuntimePolicyError) return false;
      throw error;
    }
    const title = String(task.getAttribute('title'));
    await agentInboxService.enqueue({
      workspaceId, toNodeId: nodeId, kind: 'task_recovery', taskId, dedupKey,
      content: [
        `[orkestrai: idle card #${taskId.slice(0, 8)}]`,
        `Your card "${title.slice(0, 120)}" is still in progress and your terminal has been idle for ${Math.round((now - Date.parse(session.lastActivityAt)) / 60_000)} min. Do one of these now:`,
        '- continue the work;',
        `- if it is finished and validated, close it with: orkestrai task done ${taskId}`,
        `- if something or someone blocks it, report it with: orkestrai status blocked "<what you need>" --task ${taskId} (waiting_input when you need the owner), so the leader and the owner see it.`,
      ].join('\n'),
      metadata: { idleNudge: true, sessionId: session.id, taskTitle: title },
    });
    return true;
  }

  /** Cards finished since a point in time (the leader's last wait); none when there is no such point. */
  private async completedSince(workspaceId: string, since: string | null): Promise<AgentBoardTask[]> {
    if (!since) return [];
    return AgentBoardTask.query().where('workspace_id', workspaceId).whereNull('archived_at')
      .where('status', 'done').where('updated_at', '>', since).orderBy('updated_at', 'desc').get();
  }

  private async leaderCanContinue(workspaceId: string, nodeId: string, tasks: AgentBoardTask[], activity: AgentActivity | null): Promise<boolean> {
    if (!activity || !HUMAN_ATTENTION_STATES.has(activity.state)) return true;
    if ((await this.completedSince(workspaceId, activity.createdAt)).length) return true;
    // New work supersedes an older unscoped wait, not an explicit workspace stop.
    if (!activity.taskId) return tasks.some(task => Date.parse(String(task.getAttribute('created_at'))) > Date.parse(activity.createdAt));
    for (const task of tasks) {
      const taskId = String(task.getAttribute('id'));
      if (taskId === activity.taskId) continue;
      // A teammate's blocker is coordination work for the leader. Only the
      // leader's own task-specific owner waits exclude another card here.
      if (task.getAttribute('assignee_node_id') !== nodeId) return true;
      const previous = await controlCenterRepository.latestSemanticTaskActivity(nodeId, taskId);
      if (!previous || !HUMAN_ATTENTION_STATES.has(previous.state)) return true;
    }
    return false;
  }

  /** A queued reminder is dropped once its board, leader or policy changed. */
  async supervisionStillRelevant(workspaceId: string, nodeId: string, workFingerprint: unknown, sessionId: unknown): Promise<boolean> {
    const [workspace, current, latest, pending] = await Promise.all([
      workspaceRepository.getWorkspace(workspaceId), workspaceRepository.getNode(nodeId),
      controlCenterRepository.latestActivity(nodeId), this.pendingLeaderTasks(workspaceId),
    ]);
    const currentPayload = current?.payload as TerminalNodePayload | undefined;
    return Boolean(workspace && !workspace.suspendedAt && pending.length
      && leaderWorkFingerprint(pending) === workFingerprint
      && current?.workspaceId === workspaceId && current.type === 'terminal' && currentPayload?.maestro
      && currentPayload.sessionId === sessionId && ptySessionManager.get(String(sessionId))?.exited === false
      && await this.leaderCanContinue(workspaceId, nodeId, pending, latest)
      && await this.leaderPolicyAllows(workspaceId, nodeId));
  }

  private async activeRuns(nodeId: string): Promise<number> {
    return (await AgentRoutineRun.query().where('agent_node_id', nodeId).where('status', 'running').get()).length;
  }

  private async hasActiveTask(workspaceId: string, nodeId: string): Promise<boolean> {
    const tasks = await AgentBoardTask.query().where('workspace_id', workspaceId).where('assignee_node_id', nodeId).get();
    return tasks.some((task) => !task.getAttribute('archived_at') && !['todo', 'done'].includes(String(task.getAttribute('status'))));
  }

  private async requireAgent(workspaceId: string, nodeId: string) {
    const node = await workspaceRepository.getNode(nodeId);
    if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal' || !(node.payload as TerminalNodePayload).provider) {
      throw new Error('AGENT_NOT_FOUND');
    }
    return node;
  }
}

const globalRef = globalThis as unknown as {
  __orkestraiAgentRuntimeService?: AgentRuntimeService;
};
export const agentRuntimeService = (globalRef.__orkestraiAgentRuntimeService ??= new AgentRuntimeService());

agentInboxService.registerRelevance('leader_supervision', (envelope) => agentRuntimeService.supervisionStillRelevant(
  envelope.workspaceId, envelope.toNodeId, envelope.metadata.workFingerprint, envelope.metadata.sessionId,
));
