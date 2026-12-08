import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { createInviteUri } from '@orkestrai/collaboration-protocol';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botMemoryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotMemoryRepository.js';
import { botMemorySubjectKey } from '$lib/modules/agent-room/application/services/BotMemoryService.js';
import { botMemorySemanticService } from '$lib/modules/agent-room/application/services/BotMemorySemanticService.js';
import { collaborationRepository } from '$lib/modules/collaboration/infrastructure/repositories/CollaborationRepository.js';
import { collaborationPolicy } from '$lib/modules/collaboration/domain/policies/CollaborationPolicy.js';
import { sharedWorkspaceQuery } from '$lib/modules/collaboration/application/queries/SharedWorkspaceQuery.js';
import { sharedWorkspaceCommandBus } from '$lib/modules/collaboration/application/services/SharedWorkspaceCommandBus.js';
import { ExecuteCollaborationCommandDto } from '$lib/modules/collaboration/application/dto/CollaborationDto.js';
import { botMemoryReadCommandSchema, collaborationCommandSchema } from '$lib/modules/collaboration/contracts/schemas/collaboration.schema.js';
import { collaborationRuntime } from '$lib/modules/collaboration/application/services/CollaborationRuntime.js';
import { collaborationSessionManager } from '$lib/modules/collaboration/application/services/CollaborationSessionManager.js';
import type { CollaborationCommand } from '$lib/modules/collaboration/domain/types.js';
import { createRelayServer } from '../../packages/orkestrai-relay/src/server.mjs';

const commandId = () => `command_${uuidv7().replaceAll('-', '_')}`;
async function eventually<T>(read: () => T | Promise<T>, accept: (value: T) => boolean, timeoutMs = 8_000): Promise<T> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) { const value = await read(); if (accept(value)) return value; await new Promise(resolve => setTimeout(resolve, 25)); }
  throw new Error('Timed out waiting for collaboration state.');
}

