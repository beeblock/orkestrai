import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { agentRuntimeService, AgentRuntimeService, AgentRuntimePolicyError } from '$lib/modules/agent-room/application/services/AgentRuntimeService.js';
import { uuidv7 } from '@beeblock/svelar/support';
import { AgentBoardTask } from '$lib/modules/agent-room/domain/models/AgentBoardTask.js';
import { AgentFloor } from '$lib/modules/agent-room/domain/models/AgentFloor.js';
import { autonomyPolicyService } from '$lib/modules/agent-room/application/services/AutonomyPolicyService.js';
import { controlCenterService } from '$lib/modules/agent-room/application/services/ControlCenterService.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { agentTerminalDeliveryService } from '$lib/modules/agent-room/application/services/AgentTerminalDeliveryService.js';
import * as transcript from '$lib/modules/agent-room/infrastructure/transcript/AgentTranscript.js';
import { usageService } from '$lib/modules/agent-room/application/services/UsageService.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.ts';
import { routineService } from '$lib/modules/agent-room/application/services/RoutineService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { agentSessionService } from '$lib/modules/agent-room/application/services/AgentSessionService.js';
import { StructuredAgentProcess } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

async function setup() {
  const workspace = await workspaceRepository.createWorkspace({ name: 'agent runtime', workingDir: '/tmp' });
  const node = await workspaceRepository.createNode({
    workspaceId: workspace.id,
    type: 'terminal',
    title: 'Background agent',
    payload: { command: '/bin/cat', provider: 'runtime-test' as never },
  });
  return { workspace, node };
}

async function supervisorTick(service: AgentRuntimeService) {
  const internal = service as unknown as { tick(): Promise<void>; leaderChecks: Map<string, AbortController> };
  await internal.tick();
  await vi.waitFor(() => expect(internal.leaderChecks.size).toBe(0));
}

