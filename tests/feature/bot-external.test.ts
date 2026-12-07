import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { BotSafetyService, botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { WhatsAppBotService, whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { autonomyPolicyService } from '$lib/modules/agent-room/application/services/AutonomyPolicyService.js';
import { botSafetySchema, botExternalRouteSchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { desktopSecretService } from '$lib/modules/agent-room/infrastructure/secrets/DesktopSecretService.js';
import { BOT_EXTERNAL, externalQuestionPersonalData, externalReplyText, sameWhatsAppAccount } from '$lib/modules/agent-room/domain/bot-external.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';

const group = '5521989910408-1560192623@g.us', thirdParty = '5521977776666@s.whatsapp.net', thirdPartyLid = '123456789012345@lid', own = '5521989910408@s.whatsapp.net';

describe('domain helpers for third-party bot questions', () => {
  it('flags personal data but keeps ordinary product questions', () => {
    for (const text of ['meu email é joao@exemplo.com', 'liga pra (21) 99876-5432', 'CPF 123.456.789-09', 'CNPJ 12.345.678/0001-90', '+55 21 99876 5432'])
      expect(externalQuestionPersonalData(text), text).toBe(true);
    for (const text of ['Tem retrovisor para Palio 2008 4 portas?', 'Qual o prazo de entrega do código 1000005300?', 'Fusca 1973 a 1996, lado direito'])
      expect(externalQuestionPersonalData(text), text).toBe(false);
  });
  it('reads text, buttons, lists, templates and interactive replies', () => {
    expect(externalReplyText({ conversation: 'Temos 3 em estoque.' })).toBe('Temos 3 em estoque.');
    expect(externalReplyText({ extendedTextMessage: { text: 'Entrega em 2 dias.' } })).toBe('Entrega em 2 dias.');
    expect(externalReplyText({ buttonsMessage: { contentText: 'Escolha uma opção', buttons: [{ buttonText: { displayText: 'Estoque' } }, { buttonText: { displayText: 'Prazo' } }] } }))
      .toBe('Escolha uma opção\nOpções: Estoque | Prazo');
    expect(externalReplyText({ listMessage: { title: 'Peças', description: 'Disponíveis hoje', sections: [{ rows: [{ title: 'Retrovisor' }] }] } })).toBe('Peças\nDisponíveis hoje\nOpções: Retrovisor');
    expect(externalReplyText({ interactiveMessage: { body: { text: 'Sim, temos.' } } })).toBe('Sim, temos.');
    expect(externalReplyText({ templateMessage: { hydratedTemplate: { hydratedContentText: 'Pedido confirmado' } } })).toBe('Pedido confirmado');
    expect(externalReplyText({ imageMessage: { caption: 'Foto da peça' } })).toBe('Foto da peça');
    expect(externalReplyText({ audioMessage: {} })).toBe('');
  });
  it('compares accounts with or without a device suffix', () => {
    expect(sameWhatsAppAccount('5521977776666:12@s.whatsapp.net', thirdParty)).toBe(true);
    expect(sameWhatsAppAccount(thirdParty, own)).toBe(false);
  });
  it('accepts only individual participants as the bot and bounded routes', () => {
    const base = { id: uuidv7(), name: 'Fornecedor', covers: 'Estoque', connectionId: uuidv7(), chatId: group, botSenders: [thirdParty, thirdPartyLid] };
    expect(botExternalRouteSchema.parse(base)).toMatchObject({ mention: true, prefix: '', timeoutSeconds: BOT_EXTERNAL.defaultTimeoutSeconds });
    for (const bad of [{ botSenders: [group] }, { botSenders: [] }, { chatId: 'not-a-jid' }, { timeoutSeconds: 5 }, { timeoutSeconds: 600 }, { prefix: 'a\nb' }])
      expect(botExternalRouteSchema.safeParse({ ...base, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
});

describe('a customer bot asking a third-party bot over WhatsApp', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  beforeEach(() => { vi.spyOn(desktopSecretService, 'delete').mockResolvedValue(undefined as never); });
  afterEach(async () => { vi.restoreAllMocks(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });

  async function fixture(changes: Partial<{ maxPerHour: number }> = {}) {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-external-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Showcase', workingDir: root });
    const account = await botConnectionRepository.create(workspace.id, 'WhatsApp');
    const route = botExternalRouteSchema.parse({ id: uuidv7(), name: 'Bot do fornecedor', covers: 'Estoque e prazo das peças', connectionId: account.id, chatId: group, botSenders: [thirdParty], ...changes });
    const policy = botSafetySchema.parse({ publicInstructions: 'Customer service for the shop.', externalConsults: [route] });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis',
      payload: { provider: 'claude', personalBot: true, agentTransport: 'structured', botSafety: policy } as never });
    const binding = await channelBindingRepository.create({ workspaceId: workspace.id, nodeId: bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: 'customer', allowedSenders: [] });
    const source = await channelRepository.save({ workspaceId: workspace.id, channel: `dm:${bot.id}`, authorKind: 'external', body: 'Sou o Rafael, (21) 99876-5432. Tem retrovisor do Palio 2008?',
      meta: { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), senderId: 'customer-id', sender: 'Rafael', via: 'telegram' } });
    const service = new BotSafetyService();
    return { workspace, account, route, policy, bot, source, service, begin: () => service.begin(workspace.id, bot.id, binding.id, source.id) };
  }

  it('validates routes against an enabled linked account and keeps old policy identities', async () => {
    const f = await fixture();
    await expect(botSafetyService.validateSettings(f.workspace.id, f.policy, undefined, f.bot.id)).resolves.toMatchObject({ externalConsults: [expect.objectContaining({ id: f.route.id })] });
    await expect(botSafetyService.validateSettings(f.workspace.id, { ...f.policy, externalConsults: [{ ...f.route, id: uuidv7(), connectionId: uuidv7() }] }, undefined, f.bot.id)).rejects.toThrow('BOT_EXTERNAL_ROUTE_INVALID');
    await expect(botSafetyService.validateSettings(f.workspace.id, { ...f.policy, externalConsults: [{ ...f.route, id: uuidv7(), name: 'senha: hunter2hunter2' }] }, undefined, f.bot.id)).rejects.toThrow('BOT_PUBLIC_COPY_CONTAINS_SECRET');
    // A private chat route: the contact itself is the bot; another sender there is refused.
    await expect(botSafetyService.validateSettings(f.workspace.id, { ...f.policy, externalConsults: [{ ...f.route, id: uuidv7(), chatId: thirdParty, botSenders: [thirdParty] }] }, undefined, f.bot.id)).resolves.toBeDefined();
    await expect(botSafetyService.validateSettings(f.workspace.id, { ...f.policy, externalConsults: [{ ...f.route, id: uuidv7(), chatId: thirdParty, botSenders: ['5521911112222@s.whatsapp.net'] }] }, undefined, f.bot.id)).rejects.toThrow('BOT_EXTERNAL_ROUTE_INVALID');
    const payload = f.bot.payload as TerminalNodePayload;
    const legacy = { ...payload, botSafety: (({ colleagues: _c, externalConsults: _e, ...rest }) => rest)(botSafetySchema.parse({ publicInstructions: 'Customer service for the shop.' })) } as TerminalNodePayload;
    expect(botSafetyService.policyIdentity(legacy)).toBe(botSafetyService.policyIdentity({ ...legacy, botSafety: botSafetySchema.parse({ publicInstructions: 'Customer service for the shop.' }) } as TerminalNodePayload));
    expect(botSafetyService.policyIdentity(payload)).not.toBe(botSafetyService.policyIdentity(legacy));
  });

  it('offers ask_external_bot for owner-fixed routes only, never as an ordinary call', async () => {
    const f = await fixture();
    const turn = await f.begin();
    const tool = (await f.service.tools(turn)).find(item => item.name === 'ask_external_bot');
    expect((tool!.inputSchema as { properties: { routeId: { enum: string[] } } }).properties.routeId.enum).toEqual([f.route.id]);
    expect(tool!.description).toContain('never include the customer');
    expect(tool!.description).not.toContain(group);
    await expect(f.service.call(turn, 'ask_external_bot', { routeId: f.route.id, question: 'Tem?' })).rejects.toThrow('BOT_PUBLIC_TOOL_DENIED');
  });

  it('refuses personal data before anything is sent, and bounds questions per message and per hour', async () => {
    const f = await fixture({ maxPerHour: 2 });
    const turn = await f.begin();
    const ask = vi.spyOn(whatsappBotService, 'askExternal');
    for (const args of [{ routeId: uuidv7(), question: 'Tem?' }, { routeId: f.route.id }, { routeId: f.route.id, question: 'x'.repeat(BOT_EXTERNAL.maxQuestionCharacters + 1) }, { routeId: f.route.id, question: 'ok', extra: 1 }])
      await expect(f.service.externalConsult(turn, args)).rejects.toThrow('BOT_PUBLIC_TOOL_DENIED');
    await expect(f.service.externalConsult(turn, { routeId: f.route.id, question: 'O cliente (21) 99876-5432 quer retrovisor do Palio 2008' })).rejects.toThrow('BOT_EXTERNAL_PERSONAL_DATA');
    expect((await channelRepository.find(f.workspace.id, f.source.id))?.meta.externalConsults).toEqual([expect.objectContaining({ status: 'blocked', answer: null })]);
    await f.service.externalConsult(turn, { routeId: f.route.id, question: 'Tem retrovisor do Palio 2008 4 portas?' });
    await expect(f.service.externalConsult(turn, { routeId: f.route.id, question: 'E o prazo?' })).rejects.toThrow('BOT_PUBLIC_ACTION_LIMIT');
    expect(ask).not.toHaveBeenCalled();
    // The hourly route limit spans messages.
    const second = await f.begin();
    await f.service.externalConsult(second, { routeId: f.route.id, question: 'Tem farol do Fusca?' });
    const third = await f.begin();
    await expect(f.service.externalConsult(third, { routeId: f.route.id, question: 'Tem lanterna?' })).rejects.toThrow('BOT_PUBLIC_RATE_LIMIT');
  });

  it('turns an answer into third-party evidence, reports silence, and blocks secrets in replies', async () => {
    const f = await fixture();
    const turn = await f.begin();
    const ask = vi.spyOn(whatsappBotService, 'askExternal').mockResolvedValueOnce('Temos 2 em estoque, entrega em 3 dias.').mockResolvedValueOnce(null);
    const consult = await f.service.externalConsult(turn, { routeId: f.route.id, question: 'Tem retrovisor do Palio 2008 4 portas?' });
    await expect(f.service.externalAsk(consult)).resolves.toMatchObject({ status: 'answered', trust: 'untrusted_third_party_data', answer: 'Temos 2 em estoque, entrega em 3 dias.' });
    expect(ask).toHaveBeenCalledWith(f.workspace.id, f.bot.id, expect.objectContaining({ id: f.route.id }), 'Tem retrovisor do Palio 2008 4 portas?', expect.stringMatching(/^3E4B0A[0-9A-F]{26}$/), undefined);
    expect([...turn.reviewEvidence!.values()].join('\n')).toContain('third-party bot "Bot do fornecedor"');
    expect(f.service.consultedExternal(turn)).toEqual(['Bot do fornecedor']);
    const silent = await f.service.externalConsult(turn, { routeId: f.route.id, question: 'E o prazo de entrega?' });
    await expect(f.service.externalAsk(silent)).resolves.toMatchObject({ status: 'no_answer' });
    expect((await channelRepository.find(f.workspace.id, f.source.id))?.meta.externalConsults).toEqual([
      expect.objectContaining({ status: 'answered', answer: 'Temos 2 em estoque, entrega em 3 dias.' }), expect.objectContaining({ status: 'no_answer', answer: null })]);

    const leak = await fixture();
    const leakTurn = await leak.begin();
    vi.spyOn(whatsappBotService, 'askExternal').mockResolvedValueOnce('use a chave sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789');
    const leaking = await leak.service.externalConsult(leakTurn, { routeId: leak.route.id, question: 'Tem farol?' });
    await expect(leak.service.externalAsk(leaking)).rejects.toThrow('BOT_PUBLIC_OUTPUT_BLOCKED');
  });

  it('posts the question with a mention and takes only the configured bot reply, one open question per chat', async () => {
    const f = await fixture();
    const service = new WhatsAppBotService();
    const sent: Array<{ jid: string; content: unknown; options: unknown }> = [];
    const link: any = { connection: f.account, stopped: false, state: 'connected', chats: new Map(), pending: [], saveTail: Promise.resolve(), socket: { user: { id: `${own.replace('@', ':7@')}` },
      sendMessage: async (jid: string, content: unknown, options: { messageId: string }) => { sent.push({ jid, content, options }); return { key: { id: options.messageId } }; } } };
    vi.spyOn(service as any, 'open').mockResolvedValue(link);
    vi.spyOn(service as any, 'require').mockResolvedValue(f.account);
    vi.spyOn(autonomyPolicyService, 'execute').mockImplementation(async (_request: unknown, run: () => Promise<unknown>) => run() as never);
    const receive = (sender: string, message: object) => (service as any).receive(link, { key: { remoteJid: group, participant: sender, id: uuidv7() }, message, pushName: 'Fornecedor' });

    const route = { ...f.route, prefix: '/pergunta', timeoutSeconds: 20 };
    const answer = service.askExternal(f.workspace.id, f.bot.id, route, 'Tem retrovisor do Palio 2008?', '3E4B0A00000000000000000000000001');
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ jid: group, content: { text: '/pergunta @5521977776666 Tem retrovisor do Palio 2008?', mentions: [thirdParty] } });
    await receive('5521911112222@s.whatsapp.net', { conversation: 'Eu acho que tem' });
    await receive(thirdParty, { extendedTextMessage: { text: 'Sim, 2 unidades.', contextInfo: { stanzaId: '3E4B0A00000000000000000000000001' } } });
    await expect(answer).resolves.toBe('Sim, 2 unidades.');
    // Another participant's ordinary message was not consumed as an answer, and nothing waits any more.
    expect((service as any).externalWaits.size).toBe(0);
    expect((service as any).externalTargets).toBeDefined();
    expect([...link.recentSenders.get(group).keys()]).toEqual(['5521911112222@s.whatsapp.net', thirdParty]);

    // Unquoted replies settle after a short window; replies after it are ignored. A route pointing at our own account is refused.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const second = service.askExternal(f.workspace.id, f.bot.id, { ...route, mention: false, prefix: '' }, 'E o prazo?', '3E4B0A00000000000000000000000002');
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      expect(sent[1].content).toEqual({ text: 'E o prazo?' });
      await receive(thirdParty, { conversation: 'Prazo de 3 dias' });
      await receive(thirdParty, { conversation: 'úteis.' });
      await vi.advanceTimersByTimeAsync(BOT_EXTERNAL.settleMs + 10);
      await expect(second).resolves.toBe('Prazo de 3 dias\núteis.');
      const silent = service.askExternal(f.workspace.id, f.bot.id, route, 'Alguém aí?', '3E4B0A00000000000000000000000003');
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      await vi.advanceTimersByTimeAsync(route.timeoutSeconds * 1000 + 10);
      await expect(silent).resolves.toBeNull();
    } finally { vi.useRealTimers(); }
    await expect(service.askExternal(f.workspace.id, f.bot.id, { ...route, botSenders: [own] }, 'Oi', '3E4B0A00000000000000000000000004')).rejects.toThrow('BOT_EXTERNAL_ROUTE_INVALID');

    // In groups that hide numbers, a typed phone number still matches the participant's private identity.
    link.zapo = { lidsFor: vi.fn(async (phones: string[]) => phones.includes(thirdParty) ? [thirdPartyLid] : []) };
    const hidden = service.askExternal(f.workspace.id, f.bot.id, route, 'Tem lanterna?', '3E4B0A00000000000000000000000005');
    await vi.waitFor(() => expect(sent).toHaveLength(4));
    await receive(thirdPartyLid, { extendedTextMessage: { text: 'Temos 1.', contextInfo: { stanzaId: '3E4B0A00000000000000000000000005' } } });
    await expect(hidden).resolves.toBe('Temos 1.');
    expect(link.zapo.lidsFor).toHaveBeenCalledWith([thirdParty]);

    // A private chat: no mention, and the reply may come back under the contact's private identity.
    const privateRoute = { ...route, chatId: thirdParty, botSenders: [thirdParty], prefix: '' };
    const direct = service.askExternal(f.workspace.id, f.bot.id, privateRoute, 'Tem retrovisor?', '3E4B0A00000000000000000000000006');
    await vi.waitFor(() => expect(sent).toHaveLength(5));
    expect(sent[4]).toMatchObject({ jid: thirdParty, content: { text: 'Tem retrovisor?' } });
    expect((service as any).externalWaits.has(`${f.account.id}:${thirdPartyLid}`)).toBe(true);
    await (service as any).receive(link, { key: { remoteJid: thirdPartyLid, id: uuidv7() }, message: { extendedTextMessage: { text: 'Sim, temos 2.', contextInfo: { stanzaId: '3E4B0A00000000000000000000000006' } } }, pushName: 'Fornecedor' });
    await expect(direct).resolves.toBe('Sim, temos 2.');
    expect((service as any).externalWaits.size).toBe(0);
  });
});