describe('bot memory in remote access', () => {
  useSvelarTest({ refreshDatabase: true });
  const relays: Array<ReturnType<typeof createRelayServer>> = [];
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(async () => {
    agentInboxService.reset(); vi.restoreAllMocks(); collaborationSessionManager.shutdown();
    await Promise.all(relays.splice(0).map(relay => relay.close()));
  });

  async function setup(relayUrl = 'wss://relay.example.test/v1/connect') {
    const workspace = await workspaceRepository.createWorkspace({ name: 'Shared', workingDir: mkdtempSync(join(tmpdir(), 'orkestrai-remote-memory-')) });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { provider: 'claude', personalBot: true, agentTransport: 'structured' } as never });
    const now = new Date().toISOString();
    const owner = await botMemoryRepository.ensureSubject(workspace.id, bot.id, { kind: 'owner', subjectKey: botMemorySubjectKey({ kind: 'owner' }), channel: 'app', chatId: '', senderId: '', label: '', bindingId: null }, now);
    const ana = await botMemoryRepository.ensureSubject(workspace.id, bot.id, { kind: 'contact', subjectKey: botMemorySubjectKey({ kind: 'contact', channel: 'whatsapp', chatId: '5521999991234@s.whatsapp.net', senderId: '5521999991234@s.whatsapp.net' }),
      channel: 'whatsapp', chatId: '5521999991234@s.whatsapp.net', senderId: '5521999991234@s.whatsapp.net', label: 'Ana', bindingId: null }, now);
    const birthday = await botMemoryRepository.create(workspace.id, bot.id, owner.id, { kind: 'fact', title: 'Aniversário do dono', content: '3 de março.', keywords: ['aniversário'], origin: 'bot' });
    const tires = await botMemoryRepository.create(workspace.id, bot.id, ana.id, { kind: 'fact', title: 'Comprou pneus', content: '2 pneus aro 15.', keywords: ['pneu'], origin: 'conversation', sourceIds: [uuidv7()] });
    const share = await collaborationRepository.createShare({ workspaceId: workspace.id, defaultRole: 'administrator', relayUrl, maxPeers: 5, expiresAt: new Date(Date.now() + 60_000) });
    const device = async (botAccess: boolean) => {
      const requested = await collaborationRepository.requestDevice({ shareId: share.id, workspaceId: workspace.id, deviceId: `device_${uuidv7()}`, displayName: 'Phone', platform: 'web', fingerprint: 'AAAA-BBBB', role: 'administrator' });
      return collaborationRepository.approveDevice(requested.id, 'administrator', collaborationPolicy.scopesForApproval('administrator', false, 'inherited', botAccess));
    };
    const run = (deviceId: string, command: CollaborationCommand) => sharedWorkspaceCommandBus.execute(share.id, deviceId,
      new ExecuteCollaborationCommandDto(commandId(), 0, collaborationCommandSchema.parse(command) as CollaborationCommand));
    return { workspace, bot, owner, ana, birthday, tires, share, device, run };
  }

  it('reports list truncation and redacts untrusted contact labels before remote projection', async () => {
    const f = await setup();
    const { botMemoryService } = await import('$lib/modules/agent-room/application/services/BotMemoryService.js');
    const overview = await botMemoryService.overview(f.workspace.id, f.bot.id);
    vi.spyOn(botMemoryService, 'overview').mockResolvedValue({ ...overview, contacts: Array.from({ length: 201 }, () => ({ ...overview.contacts[0], label: 'sk-fixture-secret-token-1234567890' })) });
    const page = await sharedWorkspaceQuery.botMemory(f.share.id, f.bot.id, null, null);
    expect(page.truncated).toBe(true);
    expect(page.contacts).toHaveLength(200);
    expect(JSON.stringify(page)).not.toContain('fixture-secret-token');
  });

  it('projects a bot memory without phone numbers, chat identities, keywords or sources', async () => {
    const f = await setup();
    const memory = await sharedWorkspaceQuery.botMemory(f.share.id, f.bot.id, f.ana.id, 'pneus');
    expect(memory).toMatchObject({ kind: 'bot.memory', botId: f.bot.id, settings: { enabled: true, customers: true, retentionDays: 365 }, truncated: false,
      totals: { facts: 2, contacts: 1 }, owner: { id: f.owner.id, kind: 'owner' } });
    expect(memory.semantic.state).toMatch(/^(off|ready|downloading|failed)$/);
    expect(memory.ownerMemories.map(item => item.id)).toEqual([f.birthday.id]);
    expect(memory.contacts).toEqual([expect.objectContaining({ id: f.ana.id, label: 'Ana', channel: 'whatsapp', facts: 1 })]);
    expect(memory.subject?.memories.map(item => item.id)).toEqual([f.tires.id]);
    expect(memory.hits?.map(hit => [hit.id, hit.subjectLabel, hit.subjectKind])).toEqual([[f.tires.id, 'Ana', 'contact']]);
    const serialized = JSON.stringify(memory);
    for (const hidden of ['5521999991234', 'keywords', 'sourceIds', 'senderId', 'chatId']) expect(serialized).not.toContain(hidden);
    await expect(sharedWorkspaceQuery.botMemory(f.share.id, uuidv7(), null, null)).rejects.toThrow('PERSONAL_BOT_NOT_FOUND');
    expect(botMemoryReadCommandSchema.safeParse({ type: 'bot.memory.read', botId: f.bot.id, query: 'x'.repeat(301) }).success).toBe(false);
  });

  it('lets an administrator with bot access edit memory as the owner, with explainable refusals', async () => {
    const f = await setup();
    const admin = await f.device(true);
    expect(await f.run(admin.id, { type: 'bot.memory.settings', botId: f.bot.id, enabled: true, customers: false, retentionDays: 90 })).toMatchObject({ accepted: true });
    const created = await f.run(admin.id, { type: 'bot.memory.create', botId: f.bot.id, kind: 'procedure', title: 'CEP antes do frete', content: 'Pergunte o CEP antes.', withCustomers: true });
    expect(created).toMatchObject({ accepted: true });
    const procedure = (await botMemoryRepository.active(f.workspace.id, f.bot.id, 'procedure'))[0];
    expect(procedure).toMatchObject({ origin: 'owner', withCustomers: true });
    expect(await f.run(admin.id, { type: 'bot.memory.update', botId: f.bot.id, memoryId: f.tires.id, memoryRevision: 1, pinned: true })).toMatchObject({ accepted: true });
    expect(await f.run(admin.id, { type: 'bot.memory.update', botId: f.bot.id, memoryId: f.tires.id, memoryRevision: 1, content: 'stale' })).toMatchObject({ accepted: false, errorCode: 'BOT_MEMORY_CONFLICT' });
    expect(await f.run(admin.id, { type: 'bot.memory.create', botId: f.bot.id, kind: 'fact', title: 'Senha', content: 'senha: segredo123' })).toMatchObject({ accepted: false, errorCode: 'BOT_MEMORY_SECRET' });
    expect(await f.run(admin.id, { type: 'bot.memory.delete', botId: f.bot.id, memoryId: f.birthday.id })).toMatchObject({ accepted: true });
    expect(await f.run(admin.id, { type: 'bot.memory.forget', botId: f.bot.id, subjectId: f.ana.id })).toMatchObject({ accepted: true });
    expect(await botMemoryRepository.active(f.workspace.id, f.bot.id, 'fact')).toEqual([]);
    const enable = vi.spyOn(botMemorySemanticService, 'enable').mockReturnValue({ state: 'downloading', progress: 0, sizeBytes: 1, error: null });
    expect(await f.run(admin.id, { type: 'bot.memory.semantic', enable: true })).toMatchObject({ accepted: true });
    expect(enable).toHaveBeenCalledOnce();
  });

  it('refuses every memory command to a device without bot access', async () => {
    const f = await setup();
    const plain = await f.device(false);
    for (const command of [
      { type: 'bot.memory.settings', botId: f.bot.id, enabled: false, customers: false, retentionDays: 0 },
      { type: 'bot.memory.delete', botId: f.bot.id, memoryId: f.birthday.id },
      { type: 'bot.memory.semantic', enable: true },
    ] as CollaborationCommand[]) expect(await f.run(plain.id, command)).toMatchObject({ accepted: false, errorCode: 'SCOPE_DENIED' });
    expect(await botMemoryRepository.find(f.workspace.id, f.bot.id, f.birthday.id)).not.toBeNull();
  });

  it('answers memory reads through the encrypted relay only for guests allowed to use the bots', async () => {
    const relay = createRelayServer();
    relays.push(relay);
    const address = await relay.listen(0, '127.0.0.1');
    if (!address || typeof address === 'string') throw new Error('Relay did not bind a TCP port.');
    const pair = async (botAccess: boolean) => {
      const f = await setup(`ws://127.0.0.1:${address.port}/v1/connect`);
      const runtime = collaborationRuntime.create(f.share.id);
      await collaborationSessionManager.startHost(f.share.id);
      await eventually(() => collaborationSessionManager.hostStatus(f.share.id), status => status.state === 'connected');
      await collaborationSessionManager.join({ inviteUri: createInviteUri(f.share.id, runtime.pairingSecret), relayUrl: f.share.relayUrl, displayName: 'Phone', platform: 'ios' });
      const [requested] = await eventually(() => collaborationRepository.listDevices(f.share.id), devices => devices.length === 1);
      const approved = await collaborationRepository.approveDevice(requested.id, 'administrator', collaborationPolicy.scopesForApproval('administrator', false, 'inherited', botAccess));
      await collaborationSessionManager.approvePeer(f.share.id, approved.id);
      await eventually(() => collaborationSessionManager.guestStatus(), guest => guest.status === 'connected' && Boolean(guest.snapshot));
      return f;
    };
    const f = await pair(true);
    const memory = await collaborationSessionManager.readGuestBotMemory(f.bot.id, f.ana.id, 'aniversário');
    expect(memory).toMatchObject({ kind: 'bot.memory', botId: f.bot.id, subject: { subject: { id: f.ana.id } } });
    expect(memory.hits?.map(hit => hit.id)).toEqual([f.birthday.id]);
    await expect(collaborationSessionManager.readGuestBotMemory(uuidv7())).rejects.toThrow('BOT_MEMORY_UNAVAILABLE');
    const readMemory = sharedWorkspaceQuery.botMemory.bind(sharedWorkspaceQuery);
    vi.spyOn(sharedWorkspaceQuery, 'botMemory').mockImplementationOnce(async (...args) => {
      const result = await readMemory(...args);
      const [device] = await collaborationRepository.listDevices(f.share.id);
      await collaborationRepository.approveDevice(device.id, 'administrator', collaborationPolicy.scopesForApproval('administrator', false, 'inherited', false));
      return result;
    });
    await expect(collaborationSessionManager.readGuestBotMemory(f.bot.id)).rejects.toThrow('SCOPE_DENIED');
    collaborationSessionManager.shutdown();
    const other = await pair(false);
    await expect(collaborationSessionManager.readGuestBotMemory(other.bot.id)).rejects.toThrow('SCOPE_DENIED');
  });
});