async function setupLeader(status = 'todo') {
  const { workspace, node } = await setup();
  const sessionId = uuidv7();
  await workspaceRepository.updateNode(node.id, { payload: { ...node.payload, maestro: true, sessionId } });
  const session = {
    id: sessionId, workspaceId: workspace.id, nodeId: node.id, provider: 'runtime-test',
    command: '/bin/cat', args: [], cols: 80, rows: 24, cwd: '/tmp', runtimeKey: 'native',
    createdAt: new Date(Date.now() - 600_000).toISOString(),
    lastActivityAt: new Date(Date.now() - 180_000).toISOString(), exited: false, exitCode: null, waiting: true, hasOutput: true,
  };
  vi.spyOn(ptySessionManager, 'get').mockReturnValue(session);
  const ready = vi.spyOn(ptySessionManager, 'canAcceptAutomaticMessage').mockReturnValue(true);
  const complete = vi.spyOn(transcript, 'latestTurnComplete').mockResolvedValue(true);
  vi.spyOn(usageService, 'getAll').mockResolvedValue([]);
  const deliver = vi.spyOn(agentTerminalDeliveryService, 'deliver').mockResolvedValue();
  const taskId = uuidv7();
  await AgentBoardTask.query().insert({ id: taskId, workspace_id: workspace.id, title: 'Pending work', status,
    created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  return { workspace, node, session, ready, complete, deliver, taskId };
}

describe('AgentRuntimeService', () => {
  useSvelarTest({ refreshDatabase: true });

  it('does not treat a repeated blocked status row as new team progress', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'semantic progress', workingDir: '/tmp' });
    const node = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Worker' });
    const id = uuidv7();
    await AgentBoardTask.query().insert({ id, workspace_id: workspace.id, title: 'Pending', assignee_node_id: node.id,
      status: 'doing', created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    const service = new AgentRuntimeService() as unknown as { teamProgress(tasks: AgentBoardTask[]): Promise<{ fingerprint: string }> };
    const tasks = await AgentBoardTask.query().where('workspace_id', workspace.id).get();
    await controlCenterRepository.appendActivity({ workspaceId: workspace.id, nodeId: node.id, taskId: id, state: 'blocked', action: 'Needs backend' });
    const before = await service.teamProgress(tasks);
    await controlCenterRepository.appendActivity({ workspaceId: workspace.id, nodeId: node.id, taskId: id, state: 'blocked', action: 'Needs backend' });
    expect((await service.teamProgress(tasks)).fingerprint).toBe(before.fingerprint);
    await controlCenterRepository.appendActivity({ workspaceId: workspace.id, nodeId: node.id, taskId: id, state: 'working', action: 'Backend available' });
    expect((await service.teamProgress(tasks)).fingerprint).not.toBe(before.fingerprint);
  });

  afterEach(() => {
    agentRuntimeService.stopSupervisor();
    routineService.stopScheduler();
    vi.useRealTimers();
    ptySessionManager.killAll();
    vi.restoreAllMocks();
  });

  it('keeps a completed board quiet even when Floors remain active for cleanup or promotion', async () => {
    const { workspace, deliver, complete } = await setupLeader('done');
    await AgentFloor.create({ id: uuidv7(), workspace_id: workspace.id, name: 'Pending integration', branch: 'orkestrai/pending', path: '/not-a-real-worktree', status: 'active' });
    await supervisorTick(new AgentRuntimeService());
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60 * 60_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
    expect(complete).not.toHaveBeenCalled();
    expect(usageService.getAll).not.toHaveBeenCalled();
  });

  it('cancels a reminder when the last card finishes even if a Floor remains active', async () => {
    const { workspace, deliver, taskId } = await setupLeader();
    await AgentFloor.create({ id: uuidv7(), workspace_id: workspace.id, name: 'Development', branch: 'orkestrai/dev', path: '/not-a-real-worktree', status: 'active' });
    deliver.mockImplementationOnce(async (input) => {
      await AgentBoardTask.query().where('id', taskId).update({ status: 'done' });
      expect(await input.isStillRelevant?.()).toBe(false);
      throw Object.assign(new Error('Obsolete'), { code: 'PTY_DELIVERY_OBSOLETE' });
    });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(1);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('persists safeguards and wakes or sleeps the same resumable agent node', async () => {
    const { workspace, node } = await setup();
    const configured = await agentRuntimeService.configure(workspace.id, node.id, {
      mode: 'on_demand',
      idleMinutes: 45,
      concurrency: 2,
      usageLimit: 88,
    });
    expect(configured).toMatchObject({ mode: 'on_demand', idleMinutes: 45, concurrency: 2, usageLimit: 88, state: 'sleeping' });

    const awake = await agentRuntimeService.wake(workspace.id, node.id);
    expect(awake.state).toBe('awake');
    expect(awake.sessionId).toBeTruthy();
    expect(ptySessionManager.get(awake.sessionId!)).toMatchObject({ nodeId: node.id, workspaceId: workspace.id });

    const sleeping = await agentRuntimeService.sleep(workspace.id, node.id);
    expect(sleeping).toMatchObject({ state: 'sleeping', sessionId: null });
    const persisted = await workspaceRepository.getNode(node.id);
    expect(persisted?.payload).toMatchObject({
      agentRuntimeMode: 'on_demand',
      agentRuntimeIdleMinutes: 45,
      agentRuntimeConcurrency: 2,
      agentRuntimeUsageLimit: 88,
    });
  });

  it('keeps existing agents interactive by default', async () => {
    const { workspace, node } = await setup();
    await expect(agentRuntimeService.status(workspace.id, node.id)).resolves.toMatchObject({
      mode: 'interactive', idleMinutes: 30, concurrency: 1, usageLimit: 95, state: 'sleeping',
    });
  });

  it('keeps native bots idle after waking and does not reset a running turn when waking again', async () => {
    const { workspace, node } = await setup();
    let finish!: (value: string) => void;
    const process = new StructuredAgentProcess({ run: async turn => {
      turn.accepted('native-conversation', 'native-turn');
      return new Promise<string>(resolve => { finish = resolve; });
    }, close: vi.fn() });
    const session = ptySessionManager.create({ command: 'codex', cwd: '/tmp', workspaceId: workspace.id,
      nodeId: node.id, provider: 'codex', structuredProcess: process });
    await workspaceRepository.updateNode(node.id, { payload: { command: 'codex', provider: 'codex',
      personalBot: true, agentTransport: 'structured', agentRuntimeMode: 'on_demand', sessionId: session.id } });
    await vi.waitFor(async () => expect(await controlCenterService.currentState(workspace.id, node.id)).toBe('idle'));
    const ensure = vi.spyOn(agentSessionService, 'ensure').mockResolvedValue({ nodeId: node.id, sessionId: session.id, state: 'started' });
    await agentRuntimeService.wake(workspace.id, node.id);
    expect((await controlCenterService.snapshot(workspace.id)).agents[0].state).toBe('idle');
    expect(ptySessionManager.canAcceptAutomaticMessage(session.id)).toBe(true);
    ensure.mockResolvedValue({ nodeId: node.id, sessionId: session.id, state: 'existing' });
    const receipt = await ptySessionManager.submitStructured(session.id, 'Test request', 'owner', uuidv7());
    await vi.waitFor(async () => expect(await controlCenterService.currentState(workspace.id, node.id)).toBe('working'));
    await agentRuntimeService.wake(workspace.id, node.id);
    expect((await controlCenterService.snapshot(workspace.id)).agents[0].state).toBe('working');
    finish('Verified answer'); await receipt.completion;
    await vi.waitFor(async () => expect(await controlCenterService.currentState(workspace.id, node.id)).toBe('idle'));
    expect(ptySessionManager.canAcceptAutomaticMessage(session.id)).toBe(true);
  });

  it('continues supervising both workspace leaders while one persistent agent is stalled starting', async () => {
    const { workspace } = await setupLeader();
    await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Slow persistent specialist',
      payload: { command: 'true', provider: 'runtime-test' as never, agentRuntimeMode: 'persistent' } });
    const other = await workspaceRepository.createWorkspace({ name: 'Independent workspace', workingDir: '/tmp' });
    await workspaceRepository.createNode({ workspaceId: other.id, type: 'terminal', title: 'Independent leader',
      payload: { command: 'true', provider: 'runtime-test' as never, maestro: true, sessionId: uuidv7() } });
    const service = new AgentRuntimeService();
    const internal = service as unknown as { tick(): Promise<void>; superviseLeader(workspaceId: string, nodeId: string, signal: AbortSignal): Promise<void> };
    const supervise = vi.spyOn(internal, 'superviseLeader').mockResolvedValue();
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const wake = vi.spyOn(service, 'wake').mockImplementation(async () => { await gate; return {} as never; });
    const run = internal.tick();
    try {
      await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
      await vi.waitFor(() => expect(new Set(supervise.mock.calls.map(call => call[0]))).toEqual(new Set([workspace.id, other.id])), { timeout: 1500 });
    } finally { release(); await run; service.stopSupervisor(); }
  });

  it('limits persistent starts to four and does not duplicate them across supervisor ticks', async () => {
    const { workspace } = await setup();
    const ids: string[] = [];
    for (let index = 0; index < 29; index++) {
      const node = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: `Persistent ${index}`,
        payload: { command: 'true', provider: 'runtime-test' as never, agentRuntimeMode: 'persistent' } });
      ids.push(node.id);
    }
    const service = new AgentRuntimeService();
    const internal = service as unknown as { tick(): Promise<void> };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let active = 0, peak = 0, finished = 0;
    const wake = vi.spyOn(service, 'wake').mockImplementation(async () => {
      active++; peak = Math.max(peak, active);
      await gate;
      active--; finished++;
      return {} as never;
    });
    try {
      await internal.tick();
      await vi.waitFor(() => expect(wake).toHaveBeenCalledTimes(4));
      await internal.tick();
      expect(wake).toHaveBeenCalledTimes(4);
      release();
      await vi.waitFor(() => expect(finished).toBe(29));
      expect(peak).toBe(4);
      expect(new Set(wake.mock.calls.map(call => call[1]))).toEqual(new Set(ids));
    } finally { service.stopSupervisor(); release(); }
  });

  it.each(['stop', 'pause', 'mode'])('cancels queued starts after a later %s', async change => {
    const { workspace } = await setup();
    const ids: string[] = [];
    for (let index = 0; index < 8; index++) {
      const node = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: `Queued ${index}`,
        payload: { command: 'true', provider: 'runtime-test' as never, agentRuntimeMode: 'persistent' } });
      ids.push(node.id);
    }
    const service = new AgentRuntimeService();
    const internal = service as unknown as { tick(): Promise<void>; waking: Set<string> };
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const wake = vi.spyOn(service, 'wake').mockImplementation(async () => { await gate; return {} as never; });
    try {
      await internal.tick();
      await vi.waitFor(() => expect(wake).toHaveBeenCalledTimes(4));
      const started = new Set(wake.mock.calls.map(call => call[1]));
      if (change === 'stop') service.stopSupervisor();
      if (change === 'pause') await workspaceRepository.setWorkspaceSuspended(workspace.id, true);
      if (change === 'mode') for (const id of ids.filter(id => !started.has(id))) {
        const node = await workspaceRepository.getNode(id);
        await workspaceRepository.updateNode(id, { payload: { ...node!.payload, agentRuntimeMode: 'interactive' } });
      }
      release();
      await vi.waitFor(() => expect(internal.waking.size).toBe(0));
      expect(wake).toHaveBeenCalledTimes(4);
    } finally { service.stopSupervisor(); release(); }
  });

  it('keeps the Core alive and retries after a transient supervisor database failure', async () => {
    vi.useFakeTimers();
    const list = vi.spyOn(workspaceRepository, 'listWorkspaces')
      .mockRejectedValueOnce(new Error('database temporarily unavailable'))
      .mockResolvedValue([]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    agentRuntimeService.startSupervisor();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Supervisor tick failed'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(list).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledOnce();
  });

  it('keeps the Core alive and retries after a transient automation scheduler failure', async () => {
    vi.useFakeTimers();
    const tick = vi.spyOn(routineService, 'tick')
      .mockRejectedValueOnce(new Error('database temporarily unavailable'))
      .mockResolvedValue(0);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    routineService.startScheduler();
    await vi.advanceTimersByTimeAsync(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Scheduler tick failed'));
    await vi.advanceTimersByTimeAsync(15_000);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledOnce();
  });

  it('blocks unattended work at the configured provider usage cap but permits a manual wake', async () => {
    const { workspace, node } = await setup();
    await agentRuntimeService.configure(workspace.id, node.id, {
      mode: 'on_demand', idleMinutes: 30, concurrency: 1, usageLimit: 80,
    });
    vi.spyOn(usageService, 'getAll').mockResolvedValue([{
      provider: 'runtime-test', plan: null, error: null, fetchedAt: new Date().toISOString(),
      windows: [{ kind: 'weekly', label: 'Weekly', usedPercent: 80, resetsAt: null }],
    }]);

    await expect(agentRuntimeService.assertAutomaticWorkAllowed(node.id)).rejects.toEqual(
      expect.objectContaining<Partial<AgentRuntimePolicyError>>({ code: 'AGENT_USAGE_LIMIT' }),
    );
    await expect(agentRuntimeService.wake(workspace.id, node.id, true)).resolves.toMatchObject({ state: 'awake' });
  });

  it('exposes a cached quota block to runtime and bots without fetching usage per UI poll', async () => {
    const { workspace, node } = await setup();
    const payload = { ...node.payload, personalBot: true, agentTransport: 'structured' as const, agentRuntimeMode: 'on_demand' as const, agentRuntimeUsageLimit: 95 };
    await workspaceRepository.updateNode(node.id, { payload });
    const usage = { provider: 'runtime-test', plan: null, error: null, fetchedAt: new Date().toISOString(),
      windows: [{ kind: 'weekly' as const, label: 'Weekly', usedPercent: 97, resetsAt: null }] };
    vi.spyOn(usageService, 'cachedAccount').mockReturnValue(usage);
    const fetch = vi.spyOn(usageService, 'getAll');
    expect(await agentRuntimeService.status(workspace.id, node.id)).toMatchObject({ state: 'blocked', usageBlock: { usedPercent: 97, limit: 95 } });
    const { personalBotService } = await import('$lib/modules/agent-room/application/services/PersonalBotService.js');
    expect((await personalBotService.list(workspace.id)).bots[0]).toMatchObject({ usageBlock: { usedPercent: 97, limit: 95 } });
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(usageService.cachedAccount).mockReturnValue(null);
    expect(await agentRuntimeService.status(workspace.id, node.id)).toMatchObject({ state: 'sleeping', usageBlock: null });
  });

  it('broadcasts a quota block once and clears the notice after the selected account can work', async () => {
    const { workspace, node } = await setup();
    const usage = { provider: 'runtime-test', plan: null, error: null, fetchedAt: new Date().toISOString(), windows: [{ kind: 'weekly' as const, label: 'Weekly', usedPercent: 97, resetsAt: null }] };
    const get = vi.spyOn(usageService, 'getAll').mockResolvedValue([usage]);
    const send = vi.fn(), state = globalThis as typeof globalThis & { __orkestraiBroadcast?: (frame: unknown) => void };
    const previous = state.__orkestraiBroadcast; state.__orkestraiBroadcast = send;
    try {
      const service = new AgentRuntimeService();
      await expect(service.assertAutomaticWorkAllowed(node.id)).rejects.toMatchObject({ code: 'AGENT_USAGE_LIMIT' });
      await expect(service.assertAutomaticWorkAllowed(node.id)).rejects.toMatchObject({ code: 'AGENT_USAGE_LIMIT' });
      expect(send.mock.calls.filter(([frame]) => frame.type === 'workspaceChanged')).toHaveLength(1);
      get.mockResolvedValue([{ ...usage, windows: [{ ...usage.windows[0], usedPercent: 20 }] }]);
      await service.assertAutomaticWorkAllowed(node.id);
      expect(send.mock.calls.filter(([frame]) => frame.type === 'workspaceChanged')).toHaveLength(2);
    } finally { state.__orkestraiBroadcast = previous; }
  });

  it('starts persistent agents immediately when the policy allows it', async () => {
    const { workspace, node } = await setup();
    vi.spyOn(usageService, 'getAll').mockResolvedValue([]);
    const configured = await agentRuntimeService.configure(workspace.id, node.id, {
      mode: 'persistent', idleMinutes: 30, concurrency: 1, usageLimit: 95,
    });
    expect(configured).toMatchObject({ mode: 'persistent', state: 'awake' });
  });

  it.each(['todo', 'doing'])('reminds an idle leader about %s once per board state, across five hours and supervisor restarts', async (status) => {
    const { workspace, node, deliver } = await setupLeader(status);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
    expect(deliver.mock.calls[0][0].message).toContain('supervisao automatica do Kanban');
    expect(await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id)).toMatchObject({ state: 'delivered', kind: 'leader_supervision' });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');
    for (let reminder = 1; reminder <= 60; reminder += 1) {
      clock.mockReturnValue(now + reminder * 5 * 60_000);
      await supervisorTick(new AgentRuntimeService());
    }
    expect(deliver).toHaveBeenCalledOnce();
  });

  it('does not repeat unchanged work after a PTY restart or a timestamp-only card update', async () => {
    const { workspace, node, taskId, session, deliver } = await setupLeader();
    await supervisorTick(new AgentRuntimeService());
    const receipt = await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id);
    expect(receipt?.metadata.workFingerprint).toMatch(/^[a-f0-9]{64}$/);
    session.id = uuidv7();
    await workspaceRepository.updateNode(node.id, { payload: { ...node.payload, maestro: true, sessionId: session.id } });
    await AgentBoardTask.query().where('id', taskId).update({ updated_at: new Date().toISOString() });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
  });

  it.each(['title', 'description', 'assignee_node_id', 'status'])('allows a new reminder after a meaningful %s change, subject to cooldown', async (field) => {
    const { workspace, node, taskId, deliver } = await setupLeader();
    await supervisorTick(new AgentRuntimeService());
    const before = await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id);
    await AgentBoardTask.query().where('id', taskId).update({ [field]: field === 'status' ? 'doing' : field === 'assignee_node_id' ? node.id : 'New authorized work' });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(2);
    const after = await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id);
    expect(after?.metadata.workFingerprint).not.toBe(before?.metadata.workFingerprint);
  });

  it('bounds reminder context while tracking changes beyond its five-card sample', async () => {
    const { workspace, deliver } = await setupLeader();
    let lastId = '';
    for (let index = 0; index < 25; index += 1) {
      lastId = uuidv7();
      await AgentBoardTask.query().insert({ id: lastId, workspace_id: workspace.id, title: 'Long task '.repeat(50), status: 'todo',
        created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    }
    await supervisorTick(new AgentRuntimeService());
    const message = deliver.mock.calls[0][0].message;
    expect(message.length).toBeLessThan(2_000);
    expect(message).toContain('26 tarefas');
    expect(message).not.toContain(lastId);
    expect(message).not.toContain('floor_audit');
    await AgentBoardTask.query().where('id', lastId).update({ title: 'Changed work outside the sample' });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('keeps a leader waiting on the owner quiet until teammates finish work it can integrate', async () => {
    const { workspace, node, deliver } = await setupLeader('doing');
    await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'waiting_input', action: 'Waiting for the owner' });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();

    const finished = uuidv7();
    const later = new Date(Date.now() + 1_000).toISOString();
    await AgentBoardTask.query().insert({ id: finished, workspace_id: workspace.id, title: 'Company bio settings', status: 'done',
      created_by: 'user', created_at: later, updated_at: later });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(1);
    const message = deliver.mock.calls[0][0].message;
    expect(message).toContain('Company bio settings');
    expect(message).toContain('floor land');
  });

  it('cancels queued context if pending work changes before delivery', async () => {
    const { workspace, node, taskId, deliver } = await setupLeader();
    deliver.mockImplementationOnce(async (input) => {
      await AgentBoardTask.query().where('id', taskId).update({ title: 'Different authorized work' });
      expect(await input.isStillRelevant?.()).toBe(false);
      throw Object.assign(new Error('Obsolete'), { code: 'PTY_DELIVERY_OBSOLETE' });
    });
    await supervisorTick(new AgentRuntimeService());
    expect(await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id)).toMatchObject({ state: 'failed', metadata: { cancelled: true } });
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('lets an on-demand leader sleep after board completion despite active Floors', async () => {
    const { workspace, node, session, deliver } = await setupLeader('done');
    await workspaceRepository.updateNode(node.id, { payload: { ...node.payload, maestro: true, sessionId: session.id, agentRuntimeMode: 'on_demand' } });
    session.lastActivityAt = new Date(Date.now() - 40 * 60_000).toISOString();
    await AgentFloor.create({ id: uuidv7(), workspace_id: workspace.id, name: 'Development', branch: 'orkestrai/dev', path: '/not-a-real-worktree', status: 'active' });
    const service = new AgentRuntimeService();
    const sleep = vi.spyOn(service, 'sleep');
    await supervisorTick(service);
    expect(sleep).toHaveBeenCalledWith(workspace.id, node.id, 'idle');
    expect(deliver).not.toHaveBeenCalled();
  });

  it.each(['done', 'review'])('does not invent work when the board only contains %s cards', async (status) => {
    const { deliver } = await setupLeader(status);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it('ignores archived backlog and suspended workspaces', async () => {
    const { workspace, taskId, deliver } = await setupLeader();
    await AgentBoardTask.query().where('id', taskId).update({ archived_at: new Date().toISOString() });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
    await AgentBoardTask.query().where('id', taskId).update({ archived_at: null });
    await workspaceRepository.setWorkspaceSuspended(workspace.id, true);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it.each(['waiting_input', 'waiting_permission', 'blocked', 'error'] as const)('respects %s without submitting another prompt', async (state) => {
    const { workspace, node, deliver } = await setupLeader();
    await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state, action: 'needs:user' });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it.each(['waiting_input', 'waiting_permission', 'blocked'] as const)('does not let a task-scoped %s park unrelated authorized work', async (state) => {
    const { workspace, node, taskId, deliver, session } = await setupLeader();
    await AgentBoardTask.query().where('id', taskId).update({ assignee_node_id: node.id });
    await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, taskId, state, action: 'One card needs an owner decision' });
    const runnableId = uuidv7();
    await AgentBoardTask.create({ id: runnableId, workspace_id: workspace.id, title: 'Independent authorized work', status: 'todo', created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
    expect(deliver.mock.calls[0][0].message).toContain(runnableId);
    expect(deliver.mock.calls[0][0].message).toContain('nao bloqueia');
    expect(await agentRuntimeService.supervisionStillRelevant(workspace.id, node.id,
      (await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id))?.metadata.workFingerprint,
      session.id)).toBe(true);
  });

  it('stays quiet when every leader card is waiting for a real owner decision', async () => {
    const { workspace, node, taskId, deliver } = await setupLeader();
    await AgentBoardTask.query().where('id', taskId).update({ assignee_node_id: node.id });
    const otherId = uuidv7();
    await AgentBoardTask.create({ id: otherId, workspace_id: workspace.id, title: 'Also needs owner', status: 'doing', assignee_node_id: node.id, created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    for (const id of [taskId, otherId]) await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id,
      taskId: id, state: 'waiting_permission', action: 'Explicit owner-only action' });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it('does not let an old unscoped owner wait veto a new task brief', async () => {
    const { workspace, node, deliver } = await setupLeader();
    await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'waiting_input', action: 'Old decision' });
    const now = Date.now() + 1000;
    await AgentBoardTask.create({ id: uuidv7(), workspace_id: workspace.id, title: 'New owner brief', status: 'todo', created_by: 'user',
      created_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString() });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
  });

  it('does not confuse quiet output with a running or unknown provider turn', async () => {
    const { complete, deliver, ready, session } = await setupLeader();
    complete.mockResolvedValue(false);
    await supervisorTick(new AgentRuntimeService());
    complete.mockResolvedValue(null);
    await supervisorTick(new AgentRuntimeService());
    complete.mockResolvedValue(true);
    ready.mockReturnValue(false); // human draft, startup gate or pending delivery
    await supervisorTick(new AgentRuntimeService());
    ready.mockReturnValue(true);
    session.lastActivityAt = new Date().toISOString();
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it('cancels a queued reminder when the last card is completed', async () => {
    const { workspace, node, deliver, taskId } = await setupLeader();
    deliver.mockImplementation(async (input) => {
      await AgentBoardTask.query().where('id', taskId).update({ status: 'done' });
      expect(await input.isStillRelevant!()).toBe(false);
      throw Object.assign(new Error('Obsolete'), { code: 'PTY_DELIVERY_OBSOLETE' });
    });
    await supervisorTick(new AgentRuntimeService());
    expect(await controlCenterRepository.latestLeaderSupervision(workspace.id, node.id)).toMatchObject({ state: 'failed', metadata: { cancelled: true } });
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
  });

  it('does not blindly retry an unconfirmed delivery after the cooldown', async () => {
    const { deliver, workspace, node } = await setupLeader();
    // Use the real post-submission error, not an arbitrary transport failure
    // that the inbox is explicitly allowed to retry before submission.
    deliver.mockRejectedValue(new Error('Transcript confirmation timed out'));
    await supervisorTick(new AgentRuntimeService());
    await agentInboxService.drain(workspace.id, node.id);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 360_000);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).toHaveBeenCalledOnce();
  });

  it('respects the emergency stop even with unfinished cards and a live leader', async () => {
    const { workspace, deliver } = await setupLeader();
    await autonomyPolicyService.emergencyStop(workspace.id);
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
  });

  it('does not send duplicate reminders while another tick is waiting for confirmation', async () => {
    const { deliver } = await setupLeader();
    let finish!: () => void;
    deliver.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve; }));
    const service = new AgentRuntimeService();
    await (service as unknown as { tick(): Promise<void> }).tick();
    await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
    await (service as unknown as { tick(): Promise<void> }).tick();
    expect(deliver).toHaveBeenCalledOnce();
    finish();
    await supervisorTick(service);
  });

  it('recovers a disconnected interactive leader with pending work through the bounded wake queue', async () => {
    const {workspace,node,session}=await setupLeader();session.exited=true;
    const service=new AgentRuntimeService();const wake=vi.spyOn(service,'wake').mockResolvedValue({} as never);
    await supervisorTick(service);await vi.waitFor(()=>expect(wake).toHaveBeenCalledWith(workspace.id,node.id,false));
    service.stopSupervisor();
  });

  it('does not wake manually sleeping leaders just because the board has work', async () => {
    const { session, deliver, workspace, node } = await setupLeader();
    await workspaceRepository.updateNode(node.id, { payload: { ...node.payload, maestro: true, agentRuntimeSleepReason: 'manual' } });
    session.exited = true;
    const ensure = vi.spyOn(ptySessionManager, 'create');
    await supervisorTick(new AgentRuntimeService());
    expect(deliver).not.toHaveBeenCalled();
    expect(ensure).not.toHaveBeenCalled();
  });

  it('reminds an idle specialist about its open card at most twice, and never while it waits', async () => {
    const start = Date.parse('2026-10-10T03:00:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'], now: start });
    const { workspace, node } = await setup();
    const sessionId = uuidv7();
    await workspaceRepository.updateNode(node.id, { payload: { ...node.payload, sessionId } });
    const session = {
      id: sessionId, workspaceId: workspace.id, nodeId: node.id, provider: 'runtime-test',
      command: '/bin/cat', args: [], cols: 80, rows: 24, cwd: '/tmp', runtimeKey: 'native',
      createdAt: new Date(start - 3_600_000).toISOString(), lastActivityAt: new Date(start).toISOString(),
      exited: false, exitCode: null, waiting: true, hasOutput: true,
    };
    vi.spyOn(ptySessionManager, 'get').mockImplementation((id) => (id === sessionId ? session : null));
    vi.spyOn(ptySessionManager, 'canAcceptAutomaticMessage').mockReturnValue(true);
    vi.spyOn(transcript, 'latestTurnComplete').mockResolvedValue(true);
    vi.spyOn(transcript, 'findPromptInTranscript').mockResolvedValue(null);
    vi.spyOn(usageService, 'getAll').mockResolvedValue([]);
    const deliver = vi.spyOn(agentTerminalDeliveryService, 'deliver').mockResolvedValue();
    const taskId = uuidv7();
    await AgentBoardTask.query().insert({ id: taskId, workspace_id: workspace.id, title: 'Company bio settings', status: 'doing',
      assignee_node_id: node.id, created_by: 'user', created_at: new Date(start).toISOString(), updated_at: new Date(start).toISOString() });
    await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'working', action: 'Wiring the form', taskId });
    const at = (minutes: number) => vi.setSystemTime(start + minutes * 60_000);
    const nudge = async () => {
      const sent = await agentRuntimeService.nudgeIdleAssignee(workspace.id, node.id);
      await agentInboxService.drain(workspace.id, node.id);
      return sent;
    };
    try {
      at(5);
      await expect(nudge()).resolves.toBe(false);

      at(15);
      await expect(nudge()).resolves.toBe(true);
      expect(deliver).toHaveBeenCalledTimes(1);
      expect(deliver.mock.calls[0][0].message).toContain('idle card');
      expect(deliver.mock.calls[0][0].message).toContain(`orkestrai task done ${taskId}`);
      // Nothing happened since: no second reminder.
      at(40);
      await expect(nudge()).resolves.toBe(false);

      // The agent worked again and went idle again: one more reminder, then none.
      at(41);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'working', action: 'Back on the form', taskId });
      session.lastActivityAt = new Date(start + 41 * 60_000).toISOString();
      at(55);
      await expect(nudge()).resolves.toBe(true);
      at(56);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'working', action: 'Still on it', taskId });
      session.lastActivityAt = new Date(start + 56 * 60_000).toISOString();
      at(90);
      await expect(nudge()).resolves.toBe(false);
      expect(deliver).toHaveBeenCalledTimes(2);

      // A new card: waiting on a teammate's answer is not idling.
      const other = uuidv7();
      await AgentBoardTask.query().where('id', taskId).update({ status: 'done' });
      at(100);
      await AgentBoardTask.query().insert({ id: other, workspace_id: workspace.id, title: 'Logo upload', status: 'doing',
        assignee_node_id: node.id, created_by: 'user', created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'working', action: 'Uploading', taskId: other });
      session.lastActivityAt = new Date(start + 100 * 60_000).toISOString();
      const teammate = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Teammate', payload: { command: '/bin/cat' } });
      const askId = uuidv7();
      await controlCenterService.recordDelivery({ messageId: askId, workspaceId: workspace.id, fromNodeId: node.id, toNodeId: teammate.id,
        state: 'queued', content: 'Which endpoint?', metadata: { inbox: true, kind: 'ask' } });
      at(115);
      await expect(nudge()).resolves.toBe(false);
      await controlCenterService.recordInboxTransition(askId, { state: 'replied', metadata: { inbox: true, kind: 'ask' } });
      await expect(nudge()).resolves.toBe(true);

      // A specialist that reported it is waiting is never reminded.
      at(116);
      await controlCenterService.recordActivity({ workspaceId: workspace.id, nodeId: node.id, state: 'waiting_input', action: 'Need the logo file', taskId: other });
      session.lastActivityAt = new Date(start + 116 * 60_000).toISOString();
      at(200);
      await expect(nudge()).resolves.toBe(false);

      // The wait belongs to that card, not another executable assignment.
      const next = uuidv7();
      await AgentBoardTask.create({ id: next, workspace_id: workspace.id, title: 'Independent work', status: 'doing',
        assignee_node_id: node.id, created_by: 'user', created_at: new Date(start + 110 * 60_000).toISOString(), updated_at: new Date().toISOString() });
      await controlCenterService.recordDelivery({ messageId: uuidv7(), workspaceId: workspace.id, fromNodeId: node.id, toNodeId: teammate.id,
        state: 'queued', content: 'Question about the blocked card', metadata: { inbox: true, kind: 'ask', taskId: other } });
      await expect(nudge()).resolves.toBe(true);
      expect(deliver.mock.calls.at(-1)![0].message).toContain(`orkestrai task done ${next}`);
    } finally {
      agentInboxService.reset();
    }
  });
});
