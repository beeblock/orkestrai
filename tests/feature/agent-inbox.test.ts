import { ReadBridgeMessageAction } from '$lib/modules/agent-room/application/actions/ReadBridgeMessageAction.js';
import { ReadBridgeMessageDTO } from '$lib/modules/agent-room/application/dto/ReadBridgeMessageDTO.js';
import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { bridgeService } from '$lib/modules/agent-room/application/services/BridgeService.js';
import { agentInboxService, AgentInboxService, ownerFixableBotFailure } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botStatusService } from '$lib/modules/agent-room/application/services/BotStatusService.js';
import { agentTerminalDeliveryService } from '$lib/modules/agent-room/application/services/AgentTerminalDeliveryService.js';
import { taskExecutionRepository } from '$lib/modules/agent-room/infrastructure/repositories/TaskExecutionRepository.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { roleService } from '$lib/modules/agent-room/application/services/RoleService.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { attentionService } from '$lib/modules/agent-room/application/services/AttentionService.js';
import { agentLearningService } from '$lib/modules/agent-room/application/services/AgentLearningService.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { ptySessionManager, type PtySessionInfo } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.ts';
import * as transcript from '$lib/modules/agent-room/infrastructure/transcript/AgentTranscript.js';
import { AgentMessageEnvelope } from '$lib/modules/agent-room/domain/models/AgentMessageEnvelope.js';
import { AgentBoardTask } from '$lib/modules/agent-room/domain/models/AgentBoardTask.js';

type FakeSession = PtySessionInfo & { ready: boolean };

