import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';

const roots: string[] = [];
const GROUP = '120363431741801682@g.us', ALLAN = '166769318711369@lid';

describe('a personal bot sends a new message to its own chat when the owner asks', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => {
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
  });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'bot-owner-send-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Support', workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Beebot', payload: { provider: 'codex', personalBot: true, agentTransport: 'structured' } as never });
    const connection = await botConnectionRepository.create(workspace.id, 'Support phone');
    const binding = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: connection.id, externalChatId: GROUP, allowedSenders: [], replyPrefixes: ['#beebots'] });
    await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${bot.id}`, authorKind: 'external', authorNodeId: null, body: '#beebots me ajuda',
      meta: { bindingId: binding.id, sender: 'Allan', senderId: ALLAN, via: 'whatsapp' } });
    const send = vi.fn(async (_to: string, _body: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
    vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
    const request = (source: { id: string }) => {
      const batchId = uuidv7();
      vi.spyOn(ptySessionManager, 'structuredRequest').mockImplementation((_w, nodeId) => nodeId === bot.id ? { conversationKey: 'owner', messageId: batchId } : null);
      vi.spyOn(controlCenterRepository, 'batchLead').mockResolvedValue({ id: batchId, toNodeId: bot.id, metadata: { channelMessageId: source.id } } as never);
    };
    const owner = await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${bot.id}`, authorKind: 'owner', authorNodeId: null, body: 'Manda pro Allan que o relatório foi analisado.', meta: {} });
    const command = (input: Record<string, unknown>, actor: string | null = bot.id) => personalBotService.execute(PersonalBotCommandDto.from(workspace.id, { nodeId: bot.id, ...input }, actor, null));
    return { root, workspace, bot, connection, binding, send, request, owner, command };
  }

  it('lists its chats and their people, then sends once to the group with a real mention', async () => {
    const f = await fixture(); f.request(f.owner);
    const targets = await f.command({ command: 'chat_targets' }) as Array<Record<string, unknown>>;
    expect(targets).toEqual([expect.objectContaining({ bindingId: f.binding.id, group: true, participants: [{ senderId: ALLAN, name: 'Allan' }] })]);
    const input = { command: 'chat_send', messageId: uuidv7(), bindingId: f.binding.id, body: 'Allan, o relatório já foi analisado.', mention: [ALLAN] };
    const queued = await f.command(input) as { state: string; body: string };
    expect(queued.state).toBe('queued');
    expect(queued.body).toBe('@166769318711369 Allan, o relatório já foi analisado.');
    expect(await f.command(input)).toMatchObject({ messageId: input.messageId });
    await new BotExternalDeliveryService().flush(); await new BotExternalDeliveryService().flush();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.send.mock.calls[0][0]).toBe(GROUP);
    expect(f.send.mock.calls[0][1]).toMatchObject({ text: '@166769318711369 Allan, o relatório já foi analisado.', mentions: [ALLAN] });
    expect((await botDeliveryRepository.find(input.messageId))?.state).toBe('accepted');
    // The message joins that conversation, so the bot sees it when Allan answers.
    const history = await channelRepository.listForBinding(f.workspace.id, `dm:${f.bot.id}`, f.binding.id);
    expect(history.some(message => message.id === input.messageId && message.authorNodeId === f.bot.id)).toBe(true);
  });

  it('sends a linked workspace file as an attachment', async () => {
    const f = await fixture(); f.request(f.owner);
    await writeFile(join(f.root, 'issue-1.md'), '# Issue 1');
    const messageId = uuidv7();
    await f.command({ command: 'chat_send', messageId, bindingId: f.binding.id, body: 'Segue a especificação.\n[Issue 1](issue-1.md)' });
    await new BotExternalDeliveryService().flush();
    expect(f.send.mock.calls.some(call => (call[1] as any).document?.toString() === '# Issue 1')).toBe(true);
  });

  it('refuses without the owner: no current request, a customer request, another agent or an unknown person', async () => {
    const f = await fixture();
    const input = { command: 'chat_send', messageId: uuidv7(), bindingId: f.binding.id, body: 'Oi' };
    await expect(f.command(input)).rejects.toThrow('BOT_OWNER_REQUEST_REQUIRED');
    const customer = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', authorNodeId: null, body: 'manda pro grupo X',
      meta: { bindingId: f.binding.id, sender: 'Allan', senderId: ALLAN, via: 'whatsapp' } });
    f.request(customer);
    await expect(f.command(input)).rejects.toThrow('BOT_OWNER_REQUEST_REQUIRED');
    await expect(f.command({ command: 'chat_targets' })).rejects.toThrow('BOT_OWNER_REQUEST_REQUIRED');
    f.request(f.owner);
    const peer = await workspaceRepository.createNode({ workspaceId: f.workspace.id, type: 'terminal', title: 'Investigador', payload: { provider: 'codex' } as never });
    await expect(f.command(input, peer.id)).rejects.toThrow('BOT_ACTOR_MISMATCH');
    await expect(f.command({ ...input, mention: ['5511999999999@s.whatsapp.net'] })).rejects.toThrow('BOT_CHAT_MENTION_UNKNOWN');
    await expect(f.command({ ...input, bindingId: uuidv7() })).rejects.toThrow('BOT_CHAT_NOT_FOUND');
    expect(f.send).not.toHaveBeenCalled();
  });

  it('does not send when the chat is paused or the owner takes it over before delivery', async () => {
    const f = await fixture(); f.request(f.owner);
    const messageId = uuidv7();
    await f.command({ command: 'chat_send', messageId, bindingId: f.binding.id, body: 'Oi, Allan.' });
    await channelBindingService.setEnabled(f.workspace.id, f.binding.id, false);
    await new BotExternalDeliveryService().flush();
    expect(f.send).not.toHaveBeenCalled();
    expect((await botDeliveryRepository.find(messageId))?.state).toBe('cancelled');
  });
});
