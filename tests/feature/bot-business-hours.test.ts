import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { uuidv7 } from '@beeblock/svelar/support';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { WhatsAppBotService, whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { botBusinessHoursService } from '$lib/modules/agent-room/application/services/BotBusinessHoursService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { channelBridgeService } from '$lib/modules/agent-room/application/services/ChannelBridgeService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { botBusinessHoursSchema } from '$lib/modules/agent-room/contracts/schemas/bot-business-hours.schema.js';
import { businessHoursOpen, closedBusinessPeriod, nextBusinessOpening } from '$lib/modules/agent-room/domain/bot-business-hours.js';

const customer = '5511777777777@s.whatsapp.net', owner = '5511999999999@s.whatsapp.net';
// America/Sao_Paulo is UTC-3. Monday 2026-11-30 20:00 local is closed; Tuesday opens at 09:00 local (12:00Z).
const MONDAY_NIGHT = new Date('2026-11-30T23:00:00Z'), TUESDAY_MORNING = new Date('2026-12-01T13:00:00Z'), TUESDAY_NIGHT = new Date('2026-12-02T00:30:00Z');
const hours = (changes: Record<string, unknown> = {}) => botBusinessHoursSchema.parse({ enabled: true, timezone: 'America/Sao_Paulo',
  outsideHours: 'notice', closedMessage: 'Estamos fechados agora. Respondemos amanhã a partir das 9h.', ...changes });
const roots: string[] = [];
const command = (workspaceId: string, input: unknown, actor: string | null = null) => personalBotService.execute(PersonalBotCommandDto.from(workspaceId, input, actor));

describe('business hours', () => {
  it('computes open state and closed periods in the bot’s own timezone, including DST changes', () => {
    const settings = hours();
    expect(businessHoursOpen(settings, MONDAY_NIGHT)).toBe(false);
    expect(businessHoursOpen(settings, TUESDAY_MORNING)).toBe(true);
    expect(nextBusinessOpening(settings, MONDAY_NIGHT)!.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    expect(closedBusinessPeriod(settings, MONDAY_NIGHT)).toEqual({ key: '2026-12-01T12:00:00.000Z', opensAt: '2026-12-01T12:00:00.000Z' });
    expect(closedBusinessPeriod(settings, TUESDAY_NIGHT)!.key).toBe('2026-12-02T12:00:00.000Z');
    // Friday night waits for Monday; a disabled schedule is always open.
    expect(nextBusinessOpening(settings, new Date('2026-12-05T01:00:00Z'))!.toISOString()).toBe('2026-12-07T12:00:00.000Z');
    expect(closedBusinessPeriod(hours({ enabled: false }), MONDAY_NIGHT)).toBeNull();
    // New York switches to EDT on 2026-03-08: Monday 09:00 is 13:00Z, the previous Friday 09:00 was 14:00Z.
    const ny = hours({ timezone: 'America/New_York' });
    expect(nextBusinessOpening(ny, new Date('2026-03-07T12:00:00Z'))!.toISOString()).toBe('2026-03-09T13:00:00.000Z');
    expect(nextBusinessOpening(ny, new Date('2026-03-05T23:00:00Z'))!.toISOString()).toBe('2026-03-06T14:00:00.000Z');
    // Several intervals per day, ending at midnight.
    const split = hours({ days: [{ day: 1, intervals: [{ open: '08:00', close: '12:00' }, { open: '14:00', close: '24:00' }] }] });
    expect(businessHoursOpen(split, new Date('2026-11-30T16:00:00Z'))).toBe(false);
    expect(businessHoursOpen(split, new Date('2026-11-30T17:30:00Z'))).toBe(true);
    expect(businessHoursOpen(split, new Date('2026-12-01T02:59:00Z'))).toBe(true);
    expect(botBusinessHoursSchema.safeParse({ enabled: true, timezone: 'Mars/Olympus', closedMessage: 'x' }).success).toBe(false);
    expect(botBusinessHoursSchema.safeParse({ enabled: true, timezone: 'UTC', outsideHours: 'notice', closedMessage: '' }).success).toBe(false);
    expect(botBusinessHoursSchema.safeParse({ enabled: true, timezone: 'UTC', days: [{ day: 1, intervals: [{ open: '10:00', close: '12:00' }, { open: '11:00', close: '13:00' }] }], closedMessage: 'x' }).success).toBe(false);
  });

  describe('inbound gate', () => {
    useSvelarTest({ refreshDatabase: true });
    const clock = { now: MONDAY_NIGHT };
    beforeEach(() => {
      clock.now = MONDAY_NIGHT;
      vi.spyOn(botBusinessHoursService, 'now').mockImplementation(() => clock.now);
      vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
      vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
      vi.spyOn(channelBridgeService, 'refresh').mockResolvedValue(undefined);
      vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
    });
    afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

    async function fixture(outsideHours: 'notice' | 'silent' = 'notice') {
      const root = await mkdtemp(join(tmpdir(), 'bot-hours-')); roots.push(root);
      const workspace = await workspaceRepository.createWorkspace({ name: 'Hours', workingDir: root });
      const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Shop', payload: {
        provider: 'codex', personalBot: true, agentTransport: 'structured',
        botSafety: botSafetySchema.parse({ publicInstructions: 'Shop assistant.', ownerSenders: [{ kind: 'whatsapp', senderId: owner }] }) } as never });
      const account = await botConnectionRepository.create(workspace.id, 'Shop phone');
      const binding = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: account.id, externalChatId: customer, allowedSenders: [], replyPrefixes: [] });
      const ownerChat = await channelBindingService.create(workspace.id, { nodeId: bot.id, integrationId: account.id, externalChatId: owner, allowedSenders: [], replyPrefixes: [] });
      const saved = await command(workspace.id, { command: 'business_hours_update', nodeId: bot.id, revision: 0, settings: hours({ outsideHours }) }) as any;
      const service = new WhatsAppBotService();
      const link = { connection: account, stopped: false, socket: { user: { id: '5511000000000@s.whatsapp.net' } } };
      const inbound = (text: string, chat = customer) => (service as any).dispatch(link, { key: { remoteJid: chat, id: uuidv7() }, message: { conversation: text }, pushName: 'Cliente' });
      const send = vi.fn(async (_to: string, _body: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
      vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
      const queued = async (bindingId = binding.id) => (await controlCenterRepository.inboxEnvelopes(bot.id, ['queued'])).filter(envelope => envelope.metadata.bindingId === bindingId);
      const messages = async () => (await channelRepository.list(workspace.id, `dm:${bot.id}`)).reverse();
      return { workspace, bot, binding, ownerChat, saved, inbound, send, queued, messages };
    }

    it('saves a draft-bound schedule and rejects stale or unsafe edits', async () => {
      const f = await fixture();
      expect(f.saved).toMatchObject({ businessHoursRevision: 1, businessHours: { enabled: true, timezone: 'America/Sao_Paulo', outsideHours: 'notice' } });
      await expect(command(f.workspace.id, { command: 'business_hours_update', nodeId: f.bot.id, revision: 0, settings: hours({ enabled: false }) })).rejects.toThrow('BOT_BUSINESS_HOURS_CONFLICT');
      await expect(command(f.workspace.id, { command: 'business_hours_update', nodeId: f.bot.id, revision: 1, settings: hours({ closedMessage: 'api_key=sk-proj-aaaaaaaaaaaaaaaaaaaaaaaa' }) })).rejects.toThrow('BOT_PUBLIC_COPY_CONTAINS_SECRET');
      const list = await personalBotService.list(f.workspace.id);
      expect(list.bots[0]).toMatchObject({ businessHoursRevision: 1, businessHours: { closedMessage: 'Estamos fechados agora. Respondemos amanhã a partir das 9h.' } });
    });

    it('sends the fixed notice at most once per conversation per closed period, without a model, and never blocks owner commands', async () => {
      const f = await fixture();
      await f.inbound('Vocês estão abertos?');
      const first = (await f.messages()).find(message => message.body === 'Vocês estão abertos?')!;
      await f.inbound('Alô?');
      expect(await f.queued()).toHaveLength(0);
      const all = await f.messages();
      const notices = all.filter(message => message.authorKind === 'agent');
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ body: 'Estamos fechados agora. Respondemos amanhã a partir das 9h.', replyToId: first.id,
        meta: { bindingId: f.binding.id, businessHoursNotice: { periodKey: '2026-12-01T12:00:00.000Z' } } });
      expect(all.filter(message => message.authorKind === 'external').every(message => message.meta.businessHoursClosed)).toBe(true);

      // The owner's trusted phone is never gated by business hours.
      await f.inbound('#jarvis resumo das vendas', owner);
      expect(await f.queued(f.ownerChat.id)).toHaveLength(1);
      expect((await f.messages()).filter(message => message.authorKind === 'agent')).toHaveLength(1);

      await new BotExternalDeliveryService().flush(); await new BotExternalDeliveryService().flush();
      expect(f.send).toHaveBeenCalledOnce();
      expect(f.send.mock.calls[0][0]).toBe(customer);
      expect(f.send.mock.calls[0][1]).toEqual({ text: 'Estamos fechados agora. Respondemos amanhã a partir das 9h.' });

      // During opening hours the normal model path resumes; the next closed period gets one new notice.
      clock.now = TUESDAY_MORNING;
      await f.inbound('Bom dia!');
      expect(await f.queued()).toHaveLength(1);
      clock.now = TUESDAY_NIGHT;
      await f.inbound('Boa noite');
      await f.inbound('Ainda aí?');
      expect((await f.messages()).filter(message => message.authorKind === 'agent' && message.meta.businessHoursNotice)).toHaveLength(2);
    });

    it('revokes a queued notice when its text, mode or closed period changes before delivery', async () => {
      const f = await fixture();
      await f.inbound('Oi?');
      const notice = (await f.messages()).find(message => message.authorKind === 'agent')!;
      await command(f.workspace.id, { command: 'business_hours_update', nodeId: f.bot.id, revision: 1, settings: hours({ closedMessage: 'Novo texto.' }) });
      await new BotExternalDeliveryService().flush();
      expect((await botDeliveryRepository.find(notice.id))!.state).toBe('cancelled'); expect(f.send).not.toHaveBeenCalled();

      clock.now = TUESDAY_NIGHT;
      await f.inbound('Oi de novo');
      const second = (await f.messages()).filter(message => message.authorKind === 'agent').at(-1)!;
      clock.now = new Date('2026-12-02T12:30:00Z');
      await new BotExternalDeliveryService().flush();
      expect((await botDeliveryRepository.find(second.id))!.state).toBe('cancelled'); expect(f.send).not.toHaveBeenCalled();
    });

    it('keeps messages silently and answers them through the normal pipeline once open', async () => {
      const f = await fixture('silent');
      await f.inbound('Preciso de um orçamento');
      expect(await f.queued()).toHaveLength(0);
      const [held] = await f.messages();
      expect(held.meta).toMatchObject({ businessHoursHeld: true, businessHoursClosed: { behavior: 'silent' } });
      expect(await botBusinessHoursService.releaseDue()).toBe(0);
      clock.now = TUESDAY_MORNING;
      expect(await botBusinessHoursService.releaseDue()).toBe(1);
      const [pending] = await f.queued();
      expect(pending.metadata).toMatchObject({ channelMessageId: held.id, bindingId: f.binding.id, via: 'whatsapp' });
      expect((await channelRepository.find(f.workspace.id, held.id))!.meta.businessHoursHeld).toBe(false);
      expect(await botBusinessHoursService.releaseDue()).toBe(0);
      expect(await f.queued()).toHaveLength(1);
      expect(f.send).not.toHaveBeenCalled();
    });

    it('drops the wait when the owner takes the conversation over', async () => {
      const f = await fixture('silent');
      await f.inbound('Alguém aí?');
      await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: true });
      await command(f.workspace.id, { command: 'conversation_takeover', bindingId: f.binding.id, enabled: false });
      clock.now = TUESDAY_MORNING;
      expect(await botBusinessHoursService.releaseDue()).toBe(0);
      expect(await f.queued()).toHaveLength(0);
      expect((await f.messages())[0].meta).toMatchObject({ businessHoursHeld: false, businessHoursDropped: true });
    });
  });
});