describe('Agent inbox', () => {
  useSvelarTest({ refreshDatabase: true });

  const sessions = new Map<string, FakeSession>();
  const prompts: Array<{ nodeId: string; message: string }> = [];
  let replies: Map<string, string>;

  async function team(size = 3) {
    const workspace = await workspaceRepository.createWorkspace({ name: 'inbox', workingDir: '/tmp' });
    const nodes: Record<string, string> = {};
    const titles = ['Lider', 'Web', 'Mobile', ...Array.from({ length: Math.max(0, size - 3) }, (_, index) => `Specialist ${index + 1}`)];
    for (const title of titles) {
      const sessionId = uuidv7();
      const node = await workspaceRepository.createNode({
        workspaceId: workspace.id,
        type: 'terminal',
        title,
        payload: { command: 'codex', provider: 'codex', sessionId, maestro: title === 'Lider' },
      });
      sessions.set(sessionId, {
        id: sessionId, workspaceId: workspace.id, nodeId: node.id, provider: 'codex', command: 'codex', args: [],
        cols: 80, rows: 24, cwd: '/tmp', transcriptCwd: '/tmp', runtimeKey: 'native', agentSessionId: `conversation-${title}`,
        createdAt: new Date(Date.now() - 600_000).toISOString(), lastActivityAt: new Date().toISOString(),
        exited: false, exitCode: null, waiting: true, hasOutput: true, ready: true,
      });
      nodes[title] = node.id;
    }
    return { workspace, nodes };
  }

  function session(nodeId: string): FakeSession {
    return [...sessions.values()].find((item) => item.nodeId === nodeId)!;
  }

  beforeEach(() => {
    sessions.clear();
    prompts.length = 0;
    replies = new Map();
    agentInboxService.reset();
    vi.spyOn(ptySessionManager, 'get').mockImplementation((id) => sessions.get(id) ?? null);
    vi.spyOn(ptySessionManager, 'canAcceptAutomaticMessage').mockImplementation((id) => Boolean(sessions.get(id)?.ready));
    vi.spyOn(transcript, 'latestTurnComplete').mockResolvedValue(true);
    vi.spyOn(transcript, 'latestTurnBoundary').mockResolvedValue({ ready: true, startedAt: null, finishedAt: null });
    vi.spyOn(transcript, 'findPromptInTranscript').mockResolvedValue(null);
    vi.spyOn(transcript, 'findReplyToPrompt').mockImplementation(async (_provider, _cwd, sessionId, prompt) => {
      const text = [...replies.entries()].find(([key]) => sessionId === key && prompt.length > 0)?.[1];
      return text ? { sessionId: String(sessionId), text, complete: true } : null;
    });
    vi.spyOn(agentTerminalDeliveryService, 'deliver').mockImplementation(async (input) => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
    });
  });

  afterEach(async () => {
    // Let in-flight drains finish against this test's mocks before resetting.
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
    agentInboxService.reset();
    vi.restoreAllMocks();
  });

  function externalReceipt() { return { clientId: randomBytes(16).toString('hex'), requestId: randomBytes(16).toString('hex'), receipt: randomBytes(32).toString('hex') }; }
  const readExternal = (workspaceId: string, external: ReturnType<typeof externalReceipt>, waitMs = 0, signal?: AbortSignal) =>
    new ReadBridgeMessageAction().execute(new ReadBridgeMessageDTO(workspaceId, null, { external, waitMs }, signal));

  it('keeps a customer message waiting, not failed, while the owner fixes the bot model, and sends it once the model changes', async () => {
    expect(['BOT_PUBLIC_RUNTIME_UNVERIFIED', 'BOT_PUBLIC_MANAGED_SETTINGS_UNSUPPORTED', 'Claude AI usage limit reached', 'Not authenticated: login required'].every(ownerFixableBotFailure)).toBe(true);
    expect(['BOT_PUBLIC_OUTPUT_BLOCKED', 'BOT_PUBLIC_GRANT_REVOKED', 'ECONNRESET', undefined].some(ownerFixableBotFailure)).toBe(false);
    const { workspace, nodes } = await team();
    const bot = await workspaceRepository.getNode(nodes.Web);
    await workspaceRepository.updateNode(nodes.Web, { payload: { ...(bot!.payload as object), personalBot: true } as never });
    const waiting = vi.spyOn(botStatusService, 'waiting').mockResolvedValue(undefined);
    const failure = vi.spyOn(channelService, 'modelFailure');
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async () => { throw new Error('BOT_PUBLIC_RUNTIME_UNVERIFIED'); });
    const envelope = await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: nodes.Web, kind: 'owner', content: 'Pedido 970178 travou', metadata: { via: 'whatsapp' } });
    await agentInboxService.drain(workspace.id, nodes.Web);
    let stored = await controlCenterRepository.findEnvelope(envelope.id);
    expect(stored).toMatchObject({ state: 'queued', error: 'BOT_PUBLIC_RUNTIME_UNVERIFIED' });
    expect(stored!.metadata).toMatchObject({ heldFor: 'BOT_PUBLIC_RUNTIME_UNVERIFIED', heldUntil: expect.any(String) });
    expect(waiting).toHaveBeenCalledWith(workspace.id, nodes.Web, 'BOT_PUBLIC_RUNTIME_UNVERIFIED');
    // The customer is never told the owner's setup problem.
    expect(failure).not.toHaveBeenCalled();
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts).toHaveLength(0);
    // The owner switches the model: the waiting message goes at once.
    expect(await agentInboxService.releaseHeld(workspace.id, nodes.Web)).toBe(1);
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts.map(prompt => prompt.message).join('\n')).toContain('Pedido 970178 travou');
    stored = await controlCenterRepository.findEnvelope(envelope.id);
    expect(stored!.state).not.toBe('failed');
  });

  it('does not hold a Canvas agent that is not a bot', async () => {
    const { workspace, nodes } = await team();
    const waiting = vi.spyOn(botStatusService, 'waiting').mockResolvedValue(undefined);
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async () => { throw new Error('BOT_PUBLIC_RUNTIME_UNVERIFIED'); });
    const envelope = await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: nodes.Mobile, kind: 'owner', content: 'Plain agent work' });
    await agentInboxService.drain(workspace.id, nodes.Mobile);
    expect((await controlCenterRepository.findEnvelope(envelope.id))!.metadata.heldUntil).toBeUndefined();
    expect(waiting).not.toHaveBeenCalled();
  });

  it('keeps a private external return address and a late answer without a Canvas sender', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false;
    const external = externalReceipt();
    const asked = await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'External question', external, timeoutMs: 25, busyGraceMs: 15 });
    expect(asked).toMatchObject({ externalReply: true, delivered: false, replyConfirmed: false });
    const saved = await controlCenterRepository.findEnvelope(asked.messageId);
    expect(saved?.fromNodeId).toBeNull();
    expect(JSON.stringify(saved)).not.toContain(external.receipt);
    expect(await readExternal(workspace.id, external)).toMatchObject({ deliveryState: 'queued', replyConfirmed: false });
    await bridgeService.reply(workspace.id, { from: nodes.Web, messageId: asked.messageId, message: 'Actual answer' });
    expect(await readExternal(workspace.id, external)).toMatchObject({ reply: 'Actual answer', replyConfirmed: true });
    expect(await controlCenterRepository.inboxEnvelopes(nodes.Lider, ['queued', 'sent', 'delivered'])).toEqual([]);
  });

  it('deduplicates simultaneous external retries without holding the transaction while waiting', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false;
    const external = externalReceipt();
    const input = { to: nodes.Web, message: 'One question', external, timeoutMs: 25, busyGraceMs: 15 };
    const results = await Promise.all([bridgeService.ask(workspace.id, input), bridgeService.ask(workspace.id, input)]);
    expect(results[0].messageId).toBe(results[1].messageId);
    expect(await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered'])).toHaveLength(1);
    await expect(bridgeService.ask(workspace.id, { ...input, message: 'Changed question' })).rejects.toThrow('already in use');
    await expect(bridgeService.ask(workspace.id, { ...input, external: { ...external, receipt: '0'.repeat(64) } })).rejects.toThrow('already in use');
  });

  it('isolates external callers, workspaces and native senders', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false;
    const external = externalReceipt();
    const asked = await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Private question', external, timeoutMs: 25 });
    const other = await workspaceRepository.createWorkspace({ name: 'other', workingDir: '/tmp' });
    for (const [workspaceId, credential] of [[workspace.id, externalReceipt()], [workspace.id, { ...external, receipt: '0'.repeat(64) }], [other.id, external]] as const) {
      await expect(readExternal(workspaceId, credential)).rejects.toThrow('not found');
    }
    await expect(new ReadBridgeMessageAction().execute(new ReadBridgeMessageDTO(workspace.id, nodes.Lider,
      { messageId: asked.messageId, waitMs: 0 }))).rejects.toThrow('not found');
  });

  it('does not copy a combined structured answer between external callers', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false;
    const a = externalReceipt(), b = externalReceipt();
    const first = await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Question A', external: a, timeoutMs: 25 });
    const second = await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Question B', external: b, timeoutMs: 25 });
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementation(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message }); session(input.nodeId).ready = false;
    });
    session(nodes.Web).ready = true; await agentInboxService.sweepNow();
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain(first.messageId);
    expect(prompts[0].message).not.toContain(second.messageId);
    replies.set(session(nodes.Web).agentSessionId!, 'Only the answer to A');
    await agentInboxService.sweepNow();
    expect(await readExternal(workspace.id, a)).toMatchObject({ replyConfirmed: true, reply: 'Only the answer to A' });
    expect(await readExternal(workspace.id, b)).toMatchObject({ replyConfirmed: false, deliveryState: 'queued' });
  });

  it('does not withdraw an external queued message when its HTTP caller disconnects', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false;
    const external = externalReceipt(); const abort = new AbortController();
    const waiting = bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Keep queued', external, timeoutMs: 25_000, busyGraceMs: 25_000, signal: abort.signal });
    await vi.waitFor(async () => expect((await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued']))).toHaveLength(1));
    abort.abort(); await expect(waiting).rejects.toThrow('cancelled');
    expect(await readExternal(workspace.id, external)).toMatchObject({ deliveryState: 'queued', replyConfirmed: false });
    const abortRead = new AbortController(); const reading = readExternal(workspace.id, external, 25_000, abortRead.signal);
    abortRead.abort(); await expect(reading).rejects.toThrow('cancelled');
    expect(await readExternal(workspace.id, external)).toMatchObject({ deliveryState: 'queued' });
  });

  it('reactivates an external queued request when its result is read after a Core restart', async () => {
    const { workspace, nodes } = await team(); session(nodes.Web).ready = false; const external = externalReceipt();
    await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Resume this saved ask', external, timeoutMs: 25 });
    agentInboxService.reset(); session(nodes.Web).ready = true;
    await readExternal(workspace.id, external);
    await vi.waitFor(() => expect(prompts.filter(prompt => prompt.nodeId === nodes.Web)).toHaveLength(1));
    expect(await readExternal(workspace.id, external)).toMatchObject({ deliveryState: 'delivered' });
  });

  it('captures an external structured answer after the Core watcher is recreated', async () => {
    const { workspace, nodes } = await team(); const external = externalReceipt();
    const asked = await bridgeService.ask(workspace.id, { to: nodes.Web, message: 'Answer outside Canvas', external, timeoutMs: 100 });
    await agentInboxService.sweepNow();
    expect(prompts.some(prompt => prompt.message.includes(`orkestrai reply ${asked.messageId}`))).toBe(true);
    expect(await controlCenterRepository.findEnvelope(asked.messageId)).toMatchObject({ state: 'delivered' });
    agentInboxService.reset();
    replies.set(session(nodes.Web).agentSessionId!, 'Saved structured response');
    expect(await readExternal(workspace.id, external)).toMatchObject({ replyConfirmed: true, reply: 'Saved structured response' });
    expect(prompts.filter(prompt => prompt.nodeId === nodes.Web)).toHaveLength(1);
  });

  it('finds owner input beyond fifty older non-task messages before applying the claim limit', async () => {
    const { workspace, nodes } = await team();
    const created = new Date(Date.now() - 60_000).toISOString();
    const ownerId = uuidv7();
    await AgentMessageEnvelope.query().insertMany([
      ...Array.from({ length: 55 }, (_, i) => ({ id: uuidv7(), workspace_id: workspace.id,
        from_node_id: nodes.Web, to_node_id: nodes.Lider, kind: 'reply', state: 'queued', content: `Older update ${i}`,
        content_hash: `reply-${i}`, metadata_json: JSON.stringify({ inbox: true }), created_at: created, updated_at: created })),
      { id: ownerId, workspace_id: workspace.id, from_node_id: null, to_node_id: nodes.Lider,
        kind: 'owner', state: 'queued', content: 'Please answer the owner first', content_hash: 'owner-late',
        metadata_json: JSON.stringify({ inbox: true }), created_at: new Date().toISOString(), updated_at: new Date().toISOString() },
    ]);
    const claimed = await agentInboxService.claim(workspace.id, nodes.Lider, 1);
    expect(claimed.items.map(item => item.messageId)).toEqual([ownerId]);
    expect(claimed.remaining).toBe(55);
  });

  it('drains the owner queue after a managed tool-only turn ends, without terminal input', async () => {
    const { workspace, nodes } = await team();
    const recipient = session(nodes.Lider); recipient.provider = 'shared';
    const at = new Date().toISOString();
    const records: unknown[] = [
      {type:'user',timestamp:at,message:{role:'user',content:[{type:'text',text:'Inspect.'}]}},
      {type:'assistant',timestamp:at,message:{role:'assistant',content:[],stop_reason:'tool_use'}},
      {type:'guest-tool',timestamp:at,name:'canvas_list',summary:'Completed.'},
    ];
    vi.mocked(transcript.latestTurnBoundary).mockImplementation(async () => transcript.parseLatestTurnBoundary('orkestrai-jsonl',records.map(row=>JSON.stringify(row)).join('\n')));
    await agentInboxService.enqueue({workspaceId:workspace.id,toNodeId:nodes.Lider,kind:'owner',content:'Next owner task'});
    await agentInboxService.drain(workspace.id,nodes.Lider);
    expect(prompts).toHaveLength(0);
    records.push({type:'assistant',timestamp:new Date().toISOString(),message:{role:'assistant',content:[{type:'text',text:''}],stop_reason:'end_turn'}});
    await agentInboxService.drain(workspace.id,nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain('Next owner task');
  });

  it('includes canonical memory context in an owner message without an extra agent turn', async () => {
    const { workspace, nodes } = await team();
    const context = vi.spyOn(agentLearningService, 'context').mockResolvedValue('SOURCED_MEMORY_CONTEXT');
    await channelService.postOwner(workspace.id, `dm:${nodes.Lider}`, { body: 'Use the existing deployment decision.' });
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain('SOURCED_MEMORY_CONTEXT');
    expect(context).toHaveBeenCalledWith(workspace.id, nodes.Lider, expect.stringContaining('existing deployment decision'));
  });

  it.each(['failed', 'stalled'])('delivers owner messages even when optional memory lookup is %s', async (failure) => {
    const { workspace, nodes } = await team();
    const lookup = vi.spyOn(agentLearningService, 'context');
    if (failure === 'failed') lookup.mockRejectedValue(new Error('Temporary memory read failure'));
    else lookup.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    await channelService.postOwner(workspace.id, `dm:${nodes.Lider}`, { body: 'Please reply now.' });
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain('Please reply now.');
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it.each(['telegram', 'slack'])('does not attach internal owner memory to %s input', async (via) => {
    const { workspace, nodes } = await team();
    const context = vi.spyOn(agentLearningService, 'context').mockResolvedValue('INTERNAL_OWNER_MEMORY');
    await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: nodes.Lider, kind: 'owner', content: 'External chat message', metadata: { via } });
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain('External chat message');
    expect(prompts[0].message).not.toContain('INTERNAL_OWNER_MEMORY');
    expect(context).not.toHaveBeenCalled();
  });

  it('delivers to an idle agent and returns the answer from its transcript', async () => {
    const { workspace, nodes } = await team();
    const pending = bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint usar?', timeoutMs: 10_000 });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(prompts[0].message).toMatch(/^\[orkestrai:message:[0-9a-f-]+\] Mensagem de Web: Qual endpoint usar\?/);
    expect(prompts[0].message).toContain('orkestrai reply');
    replies.set('conversation-Lider', 'Use /api/v2/company.');
    await agentInboxService.sweepNow();
    await expect(pending).resolves.toMatchObject({ deliveryState: 'replied', replyConfirmed: true, reply: 'Use /api/v2/company.', inbox: true });
  });

  it('never blocks the sender on a busy agent and delivers everything in one prompt at its turn boundary', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const startedAt = Date.now();
    const [web, mobile] = await Promise.all([
      bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Backend pronto para revisão', busyGraceMs: 50 }),
      bridgeService.ask(workspace.id, { from: nodes.Mobile, to: nodes.Lider, message: 'Mobile pronto para revisão', busyGraceMs: 50 }),
    ]);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(web).toMatchObject({ deliveryState: 'queued', delivered: false, inbox: true });
    expect(mobile).toMatchObject({ deliveryState: 'queued', delivered: false, inbox: true });
    expect(prompts).toHaveLength(0);

    session(nodes.Lider).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(prompts[0].message).toContain('[orkestrai:inbox] 2 mensagens');
    expect(prompts[0].message).toContain('Backend pronto para revisão');
    expect(prompts[0].message).toContain('Mobile pronto para revisão');
    const delivered = await controlCenterRepository.inboxEnvelopes(nodes.Lider, ['delivered']);
    expect(delivered.map((envelope) => envelope.id).sort()).toEqual([web.messageId, mobile.messageId].sort());
  });

  it('shows the owner a message as queued until the busy agent receives it', async () => {
    const { workspace, nodes } = await team();
    const frames: Array<Record<string, unknown>> = [];
    const scope = globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void };
    const previous = scope.__orkestraiBroadcast;
    scope.__orkestraiBroadcast = (frame) => { frames.push(frame); };
    try {
      session(nodes.Lider).ready = false;
      const { message } = await channelService.postOwner(workspace.id, `dm:${nodes.Lider}`, { body: 'A mensagem chegou?' });
      expect(message.meta).toEqual({ deliverTo: [nodes.Lider] });
      await agentInboxService.drain(workspace.id, nodes.Lider);
      expect(prompts).toHaveLength(0);
      expect((await channelRepository.find(workspace.id, message.id))?.meta.deliveredAt).toBeUndefined();

      session(nodes.Lider).ready = true;
      await agentInboxService.drain(workspace.id, nodes.Lider);

      expect(prompts).toHaveLength(1);
      const delivered = await channelRepository.find(workspace.id, message.id);
      expect(delivered?.meta).toMatchObject({ deliverTo: [nodes.Lider], deliveredAt: expect.any(String) });
      expect(frames.filter((frame) => frame.type === 'channelMessage').map((frame) => (frame.message as { meta: Record<string, unknown> }).meta.deliveredAt ?? null))
        .toEqual([null, delivered?.meta.deliveredAt]);
      expect(await channelRepository.markDelivered(workspace.id, message.id, new Date().toISOString())).toBeNull();
    } finally {
      scope.__orkestraiBroadcast = previous;
    }
  });

  it('sends a teammate question to the leader, who decides it without the owner', async () => {
    const { workspace, nodes } = await team();
    const question = await channelService.askOwner(workspace.id, { nodeId: nodes.Web, title: 'Web' }, { question: 'O disco caiu para 1 GB; libero espaço ou paro?', options: ['Liberar', 'Parar'] });
    expect(question.meta).toMatchObject({ awaiting: 'leader', leaderNodeId: nodes.Lider, leaderTitle: 'Lider' });
    // Nothing waits for the owner: the leader decides.
    expect(await attentionService.list({ workspaceId: workspace.id })).toEqual([]);
    expect((await channelService.listChannels(workspace.id)).channels.find((channel) => channel.id === `dm:${nodes.Web}`)?.openQuestions).toBe(0);
    await agentInboxService.drain(workspace.id, nodes.Lider);
    const copy = prompts.find((prompt) => prompt.nodeId === nodes.Lider)?.message ?? '';
    expect(copy).toContain(`orkestrai close-question ${question.id}`);
    expect(copy).toContain(`orkestrai escalate-question ${question.id}`);
    expect(copy).toContain('O disco caiu para 1 GB');

    await expect(channelService.closeQuestion(workspace.id, question.id, { nodeId: nodes.Mobile, title: 'Mobile' }, { body: 'Pode seguir.' }))
      .rejects.toThrow('Só o líder ou o agente que perguntou');
    const { message, delivered } = await channelService.closeQuestion(workspace.id, question.id, { nodeId: nodes.Lider, title: 'Lider' }, { body: 'Já liberei 16 GB; pode seguir.' });
    expect(delivered).toBe(true);
    expect(message).toMatchObject({ kind: 'answer', authorKind: 'agent', authorNodeId: nodes.Lider, replyToId: question.id, meta: { closedBy: 'leader', authorTitle: 'Lider' } });
    expect((await channelRepository.find(workspace.id, question.id))?.answeredAt).toEqual(expect.any(String));
    expect((await attentionService.list({ workspaceId: workspace.id })).filter((item) => item.sourceId === question.id)).toEqual([]);
    await expect(channelService.closeQuestion(workspace.id, question.id, { nodeId: nodes.Lider, title: 'Lider' }, { body: 'De novo.' })).rejects.toThrow('já foi respondida');

    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts.find((prompt) => prompt.nodeId === nodes.Web)?.message).toContain('Resposta do líder Lider à sua pergunta ao dono');
  });

  it('lets only the leader bring a question to the owner, and asks the owner directly without a leader', async () => {
    const { workspace, nodes } = await team();
    const question = await channelService.askOwner(workspace.id, { nodeId: nodes.Web, title: 'Web' }, { question: 'Assino o plano pago do provedor?' });
    await expect(channelService.escalateQuestion(workspace.id, question.id, { nodeId: nodes.Mobile, title: 'Mobile' }, { note: 'Gasto' }))
      .rejects.toThrow('Só o líder');
    const escalated = await channelService.escalateQuestion(workspace.id, question.id, { nodeId: nodes.Lider, title: 'Lider' }, { note: 'Gasto mensal novo' });
    expect(escalated.meta).toMatchObject({ awaiting: 'owner', escalationNote: 'Gasto mensal novo', escalatedBy: 'Lider' });
    const [item] = await attentionService.list({ workspaceId: workspace.id });
    expect(item).toMatchObject({ sourceId: question.id, nodeId: nodes.Web, title: 'Assino o plano pago do provedor? — Gasto mensal novo' });
    await expect(channelService.escalateQuestion(workspace.id, question.id, { nodeId: nodes.Lider, title: 'Lider' }, { note: 'De novo' }))
      .rejects.toThrow('já está com o dono');

    const solo = await workspaceRepository.createWorkspace({ name: 'solo', workingDir: '/tmp' });
    const agent = await workspaceRepository.createNode({ workspaceId: solo.id, type: 'terminal', title: 'Sozinho', payload: { provider: 'codex' } });
    const direct = await channelService.askOwner(solo.id, { nodeId: agent.id, title: 'Sozinho' }, { question: 'Posso seguir?' });
    expect(direct.meta.awaiting).toBeUndefined();
    expect((await attentionService.list({ workspaceId: solo.id })).map((entry) => entry.sourceId)).toEqual([direct.id]);
  });

  it('lets the asker withdraw its question and drops the leader copy once the owner answered', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const withdrawn = await channelService.askOwner(workspace.id, { nodeId: nodes.Web, title: 'Web' }, { question: 'Preciso de outra porta?' });
    const result = await channelService.closeQuestion(workspace.id, withdrawn.id, { nodeId: nodes.Web, title: 'Web' }, { body: 'Não preciso mais: a porta 5199 liberou.' });
    expect(result).toMatchObject({ delivered: false, message: { meta: { closedBy: 'asker' } } });

    const answered = await channelService.askOwner(workspace.id, { nodeId: nodes.Mobile, title: 'Mobile' }, { question: 'Publico na loja?' });
    await channelService.postOwner(workspace.id, `dm:${nodes.Mobile}`, { body: 'Ainda não.', replyToId: answered.id });
    expect(await attentionService.list({ workspaceId: workspace.id })).toEqual([]);

    session(nodes.Lider).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Lider);
    // The copies of both questions are gone; the owner's decision reaches the leader.
    const leader = prompts.filter((prompt) => prompt.nodeId === nodes.Lider).map((prompt) => prompt.message).join('\n');
    expect(leader).not.toContain('close-question');
    expect(leader).toContain('o dono respondeu à pergunta de Mobile ("Publico na loja?"): Ainda não.');
  });

  it('tells the leader what the owner says to a teammate directly, and nothing when it is the leader', async () => {
    const { workspace, nodes } = await team();
    await channelService.postOwner(workspace.id, `dm:${nodes.Web}`, { body: 'A infra precisa seguir a do WhatsApp.' });
    await channelService.postOwner(workspace.id, `dm:${nodes.Lider}`, { body: 'Como está a fila?' });
    await agentInboxService.drain(workspace.id, nodes.Lider);
    const leader = prompts.filter((prompt) => prompt.nodeId === nodes.Lider).map((prompt) => prompt.message).join('\n');
    expect(leader).toContain('o dono mandou uma mensagem direta a Web: "A infra precisa seguir a do WhatsApp."');
    expect(leader).toContain('Como está a fila?');
    expect(leader.match(/Para sua coordenação/g)).toHaveLength(1);
  });

  it('routes a late answer to the asker inbox instead of losing it', async () => {
    const { workspace, nodes } = await team();
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Posso integrar?', timeoutMs: 1_000 });
    expect(result).toMatchObject({ deliveryState: 'delivered', replyConfirmed: false, timedOut: true, inbox: true });

    replies.set('conversation-Lider', 'Sim, integre o andar web.');
    await agentInboxService.sweepNow();
    const original = await controlCenterRepository.findEnvelope(result.messageId);
    expect(original).toMatchObject({ state: 'replied', reply: 'Sim, integre o andar web.' });
    await vi.waitFor(() => expect(prompts.find((prompt) => prompt.nodeId === nodes.Web)?.message)
      .toContain(`Resposta de Lider à sua mensagem ${result.messageId}: Sim, integre o andar web.`));
  });

  it('answers a blocked asker without typing the answer into its terminal again', async () => {
    const { workspace, nodes } = await team();
    const leaderAsk = bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, message: 'Revise o contrato', timeoutMs: 10_000 });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const answer = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Contrato revisado: ok' });
    expect(answer).toMatchObject({ deliveryState: 'delivered', answeredMessageId: expect.any(String) });
    await expect(leaderAsk).resolves.toMatchObject({ deliveryState: 'replied', reply: 'Contrato revisado: ok' });
    expect(prompts.filter((prompt) => prompt.nodeId === nodes.Lider)).toHaveLength(0);
    // The consumed message stays answerable with an explicit reply.
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: answer.messageId, message: 'Obrigado' }))
      .resolves.toMatchObject({ via: 'inbox' });
  });

  it('records an explicit reply exactly once and only from the recipient', async () => {
    const { workspace, nodes } = await team();
    const pending = bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Aprovado?', timeoutMs: 10_000 });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    const messageId = /\[orkestrai:message:([0-9a-f-]+)\]/.exec(prompts[0].message)![1];
    await expect(bridgeService.reply(workspace.id, { from: nodes.Mobile, messageId, message: 'Eu respondo' })).rejects.toThrow('destinatário');
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId, message: 'Aprovado.' })).resolves.toMatchObject({ via: 'waiter' });
    await expect(pending).resolves.toMatchObject({ reply: 'Aprovado.', replyConfirmed: true });
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId, message: 'De novo' })).resolves.toMatchObject({ alreadyAnswered: true });
  });

  it('does not overwrite a recorded answer or pending forward with a late dispatcher receipt', async () => {
    const { workspace, nodes } = await team();
    const queuedEnvelope = await agentInboxService.enqueueDeferred({ workspaceId: workspace.id, toNodeId: nodes.Web, fromNodeId: nodes.Lider, kind: 'ask', content: 'Keep my answer' });
    const before = await controlCenterRepository.findEnvelope(queuedEnvelope.envelope.id);
    await controlCenterRepository.transitionEnvelope(queuedEnvelope.envelope.id, { state: 'replied', reply: 'Confirmed answer', metadata: { ...before!.metadata, forwardPending: true, forwardId: uuidv7() } });
    for (const state of ['sent', 'delivered', 'acknowledged'] as const) {
      expect(await controlCenterRepository.transitionEnvelope(queuedEnvelope.envelope.id, { state, metadata: before!.metadata })).toBeNull();
    }
    expect(await controlCenterRepository.findEnvelope(queuedEnvelope.envelope.id)).toMatchObject({ state: 'replied', reply: 'Confirmed answer', metadata: { forwardPending: true } });
  });

  it('routes an explicit answer to a reply back to its sender', async () => {
    const { workspace, nodes } = await team();
    const question = await bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, message: 'Contrato pronto?', timeoutMs: 1_000 });
    await bridgeService.reply(workspace.id, { from: nodes.Web, messageId: question.messageId, message: 'Sim, GET /api/company.' });
    const [replyToLeader] = await controlCenterRepository.inboxEnvelopes(nodes.Lider, ['queued', 'sent', 'delivered']);
    expect(replyToLeader).toMatchObject({ kind: 'reply', fromNodeId: nodes.Web });
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: replyToLeader.id, message: 'Aprovado, falta o epoch guard.' }))
      .resolves.toMatchObject({ via: 'inbox', to: 'Web' });
    await vi.waitFor(async () => {
      const toWeb = await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered']);
      expect(toWeb.some((envelope) => envelope.kind === 'reply' && envelope.content.includes('Aprovado, falta o epoch guard.'))).toBe(true);
    });
  });

  it('permite comunicacao direta entre nós Pi e OMP preservando remetente e destinatario', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'pi-omp-collab', workingDir: '/tmp' });
    const piSessionId = uuidv7();
    const ompSessionId = uuidv7();

    const piNode = await workspaceRepository.createNode({
      workspaceId: workspace.id,
      type: 'terminal',
      title: 'Pi Agent',
      payload: { command: 'pi', provider: 'pi', sessionId: piSessionId, maestro: true },
    });
    const ompNode = await workspaceRepository.createNode({
      workspaceId: workspace.id,
      type: 'terminal',
      title: 'OMP Agent',
      payload: { command: 'omp', provider: 'omp', sessionId: ompSessionId, maestro: false },
    });

    sessions.set(piSessionId, {
      id: piSessionId, workspaceId: workspace.id, nodeId: piNode.id, provider: 'pi', command: 'pi', args: [],
      cols: 80, rows: 24, cwd: '/tmp', transcriptCwd: '/tmp', runtimeKey: 'native', agentSessionId: 'pi-conv-1',
      createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(),
      exited: false, exitCode: null, waiting: true, hasOutput: true, ready: true,
    });
    sessions.set(ompSessionId, {
      id: ompSessionId, workspaceId: workspace.id, nodeId: ompNode.id, provider: 'omp', command: 'omp', args: [],
      cols: 80, rows: 24, cwd: '/tmp', transcriptCwd: '/tmp', runtimeKey: 'native', agentSessionId: 'omp-conv-1',
      createdAt: new Date().toISOString(), lastActivityAt: new Date().toISOString(),
      exited: false, exitCode: null, waiting: true, hasOutput: true, ready: true,
    });

    const pending = bridgeService.ask(workspace.id, {
      from: piNode.id,
      to: ompNode.id,
      message: 'OMP, preciso da definicao de tipos.',
      timeoutMs: 10_000,
    });

    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    expect(prompts[0].nodeId).toBe(ompNode.id);
    expect(prompts[0].message).toContain('OMP, preciso da definicao de tipos.');

    const messageId = /\[orkestrai:message:([0-9a-f-]+)\]/.exec(prompts[0].message)![1];
    await bridgeService.reply(workspace.id, { from: ompNode.id, messageId, message: 'Tipos gerados com sucesso.' });

    const result = await pending;
    expect(result).toMatchObject({
      replyConfirmed: true,
      reply: 'Tipos gerados com sucesso.',
      deliveryState: 'replied',
    });
  });

  it('hands pending items to a busy agent through any bridge call and never types them afterwards', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Web).ready = false;
    const queued = await bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, message: 'Inclua o upload do logo', busyGraceMs: 50 });
    expect(await agentInboxService.pendingCount(nodes.Web)).toBe(1);
    const claimed = await bridgeService.claimInbox(workspace.id, nodes.Web);
    expect(claimed.items).toEqual([expect.objectContaining({ messageId: queued.messageId, fromTitle: 'Lider', content: 'Inclua o upload do logo', kind: 'ask' })]);
    expect(claimed.remaining).toBe(0);
    session(nodes.Web).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts).toHaveLength(0);
  });

  it('cancels a task message when its task closes before the recipient is free', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Web).ready = false;
    const task = await taskBoardService.create(workspace.id, { title: 'Logo da empresa', assigneeNodeId: nodes.Web, dispatch: false });
    const queued = await bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, message: 'Ajuste o contraste', taskId: task.id, busyGraceMs: 50 });
    await taskBoardService.update(workspace.id, task.id, { status: 'done', notifyCompletion: false });
    session(nodes.Web).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts.filter((prompt) => prompt.message.includes('Ajuste o contraste'))).toHaveLength(0);
    expect(await controlCenterRepository.findEnvelope(queued.messageId)).toMatchObject({ state: 'failed', metadata: expect.objectContaining({ cancelled: true }) });
  });

  it('delivers an assigned todo task question instead of cancelling it as obsolete', async () => {
    const { workspace, nodes } = await team();
    const task = await taskBoardService.create(workspace.id, { title: 'Review the implementation plan', assigneeNodeId: nodes.Web, dispatch: false });
    await taskBoardService.update(workspace.id, task.id, { status: 'todo' });
    await expect(bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Mobile, taskId: task.id, message: 'Work assigned to someone else' })).rejects.toThrow('no longer active');
    const pending = bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, taskId: task.id, message: 'Confirm the plan before starting', timeoutMs: 1_000, busyGraceMs: 50 }).catch(error => error);
    await vi.waitFor(() => expect(prompts.some(prompt => prompt.nodeId === nodes.Web && prompt.message.includes('Confirm the plan'))).toBe(true));
    expect(await pending).toMatchObject({ deliveryState: 'delivered' });
  });

  it('cancels a queued todo question when the card is reassigned', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Web).ready = false;
    const task = await taskBoardService.create(workspace.id, { title: 'Assigned planning question', assigneeNodeId: nodes.Web, dispatch: false });
    await taskBoardService.update(workspace.id, task.id, { status: 'todo' });
    const queued = await bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Web, taskId: task.id, message: 'Review the plan', busyGraceMs: 50 });
    await taskBoardService.update(workspace.id, task.id, { assigneeNodeId: nodes.Mobile });
    session(nodes.Web).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(await controlCenterRepository.findEnvelope(queued.messageId)).toMatchObject({ state: 'failed', metadata: { cancelled: true } });
    expect(prompts.some(prompt => prompt.nodeId === nodes.Web && prompt.message.includes('Review the plan'))).toBe(false);
  });

  it('reconciles a late provider confirmation without sending the prompt twice', async () => {
    const { workspace, nodes } = await team();
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async (input) => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      throw new Error('Transcript confirmation timed out. Delivery is uncertain; inspect the terminal before retrying.');
    });
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Status do build?', timeoutMs: 1_000 });
    expect(result).toMatchObject({ deliveryState: 'queued', delivered: false, timedOut: false });
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'sent', metadata: expect.objectContaining({ unconfirmed: true }) });
    vi.mocked(transcript.findPromptInTranscript).mockResolvedValue({ sessionId: 'conversation-Lider' });
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'delivered' });
    expect(prompts).toHaveLength(1);
  });

  it.each([['Lider', 'Web'], ['Web', 'Lider']])('retains %s → %s after an interrupted terminal and delivers the original envelope to its replacement', async (from, to) => {
    const { workspace, nodes } = await team();
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      throw Object.assign(new Error('Automatic paste interrupted before Enter.'), { code: 'PTY_DELIVERY_UNCONFIRMED' });
    });
    const result = await bridgeService.ask(workspace.id, { from: nodes[from], to: nodes[to], message: 'Keep this exact handoff after interruption', timeoutMs: 1000 });
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'sent', content: 'Keep this exact handoff after interruption' });
    const old = session(nodes[to]); sessions.delete(old.id);
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'queued', content: 'Keep this exact handoff after interruption' });
    const replacement = { ...old, id: uuidv7() }; sessions.set(replacement.id, replacement);
    await workspaceRepository.updateNode(nodes[to], { payload: { command: 'codex', provider: 'codex', sessionId: replacement.id } });
    await agentInboxService.drain(workspace.id, nodes[to]);
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'delivered', content: 'Keep this exact handoff after interruption' });
    expect(prompts).toHaveLength(2);
    expect(prompts.every(prompt => prompt.message.includes('Keep this exact handoff after interruption'))).toBe(true);
  });

  it('checks a saved exact receipt after the PTY disappears instead of duplicating an accepted message', async () => {
    const { workspace, nodes } = await team();
    const target = session(nodes.Lider);
    await workspaceRepository.updateNode(nodes.Lider, { payload: { command: 'codex', provider: 'codex', sessionId: target.id, agentSessionId: target.agentSessionId } });
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      throw Object.assign(new Error('PTY exited before confirmation.'), { code: 'PTY_DELIVERY_UNCONFIRMED' });
    });
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Already accepted before exit', timeoutMs: 1000 });
    sessions.delete(target.id);
    vi.mocked(transcript.findPromptInTranscript).mockResolvedValue({ sessionId: target.agentSessionId! });
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'delivered' });
    expect(transcript.findPromptInTranscript).toHaveBeenCalledWith('codex', '/tmp', target.agentSessionId, expect.any(String), expect.any(Number), expect.any(Object));
    expect(prompts).toHaveLength(1);
  });

  it('never types a submitted prompt again when the provider is slow to record it', async () => {
    const { workspace, nodes } = await team();
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async (input) => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      throw new Error('Transcript confirmation timed out. Delivery is uncertain; inspect the terminal before retrying.');
    });
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Revisão longa', timeoutMs: 1_000 });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000);
    try {
      await agentInboxService.sweepNow();
    } finally {
      clock.mockRestore();
    }
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'sent', metadata: expect.objectContaining({ confirmation: 'pending', unconfirmed: true }) });
    vi.mocked(transcript.findPromptInTranscript).mockResolvedValue({ sessionId: 'conversation-Lider' });
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'delivered', metadata: expect.objectContaining({ confirmation: 'transcript' }) });
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
  });

  it('keeps seven unconfirmed dispatches pending after 41 minutes and accepts their late receipts once', async () => {
    const { workspace, nodes } = await team(7);
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementation(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message }); input.onSubmitted?.({ sessionId: session(input.nodeId).id, length: 1 });
      throw new Error('Transcript confirmation timed out. Delivery is uncertain; inspect the terminal before retrying.');
    });
    const tasks: string[] = [], messages: string[] = [];
    for (const nodeId of Object.values(nodes)) {
      const taskId = uuidv7(), at = new Date().toISOString(); tasks.push(taskId);
      await AgentBoardTask.create({ id: taskId, workspace_id: workspace.id, title: 'Independent delivery', status: 'doing',
        assignee_node_id: nodeId, dependencies_json: '[]', created_by: 'user', created_at: at, updated_at: at });
      const queued = await agentInboxService.enqueueDeferred({ workspaceId: workspace.id, toNodeId: nodeId, kind: 'task', taskId, content: `Implement ${taskId}` });
      messages.push(queued.envelope.id);
      await agentInboxService.drain(workspace.id, nodeId);
    }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 41 * 60_000);
    try { await agentInboxService.sweepNow(); } finally { clock.mockRestore(); }
    for (let index = 0; index < tasks.length; index++) {
      expect(await taskExecutionRepository.current(workspace.id, tasks[index])).toMatchObject({ state: 'dispatching', acceptedAt: null });
      expect(await controlCenterRepository.findEnvelope(messages[index])).toMatchObject({ state: 'sent', metadata: expect.objectContaining({ unconfirmed: true }) });
    }
    expect(prompts).toHaveLength(7);
    vi.mocked(transcript.findPromptInTranscript).mockImplementation(async (_provider, _cwd, id) => ({ sessionId: String(id) }));
    await agentInboxService.sweepNow();
    for (const taskId of tasks) expect(await taskExecutionRepository.current(workspace.id, taskId)).toMatchObject({ state: 'running', acceptedAt: expect.any(String) });
    expect(prompts).toHaveLength(7);
  });

  it('contains a failed submission receipt while confirmation is pending without resending', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Web).ready = false;
    const task = await taskBoardService.create(workspace.id, { title: 'Receipt failure', assigneeNodeId: nodes.Web, dispatch: false, createdBy: 'Web' });
    await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: nodes.Web, kind: 'task', taskId: task.id, content: 'Implement once' });
    vi.spyOn(taskExecutionRepository, 'submitted').mockRejectedValueOnce(new Error('database is locked'));
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementationOnce(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      input.onSubmitted?.({ sessionId: input.sessionId, length: input.message.length });
      await new Promise(resolve => setTimeout(resolve, 25));
    });
    session(nodes.Web).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Web);
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(prompts).toHaveLength(1);
    const envelopes = await controlCenterRepository.inboxEnvelopes(nodes.Web, ['sent']);
    expect(envelopes).toHaveLength(1);
    expect(await taskExecutionRepository.current(workspace.id, task.id)).toMatchObject({ state: 'dispatching' });
  });

  it('requeues an attempt that never reached the provider and delivers it on the next pass', async () => {
    const { workspace, nodes } = await team();
    vi.mocked(agentTerminalDeliveryService.deliver).mockRejectedValueOnce(new Error('Terminal delivery queue timed out. The message was not submitted.'));
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Revisar PR', timeoutMs: 1_000 });
    await vi.waitFor(async () => expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'queued', attempts: 1 }));
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts).toHaveLength(1);
    expect(await controlCenterRepository.findEnvelope(result.messageId)).toMatchObject({ state: 'delivered' });
  });

  it('withdraws a still-queued message when the caller cancels', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const controller = new AbortController();
    const pending = bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Pergunta cancelada', signal: controller.signal, busyGraceMs: 5_000 });
    await vi.waitFor(async () => expect(await agentInboxService.pendingCount(nodes.Lider)).toBe(1));
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
    expect(await agentInboxService.pendingCount(nodes.Lider)).toBe(0);
  });

  it('records an unreachable recipient as a failed message without marking it as an error', async () => {
    const { workspace, nodes } = await team();
    sessions.delete(session(nodes.Mobile).id);
    await workspaceRepository.updateNode(nodes.Mobile, { payload: { command: 'codex', provider: 'codex' } });
    await expect(bridgeService.ask(workspace.id, { from: nodes.Lider, to: nodes.Mobile, message: 'Você está aí?' })).rejects.toThrow();
    const failed = (await controlCenterRepository.listDeliveries(workspace.id)).filter((event) => event.state === 'failed');
    expect(failed).toHaveLength(1);
    expect((await controlCenterRepository.latestActivity(nodes.Mobile))?.state).not.toBe('error');
  });
  it('resumes a task only when the agent was cut off mid-turn by the previous process', async () => {
    const { workspace, nodes } = await team();
    const task = await taskBoardService.create(workspace.id, { title: 'Currency symbol upload', assigneeNodeId: nodes.Web, dispatch: false });
    const toWeb = () => prompts.filter((prompt) => prompt.nodeId === nodes.Web);
    const turns = vi.mocked(transcript.latestTurnComplete);
    const recover = (sessionId: string) => taskBoardService.recoverBlockedTask({
      workspaceId: workspace.id, nodeId: nodes.Web, taskId: task.id, sessionId, previousState: 'working', previousAction: 'Wiring the upload',
    });

    // The turn finished before the restart: nothing to resume.
    turns.mockResolvedValue(true);
    await recover(session(nodes.Web).id);
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(toWeb()).toHaveLength(0);

    // The old process died mid-turn: open without the live start, released with it.
    const restarted = { ...session(nodes.Web), id: uuidv7(), createdAt: new Date().toISOString() };
    sessions.set(restarted.id, restarted);
    await workspaceRepository.updateNode(nodes.Web, { payload: { command: 'codex', provider: 'codex', sessionId: restarted.id } });
    turns.mockImplementation(async (_provider, _cwd, _id, options) => Boolean(options?.processStartedAt));
    await expect(agentInboxService.interruptedTurn(workspace.id, nodes.Web, restarted.id)).resolves.toBe(true);
    await recover(restarted.id);
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(toWeb()).toHaveLength(1);
    expect(toWeb()[0].message).toContain('automatic task recovery');
    expect(toWeb()[0].message).toContain('ended in the middle of this task');
    expect(toWeb()[0].message).toContain('Currency symbol upload');
  });
  it('tells a restored agent to continue a card once, whichever resume path arrives first', async () => {
    const { workspace, nodes } = await team();
    const first = await taskBoardService.create(workspace.id, { title: 'Company logo backend', assigneeNodeId: nodes.Web, dispatch: false });
    const second = await taskBoardService.create(workspace.id, { title: 'Company bio backend', assigneeNodeId: nodes.Web, dispatch: false });
    vi.spyOn(ptySessionManager, 'waitUntilIdle').mockResolvedValue(true);
    vi.mocked(transcript.latestTurnComplete).mockImplementation(async (_provider, _cwd, _id, options) => Boolean(options?.processStartedAt));
    const sessionId = session(nodes.Web).id;
    const toWeb = () => prompts.filter((prompt) => prompt.nodeId === nodes.Web);
    const recover = (taskId: string) => taskBoardService.recoverBlockedTask({
      workspaceId: workspace.id, nodeId: nodes.Web, taskId, sessionId, previousState: 'working', previousAction: null,
    });

    // The recovery of the first card reaches the terminal before the canvas resume.
    await recover(first.id);
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(toWeb().filter((prompt) => prompt.message.includes('automatic task recovery'))).toHaveLength(1);
    await expect(agentInboxService.recoveryDelivered(nodes.Web, first.id, sessionId)).resolves.toBe(true);

    // Resume now joins the durable queue instead of typing a second implementation over the first.
    session(nodes.Web).ready = false;
    await recover(second.id);
    const result = await roleService.applyToTerminal(workspace.id, nodes.Web, 'resume');
    expect(result.tasksDelivered).toBe(1);
    expect(toWeb()).toHaveLength(1);
    const [queued] = await controlCenterRepository.inboxByDedupKey(nodes.Web, `task-recovery:${second.id}:${sessionId}`);
    expect(queued.state).toBe('queued');
    session(nodes.Web).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Web);
    expect(toWeb()).toHaveLength(1);
    await taskBoardService.update(workspace.id,first.id,{status:'done'});
    await agentInboxService.drain(workspace.id,nodes.Web);
    const next = toWeb().filter(prompt=>prompt.message.includes('Company bio backend'));
    expect(next).toHaveLength(1);expect(next[0].message).not.toContain('Company logo backend');
    expect(toWeb().filter(prompt=>prompt.message.includes('automatic task recovery'))).toHaveLength(2);
  });

  it('records and forwards concurrent answers to the same message exactly once', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const asked = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint?', busyGraceMs: 20 });
    const answers = await Promise.all([
      bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: asked.messageId, message: 'Use /api/v2.' }),
      bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: asked.messageId, message: 'Use /api/v3.' }),
    ]);
    expect(answers.filter((answer) => answer.via === 'inbox')).toHaveLength(1);
    expect(answers.filter((answer) => answer.alreadyAnswered)).toHaveLength(1);
    const forwarded = await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered']);
    expect(forwarded.filter((envelope) => envelope.kind === 'reply')).toHaveLength(1);
  });

  it('keeps delivering to other agents while one terminal is slow to accept a prompt', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    session(nodes.Mobile).ready = false;
    await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Revisa o backend?', busyGraceMs: 20 });
    await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Mobile, message: 'Revisa o mobile?', busyGraceMs: 20 });
    let releaseLeader!: () => void;
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementation(async (input) => {
      if (input.nodeId === nodes.Lider) await new Promise<void>((resolvePromise) => { releaseLeader = resolvePromise; });
      prompts.push({ nodeId: input.nodeId, message: input.message });
    });
    session(nodes.Lider).ready = true;
    session(nodes.Mobile).ready = true;
    await (agentInboxService as unknown as { sweep(): Promise<void> }).sweep();
    await vi.waitFor(() => expect(prompts.map((prompt) => prompt.nodeId)).toContain(nodes.Mobile));
    expect(prompts.map((prompt) => prompt.nodeId)).not.toContain(nodes.Lider);
    releaseLeader();
    await vi.waitFor(() => expect(prompts.map((prompt) => prompt.nodeId)).toContain(nodes.Lider));
  });

  it('submits to all 30 agents while six submitted prompts await transcript confirmation', async () => {
    const { workspace, nodes } = await team(30);
    const ids = Object.values(nodes);
    for (const id of ids) session(id).ready = false;
    for (const id of ids) await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: id, kind: 'handoff', content: `Continue ${id}` });
    await Promise.all(ids.map(id => agentInboxService.drain(workspace.id, id)));
    let release!: () => void;
    const confirmation = new Promise<void>(resolve => { release = resolve; });
    const slow = new Set(ids.slice(0, 6));
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementation(async input => {
      prompts.push({ nodeId: input.nodeId, message: input.message });
      input.onSubmitted?.({ sessionId: input.sessionId, length: 0 });
      if (slow.has(input.nodeId)) await confirmation;
    });
    for (const id of ids) session(id).ready = true;
    const runs = ids.map(id => agentInboxService.drain(workspace.id, id));
    try {
      await vi.waitFor(() => expect(new Set(prompts.map(prompt => prompt.nodeId)).size).toBe(30), { timeout: 1500 });
      for (const id of slow) expect(await controlCenterRepository.inboxEnvelopes(id, ['delivered'])).toHaveLength(0);
    } finally {
      release();
      await Promise.all(runs);
    }
    expect(prompts).toHaveLength(30);
  });

  it('keeps at most six terminal submissions active and releases each writer once', async () => {
    const { workspace, nodes } = await team(30);
    const ids = Object.values(nodes);
    for (const id of ids) session(id).ready = false;
    for (const id of ids) await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: id, kind: 'handoff', content: `Continue ${id}` });
    await Promise.all(ids.map(id => agentInboxService.drain(workspace.id, id)));
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let active = 0, peak = 0;
    vi.mocked(agentTerminalDeliveryService.deliver).mockImplementation(async input => {
      active++; peak = Math.max(peak, active);
      await gate;
      active--;
      input.onSubmitted?.({ sessionId: input.sessionId, length: 0 });
      input.onSubmitted?.({ sessionId: input.sessionId, length: 0 });
      prompts.push({ nodeId: input.nodeId, message: input.message });
    });
    for (const id of ids) session(id).ready = true;
    const runs = ids.map(id => agentInboxService.drain(workspace.id, id));
    try { await vi.waitFor(() => expect(active).toBe(6)); }
    finally { release(); await Promise.all(runs); }
    expect(peak).toBe(6);
    expect(prompts).toHaveLength(30);
  });

  it('reports prolonged dispatch or event-loop delays with rate-limited numeric data only', () => {
    const service = new AgentInboxService();
    const internal = service as unknown as { drainStarted: Map<string, number>; reportHealth(now: number): void };
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      internal.reportHealth(1000);
      internal.reportHealth(2500);
      expect(log).not.toHaveBeenCalled();
      internal.drainStarted.set('PRIVATE_NODE_ID', 1000);
      internal.reportHealth(32_000);
      expect(log).toHaveBeenCalledOnce();
      internal.reportHealth(40_000);
      expect(log).toHaveBeenCalledOnce();
      internal.reportHealth(100_000);
      expect(log).toHaveBeenCalledTimes(2);
      const text = String(log.mock.calls[0][0]);
      const metrics = JSON.parse(text.slice('[orkestrai:orchestration-health] '.length));
      expect(metrics).toMatchObject({ oldestDrainMs: 31_000, submitting: 0, waitingForWriter: 0 });
      expect(Object.values(metrics).every(value => typeof value === 'number' && Number.isFinite(value))).toBe(true);
      expect(text).not.toContain('PRIVATE_NODE_ID');
    } finally { service.reset(); log.mockRestore(); }
  });

  it('does not reserve all delivery slots for six stalled transcript readiness reads', async () => {
    const { workspace, nodes } = await team(30);
    const ids = Object.values(nodes);
    for (const id of ids) session(id).ready = false;
    for (const id of ids) await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: id, kind: 'handoff', content: `Continue ${id}` });
    await Promise.all(ids.map(id => agentInboxService.drain(workspace.id, id)));
    let release!: () => void;
    const readiness = new Promise<void>(resolve => { release = resolve; });
    const slow = new Set(ids.slice(0, 6).map(id => session(id).agentSessionId));
    vi.mocked(transcript.latestTurnBoundary).mockImplementation(async (_provider, _cwd, conversation) => {
      if (slow.has(conversation)) await readiness;
      return { ready: true, startedAt: null, finishedAt: null };
    });
    for (const id of ids) session(id).ready = true;
    const runs = ids.map(id => agentInboxService.drain(workspace.id, id));
    try {
      await vi.waitFor(() => expect(prompts).toHaveLength(24), { timeout: 1500 });
    } finally {
      release();
      await Promise.all(runs);
    }
    expect(prompts).toHaveLength(30);
  });

  it('still captures the answer to a question delivered before a restart, without typing it again', async () => {
    const { workspace, nodes } = await team();
    const pending = bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint?', timeoutMs: 200, busyGraceMs: 20 });
    await vi.waitFor(() => expect(prompts).toHaveLength(1));
    await pending.catch(() => undefined);
    const [asked] = await controlCenterRepository.inboxEnvelopes(nodes.Lider, ['delivered']);
    expect(asked).toBeTruthy();

    // Restart: dispatcher memory is gone and the agent resumes in a new terminal.
    agentInboxService.reset();
    const restarted = { ...session(nodes.Lider), id: uuidv7(), createdAt: new Date().toISOString() };
    sessions.set(restarted.id, restarted);
    await workspaceRepository.updateNode(nodes.Lider, { payload: { command: 'codex', provider: 'codex', sessionId: restarted.id, maestro: true } });
    agentInboxService.start();
    await vi.waitFor(() => expect((agentInboxService as unknown as { replyWatches: Map<string, unknown> }).replyWatches.size).toBe(1));

    replies.set('conversation-Lider', 'Use /api/v2/company.');
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(asked.id)).toMatchObject({ state: 'replied', reply: 'Use /api/v2/company.' });
    const toWeb = await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered']);
    expect(toWeb.some((envelope) => envelope.kind === 'reply' && envelope.content.includes('Use /api/v2/company.'))).toBe(true);
    // The question itself was never typed into the leader's terminal again.
    expect(prompts.filter((prompt) => prompt.nodeId === nodes.Lider)).toHaveLength(1);
  });

  it('forwards a recorded answer later when writing it to the asker inbox failed', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const asked = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint?', busyGraceMs: 20 });
    const enqueue = agentInboxService.enqueue.bind(agentInboxService);
    const spy = vi.spyOn(agentInboxService, 'enqueue').mockImplementationOnce(async () => { throw new Error('database is locked'); });
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: asked.messageId, message: 'Use /api/v2.' })).rejects.toThrow('database is locked');
    expect(await controlCenterRepository.findEnvelope(asked.messageId)).toMatchObject({ state: 'replied', metadata: expect.objectContaining({ forwardPending: true }) });
    spy.mockImplementation(enqueue);

    // Retrying the same answer forwards it once; it is not recorded twice.
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: asked.messageId, message: 'Use /api/v2.' }))
      .resolves.toMatchObject({ via: 'inbox' });
    await agentInboxService.sweepNow();
    const forwarded = (await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered'])).filter((envelope) => envelope.kind === 'reply');
    expect(forwarded).toHaveLength(1);
    expect(forwarded[0].content).toContain('Use /api/v2.');
    expect(await controlCenterRepository.findEnvelope(asked.messageId)).toMatchObject({ metadata: expect.objectContaining({ forwardPending: false }) });
  });

  it('recovers a pending forward without any retry, from the dispatcher sweep', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const asked = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint?', busyGraceMs: 20 });
    vi.spyOn(agentInboxService, 'enqueue').mockImplementationOnce(async () => { throw new Error('disk I/O error'); });
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: asked.messageId, message: 'Use /api/v3.' })).rejects.toThrow();
    vi.mocked(agentInboxService.enqueue).mockRestore();
    await agentInboxService.sweepNow();
    const forwarded = (await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered'])).filter((envelope) => envelope.kind === 'reply');
    expect(forwarded).toHaveLength(1);
  });

  it.each(['notice first', 'first question answered'])('restores reply capture for a batch after a restart (%s)', async (shape) => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    let answered: string | null = null;
    if (shape === 'notice first') {
      await agentInboxService.enqueue({ workspaceId: workspace.id, toNodeId: nodes.Lider, kind: 'handoff', content: 'Aviso: build verde.', metadata: { wake: false } });
    } else {
      answered = (await bridgeService.ask(workspace.id, { from: nodes.Mobile, to: nodes.Lider, message: 'Pode revisar o mobile?', busyGraceMs: 20 })).messageId;
    }
    const asked = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Qual endpoint?', busyGraceMs: 20 });
    session(nodes.Lider).ready = true;
    await agentInboxService.drain(workspace.id, nodes.Lider);
    expect(prompts.filter((prompt) => prompt.nodeId === nodes.Lider)).toHaveLength(1);
    if (answered) await bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: answered, message: 'Sim, revisado.' });

    agentInboxService.reset();
    const restarted = { ...session(nodes.Lider), id: uuidv7(), createdAt: new Date().toISOString() };
    sessions.set(restarted.id, restarted);
    await workspaceRepository.updateNode(nodes.Lider, { payload: { command: 'codex', provider: 'codex', sessionId: restarted.id, maestro: true } });
    agentInboxService.start();
    await vi.waitFor(() => expect((agentInboxService as unknown as { replyWatches: Map<string, unknown> }).replyWatches.size).toBe(1));
    replies.set('conversation-Lider', 'Use /api/v2/company.');
    await agentInboxService.sweepNow();
    expect(await controlCenterRepository.findEnvelope(asked.messageId)).toMatchObject({ state: 'replied', reply: 'Use /api/v2/company.' });
    expect(prompts.filter((prompt) => prompt.nodeId === nodes.Lider)).toHaveLength(1);
  });

  it('releases the asker in seconds when an idle recipient does not answer right away', async () => {
    const { workspace, nodes } = await team();
    const startedAt = Date.now();
    // Default wait: the asker is never held for minutes by a delivered question.
    const result = await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Revisa o backend?' });
    expect(Date.now() - startedAt).toBeLessThan(12_000);
    expect(result).toMatchObject({ inbox: true, delivered: true, replyConfirmed: false });
  }, 20_000);

  it('keeps retrying pending forwards after a failed lookup and pages through all of them', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const asked: string[] = [];
    for (const question of ['Endpoint?', 'Schema?', 'Prazo?']) {
      asked.push((await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: question, busyGraceMs: 20 })).messageId);
    }
    const spy = vi.spyOn(agentInboxService, 'enqueue').mockImplementation(async () => { throw new Error('database is locked'); });
    for (const messageId of asked) {
      await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId, message: `Resposta ${messageId.slice(-4)}` })).rejects.toThrow();
    }
    spy.mockRestore();

    // A failed lookup must leave the recovery armed for the next sweep.
    const lookup = vi.spyOn(controlCenterRepository, 'pendingForwards').mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    await agentInboxService.sweepNow();
    expect((agentInboxService as unknown as { forwardsPending: boolean }).forwardsPending).toBe(true);
    lookup.mockRestore();

    // Pages of two still reach the third pending forward.
    await (agentInboxService as unknown as { recoverForwards(pageSize: number): Promise<void> }).recoverForwards(2);
    const forwarded = (await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered'])).filter((envelope) => envelope.kind === 'reply');
    expect(forwarded).toHaveLength(3);
    expect((agentInboxService as unknown as { forwardsPending: boolean }).forwardsPending).toBe(false);
  });

  it('keeps a forward that fails during a recovery pass armed for the next one', async () => {
    const { workspace, nodes } = await team();
    session(nodes.Lider).ready = false;
    const a = (await bridgeService.ask(workspace.id, { from: nodes.Web, to: nodes.Lider, message: 'Endpoint?', busyGraceMs: 20 })).messageId;
    const b = (await bridgeService.ask(workspace.id, { from: nodes.Mobile, to: nodes.Lider, message: 'Schema?', busyGraceMs: 20 })).messageId;
    const real = agentInboxService.enqueue.bind(agentInboxService);
    let mode: 'fail-a' | 'gate-a' = 'fail-a';
    let reachedGate = false;
    let releaseA!: () => void;
    const gate = new Promise<void>((resolvePromise) => { releaseA = resolvePromise; });
    const spy = vi.spyOn(agentInboxService, 'enqueue').mockImplementation(async (input) => {
      if (input.kind === 'reply' && input.replyTo === a) {
        if (mode === 'fail-a') throw new Error('database is locked');
        reachedGate = true;
        await gate;
      }
      if (input.kind === 'reply' && input.replyTo === b) throw new Error('database is locked');
      return real(input);
    });
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: a, message: 'Use /api/v2.' })).rejects.toThrow();

    mode = 'gate-a';
    const internal = agentInboxService as unknown as { recoverForwards(pageSize?: number): Promise<void>; forwardsPending: boolean };
    const pass = internal.recoverForwards();
    await vi.waitFor(() => expect(reachedGate).toBe(true));
    // B fails while the pass is still forwarding A.
    await expect(bridgeService.reply(workspace.id, { from: nodes.Lider, messageId: b, message: 'Use schema v2.' })).rejects.toThrow();
    releaseA();
    await pass;
    expect(internal.forwardsPending).toBe(true);

    spy.mockRestore();
    await internal.recoverForwards();
    expect(internal.forwardsPending).toBe(false);
    expect((await controlCenterRepository.inboxEnvelopes(nodes.Web, ['queued', 'sent', 'delivered'])).filter((envelope) => envelope.kind === 'reply')).toHaveLength(1);
    expect((await controlCenterRepository.inboxEnvelopes(nodes.Mobile, ['queued', 'sent', 'delivered'])).filter((envelope) => envelope.kind === 'reply')).toHaveLength(1);
  });
});
