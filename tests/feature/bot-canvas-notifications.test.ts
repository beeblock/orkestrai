import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { botNotificationService } from '$lib/modules/agent-room/application/services/BotNotificationService.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { channelBridgeService } from '$lib/modules/agent-room/application/services/ChannelBridgeService.js';
import { whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { autonomyPolicyService } from '$lib/modules/agent-room/application/services/AutonomyPolicyService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';

const roots: string[] = [];
describe('Canvas to native bot to external owner chat', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => {
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
  });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  async function fixture(leader = false) {
    const root = await mkdtemp(join(tmpdir(), 'bot-notify-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Notifications', workingDir: root });
    const sender = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: leader ? 'Leader' : 'Backend', payload: { provider: 'codex', maestro: leader } as never });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { provider: 'codex', personalBot: true, agentTransport: 'structured' } as never });
    const task = await taskBoardService.create(workspace.id, { title: 'Report validated progress', assigneeNodeId: sender.id, status: 'doing', dispatch: false });
    const connection = await botConnectionRepository.create(workspace.id, 'Owner phone');
    const binding = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: connection.id, externalChatId: '5511999999999@s.whatsapp.net', allowedSenders: [], replyPrefixes: ['#jarvis'] });
    await channelBindingService.setEnabled(workspace.id, binding.id, undefined, { canvasNotifications: true });
    const send = vi.fn(async (_to: string, _body: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
    vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
    const input = { command: 'notify', nodeId: bot.id, messageId: uuidv7(), body: 'The change is integrated and verified.' };
    const notify = (changes = {}) => botNotificationService.enqueue(PersonalBotCommandDto.from(workspace.id, { ...input, ...changes }, sender.id, task.id));
    return { root, workspace, sender, bot, task, connection, binding, input, send, notify };
  }

  it.each([false, true])('relays specialist/leader progress without an incoming WhatsApp message or model turn (leader=%s)', async leader => {
    const f = await fixture(leader);
    const result = await f.notify(); expect(result.state).toBe('queued');
    const saved = await channelRepository.find(f.workspace.id, result.messageId);
    expect(saved).toMatchObject({ authorNodeId: f.bot.id, replyToId: null, meta: { canvasNotification: { senderId: f.sender.id, taskId: f.task.id } } });
    await new BotExternalDeliveryService().flush();
    expect(f.send).toHaveBeenCalledOnce(); expect(f.send.mock.calls[0][0]).toBe(f.binding.externalChatId);
    expect(f.send.mock.calls[0][1]).toMatchObject({ text: `${f.sender.title}\n\n${f.input.body}` });
    expect((await botNotificationService.status(f.workspace.id, f.sender.id, result.messageId)).state).toBe('accepted');
  });

  it('uses one persistent message and one native send across concurrent retries and restarts', async () => {
    const f = await fixture();
    const receipts = await Promise.all([f.notify(), f.notify(), f.notify()]);
    expect(new Set(receipts.map(item => item.messageId)).size).toBe(1);
    expect(await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).toHaveLength(1);
    await new BotExternalDeliveryService().flush(); await new BotExternalDeliveryService().flush(); await f.notify();
    expect(f.send).toHaveBeenCalledOnce();
    await expect(f.notify({ body: 'Different data' })).rejects.toThrow('ID_CONFLICT');
  });
  it('rolls the message back when outbox persistence fails and accepts the same identity on retry', async () => {
    const f = await fixture(), create = botDeliveryRepository.create.bind(botDeliveryRepository);
    vi.spyOn(botDeliveryRepository, 'create').mockRejectedValueOnce(new Error('database is locked')).mockImplementation(create);
    await expect(f.notify()).rejects.toThrow('database is locked');
    expect(await channelRepository.find(f.workspace.id, f.input.messageId)).toBeNull();
    expect(await botDeliveryRepository.find(f.input.messageId)).toBeNull();
    await f.notify(); await new BotExternalDeliveryService().flush(); expect(f.send).toHaveBeenCalledOnce();
  });
  it('publishes route changes to other open views without reconnecting WhatsApp or waiting on secure storage', async () => {
    const f = await fixture(), broadcast = vi.fn(); vi.stubGlobal('__orkestraiBroadcast', broadcast);
    const refresh = vi.spyOn(channelBridgeService, 'refresh').mockRejectedValue(new Error('Unexpected transport access'));
    const changed = await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: false });
    expect(changed.canvasNotifications).toBe(false); expect(refresh).not.toHaveBeenCalled();
    expect(broadcast).toHaveBeenCalledWith({ type: 'workspaceChanged', workspaceId: f.workspace.id });
  });

  it('does not infer a destination from an old chat or broadcast when several destinations are enabled', async () => {
    const f = await fixture();
    await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: false });
    await expect(f.notify()).rejects.toThrow('DESTINATION_REQUIRED');
    await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: true });
    const other = await channelBindingService.create(f.workspace.id, { nodeId: f.bot.id, integrationId: f.connection.id, externalChatId: '5511888888888@s.whatsapp.net', allowedSenders: [] });
    await channelBindingService.setEnabled(f.workspace.id, other.id, undefined, { canvasNotifications: true });
    await expect(f.notify()).rejects.toThrow('DESTINATION_AMBIGUOUS');
    await f.notify({ bindingId: f.binding.id }); await new BotExternalDeliveryService().flush();
    expect(f.send).toHaveBeenCalledOnce(); expect(f.send.mock.calls[0][0]).toBe(f.binding.externalChatId);
  });

  it('rejects another actor, workspace or unassigned task and does not expose another sender receipt', async () => {
    const f = await fixture();
    await expect(botNotificationService.enqueue(PersonalBotCommandDto.from(f.workspace.id, f.input, f.bot.id, f.task.id))).rejects.toThrow('ASSIGNED_TASK_REQUIRED');
    await expect(botNotificationService.enqueue(PersonalBotCommandDto.from(f.workspace.id, f.input))).rejects.toThrow('AGENT_IDENTITY_REQUIRED');
    await expect(botNotificationService.enqueue(PersonalBotCommandDto.from(uuidv7(), f.input, f.sender.id, f.task.id))).rejects.toThrow('AGENT_IDENTITY_REQUIRED');
    await f.notify();
    await expect(botNotificationService.status(f.workspace.id, uuidv7(), f.input.messageId)).rejects.toThrow('NOT_FOUND');
    expect(f.send).not.toHaveBeenCalled();
  });
  it('lets an authenticated agent report completion without creating a setup card or keeping a completed task active', async () => {
    const f = await fixture(true);
    await taskBoardService.update(f.workspace.id, f.task.id, { status: 'done', notifyCompletion: false });
    await f.notify();
    await botNotificationService.enqueue(PersonalBotCommandDto.from(f.workspace.id, { ...f.input, messageId: uuidv7(), body: 'General progress update' }, f.sender.id));
    await new BotExternalDeliveryService().flush(); expect(f.send).toHaveBeenCalledTimes(2);
  });
  it('lets the bot forward a peer request in its own voice without substituting its Canvas routing label', async () => {
    const f = await fixture();
    const body = 'Perfeitamente, senhor. A implementação foi validada.';
    await botNotificationService.enqueue(PersonalBotCommandDto.from(f.workspace.id, { ...f.input, body }, f.bot.id));
    await new BotExternalDeliveryService().flush();
    expect(f.send).toHaveBeenCalledOnce(); expect(f.send.mock.calls[0][1]).toMatchObject({ text: body });
  });

  it.each(['paused', 'revoked', 're-enabled', 'removed', 'workspace'])('cancels pending output after %s instead of using a stale grant', async change => {
    const f = await fixture(); await f.notify();
    if (change === 'paused') await channelBindingService.setEnabled(f.workspace.id, f.binding.id, false);
    if (change === 'revoked' || change === 're-enabled') {
      await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: false });
      if (change === 're-enabled') await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: true });
    }
    if (change === 'removed') await channelBindingRepository.delete(f.workspace.id, f.binding.id);
    if (change === 'workspace') await workspaceRepository.setWorkspaceSuspended(f.workspace.id, true);
    await new BotExternalDeliveryService().flush();
    expect(f.send).not.toHaveBeenCalled(); expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('cancelled');
  });

  it('forwards a real PDF as bytes and retains its receipt when the task finishes before delivery', async () => {
    const f = await fixture(); const pdf = Buffer.from('%PDF-1.4\nvalidated report'); await writeFile(join(f.root, 'report.pdf'), pdf);
    await f.notify({ body: '[Report](report.pdf)' });
    await taskBoardService.update(f.workspace.id, f.task.id, { status: 'done', notifyCompletion: false });
    await new BotExternalDeliveryService().flush();
    expect(f.send.mock.calls.some(call => (call[1] as any).document?.equals(pdf))).toBe(true);
    expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('accepted');
  });

  it('requeues a reply the transport refused before any part left, and keeps a later failure uncertain', async () => {
    const f = await fixture(); await f.notify();
    f.send.mockRejectedValueOnce(new Error('WHATSAPP_CONNECTION_STALE'));
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('queued');
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('accepted');
    expect(f.send).toHaveBeenCalledTimes(2);
    expect(f.send.mock.calls[0][2].messageId).toBe(f.send.mock.calls[1][2].messageId);

    const second = { messageId: uuidv7(), body: 'Second report' }; await f.notify(second);
    f.send.mockRejectedValueOnce(new Error('query timeout (1.2-3) after 15000ms'));
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(second.messageId))?.state).toBe('uncertain');
  });
  it('keeps uncertain WhatsApp dispatches from being repeated after Core recovery', async () => {
    const f = await fixture(); await f.notify();
    await botDeliveryRepository.claim((await botDeliveryRepository.find(f.input.messageId))!);
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('uncertain'); expect(f.send).not.toHaveBeenCalled();
  });
  it('rechecks the route after a delayed connection opens and before any WhatsApp bytes are sent', async () => {
    const f = await fixture(); await f.notify();
    vi.mocked((whatsappBotService as any).open).mockImplementation(async () => {
      await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { canvasNotifications: false });
      return { state: 'connected', stopped: false, socket: { sendMessage: f.send } };
    });
    await new BotExternalDeliveryService().flush();
    expect(f.send).not.toHaveBeenCalled(); expect((await botDeliveryRepository.find(f.input.messageId))?.state).toBe('cancelled');
  });

  it('retains explicit publication gates and prevents known credentials from entering the outbox', async () => {
    const f = await fixture();
    await expect(f.notify({ body: 'api_key=PRIVATE_CREDENTIAL_SENTINEL' })).rejects.toThrow('OUTPUT_BLOCKED');
    const policy = await autonomyPolicyService.get(f.workspace.id);
    await autonomyPolicyService.update(f.workspace.id, { enabled: true, mode: 'bounded', policy: policy.policy });
    await expect(f.notify()).rejects.toThrow(); expect(await botDeliveryRepository.find(f.input.messageId)).toBeNull(); expect(f.send).not.toHaveBeenCalled();
  });
});
