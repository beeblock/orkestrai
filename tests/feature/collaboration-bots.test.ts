import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { personalBotGroupRepository } from '$lib/modules/agent-room/infrastructure/repositories/PersonalBotGroupRepository.js';
import { attentionService } from '$lib/modules/agent-room/application/services/AttentionService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { collaborationRepository } from '$lib/modules/collaboration/infrastructure/repositories/CollaborationRepository.js';
import { collaborationPolicy } from '$lib/modules/collaboration/domain/policies/CollaborationPolicy.js';
import { sharedWorkspaceQuery, scopeSharedWorkspaceSnapshot } from '$lib/modules/collaboration/application/queries/SharedWorkspaceQuery.js';
import { sharedWorkspaceCommandBus } from '$lib/modules/collaboration/application/services/SharedWorkspaceCommandBus.js';
import { ExecuteCollaborationCommandDto } from '$lib/modules/collaboration/application/dto/CollaborationDto.js';
import { collaborationCommandSchema, chatReadCommandSchema } from '$lib/modules/collaboration/contracts/schemas/collaboration.schema.js';
import type { CollaborationCommand } from '$lib/modules/collaboration/domain/types.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';

const commandId = () => `command_${uuidv7().replaceAll('-', '_')}`;

describe('bots in remote access', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(() => { agentInboxService.reset(); vi.restoreAllMocks(); });

  async function setup() {
    const workspace = await workspaceRepository.createWorkspace({ name: 'Shared', workingDir: mkdtempSync(join(tmpdir(), 'orkestrai-remote-bots-')) });
    const jarvis = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { provider: 'claude', personalBot: true,
      agentTransport: 'structured', botInstructions: 'PRIVATE_OWNER_RULES', botPresetId: 'support', botSafety: botSafetySchema.parse({ publicInstructions: 'Public', publicKnowledge: 'PRIVATE_FACTS' }) } as never });
    const mario = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Mario', payload: { provider: 'claude', personalBot: true, agentTransport: 'structured',
      botAvatar: { kind: 'image', shape: 'circle', path: '.orkestrai/attachments/0193-secret-face.png' } } as never });
    const group = await personalBotGroupRepository.create(workspace.id, { title: 'Team', instructions: 'Work together', memberIds: [jarvis.id, mario.id], coordinatorId: jarvis.id });
    await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${jarvis.id}`, authorKind: 'owner', body: 'Hello Jarvis', meta: {} });
    await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${jarvis.id}`, authorKind: 'external', body: 'Test chat', meta: { simulation: true, via: 'simulator' } });
    const question = await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${jarvis.id}`, authorKind: 'agent', authorNodeId: jarvis.id, kind: 'question', body: 'Ana asked for a PDF',
      meta: { options: ['Approve', 'Deny'] } });
    await attentionService.raise({ workspaceId: workspace.id, nodeId: jarvis.id, category: 'message', severity: 'warning', title: 'Ana asked for a PDF', body: 'Approve · Deny',
      sourceType: 'owner_question', sourceId: question.id, correlationId: `owner_question:${question.id}`, action: { target: 'chat', channel: `dm:${jarvis.id}`, questionId: question.id, options: ['Approve', 'Deny'] } });
    const share = await collaborationRepository.createShare({ workspaceId: workspace.id, defaultRole: 'administrator', relayUrl: 'wss://relay.example.test/v1/connect', maxPeers: 5, expiresAt: new Date(Date.now() + 60_000) });
    const device = async (botAccess: boolean, role: 'operator' | 'administrator' = 'administrator') => {
      const requested = await collaborationRepository.requestDevice({ shareId: share.id, workspaceId: workspace.id, deviceId: `device_${uuidv7()}`, displayName: 'Phone', platform: 'web', fingerprint: 'AAAA-BBBB', role });
      return collaborationRepository.approveDevice(requested.id, role, collaborationPolicy.scopesForApproval(role, false, 'inherited', botAccess));
    };
    const run = async (deviceId: string, command: CollaborationCommand) => sharedWorkspaceCommandBus.execute(share.id, deviceId,
      new ExecuteCollaborationCommandDto(commandId(), 0, collaborationCommandSchema.parse(command) as CollaborationCommand));
    return { workspace, jarvis, mario, group, question, share, device, run };
  }

  it('grants bots only to administrators the owner opts in', () => {
    expect(collaborationPolicy.scopesForApproval('administrator', false, 'inherited', true)).toContain('bots.use');
    expect(collaborationPolicy.scopesForApproval('administrator', false, 'inherited', false)).not.toContain('bots.use');
    expect(collaborationPolicy.scopesForApproval('operator', false, 'inherited', true)).not.toContain('bots.use');
    for (const role of ['viewer', 'collaborator', 'operator', 'administrator'] as const) expect(collaborationPolicy.scopesForRole(role)).not.toContain('bots.use');
  });

  it('shows bots, groups and their requests only to guests with bot access, without private settings or picture paths', async () => {
    const f = await setup();
    const snapshot = await sharedWorkspaceQuery.snapshot(f.share.id);
    const serialized = JSON.stringify(snapshot.bots);
    expect(snapshot.bots?.bots.map((bot) => bot.title).sort()).toEqual(['Jarvis', 'Mario']);
    expect(snapshot.bots?.bots.find((bot) => bot.id === f.jarvis.id)).toMatchObject({ avatar: { kind: 'mascot', shape: 'squircle' }, ownerApprovals: true, pending: 1, provider: 'claude' });
    expect(snapshot.bots?.bots.find((bot) => bot.id === f.mario.id)?.avatar).toEqual({ kind: 'image', shape: 'circle' });
    expect(snapshot.bots?.groups).toEqual([expect.objectContaining({ id: f.group.id, title: 'Team', memberIds: [f.jarvis.id, f.mario.id], coordinatorId: f.jarvis.id })]);
    for (const secret of ['PRIVATE_OWNER_RULES', 'PRIVATE_FACTS', 'secret-face', '.orkestrai']) expect(serialized).not.toContain(secret);
    const botRequest = snapshot.attention?.find((item) => item.botId === f.jarvis.id);
    expect(botRequest).toBeDefined();

    const withBots = scopeSharedWorkspaceSnapshot(snapshot, collaborationPolicy.scopesForApproval('administrator', false, 'inherited', true));
    expect(withBots.bots?.bots).toHaveLength(2);
    expect(withBots.attention?.some((item) => item.botId === f.jarvis.id)).toBe(true);
    const without = scopeSharedWorkspaceSnapshot(snapshot, collaborationPolicy.scopesForApproval('administrator', false, 'inherited', false));
    expect(without.bots).toBeUndefined();
    expect(without.attention?.some((item) => item.botId)).toBe(false);
    expect(without.nodes.some(node => node.id === f.jarvis.id || node.id === f.mario.id)).toBe(false);
    expect(without.agents.some(agent => agent.id === f.jarvis.id || agent.id === f.mario.id)).toBe(false);
  });

  it('reads a bot conversation and a bot group page, without the in-app test chat', async () => {
    const f = await setup();
    expect(chatReadCommandSchema.safeParse({ type: 'chat.read', channel: `botgroup:${f.group.id}` }).success).toBe(true);
    const page = await sharedWorkspaceQuery.chatPage(f.share.id, `dm:${f.jarvis.id}`, null);
    expect(page.messages.map((message) => message.body).sort()).toEqual(['Ana asked for a PDF', 'Hello Jarvis']);
    expect(await sharedWorkspaceQuery.botChannel(f.workspace.id, `dm:${f.jarvis.id}`)).toBe('bot');
    expect(await sharedWorkspaceQuery.botChannel(f.workspace.id, `botgroup:${f.group.id}`)).toBe('botgroup');
    expect(await sharedWorkspaceQuery.botChannel(f.workspace.id, `botgroup:${uuidv7()}`)).toBeNull();
    await expect(sharedWorkspaceQuery.chatPage(f.share.id, `botgroup:${f.group.id}`, null)).resolves.toMatchObject({ channel: `botgroup:${f.group.id}`, messages: [] });
  });

  it('lets only guests with bot access message bots, post in groups, decide bot requests and change bot settings', async () => {
    const f = await setup();
    const plain = await f.device(false), allowed = await f.device(true);
    const [item] = (await attentionService.list({ workspaceId: f.workspace.id, limit: 10 })).filter((entry) => entry.sourceId === f.question.id);
    const reaching: CollaborationCommand[] = [
      { type: 'chat.post', channel: `dm:${f.jarvis.id}`, body: 'Hi' },
      { type: 'chat.post', channel: `botgroup:${f.group.id}`, body: 'Hi team' },
      { type: 'agent.message', agentNodeId: f.jarvis.id, message: 'Hi' },
      { type: 'huddle.create', title: 'Ask bot', agentNodeIds: [f.jarvis.id] },
      { type: 'huddle.turn', huddleId: uuidv7(), text: 'Run this', targetNodeIds: [f.jarvis.id] },
      { type: 'task.create', title: 'Run this', assigneeNodeId: f.jarvis.id },
      { type: 'task.update', taskId: uuidv7(), assigneeNodeId: f.jarvis.id },
      { type: 'attention.answer', itemId: item.id, text: 'Approve' },
      { type: 'bot.update', botId: f.jarvis.id, ownerApprovals: false },
    ];
    for (const command of reaching) {
      const result = await f.run(plain.id, command);
      expect(result, command.type).toMatchObject({ accepted: false, errorCode: 'SCOPE_DENIED' });
    }
    expect(await f.run(allowed.id, { type: 'chat.post', channel: `dm:${f.jarvis.id}`, body: 'Hi from the phone' })).toMatchObject({ accepted: true });
    const latest = (await channelRepository.list(f.workspace.id, `dm:${f.jarvis.id}`, { limit: 1 }))[0];
    expect(latest).toMatchObject({ authorKind: 'owner', body: 'Hi from the phone', meta: { via: 'remote' } });
    expect(await f.run(allowed.id, { type: 'chat.post', channel: `botgroup:${f.group.id}`, body: 'Hi team' })).toMatchObject({ accepted: true });
    expect((await channelRepository.list(f.workspace.id, `botgroup:${f.group.id}`, { limit: 1 }))[0]).toMatchObject({ authorKind: 'owner', body: 'Hi team' });
    expect(await f.run(allowed.id, { type: 'bot.update', botId: f.jarvis.id, ownerApprovals: false, avatar: { kind: 'mascot', shape: 'blob', color: 'coral', face: 'wink' } })).toMatchObject({ accepted: true });
    const payload = (await workspaceRepository.getNode(f.jarvis.id))!.payload as TerminalNodePayload;
    expect(payload.botAvatar).toEqual({ kind: 'mascot', shape: 'blob', color: 'coral', face: 'wink' });
    expect(botSafetySchema.parse(payload.botSafety).ownerApprovals).toBe(false);
    expect(collaborationCommandSchema.safeParse({ type: 'bot.update', botId: f.jarvis.id, avatar: { kind: 'image', shape: 'circle', path: '/etc/passwd.png' } }).success).toBe(false);
    // Plain agents and the team channel keep their old rules.
    expect(await f.run(plain.id, { type: 'chat.post', channel: 'team', body: 'Hi team' })).toMatchObject({ accepted: true });
  });
});
