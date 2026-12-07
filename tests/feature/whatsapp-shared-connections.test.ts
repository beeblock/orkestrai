import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { desktopSecretService } from '$lib/modules/agent-room/infrastructure/secrets/DesktopSecretService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { botOwnerMessageService } from '$lib/modules/agent-room/application/services/BotOwnerMessageService.js';
import { botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { WhatsAppBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { UpdateWorkspaceDto } from '$lib/modules/agent-room/application/dto/WorkspaceDtos.js';
import { whatsAppOutputId } from '$lib/modules/agent-room/domain/whatsapp-messages.js';
import { createChannelBindingSchema } from '$lib/modules/agent-room/contracts/schemas/channel.schema.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';

const group = '55119999999-12345@g.us', own = '5511999999999@s.whatsapp.net';

describe('one linked WhatsApp account reused by bots in several workspaces', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [], secrets = new Map<string, string>();
  beforeEach(() => {
    secrets.clear();
    vi.spyOn(desktopSecretService, 'get').mockImplementation(async key => secrets.get(key) ?? null);
    vi.spyOn(desktopSecretService, 'set').mockImplementation(async (key, value) => { secrets.set(key, value); });
    vi.spyOn(desktopSecretService, 'delete').mockImplementation(async key => { secrets.delete(key); });
    // Persist the real inbox/outbox, but never start models or a linked device.
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
  });
  afterEach(async () => {
    agentInboxService.reset(); vi.restoreAllMocks();
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  async function space(name: string, title: string) {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-wa-shared-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name, workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title,
      payload: { provider: 'claude', personalBot: true, agentTransport: 'structured', botSafety: botSafetySchema.parse({ publicInstructions: 'Answer within your public role.' }) } as never });
    return { workspace, bot };
  }
  async function fixture() {
    const owner = await space('Main', 'Jarvis'), guest = await space('Masterclass', 'Studio');
    const account = await botConnectionRepository.create(owner.workspace.id, 'WhatsApp');
    const route = (target: typeof owner, prefixes: string[], senders: string[] = []) => channelBindingService.create(target.workspace.id,
      createChannelBindingSchema.parse({ nodeId: target.bot.id, integrationId: account.id, externalChatId: group, replyPrefixes: prefixes, allowedSenders: senders }));
    const service = new WhatsAppBotService();
    const link = { connection: account, stopped: false, socket: { user: { id: own } } };
    const dispatch = (text: string, sender = own, id = uuidv7()) => (service as any).dispatch(link, {
      key: { remoteJid: group, participant: sender, id }, message: { conversation: text }, pushName: 'Display name',
    });
    return { owner, guest, account, route, service, link, dispatch };
  }

  it('routes the shared account into the reusing workspace without linking another device', async () => {
    const f = await fixture();
    const studio = await f.route(f.guest, ['#studio']);
    expect(studio).toMatchObject({ workspaceId: f.guest.workspace.id, integrationId: f.account.id });
    expect(await botConnectionRepository.list(f.guest.workspace.id)).toHaveLength(0);
    await f.dispatch('#studio prepare the campaign');
    await f.dispatch('ordinary group chatter');
    const delivered = await channelRepository.list(f.guest.workspace.id, `dm:${f.guest.bot.id}`);
    expect(delivered).toHaveLength(1);
    expect(delivered[0]).toMatchObject({ workspaceId: f.guest.workspace.id, body: '#studio prepare the campaign', meta: { bindingId: studio.id } });
    expect(await channelRepository.list(f.owner.workspace.id, `dm:${f.owner.bot.id}`)).toEqual([]);
    expect(await controlCenterRepository.inboxEnvelopes(f.guest.bot.id, ['queued'])).toHaveLength(1);

    const [shared] = await f.service.list(f.guest.workspace.id);
    expect(shared).toMatchObject({ id: f.account.id, shared: true, ownerWorkspaceName: 'Main', workspaceId: f.owner.workspace.id });
    const [owned] = await f.service.list(f.owner.workspace.id);
    expect(owned).toMatchObject({ id: f.account.id, shared: false, usedBy: [{ workspaceId: f.guest.workspace.id, workspaceName: 'Masterclass' }] });
  });

  it('routes a reply that quotes a bot message to that bot, even without its command', async () => {
    const f = await fixture();
    const studio = await f.route(f.guest, ['#studio']);
    const jarvis = await f.route(f.owner, ['#jarvis']);
    // A reply the Studio bot sent earlier in this group (its WhatsApp ID is derived from route and message).
    const reply = await channelRepository.save({ workspaceId: f.guest.workspace.id, channel: `dm:${f.guest.bot.id}`, authorKind: 'agent', authorNodeId: f.guest.bot.id,
      body: 'Want me to book the quote?', meta: { bindingId: studio.id } });
    const studioMessageId = whatsAppOutputId(studio.id, reply.id, 'text');
    const quote = (text: string, stanzaId: string, sender = own, id = uuidv7()) => (f.service as any).dispatch(f.link, {
      key: { remoteJid: group, participant: sender, id }, pushName: 'Display name',
      message: { extendedTextMessage: { text, contextInfo: { stanzaId, participant: own, quotedMessage: { conversation: 'Want me to book the quote?' } } } } });
    await quote('yes, book it', studioMessageId);
    await quote('another reply to a message nobody sent', whatsAppOutputId(studio.id, uuidv7(), 'text'));
    await quote('reply to a person', 'ABCDEF0123456789');
    await f.dispatch('plain chatter without a command');
    const delivered = await channelRepository.list(f.guest.workspace.id, `dm:${f.guest.bot.id}`);
    expect(delivered.filter(message => message.authorKind === 'external').map(message => message.body)).toEqual(['yes, book it']);
    expect(await channelRepository.list(f.owner.workspace.id, `dm:${f.owner.bot.id}`)).toEqual([]);
    expect(jarvis).toBeDefined();
  });

  it('applies route conflicts across every workspace that shares the account', async () => {
    const f = await fixture();
    await f.route(f.owner, ['@Help']);
    await expect(f.route(f.guest, ['@Help'])).rejects.toThrow('BOT_ROUTE_CONFLICT');
    await expect(f.route(f.guest, [])).rejects.toThrow('BOT_ROUTE_CONFLICT');
    const other = await f.route(f.guest, ['@Other']);
    await expect(channelBindingService.setEnabled(f.guest.workspace.id, other.id, true, { replyPrefixes: ['@Help'] })).rejects.toThrow('BOT_ROUTE_CONFLICT');
    expect(await channelBindingRepository.find(f.guest.workspace.id, other.id)).toMatchObject({ replyPrefixes: ['@Other'], enabled: true });
    await f.dispatch('@Help please');
    expect(await channelRepository.list(f.owner.workspace.id, `dm:${f.owner.bot.id}`)).toHaveLength(1);
    expect(await channelRepository.list(f.guest.workspace.id, `dm:${f.guest.bot.id}`)).toHaveLength(0);
  });

  it('sends replies from the reusing workspace through the owner workspace session', async () => {
    const f = await fixture();
    const studio = await f.route(f.guest, ['#studio']);
    const sendMessage = vi.fn(async (_jid, _payload, options) => ({ key: { id: options.messageId } }));
    vi.spyOn(f.service as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage } });
    await f.service.send(f.guest.workspace.id, f.guest.bot.id, studio.id, 'Campaign ready', uuidv7());
    expect(sendMessage).toHaveBeenCalledWith(group, { text: 'Campaign ready' }, expect.objectContaining({ messageId: expect.any(String) }));
    await expect(f.service.send(f.owner.workspace.id, f.guest.bot.id, studio.id, 'Wrong workspace', uuidv7())).rejects.toThrow('BOT_CONNECTION_UNAVAILABLE');
  });

  it('lets only the owner workspace manage the account and removes reused routes with it', async () => {
    const f = await fixture();
    await f.route(f.owner, ['#jarvis']);
    await f.route(f.guest, ['#studio']);
    await expect(f.service.disconnect(f.guest.workspace.id, f.account.id)).rejects.toThrow('BOT_CONNECTION_NOT_FOUND');
    await expect(f.service.retry(f.guest.workspace.id, f.account.id)).rejects.toThrow('BOT_CONNECTION_UNAVAILABLE');
    vi.spyOn(f.service as any, 'open').mockResolvedValue({ state: 'qr', qr: 'pairing-secret', error: null, stopped: false });
    await expect(f.service.status(f.guest.workspace.id, f.account.id)).resolves.toEqual({ id: f.account.id, state: 'offline', error: null, qr: null, shared: true });
    await f.service.disconnectWorkspace(f.owner.workspace.id);
    expect(await botConnectionRepository.findById(f.account.id)).toBeNull();
    expect(await channelBindingRepository.list(f.guest.workspace.id)).toEqual([]);
    expect(await channelBindingRepository.list(f.owner.workspace.id)).toEqual([]);
    expect(await f.service.list(f.guest.workspace.id)).toEqual([]);
  });

  it('pauses with its owner workspace, visibly, and resumes without losing routes', async () => {
    const f = await fixture();
    const studio = await f.route(f.guest, ['#studio']);
    await workspaceRepository.setWorkspaceSuspended(f.owner.workspace.id, true);
    await expect(f.service.status(f.guest.workspace.id, f.account.id)).resolves.toMatchObject({ state: 'paused', qr: null, shared: true });
    expect((await f.service.list(f.guest.workspace.id))[0]).toMatchObject({ state: 'paused', ownerWorkspaceName: 'Main' });
    const second = await space('Second class', 'Sales');
    await expect(f.route(second, ['#sales'])).rejects.toThrow('BOT_CONNECTION_UNAVAILABLE');
    await expect(f.dispatch('#studio while paused')).rejects.toThrow('BOT_CONNECTION_UNAVAILABLE');
    expect(await channelRepository.list(f.guest.workspace.id, `dm:${f.guest.bot.id}`)).toEqual([]);
    await workspaceRepository.setWorkspaceSuspended(f.owner.workspace.id, false);
    await f.dispatch('#studio after resume');
    expect((await channelRepository.list(f.guest.workspace.id, `dm:${f.guest.bot.id}`)).map(item => item.meta.bindingId)).toEqual([studio.id]);
  });

  it('invalidates shared connection metadata on origin pause, resume and rename without broadcasting account data', async () => {
    const f = await fixture();
    await f.route(f.guest, ['#studio']);
    const bus = globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void };
    const previous = bus.__orkestraiBroadcast, frames: Record<string, unknown>[] = [];
    bus.__orkestraiBroadcast = frame => frames.push(frame);
    try {
      await workspaceService.unloadWorkspace(f.owner.workspace.id);
      expect((await f.service.list(f.guest.workspace.id))[0].state).toBe('paused');
      await workspaceService.resumeWorkspace(f.owner.workspace.id);
      await workspaceService.update(f.owner.workspace.id, new UpdateWorkspaceDto({ name: 'Renamed origin' }));
      expect((await f.service.list(f.guest.workspace.id))[0].ownerWorkspaceName).toBe('Renamed origin');
      expect(frames.filter(frame => frame.type === 'botConnectionsChanged')).toEqual([
        { type: 'botConnectionsChanged' }, { type: 'botConnectionsChanged' }, { type: 'botConnectionsChanged' },
      ]);
    } finally { bus.__orkestraiBroadcast = previous; }
  });

  it('signs owner commands on reused routes with the account key and revokes them with the account', async () => {
    const f = await fixture();
    const studio = await f.route(f.guest, ['#studio']);
    const scope = botSafetyService.bindingScope(studio), key = { id: uuidv7(), fromMe: true, remoteJid: group };
    const proof = await botOwnerMessageService.issue(studio, scope, key, own);
    expect(proof).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(secrets.has(`automation:whatsapp:owner-proof:${f.owner.workspace.id}:${f.account.id}`)).toBe(true);
    expect(secrets.has(`automation:whatsapp:owner-proof:${f.guest.workspace.id}:${f.account.id}`)).toBe(false);
    const source = await channelService.postExternal(f.guest.workspace.id, f.guest.bot.id, { body: '#studio daily report', via: 'whatsapp', bindingId: studio.id,
      expectedBindingScope: scope, sender: 'Owner', senderId: own, externalId: `${group}:${key.id}`, ownerProof: proof! });
    expect(await botOwnerMessageService.verify(source, studio, scope)).toBe(true);
    await botOwnerMessageService.revoke(f.owner.workspace.id, f.account.id);
    expect(await botOwnerMessageService.verify(source, studio, scope)).toBe(false);
  });

  it('marks every reused route when the account must be linked again and clears it after reconnecting', async () => {
    const f = await fixture();
    const jarvis = await f.route(f.owner, ['#jarvis']);
    const studio = await f.route(f.guest, ['#studio']);
    await channelBindingRepository.update(studio.id, { lastError: 'BOT_DELIVERY_PENDING' });
    await (f.service as any).markRelink(f.account, true);
    expect(await channelBindingRepository.find(f.guest.workspace.id, studio.id)).toMatchObject({ lastError: 'WHATSAPP_RELINK_REQUIRED' });
    expect(await channelBindingRepository.find(f.owner.workspace.id, jarvis.id)).toMatchObject({ lastError: 'WHATSAPP_RELINK_REQUIRED' });
    await channelBindingRepository.update(jarvis.id, { lastError: 'BOT_DELIVERY_UNCERTAIN' });
    await (f.service as any).markRelink(f.account, false);
    expect(await channelBindingRepository.find(f.guest.workspace.id, studio.id)).toMatchObject({ lastError: null });
    expect(await channelBindingRepository.find(f.owner.workspace.id, jarvis.id)).toMatchObject({ lastError: 'BOT_DELIVERY_UNCERTAIN' });
  });
});
