import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, rm, writeFile, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { agentTerminalDeliveryService } from '$lib/modules/agent-room/application/services/AgentTerminalDeliveryService.js';
import { botSafetyService, BotSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { StructuredAgentProcess } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';
import { agentSessionService } from '$lib/modules/agent-room/application/services/AgentSessionService.js';
import { getAgentAdapter } from '$lib/modules/agent-room/application/adapters/registry.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { personalBotGroupRepository } from '$lib/modules/agent-room/infrastructure/repositories/PersonalBotGroupRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { agentInboxService, AgentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botResultRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotResultRepository.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { integrationExecutionService } from '$lib/modules/agent-room/application/services/IntegrationExecutionService.js';
import { channelTranscriptService } from '$lib/modules/agent-room/application/services/ChannelTranscriptService.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { shownOnFloor } from '$lib/modules/agent-room/domain/canvas-floors.js';
import { materializeInteractiveAgentCommand } from '$lib/modules/agent-room/application/adapters/registry.js';
import type { PersonalBotGroup, PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
import { BridgeController } from '$lib/modules/agent-room/interface/http/controllers/BridgeController.js';
import { bridgeService } from '$lib/modules/agent-room/application/services/BridgeService.js';
import { WhatsAppBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import ptBRMessages from '../../messages/pt-BR.json';

describe('personal bot boundaries and persistence', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-personal-bots-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Personal', workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Assistant', payload: { provider: 'codex', personalBot: true, botInstructions: 'Owner rules', agentTransport: 'structured' } as never });
    const peer = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Reviewer', payload: { provider: 'claude', personalBot: true, agentTransport: 'structured' } as never });
    const developer = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Developer', payload: { provider: 'codex', maestro: true } as never });
    const command = (input: unknown, actor: string | null = null) => personalBotService.execute(PersonalBotCommandDto.from(workspace.id, input, actor));
    const group = () => command({ command: 'group_create', settings: { title: 'Personal group', instructions: 'Check evidence', memberIds: [bot.id, peer.id], coordinatorId: bot.id } }) as Promise<PersonalBotGroup>;
    return { workspace, root, bot, peer, developer, command, group };
  }

  it('creates an opt-in native bot without changing existing agents or exposing launch secrets', async () => {
    const f = await fixture();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, env: { SECRET: 'PRIVATE_CREDENTIAL' } } as never });
    const settings = { title: 'Calendar', instructions: 'Help with calendar', provider: 'claude', model: null, effort: null, profileId: null, transport: 'structured' };
    const created = await f.command({ command: 'create', settings }) as PersonalBotSummary;
    expect(created).toMatchObject({ title: 'Calendar', transport: 'structured', instructions: 'Help with calendar', runtimeMode: 'on_demand' });
    expect((await workspaceRepository.getNode(f.developer.id))!.payload).toEqual(f.developer.payload);
    expect(JSON.stringify(await personalBotService.list(f.workspace.id))).not.toContain('PRIVATE_CREDENTIAL');
    const chats = await channelService.listChannels(f.workspace.id);
    expect(chats.agents.map(agent => agent.id)).toEqual([f.developer.id]);
    expect(shownOnFloor(f.bot, null)).toBe(false);
    expect(shownOnFloor(f.developer, null)).toBe(true);
  });

  it('creates a localized preset bot without granting actions, changing accounts or touching an existing bot', async () => {
    const f = await fixture();
    const before = (await workspaceRepository.getNode(f.bot.id))!;
    const created = await f.command({ command: 'create', settings: { title: 'Jarvis', provider: 'claude',
      presetId: 'support', presetLocale: 'pt-BR' } }) as PersonalBotSummary;
    expect(created).toMatchObject({ title: 'Jarvis', provider: 'claude', profileId: null, runtimeMode: 'on_demand' });
    expect(created.instructions).toContain(ptBRMessages['bots.preset.support.purpose']);
    expect(created.instructions).toContain(ptBRMessages['bots.preset.support.personality']);
    expect(created.safety.publicInstructions).toBe(created.instructions);
    expect(created.safety.actions).toEqual([]);
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toEqual(before.payload);
    const privateOverride = await f.command({ command: 'create', settings: { title: 'Private helper', provider: 'codex',
      presetId: 'support', presetLocale: 'en', instructions: 'PRIVATE_OWNER_FACT: internal roadmap' } }) as PersonalBotSummary;
    expect(privateOverride.instructions).toContain('PRIVATE_OWNER_FACT');
    expect(privateOverride.safety.publicInstructions).not.toContain('PRIVATE_OWNER_FACT');
    expect(privateOverride.safety.publicInstructions).toContain('Help customers');
  });

  it('lets authenticated leaders and specialists read presets without a task but still requires identity', async () => {
    const f = await fixture();
    vi.spyOn(bridgeService, 'resolveWorkspaceByToken').mockResolvedValue(f.workspace);
    const identity = vi.spyOn(ptySessionManager, 'resolveBridgeAgent').mockReturnValue(null);
    const controller = new BridgeController();
    const event = () => ({ url: new URL('http://localhost/api/agent-room/bridge/bots'), request: new Request('http://localhost/api/agent-room/bridge/bots', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fixture', 'x-orkestrai-agent-token': 'live-token' },
      body: JSON.stringify({ input: { command: 'preset_list', locale: 'pt-BR' } }),
    }) });
    expect((await controller.bots(event())).status).toBe(403);
    for (const nodeId of [f.bot.id, f.developer.id]) {
      identity.mockReturnValue(nodeId);
      const response = await controller.bots(event());
      expect(response.status).toBe(200);
      const presets = (await response.json()).data;
      expect(presets).toHaveLength(16);
      expect(presets.find((item: any) => item.id === 'support').name).toBe('Suporte ao cliente');
    }
  });

  it.each(['structured', 'terminal'] as const)('renames a live %s bot without changing its execution or runtime settings', async transport => {
    const f = await fixture();
    const payload = { ...f.bot.payload, agentTransport: transport, agentRuntimeMode: 'persistent',
      agentRuntimeIdleMinutes: 45, agentRuntimeConcurrency: 3, agentRuntimeUsageLimit: 100,
      sessionId: uuidv7(), agentSessionId: uuidv7(), structuredConversations: { owner: uuidv7() } } as never;
    await workspaceRepository.updateNode(f.bot.id, { payload });
    const before = (await workspaceRepository.getNode(f.bot.id))!;
    const live = vi.spyOn(ptySessionManager, 'listLiveForNode').mockReturnValue([{ id: (payload as any).sessionId }] as never);
    const shutdown = vi.spyOn(ptySessionManager, 'waitForStructuredShutdown');
    const result = await f.command({ command: 'update', nodeId: f.bot.id, settings: {
      title: 'Renamed assistant', instructions: 'Owner rules', provider: 'codex', transport,
    } }) as PersonalBotSummary;
    expect(result).toMatchObject({ title: 'Renamed assistant', transport, runtimeMode: 'persistent', sessionId: (payload as any).sessionId });
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toEqual(before.payload);
    expect(live).not.toHaveBeenCalled();
    expect(shutdown).not.toHaveBeenCalled();
  });

  it('applies repeated native configuration edits without sleeping or replacing conversation/runtime state', async () => {
    const f = await fixture();
    const sessionId = uuidv7(), conversation = uuidv7();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, sessionId, agentSessionId: conversation,
      structuredConversations: { owner: conversation }, agentRuntimeMode: 'persistent', agentRuntimeConcurrency: 3,
      botSafety: { publicInstructions: 'PUBLIC_JARVIS', publicKnowledge: 'APPROVED_FACTS' } } as never });
    const stop = vi.spyOn(ptySessionManager, 'kill');
    for (const settings of [{ instructions: 'You are Galinha Pintadinha', model: 'selected-model', effort: 'high' },
      { instructions: 'You are a cactus', model: null, effort: null }]) {
      const result = await f.command({ command: 'update', nodeId: f.bot.id, settings }) as PersonalBotSummary;
      expect(result).toMatchObject({ ...settings, sessionId, runtimeMode: 'persistent' });
      expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ agentSessionId: conversation,
        structuredConversations: { owner: conversation }, agentRuntimeConcurrency: 3,
        botSafety: { publicInstructions: 'PUBLIC_JARVIS', publicKnowledge: 'APPROVED_FACTS' } });
    }
    expect(stop).not.toHaveBeenCalled();
  });

  it('uses the most recently edited voice source without copying private instructions to public settings', async () => {
    const f = await fixture();
    const update = (instructions: string) => f.command({ command: 'update', nodeId: f.bot.id, settings: { instructions } });
    const protect = async (name: string) => {
      const current = (await personalBotService.list(f.workspace.id)).bots.find(item => item.id === f.bot.id)!;
      await f.command({ command: 'safety_update', nodeId: f.bot.id, revision: current.safetyRevision,
        settings: { ...current.safety, publicInstructions: name } });
    };
    await update('PRIVATE_JARVIS');
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ botVoiceSource: 'private' });
    await protect('PUBLIC_GALINHA');
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ botVoiceSource: 'public', botInstructions: 'PRIVATE_JARVIS' });
    await update('PRIVATE_CACTUS');
    const result = (await workspaceRepository.getNode(f.bot.id))!.payload as any;
    expect(result.botVoiceSource).toBe('private'); expect(result.botSafety.publicInstructions).toBe('PUBLIC_GALINHA');
    const current = (await personalBotService.list(f.workspace.id)).bots.find(item => item.id === f.bot.id)!;
    await f.command({ command: 'safety_update', nodeId: f.bot.id, revision: current.safetyRevision,
      settings: { ...current.safety, publicKnowledge: 'NEW_FACTS' } });
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ botVoiceSource: 'private' });
  });

  it('does not overwrite a saved configuration when native startup preflight finishes later', async () => {
    const f = await fixture();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, command: '/bin/cat', model: 'old-model' } as never });
    let release!: () => void, started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
    vi.spyOn(bridgeService, 'getOrCreateToken').mockImplementation(async () => { started(); await waiting; return 'isolated-fixture-token'; });
    let configuration: any;
    vi.spyOn(getAgentAdapter('codex'), 'createStructuredProcess').mockImplementation(options => {
      configuration = options;
      return new StructuredAgentProcess({ run: async turn => { turn.accepted('thread', 'turn'); return 'answer'; }, close: () => {} });
    });
    const starting = agentSessionService.ensure(f.workspace.id, f.bot.id);
    await ready;
    await f.command({ command: 'update', nodeId: f.bot.id, settings: { instructions: 'PRIVATE_NEW_CACTUS', model: 'new-model', effort: 'low' } });
    release(); const session = await starting;
    try {
      expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ botInstructions: 'PRIVATE_NEW_CACTUS', model: 'new-model', effort: 'low', sessionId: session.sessionId });
      expect(await configuration.loadOwnerConfiguration()).toMatchObject({ model: 'new-model', effort: 'low' });
      expect((await configuration.loadOwnerConfiguration()).instructions).toContain('PRIVATE_NEW_CACTUS');
    } finally { ptySessionManager.kill(session.sessionId); }
  });

  it('merges simultaneous partial edits without restoring untouched stale settings', async () => {
    const f = await fixture();
    await Promise.all([
      f.command({ command: 'update', nodeId: f.bot.id, settings: { instructions: 'PRIVATE_CACTUS', model: 'chosen-model' } }),
      f.command({ command: 'update', nodeId: f.bot.id, settings: { effort: 'high' } }),
    ]);
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({ botInstructions: 'PRIVATE_CACTUS', model: 'chosen-model', effort: 'high' });
    const result = await f.command({ command: 'update', nodeId: f.bot.id, settings: { model: null } }) as PersonalBotSummary;
    expect(result).toMatchObject({ model: null, effort: 'high', instructions: 'PRIVATE_CACTUS' });
    expect(result.safety.publicInstructions).not.toContain('PRIVATE_CACTUS');
  });

  it('rejects a provider change while actually working before changing saved settings', async () => {
    const f = await fixture();
    vi.spyOn(ptySessionManager, 'listLiveForNode').mockReturnValue([{ id: uuidv7(), waiting: false }] as never);
    await expect(f.command({ command: 'update', nodeId: f.bot.id, settings: { provider: 'claude', instructions: 'New rules' } })).rejects.toThrow('BOT_CONFIGURATION_BUSY');
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toEqual(f.bot.payload);
  });

  it('preserves the chosen runtime mode and limits when editing a sleeping bot execution', async () => {
    const f = await fixture();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, agentRuntimeMode: 'persistent',
      agentRuntimeIdleMinutes: 45, agentRuntimeConcurrency: 3, agentRuntimeUsageLimit: 100 } as never });
    vi.spyOn(ptySessionManager, 'listLiveForNode').mockReturnValue([]);
    await f.command({ command: 'update', nodeId: f.bot.id, settings: {
      title: 'Assistant', instructions: 'Updated owner rules', provider: 'codex', transport: 'structured',
    } });
    expect((await workspaceRepository.getNode(f.bot.id))!.payload).toMatchObject({
      agentRuntimeMode: 'persistent', agentRuntimeIdleMinutes: 45, agentRuntimeConcurrency: 3,
      agentRuntimeUsageLimit: 100, botInstructions: 'Updated owner rules',
    });
  });

  it('preserves bot instructions in the selectable terminal fallback', async () => {
    const f = await fixture();
    const payload = { ...f.bot.payload, provider: 'claude', personalBot: true, botInstructions: 'Keep my custom rules', agentTransport: 'terminal' };
    const result = materializeInteractiveAgentCommand(payload);
    expect(JSON.stringify(result.payload.initialRoleArgs)).toContain('Keep my custom rules');
    expect(result.payload.agentTransport).toBe('terminal');
  });

  it('rejects cross-workspace members, invalid coordinators and unknown command fields before mutation', async () => {
    const f = await fixture(), other = await fixture();
    await expect(f.command({ command: 'group_create', settings: { title: 'Invalid', memberIds: [f.bot.id, other.bot.id], coordinatorId: f.bot.id } })).rejects.toThrow('PERSONAL_BOT_NOT_FOUND');
    expect(() => PersonalBotCommandDto.from(f.workspace.id, { command: 'group_create', settings: { title: 'Invalid', memberIds: [f.bot.id], coordinatorId: other.bot.id } })).toThrow();
    expect(() => PersonalBotCommandDto.from(f.workspace.id, { command: 'remove', nodeId: f.bot.id, from: other.bot.id })).toThrow();
    expect(await personalBotGroupRepository.list(f.workspace.id)).toEqual([]);
  });

  it('exposes and controls only scoped personal-bot bindings through the shared command contract', async () => {
    const f = await fixture(), other = await fixture();
    const own = await channelBindingRepository.create({ workspaceId: f.workspace.id, nodeId: f.bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: '42', allowedSenders: [] });
    const foreign = await channelBindingRepository.create({ workspaceId: other.workspace.id, nodeId: other.bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: '99', allowedSenders: [] });
    expect((await personalBotService.list(f.workspace.id)).bindings.map(item => item.id)).toEqual([own.id]);
    const enabled = vi.spyOn(channelBindingService, 'setEnabled').mockResolvedValue({ ...own, enabled: false });
    await expect(f.command({ command: 'set_binding', bindingId: foreign.id, enabled: false })).rejects.toThrow('BOT_BINDING_NOT_FOUND');
    expect(enabled).not.toHaveBeenCalled();
    await f.command({ command: 'set_binding', bindingId: own.id, enabled: false });
    expect(enabled).toHaveBeenCalledWith(f.workspace.id, own.id, false, expect.objectContaining({ command: 'set_binding', enabled: false }));
  });

  it('guards concurrent group edits with revisions', async () => {
    const f = await fixture(), group = await f.group();
    const edit = (title: string) => f.command({ command: 'group_update', groupId: group.id, revision: group.revision, settings: { title, memberIds: group.memberIds, coordinatorId: group.coordinatorId } });
    const result = await Promise.allSettled([edit('First'), edit('Second')]);
    expect(result.filter(item => item.status === 'fulfilled')).toHaveLength(1);
    expect(result.filter(item => item.status === 'rejected')).toHaveLength(1);
    expect((await personalBotGroupRepository.find(f.workspace.id, group.id))!.revision).toBe(2);
  });

  it('repairs membership and coordinator on deletion and archives the last member group', async () => {
    const f = await fixture(), group = await f.group();
    vi.spyOn(workspaceService as any, 'reprovisionBridge').mockResolvedValue(undefined);
    await workspaceService.deleteNode(f.workspace.id, f.bot.id);
    expect(await personalBotGroupRepository.find(f.workspace.id, group.id)).toMatchObject({
      memberIds: [f.peer.id], coordinatorId: f.peer.id, revision: 2, archived: false,
    });
    await workspaceService.deleteNode(f.workspace.id, f.peer.id);
    expect((await personalBotGroupRepository.find(f.workspace.id, group.id))!.archived).toBe(true);
  });

  it('requires the live bridge identity and an assigned task for bot configuration', async () => {
    const f = await fixture();
    vi.spyOn(bridgeService, 'resolveWorkspaceByToken').mockResolvedValue(f.workspace);
    const resolve = vi.spyOn(ptySessionManager, 'resolveBridgeAgent').mockReturnValue(null);
    const controller = new BridgeController();
    const event = () => ({ url: new URL('http://localhost/api/agent-room/bridge/bots'), request: new Request('http://localhost/api/agent-room/bridge/bots', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fixture', 'x-orkestrai-agent-token': 'live-token' },
      body: JSON.stringify({ input: { command: 'remove', nodeId: f.peer.id } }),
    }) });
    const noIdentity = await controller.bots(event());
    expect(noIdentity.status).toBe(403);
    resolve.mockReturnValue(f.bot.id);
    const noTask = await controller.bots(event());
    expect(noTask.status).toBe(403);
    expect(await workspaceRepository.getNode(f.peer.id)).not.toBeNull();
  });

  it.each([['dismiss', 'dismiss'], ['connect', 'connectNodes'], ['reassign', 'reassignRole']] as const)('binds %s to the live bot identity rather than a claimed leader', async (method, serviceMethod) => {
    const f = await fixture();
    vi.spyOn(bridgeService, 'resolveWorkspaceByToken').mockResolvedValue(f.workspace);
    vi.spyOn(ptySessionManager, 'resolveBridgeAgent').mockReturnValue(f.bot.id);
    const invoked = vi.spyOn(bridgeService, serviceMethod).mockResolvedValue({} as never);
    const url = new URL(`http://localhost/api/agent-room/bridge/${method}`);
    const response = await new BridgeController()[method]({ params: {}, url, request: new Request(url, { method: 'POST',
      headers: { authorization: 'Bearer fixture', 'x-orkestrai-agent-token': 'live-token', 'content-type': 'application/json' },
      body: JSON.stringify({ from: f.developer.id, ...(method === 'connect' ? { to: f.peer.id } : { target: f.peer.id }), ...(method === 'reassign' ? { role: 'Report reviewer' } : {}) }) }) } as any);
    expect(response.status, await response.clone().text()).toBe(200);
    expect(invoked).toHaveBeenCalledWith(f.workspace.id, expect.objectContaining({ from: f.bot.id, verifiedActorNodeId: f.bot.id }));
  });

  it('records agent group messages under the authenticated agent, never as the owner', async () => {
    const f = await fixture(), group = await f.group();
    const release = vi.fn();
    const queue = vi.spyOn(agentInboxService, 'enqueueDeferred').mockResolvedValue({ envelope: {} as never, release });
    const message = await f.command({ command: 'group_send', groupId: group.id, body: '@Reviewer check the report' }, f.bot.id) as any;
    expect(message).toMatchObject({ authorKind: 'agent', authorNodeId: f.bot.id });
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ fromNodeId: f.bot.id, toNodeId: f.peer.id, kind: 'bot_group' }));
    expect(await channelService.postStructuredResult(f.workspace.id, f.peer.id, message.id, 'Group reply', uuidv7())).toMatchObject({ channel: `botgroup:${group.id}` });
    expect(release).toHaveBeenCalledOnce();
    await expect(f.command({ command: 'group_send', groupId: group.id, body: 'Pretend to be owner' }, f.developer.id)).rejects.toThrow('BOT_GROUP_MEMBERSHIP_REQUIRED');
  });

  it.each(['peer', 'developer'] as const)('carries the native chat return address into an ask to %s (Bots or Canvas)', async target => {
    const f = await fixture();
    const source = (await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Check this', meta: {} })).id, batchId = uuidv7();
    vi.spyOn(ptySessionManager, 'structuredRequest').mockReturnValue({ conversationKey: 'binding:private-chat', messageId: batchId });
    vi.spyOn(controlCenterRepository, 'batchLead').mockResolvedValue({ workspaceId: f.workspace.id, toNodeId: f.bot.id, metadata: { channelMessageId: source } } as never);
    const ask = vi.spyOn(bridgeService as any, 'askAgent').mockResolvedValue({});
    await bridgeService.ask(f.workspace.id, { to: f[target].id, from: f.bot.id, verifiedActorNodeId: f.bot.id, message: 'Check this' });
    expect(ask.mock.calls[0][1]).toMatchObject({ metadata: { returnConversationKey: 'binding:private-chat', returnChannelMessageId: source } });
  });

  it('restores the exact external origin when a specialist reply resumes a phone conversation', async () => {
    const f = await fixture(), bindingId = uuidv7();
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external',
      body: 'Create my image', meta: { bindingId } });
    const { envelope } = await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id, toNodeId: f.bot.id, fromNodeId: f.developer.id,
      kind: 'reply', content: 'Generated image is ready', metadata: { returnConversationKey: `binding:${bindingId}`, returnChannelMessageId: source.id } });
    const dispatcher = new AgentInboxService(), deliver = vi.spyOn(agentTerminalDeliveryService, 'deliver').mockResolvedValue(undefined);
    vi.spyOn(dispatcher as any, 'markDelivered').mockResolvedValue(undefined);
    try {
      await (dispatcher as any).deliverBatch({ workspaceId: f.workspace.id, nodeId: f.bot.id, sessionId: 'fixture', batchId: envelope.id,
        prompt: 'Generated image is ready', envelopes: [envelope], context: { provider: null }, duringTurn: false }, () => {});
      expect(deliver.mock.calls[0][0]).toMatchObject({ conversationKey: `binding:${bindingId}`, publicOrigin: { type: 'external', bindingId, channelMessageId: source.id } });
      const foreign = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.peer.id}`, authorKind: 'external', body: 'Other chat', meta: { bindingId: uuidv7() } });
      await (dispatcher as any).deliverBatch({ workspaceId: f.workspace.id, nodeId: f.bot.id, sessionId: 'fixture', batchId: envelope.id,
        prompt: 'Do not adopt another bot origin', envelopes: [{...envelope,metadata:{...envelope.metadata,returnChannelMessageId:foreign.id}}], context: { provider: null }, duringTurn: false }, () => {});
      expect(deliver.mock.calls[1][0].publicOrigin).toBeUndefined();
    } finally { dispatcher.reset(); }
  });

  it('does not publish an unreviewed Canvas reply as public bot authority', async () => {
    const f = await fixture();
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
    const binding = await channelBindingRepository.create({ workspaceId: f.workspace.id, nodeId: f.bot.id,
      integrationId: uuidv7(), kind: 'whatsapp', externalChatId: '55119999999-12345@g.us', allowedSenders: [] });
    const original = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`,
      authorKind: 'external', body: '@Assistant check the implementation', meta: { bindingId: binding.id } });
    const question = await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id,
      fromNodeId: f.bot.id, toNodeId: f.developer.id, kind: 'ask', content: 'Review this change',
      metadata: { returnConversationKey: `binding:${binding.id}`, returnChannelMessageId: original.id } });
    await agentInboxService.routeReply(question.envelope.id, 'Canvas review complete', { source: 'agent', responderNodeId: f.developer.id });
    const replies = await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued']);
    const reply = replies.find(item => item.metadata.replyTo === question.envelope.id)!;
    expect(reply).toMatchObject({ fromNodeId: f.developer.id, toNodeId: f.bot.id,
      metadata: { returnConversationKey: `binding:${binding.id}`, returnChannelMessageId: original.id } });
    const turn = uuidv7();
    await botResultRepository.save({ id: turn, workspaceId: f.workspace.id, nodeId: f.bot.id,
      messageIds: [reply.id], body: 'Verified with the Canvas reviewer' });
    const dispatcher = new AgentInboxService();
    await (dispatcher as any).recoverStructuredResults();
    await (dispatcher as any).recoverStructuredResults();
    dispatcher.reset();
    const outbox = (await botDeliveryRepository.pending()).filter(item => item.nodeId === f.bot.id);
    expect(outbox).toHaveLength(0);
    expect(await botResultRepository.pending()).toHaveLength(0);
    expect(await channelRepository.list(f.workspace.id, `dm:${f.developer.id}`)).toEqual([]);
  });

  it('delivers unmentioned group messages only to the coordinator, with an exact group return address', async () => {
    const f = await fixture(), group = await f.group();
    const queue = vi.spyOn(agentInboxService, 'enqueueDeferred').mockResolvedValue({ envelope: {} as never, release: vi.fn() });
    const message = await f.command({ command: 'group_send', groupId: group.id, body: 'Prepare the report' }) as any;
    expect(queue).toHaveBeenCalledTimes(1);
    expect(queue).toHaveBeenCalledWith(expect.objectContaining({ kind: 'owner', toNodeId: f.bot.id, metadata: expect.objectContaining({ botGroupId: group.id, channelMessageId: message.id }) }));
    const result = await channelService.postStructuredResult(f.workspace.id, f.bot.id, message.id, 'Report ready', uuidv7());
    expect(result!.channel).toBe(`botgroup:${group.id}`);
    expect(await channelRepository.list(f.workspace.id, 'team')).toEqual([]);
  });

  it('persists and recovers a final answer after a restart exactly once, without rerunning the model', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Question' });
    const packet = await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id, toNodeId: f.bot.id, kind: 'owner', content: 'Question', metadata: { channelMessageId: source.id } });
    const batchId = uuidv7();
    await botResultRepository.save({ id: batchId, workspaceId: f.workspace.id, nodeId: f.bot.id, messageIds: [packet.envelope.id], body: 'Recovered final' });
    const dispatcher = new AgentInboxService();
    await (dispatcher as any).recoverStructuredResults();
    await (dispatcher as any).recoverStructuredResults();
    dispatcher.reset();
    const messages = await channelRepository.list(f.workspace.id, source.channel);
    expect(messages.filter(message => message.authorKind === 'agent').map(message => message.body)).toEqual(['Recovered final']);
    expect(await botResultRepository.pending()).toEqual([]);
  });

  it('quarantines an unavailable generated file once without rerunning the model or reporting a security incident', async () => {
    const f = await fixture();
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Send my image' });
    const packet = await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id, toNodeId: f.bot.id, kind: 'owner', content: 'Send my image', metadata: { channelMessageId: source.id } });
    await botResultRepository.save({ id: uuidv7(), workspaceId: f.workspace.id, nodeId: f.bot.id, messageIds: [packet.envelope.id], body: '[Image](file:///missing/image.png)' });
    const dispatcher = new AgentInboxService(), post = vi.spyOn(channelService, 'postStructuredResult'), notice = vi.spyOn(botSafetyService, 'notice');
    try {
      await (dispatcher as any).recoverStructuredResults();
      await (dispatcher as any).recoverStructuredResults();
      expect(post).toHaveBeenCalledTimes(1);
      expect(notice).not.toHaveBeenCalled();
      expect(await botResultRepository.pending()).toEqual([]);
      expect((await channelRepository.find(f.workspace.id, source.id))?.meta).toMatchObject({ modelFailureKind: 'artifact', modelFailureCode: 'BOT_ATTACHMENT_OUTPUT_UNAVAILABLE' });
      expect((await channelRepository.list(f.workspace.id, source.channel)).filter(message => message.authorKind === 'agent')).toEqual([]);
    } finally { dispatcher.reset(); }
  });

  it('never routes a native final into another bot direct chat or an archived group', async () => {
    const f = await fixture(), group = await f.group();
    const dm = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.peer.id}`, authorKind: 'owner', body: 'Private' });
    expect(await channelService.postStructuredResult(f.workspace.id, f.bot.id, dm.id, 'Must not leak', uuidv7())).toBeNull();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `botgroup:${group.id}`, authorKind: 'owner', body: 'Before archive' });
    await f.command({ command: 'group_archive', groupId: group.id, revision: group.revision });
    expect(await channelService.postStructuredResult(f.workspace.id, f.bot.id, source.id, 'After archive', uuidv7())).toBeNull();
  });

  it('does not merge private bot traffic into the existing team timeline', async () => {
    const f = await fixture();
    await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id, fromNodeId: f.bot.id, toNodeId: f.peer.id, kind: 'ask', content: 'PRIVATE BOT GROUP' });
    expect((await controlCenterRepository.listConversationEnvelopes(f.workspace.id, { before: null, limit: 50 })).length).toBe(1);
    expect(await channelService.listMessages(f.workspace.id, 'team')).toEqual([]);
  });

  it('never claims another conversation through a native bot tool-response header', async () => {
    const f = await fixture();
    const packet = await agentInboxService.enqueueDeferred({ workspaceId: f.workspace.id, toNodeId: f.bot.id, kind: 'owner', content: 'PRIVATE OTHER CHAT', metadata: { bindingId: uuidv7() } });
    vi.spyOn(ptySessionManager, 'listLiveForNode').mockReturnValue([{ transport: 'structured' }] as never);
    expect(await agentInboxService.claim(f.workspace.id, f.bot.id)).toEqual({ items: [], remaining: 0 });
    expect((await controlCenterRepository.findEnvelope(packet.envelope.id))!.state).toBe('queued');
  });

  it('does not duplicate native finals through the legacy transcript mirror, while legacy direct chat still follows it', async () => {
    const f = await fixture();
    const follow = vi.spyOn(channelTranscriptService, 'follow').mockResolvedValue(undefined);
    await channelService.listMessages(f.workspace.id, `dm:${f.bot.id}`);
    expect(follow).not.toHaveBeenCalled();
    await channelService.listMessages(f.workspace.id, `dm:${f.developer.id}`);
    await vi.waitFor(() => expect(follow).toHaveBeenCalledWith(f.workspace.id, f.developer.id));
  });

  it('keeps an authenticated fallback group post in its group without waking every bot', async () => {
    const f = await fixture(), group = await f.group();
    const enqueue = vi.spyOn(agentInboxService, 'enqueueDeferred');
    const result = await f.command({ command: 'group_post', groupId: group.id, body: 'Finished checking' }, f.peer.id) as any;
    expect(result).toMatchObject({ authorKind: 'agent', authorNodeId: f.peer.id, channel: `botgroup:${group.id}` });
    expect(enqueue).not.toHaveBeenCalled();
    await expect(f.command({ command: 'group_post', groupId: group.id, body: 'Spoof' })).rejects.toThrow('BOT_GROUP_MEMBERSHIP_REQUIRED');
  });

  it('recovers an external reply and PDF from the durable outbox using the same exact address and idempotency keys', async () => {
    const f = await fixture();
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue();
    await writeFile(join(f.root, 'report.pdf'), '%PDF-1.4 test');
    const binding = await channelBindingRepository.create({ workspaceId: f.workspace.id, nodeId: f.bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: '42', allowedSenders: [] });
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', body: 'Report please', meta: { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), senderId: 'verified-id', sender: 'customer' } });
    const body = 'x'.repeat(4500) + '\n[Report](report.pdf)', id = uuidv7();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botSafety: botSafetySchema.parse({ publicInstructions: 'Public support', maxReplyCharacters: 8000 }) } as never });
    const turn = await botSafetyService.begin(f.workspace.id, f.bot.id, binding.id, source.id);
    turn.artifacts.set('report.pdf', { path: 'report.pdf', name: 'report.pdf', mimeType: 'application/pdf', image: false, sha256: createHash('sha256').update('%PDF-1.4 test').digest('hex') });
    await botSafetyService.approve(turn, body, id);
    const result = await channelService.postStructuredResult(f.workspace.id, f.bot.id, source.id, body, id);
    expect(result!.meta.artifacts).toMatchObject([{ path: 'report.pdf', mimeType: 'application/pdf', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
    let failOnce = true;
    const accepted = new Set<string>();
    const execute = vi.spyOn(integrationExecutionService, 'execute').mockImplementation(async (_workspace, input) => {
      if (input.idempotencyKey!.endsWith('text:1') && failOnce) { failOnce = false; throw new Error('Failed before publication'); }
      accepted.add(input.idempotencyKey!);
      expect(input.input.chatId).toBe('42');
      return { receipt: { state: 'accepted' } };
    });
    const sender = new BotExternalDeliveryService();
    await sender.flush(); expect((await botDeliveryRepository.pending())[0].state).toBe('queued');
    await sender.flush(); expect(await botDeliveryRepository.pending()).toEqual([]);
    expect(accepted.size).toBe(3);
    const count = execute.mock.calls.length;
    await sender.flush(); expect(execute).toHaveBeenCalledTimes(count);
    expect(execute.mock.calls.some(([, input]) => input.action === 'telegram.send_document')).toBe(true);
  });

  it('continues past a full page of failing external replies instead of starving newer chats', async () => {
    const f = await fixture();
    const binding = await channelBindingRepository.create({ workspaceId: f.workspace.id, nodeId: f.bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: '42', allowedSenders: [] });
    const ids: string[] = [];
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botSafety: botSafetySchema.parse({ publicInstructions: 'Public support', requestsPerMinute: 30 }) } as never });
    for (let index = 0; index < 51; index++) {
      const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', body: 'Public request', meta: { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), senderId: 'verified-id', sender: 'customer' } });
      const service = new BotSafetyService();
      const turn = await service.begin(f.workspace.id, f.bot.id, binding.id, source.id);
      const id = uuidv7(); await service.approve(turn, `Reply ${index}`, id);
      const message = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'agent', authorNodeId: f.bot.id, body: `Reply ${index}`, replyToId: source.id, meta: { bindingId: binding.id } }, id);
      ids.push(message.id);
      await botDeliveryRepository.create(f.workspace.id, f.bot.id, binding.id, message.id);
    }
    vi.spyOn(integrationExecutionService, 'execute').mockImplementation(async (_workspace, input) => {
      if (input.input.text !== 'Reply 50') throw new Error('Failed before publication');
      return { receipt: { state: 'accepted' } };
    });
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.pending(100)).map(item => item.id)).not.toContain(ids[50]);
    expect(await botDeliveryRepository.pending(100)).toHaveLength(50);
  });

  it('refuses artifact links that escape through symlinks and rejects files changed after the model result', async () => {
    const f = await fixture(), other = await fixture();
    await writeFile(join(other.root, 'private.pdf'), '%PDF private');
    await symlink(join(other.root, 'private.pdf'), join(f.root, 'escape.pdf'));
    await expect(integrationExecutionService.readBotArtifact(f.workspace.id, f.bot.id, 'escape.pdf')).rejects.toThrow('escapes');
    await writeFile(join(f.root, 'report.pdf'), '%PDF original');
    await expect(integrationExecutionService.readBotArtifact(f.workspace.id, f.bot.id, 'report.pdf', '0'.repeat(64))).rejects.toThrow('BOT_ARTIFACT_CHANGED');
  });

  it('does not bypass public review through channel_post in a terminal fallback', async () => {
    const f = await fixture();
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, agentTransport: 'terminal' } as never });
    await writeFile(join(f.root, 'fallback.pdf'), '%PDF fallback');
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', body: 'Report', meta: { bindingId: uuidv7() } });
    await expect(channelService.postAgent(f.workspace.id, f.bot.id, { body: '[Report](fallback.pdf)', replyToId: source.id })).rejects.toThrow('UNAPPROVED');
    expect(await botDeliveryRepository.pending()).toEqual([]);
  });

  it('rejects invalid WhatsApp media without trapping later inbound messages behind it', async () => {
    const f = await fixture();
    const service = new WhatsAppBotService();
    const dispatch = vi.spyOn(service as any, 'dispatch').mockRejectedValueOnce(new Error('CHANNEL_ATTACHMENT_TOO_LARGE')).mockResolvedValue(undefined);
    vi.spyOn(service as any, 'persistPending').mockResolvedValue(undefined);
    const link = { connection: { id: uuidv7(), workspaceId: f.workspace.id }, pending: [{ key: { id: 'large', remoteJid: '5511999999999@s.whatsapp.net' } }, { key: { id: 'next', remoteJid: '5511999999999@s.whatsapp.net' } }], stopped: false, draining: false, saveTail: Promise.resolve() };
    await (service as any).drain(link);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(link.pending).toEqual([]);
    expect(link).toMatchObject({ error: 'CHANNEL_ATTACHMENT_TOO_LARGE' });
  });

  it('keeps an unrelated WhatsApp chat moving while a slow or failed file waits, retaining same-chat order', async () => {
    const f = await fixture(), service = new WhatsAppBotService();
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    const dispatch = vi.spyOn(service as any, 'dispatch').mockImplementation(async (_link, message: any) => {
      if (message.key.id === 'slow') { await barrier; throw new Error('Temporary download failure'); }
    });
    vi.spyOn(service as any, 'persistPending').mockResolvedValue(undefined);
    const link = { connection: { id: uuidv7(), workspaceId: f.workspace.id }, pending: [
      { key: { id: 'slow', remoteJid: '5511111111111@s.whatsapp.net' } },
      { key: { id: 'same-chat', remoteJid: '5511111111111@s.whatsapp.net' } },
      { key: { id: 'independent', remoteJid: '5522222222222@s.whatsapp.net' } },
    ], stopped: false, draining: false, saveTail: Promise.resolve(), drainRetry: null as ReturnType<typeof setTimeout> | null };
    const drain = (service as any).drain(link);
    try {
      await vi.waitFor(() => expect(dispatch.mock.calls.some(([, message]: any) => message.key.id === 'independent')).toBe(true));
      expect(dispatch.mock.calls.some(([, message]: any) => message.key.id === 'same-chat')).toBe(false);
      link.pending.push({ key: { id: 'new-arrival', remoteJid: '5533333333333@s.whatsapp.net' } });
      await (service as any).drain(link);
      await vi.waitFor(() => expect(dispatch.mock.calls.some(([, message]: any) => message.key.id === 'new-arrival')).toBe(true));
    } finally { release(); await drain; if (link.drainRetry) clearTimeout(link.drainRetry); }
    expect(link.pending.map(message => message.key.id)).toEqual(['slow', 'same-chat']);
  });

  it('preserves the whole long answer in an owned text attachment instead of silently losing its end', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Explain' });
    const answer = 'answer '.repeat(2000);
    const result = await channelService.postStructuredResult(f.workspace.id, f.bot.id, source.id, answer, uuidv7());
    expect(result!.body.length).toBeLessThanOrEqual(8000);
    const file = (result!.meta.attachments as any[])[0];
    expect((await integrationExecutionService.readBotArtifact(f.workspace.id, f.bot.id, file.path)).toString()).toBe(answer);
    expect(await channelRepository.referencesAttachment(f.workspace.id, file.id)).toBe(true);
  });
  it('keeps messages without a configured command out of the WhatsApp queue', async () => {
    const f = await fixture(), service = new WhatsAppBotService();
    const chat = '5511999999999@s.whatsapp.net';
    const create = await import('$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js');
    const account = await create.botConnectionRepository.create(f.workspace.id, 'WhatsApp');
    const binding = await channelBindingService.create(f.workspace.id, { nodeId: f.bot.id, integrationId: account.id, externalChatId: chat, allowedSenders: [], replyPrefixes: ['@Assistant', '#Assistant'] });
    expect(binding.replyPrefixes).toEqual(['@Assistant', '#Assistant']);
    const dispatch = vi.spyOn(service as any, 'dispatch').mockResolvedValue(undefined);
    vi.spyOn(service as any, 'persistPending').mockResolvedValue(undefined);
    const link: any = { connection: { ...account, workspaceId: f.workspace.id }, chats: new Map(), pending: [], stopped: false, draining: false, saveTail: Promise.resolve(), socket: { user: { id: chat } } };
    await (service as any).receive(link, { key: { id: 'ignored', remoteJid: chat }, message: { conversation: 'ordinary group message' } });
    expect(link.pending).toEqual([]); expect(dispatch).not.toHaveBeenCalled();
    await (service as any).receive(link, { key: { id: 'accepted', remoteJid: chat }, message: { conversation: '@Assistant investigate' } });
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
    expect((dispatch.mock.calls[0][1] as { key: { id: string } }).key.id).toBe('accepted');
  });

  it('shows a native startup failure on the saved owner message and clears it on retry receipt', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Hello' });
    await channelService.modelFailure(f.workspace.id, source.id, 'start');
    expect((await channelRepository.find(f.workspace.id, source.id))!.meta.modelFailure).toBe('start');
    await channelRepository.markDelivered(f.workspace.id, source.id, new Date().toISOString(), f.bot.id);
    expect((await channelRepository.find(f.workspace.id, source.id))!.meta.modelFailure).toBeNull();
  });

});
