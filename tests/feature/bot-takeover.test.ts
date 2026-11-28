import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { channelBridgeService } from '$lib/modules/agent-room/application/services/ChannelBridgeService.js';
import { AgentInboxService, agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { agentTerminalDeliveryService } from '$lib/modules/agent-room/application/services/AgentTerminalDeliveryService.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { controlCenterService } from '$lib/modules/agent-room/application/services/ControlCenterService.js';
import { botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { botStatusService } from '$lib/modules/agent-room/application/services/BotStatusService.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { WhatsAppBotService, whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { integrationExecutionService } from '$lib/modules/agent-room/application/services/IntegrationExecutionService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';

const customer = '5511777777777@s.whatsapp.net', other = '5511666666666@s.whatsapp.net';
const roots: string[] = [];
const command = (workspaceId: string, input: unknown, actor: string | null = null) => personalBotService.execute(PersonalBotCommandDto.from(workspaceId, input, actor));

describe('human takeover of one connected conversation', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => {
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
    vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
    // Route edits never reconnect a real linked device in these tests.
    vi.spyOn(channelBridgeService, 'refresh').mockResolvedValue(undefined);
  });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'bot-takeover-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Takeover', workingDir: root });
    const helper = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Helper', payload: { provider: 'codex' } as never });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Support', payload: {
      provider: 'codex', personalBot: true, agentTransport: 'structured', botSafety: botSafetySchema.parse({ publicInstructions: 'Customer support for our shop.' }) } as never });
    const account = await botConnectionRepository.create(workspace.id, 'Shop phone');
    const binding = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: account.id, externalChatId: customer, allowedSenders: [], replyPrefixes: [] });
    const second = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: account.id, externalChatId: other, allowedSenders: [], replyPrefixes: [] });
    const service = new WhatsAppBotService();
    const link = { connection: account, stopped: false, socket: { user: { id: '5511000000000@s.whatsapp.net' } } };
    const inbound = (text: string, chat = customer) => (service as any).dispatch(link, { key: { remoteJid: chat, id: uuidv7() }, message: { conversation: text }, pushName: 'Cliente' });
    const send = vi.fn(async (_to: string, _body: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
    vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
    const queued = async () => (await controlCenterRepository.inboxEnvelopes(bot.id, ['queued'])).filter(envelope => envelope.metadata.bindingId === binding.id);
    return { workspace, helper, bot, account, binding, second, inbound, send, queued };
  }

  it('stops model turns and automatic replies for that chat only, while storing and showing inbound messages', async () => {
    const f = await fixture();
    await f.inbound('Primeira pergunta');
    const [pending] = await f.queued();
    const before = (await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`))[0];
    // A reply already reviewed before the takeover must not reach the customer afterwards.
    const turn = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, before.id), turnId = uuidv7();
    await botSafetyService.approve(turn, 'Resposta automática', turnId);
    const automatic = (await channelService.postStructuredResult(f.workspace.id, f.bot.id, before.id, 'Resposta automática', turnId))!;

    expect(await (agentInboxService as any).humanTakeover(pending)).toBeNull();
    const taken = await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: true }) as any;
    expect(taken.humanTakeoverAt).toBeTruthy();
    // The queued customer message no longer reaches the model.
    expect(await (agentInboxService as any).humanTakeover(pending)).toBe('obsolete');
    expect(await f.queued()).toHaveLength(0);
    expect((await controlCenterRepository.findEnvelope(pending.id))!.metadata).toMatchObject({ cancelled: true, cancelReason: 'human_takeover' });
    await expect(botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, before.id)).rejects.toThrow('BOT_PUBLIC_HUMAN_TAKEOVER');
    await expect(botSafetyService.ownerSource(f.workspace.id, f.bot.id, f.binding.id, before.id)).rejects.toThrow('BOT_PUBLIC_HUMAN_TAKEOVER');
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(automatic.id))!.state).toBe('cancelled');
    expect(f.send).not.toHaveBeenCalled();

    // New inbound messages are stored and visible, without any model turn or fixed notice.
    await f.inbound('Quero falar com uma pessoa');
    const stored = (await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).find(message => message.body === 'Quero falar com uma pessoa')!;
    expect(stored.meta.humanTakeover).toBeTruthy();
    expect((await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).filter(envelope => envelope.metadata.channelMessageId === stored.id)).toHaveLength(0);
    await botStatusService.failed(f.workspace.id, stored.id, 'BOT_PUBLIC_TURN_FAILED');
    expect((await channelRepository.find(f.workspace.id, stored.id))!.meta.failureNoticeId).toBeUndefined();
    const view = await command(f.workspace.id, { command: 'conversation_messages', bindingId: f.binding.id }) as any;
    expect(view.messages.map((message: any) => message.body)).toEqual(['Primeira pergunta', 'Resposta automática', 'Quero falar com uma pessoa']);

    // The other conversation of the same bot keeps its normal automatic flow.
    await f.inbound('Outra conversa', other);
    expect((await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).filter(envelope => envelope.metadata.bindingId === f.second.id)).toHaveLength(1);
  });

  it('delivers the owner’s own text to that exact chat only, without model review, and resumes the bot on release', async () => {
    const f = await fixture();
    await f.inbound('Oi, preciso de ajuda');
    await expect(command(f.workspace.id, { command: 'conversation_reply', bindingId: f.binding.id, body: 'Olá!' })).rejects.toThrow('BOT_TAKEOVER_REQUIRED');
    await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: true });
    // Never through the agent bridge: an agent cannot publish unreviewed text as the owner.
    await expect(command(f.workspace.id, { command: 'conversation_reply', bindingId: f.binding.id, body: 'Olá!' }, f.helper.id)).rejects.toThrow('BOT_OWNER_ONLY');
    const review = vi.spyOn(botSafetyService, 'approved');
    const execute = vi.spyOn(integrationExecutionService, 'execute');
    const reply = await command(f.workspace.id, { command: 'conversation_reply', bindingId: f.binding.id, body: 'Olá, aqui é a Ana. Vou te ajudar agora.' }) as any;
    expect(reply).toMatchObject({ authorKind: 'owner', meta: { bindingId: f.binding.id, humanReply: { bindingId: f.binding.id } } });
    await new BotExternalDeliveryService().flush();
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.send.mock.calls[0][0]).toBe(customer);
    expect(f.send.mock.calls[0][1]).toEqual({ text: 'Olá, aqui é a Ana. Vou te ajudar agora.' });
    expect(f.send.mock.calls[0][2]).not.toHaveProperty('quoted');
    expect(review).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
    expect((await botDeliveryRepository.find(reply.id))!.state).toBe('accepted');
    await new BotExternalDeliveryService().flush(); expect(f.send).toHaveBeenCalledOnce();

    // A changed route scope revokes an owner reply that has not left yet.
    const late = await command(f.workspace.id, { command: 'conversation_reply', bindingId: f.binding.id, body: 'Mais um detalhe.' }) as any;
    await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { replyPrefixes: ['#loja'] });
    await new BotExternalDeliveryService().flush();
    expect((await botDeliveryRepository.find(late.id))!.state).toBe('cancelled'); expect(f.send).toHaveBeenCalledOnce();
    await channelBindingService.setEnabled(f.workspace.id, f.binding.id, undefined, { replyPrefixes: [] });

    // The bot sees what the person said when it gets the chat back.
    await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: false });
    await f.inbound('Obrigado!');
    const [pending] = await f.queued();
    expect(pending).toBeTruthy();
    const source = (await channelRepository.find(f.workspace.id, String(pending.metadata.channelMessageId)))!;
    const prompt = await botSafetyService.prompt(await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, source.id));
    expect(prompt).toContain('Olá, aqui é a Ana.');
    // The reply revoked before delivery is not presented to the bot as said.
    expect(prompt).not.toContain('Mais um detalhe.');
  });

  it('keeps a prepared workflow result queued when takeover races with delivery', async () => {
    const f = await fixture();
    const inbox = new AgentInboxService();
    try {
      const envelope = await agentInboxService.enqueue({ workspaceId: f.workspace.id, toNodeId: f.bot.id, fromNodeId: null, kind: 'owner',
        content: 'Return the completed workflow result.', metadata: { bindingId: f.binding.id, botWorkflowResult: true } });
      await controlCenterService.recordInboxTransition(envelope.id, { state: 'sent' });
      await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: true });
      vi.spyOn(ptySessionManager, 'get').mockReturnValue({ transport: 'structured' } as never);
      // All other checks on the already prepared workflow remain valid.
      vi.spyOn(inbox as any, 'isRelevant').mockResolvedValue(true);
      vi.spyOn(agentTerminalDeliveryService, 'deliver').mockImplementation(async input => {
        await input.isStillRelevant?.();
        // The public runtime also checks the current takeover before any model starts.
        throw new Error('BOT_PUBLIC_HUMAN_TAKEOVER');
      });
      await (inbox as any).deliverBatch({ workspaceId: f.workspace.id, nodeId: f.bot.id, sessionId: 'prepared', batchId: uuidv7(),
        envelopes: [envelope], messageIds: [envelope.id], prompt: envelope.content, since: Date.now(), context: { provider: 'codex' } }, () => {});
      expect(await controlCenterRepository.findEnvelope(envelope.id)).toMatchObject({ state: 'queued', metadata: { botWorkflowResult: true } });
      await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: false });
      expect(await controlCenterRepository.findEnvelope(envelope.id)).toMatchObject({ state: 'queued' });
    } finally { inbox.reset(); }
  });

  it('keeps the takeover switch available to agents through the existing bot command contract', async () => {
    const f = await fixture();
    const updated = await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: true }, f.helper.id) as any;
    expect(updated.humanTakeoverAt).toBeTruthy();
    expect((await channelBindingRepository.find(f.workspace.id, f.binding.id))!.humanTakeoverId).toBeTruthy();
    await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: false }, f.helper.id);
    expect((await channelBindingRepository.find(f.workspace.id, f.binding.id))!.humanTakeoverAt).toBeNull();
  });
});
