import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { BotSafetyService, botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { attentionRepository } from '$lib/modules/agent-room/infrastructure/repositories/AttentionRepository.js';
import { botWorkflowRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotWorkflowRepository.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botWorkflowService } from '$lib/modules/agent-room/application/services/BotWorkflowService.js';
import { botOwnerRequestService, ownerRequestOf } from '$lib/modules/agent-room/application/services/BotOwnerRequestService.js';
import { WhatsAppBotService, whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';
import { settingsService } from '$lib/modules/agent-room/application/services/SettingsService.js';
import { botFailureText } from '$lib/modules/agent-room/domain/bot-failure.js';
import { BOT_OWNER_REQUESTS } from '$lib/modules/agent-room/domain/bot-owner-requests.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';

describe('bots that ask their owner', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });

  async function fixture(safety: object = {}, accessMode: 'customers' | 'approved' = 'customers', kind: 'telegram' | 'whatsapp' = 'telegram') {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-owner-requests-')); roots.push(root);
    await settingsService.set('uiLanguage', 'en');
    const workspace = await workspaceRepository.createWorkspace({ name: 'Garage', workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis',
      payload: { provider: 'claude', personalBot: true, agentTransport: 'structured', botInstructions: 'PRIVATE_RULES',
        botSafety: botSafetySchema.parse({ publicInstructions: 'Customer service for the garage: prices and rules.', publicKnowledge: 'Alignment R$ 89,90.', ...safety }) } as never });
    const binding = await channelBindingRepository.create({ workspaceId: workspace.id, nodeId: bot.id, integrationId: uuidv7(), kind, externalChatId: 'customers', allowedSenders: [], accessMode });
    const customer = async (body: string, senderId = 'customer-1', sender = 'Ana') => channelRepository.save({ workspaceId: workspace.id, channel: `dm:${bot.id}`, authorKind: 'external', body,
      meta: { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), senderId, sender, via: kind, externalId: uuidv7() } });
    const service = new BotSafetyService();
    return { root, workspace, bot, binding, customer, service, begin: (sourceId: string) => service.begin(workspace.id, bot.id, binding.id, sourceId) };
  }
  const questions = async (workspaceId: string, nodeId: string) => channelRepository.ownerRequests(workspaceId, nodeId);

  it('revokes a queued or active customer turn when its chat becomes approved-only', async () => {
    const f = await fixture();
    const source = await f.customer('What are your opening hours?');
    const turn = await f.begin(source.id);
    await channelBindingRepository.update(f.binding.id, { accessMode: 'approved' });
    await expect(f.service.assertCurrent(turn)).rejects.toThrow('BOT_PUBLIC_GRANT_REVOKED');
    await expect(f.begin(source.id)).rejects.toThrow('BOT_PUBLIC_GRANT_REVOKED');
  });

  it('keeps an owner decision when its WhatsApp notification finishes later', async () => {
    const f = await fixture({}, 'approved', 'whatsapp');
    const source = await f.customer('May I use this bot?', '5521999991234@s.whatsapp.net');
    vi.spyOn(whatsappBotService, 'notifyOwner').mockImplementation(async () => {
      const [question] = await questions(f.workspace.id, f.bot.id);
      await botOwnerRequestService.decide(f.workspace.id, question.id, 'deny', 'app');
      return 'LATE-NOTIFICATION';
    });
    await botOwnerRequestService.requestAccess(f.workspace.id, f.bot.id, f.binding.id, source);
    const [question] = await questions(f.workspace.id, f.bot.id);
    expect(question.answeredAt).toBeTruthy();
    expect(ownerRequestOf(question)).toMatchObject({ state: 'denied', noticeId: 'LATE-NOTIFICATION', decidedVia: 'app' });
  });

  it('releases every waiting message from an approved sender across history pages', async () => {
    const f = await fixture({}, 'approved');
    const held = [];
    for (let i = 0; i < 105; i++) {
      const source = await f.customer(`Part ${i}`, 'stranger');
      held.push(source);
      await channelRepository.mergeMeta(f.workspace.id, source.id, { accessHeld: true });
    }
    await botOwnerRequestService.requestAccess(f.workspace.id, f.bot.id, f.binding.id, held[0]);
    const [question] = await questions(f.workspace.id, f.bot.id);
    await botOwnerRequestService.decide(f.workspace.id, question.id, 'approve', 'app');
    for (const source of held) expect((await channelRepository.find(f.workspace.id, source.id))?.meta.accessHeld).toBe(false);
    expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'], 105)).toHaveLength(105);
  });

  it('keeps an approval open if its original route was revoked before the owner answered', async () => {
    const f = await fixture();
    const source = await f.customer('Send me a PDF');
    await f.service.call(await f.begin(source.id), 'ask_owner', { request: 'Create a PDF quote.' });
    const [question] = await questions(f.workspace.id, f.bot.id);
    await channelBindingRepository.update(f.binding.id, { enabled: false });
    await expect(botOwnerRequestService.decide(f.workspace.id, question.id, 'approve', 'app')).rejects.toThrow('BOT_PUBLIC_GRANT_REVOKED');
    expect((await channelRepository.find(f.workspace.id, question.id))?.answeredAt).toBeNull();
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, question.id))?.state).toBe('pending');
    expect(await botWorkflowRepository.find(source.id)).toBeNull();
    expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).toHaveLength(0);
  });

  it('revokes an approved owner turn still in the inbox when its route is disabled', async () => {
    const f = await fixture();
    const source = await f.customer('Send me a PDF');
    await f.service.call(await f.begin(source.id), 'ask_owner', { request: 'Create a PDF quote.' });
    const [question] = await questions(f.workspace.id, f.bot.id);
    await botOwnerRequestService.decide(f.workspace.id, question.id, 'approve', 'app');
    const [envelope] = await controlCenterRepository.inboxByDedupKey(f.bot.id, `bot-owner-request:${question.id}`);
    expect(envelope.metadata.botWorkflowRunId).toBe(source.id);
    await channelBindingRepository.update(f.binding.id, { enabled: false });
    await expect((agentInboxService as unknown as { isRelevant: (envelope: unknown) => Promise<boolean> }).isRelevant(envelope)).resolves.toBe(false);
  });

  it('offers ask_owner by default and keeps the policy identity of existing bots', async () => {
    const f = await fixture();
    const source = await f.customer('Can you send me a PDF quote for alignment?');
    const turn = await f.begin(source.id);
    const tool = (await f.service.tools(turn)).find(item => item.name === 'ask_owner');
    expect(tool).toBeDefined();
    expect((tool!.inputSchema as { required: string[] }).required).toEqual(['request']);
    const payload = f.bot.payload as TerminalNodePayload;
    const legacy = { ...payload, botSafety: (({ ownerApprovals: _drop, ...rest }) => rest)(botSafetySchema.parse(payload.botSafety)) } as TerminalNodePayload;
    expect(botSafetyService.policyIdentity(legacy)).toBe(botSafetyService.policyIdentity(payload));
    const off = await fixture({ ownerApprovals: false });
    const offSource = await off.customer('PDF please');
    const offTurn = await off.begin(offSource.id);
    expect((await off.service.tools(offTurn)).some(item => item.name === 'ask_owner')).toBe(false);
    await expect(off.service.call(offTurn, 'ask_owner', { request: 'Make a PDF' })).rejects.toThrow('BOT_PUBLIC_TOOL_DENIED');
  });

  it('creates one owner decision per customer message, in Needs you, with bounded input', async () => {
    const f = await fixture();
    const source = await f.customer('Send me the quote as a PDF');
    const turn = await f.begin(source.id);
    for (const args of [{}, { request: '' }, { request: 'x'.repeat(BOT_OWNER_REQUESTS.maxRequestCharacters + 1) }, { request: 'PDF', extra: 1 }]) {
      await expect(botOwnerRequestService.requestTask(turn, args)).rejects.toThrow('BOT_PUBLIC_TOOL_DENIED');
    }
    await expect(botOwnerRequestService.requestTask(turn, { request: 'Use token sk-ant-abcdefghijklmnopqrstuvwxyz0123456789' })).rejects.toThrow('BOT_PUBLIC_INPUT_CONTAINS_SECRET');
    const result = await f.service.call(turn, 'ask_owner', { request: 'Create a PDF quote: alignment R$ 89,90, for Ana.', reason: 'Customer wants a document' });
    expect(result).toMatchObject({ status: 'sent_to_owner' });
    const [question] = await questions(f.workspace.id, f.bot.id);
    expect(question).toMatchObject({ kind: 'question', authorNodeId: f.bot.id, meta: { options: ['Approve', 'Deny'] } });
    expect(question.body).toContain('Create a PDF quote: alignment R$ 89,90, for Ana.');
    expect(ownerRequestOf(question)).toMatchObject({ kind: 'task', state: 'pending', sourceId: source.id, sender: 'Ana', policyDigest: turn.policyDigest });
    expect(await attentionRepository.hasUnresolved(f.workspace.id, `owner_question:${question.id}`)).toBe(true);
    expect((await channelRepository.find(f.workspace.id, source.id))!.meta.ownerRequestId).toBe(question.id);
    const again = await f.begin(source.id);
    await expect(f.service.call(again, 'ask_owner', { request: 'Create a PDF quote again' })).resolves.toMatchObject({ status: 'already_sent_to_owner' });
    expect(await questions(f.workspace.id, f.bot.id)).toHaveLength(1);
  });

  it('runs only the approved request as an owner turn and returns its result to the customer through review', async () => {
    const f = await fixture();
    const source = await f.customer('Send me the quote as a PDF');
    await f.service.call(await f.begin(source.id), 'ask_owner', { request: 'Create a PDF quote: alignment R$ 89,90.' });
    const [question] = await questions(f.workspace.id, f.bot.id);
    await expect(channelService.postOwner(f.workspace.id, `dm:${f.bot.id}`, { body: 'maybe later', replyToId: question.id })).rejects.toThrow('BOT_OWNER_REQUEST_CHOICE');
    // Only the owner decides: neither the asking bot nor a leader agent can close or escalate it.
    const leader = await workspaceRepository.createNode({ workspaceId: f.workspace.id, type: 'terminal', title: 'Maestro', payload: { provider: 'claude', maestro: true } as never });
    for (const closer of [{ nodeId: f.bot.id, title: 'Jarvis' }, { nodeId: leader.id, title: 'Maestro' }]) {
      await expect(channelService.closeQuestion(f.workspace.id, question.id, closer, { body: 'Approve' })).rejects.toThrow('BOT_OWNER_REQUEST_OWNER_ONLY');
    }
    await expect(channelService.escalateQuestion(f.workspace.id, question.id, { nodeId: leader.id, title: 'Maestro' }, { note: 'owner' })).rejects.toThrow('BOT_OWNER_REQUEST_OWNER_ONLY');
    const { message: answer } = await channelService.postOwner(f.workspace.id, `dm:${f.bot.id}`, { body: 'Approve', replyToId: question.id });
    expect(answer).toMatchObject({ authorKind: 'owner', kind: 'answer', meta: { ownerRequestId: question.id } });
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, question.id))).toMatchObject({ state: 'approved', decidedVia: 'app' });
    expect(await attentionRepository.hasUnresolved(f.workspace.id, `owner_question:${question.id}`)).toBe(false);
    const run = await botWorkflowRepository.find(source.id);
    expect(run).toMatchObject({ ownerRequestId: question.id, index: 0, intake: true, acknowledged: true, publicScope: { bindingId: f.binding.id } });
    const [task] = await controlCenterRepository.inboxByDedupKey(f.bot.id, `bot-owner-request:${question.id}`);
    expect(task.kind).toBe('owner');
    expect(task.content).toContain('"Create a PDF quote: alignment R$ 89,90."');
    expect(task.content).toContain(`generated/bot-workflows/${source.id}/`);
    expect(task.content).not.toContain('Send me the quote as a PDF');
    // While the owner turn runs, the runner neither creates Kanban work nor completes the run.
    await botWorkflowService.sweep();
    expect(await botWorkflowRepository.find(source.id)).toMatchObject({ index: 0, steps: [{ messageId: task.id }] });

    const directory = join(f.root, 'generated', 'bot-workflows', source.id);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, 'quote.pdf'), '%PDF-1.4 quote');
    const reply = `Here is your quote: [quote.pdf](generated/bot-workflows/${source.id}/quote.pdf)`;
    await channelService.postStructuredResult(f.workspace.id, f.bot.id, answer.id, reply, task.id);
    expect(await botWorkflowRepository.find(source.id)).toMatchObject({ index: 1, steps: [{ output: reply }] });
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, question.id))).toMatchObject({ state: 'completed' });
    // Recording the result wakes the runner, which queues the customer-facing summary turn.
    await vi.waitFor(async () => { await botWorkflowService.sweep(); expect(await controlCenterRepository.inboxByDedupKey(f.bot.id, `bot-workflow-final:${source.id}`)).toHaveLength(1); });
    const finalTurn = await f.begin(source.id);
    expect((await f.service.tools(finalTurn)).some(item => item.name === 'read_workflow_result')).toBe(true);
    const result = await f.service.call(finalTurn, 'read_workflow_result', {});
    expect(result).toMatchObject({ status: 'completed', result: reply });
    expect([...finalTurn.artifacts.keys()]).toEqual([`generated/bot-workflows/${source.id}/quote.pdf`]);
  });

  it('denying sends the fixed notice to the customer and runs nothing', async () => {
    const f = await fixture();
    const source = await f.customer('Send me the quote as a PDF');
    await f.service.call(await f.begin(source.id), 'ask_owner', { request: 'Create a PDF quote.' });
    const [question] = await questions(f.workspace.id, f.bot.id);
    await channelService.postOwner(f.workspace.id, `dm:${f.bot.id}`, { body: '2', replyToId: question.id });
    expect(await botWorkflowRepository.find(source.id)).toBeNull();
    expect(await controlCenterRepository.inboxByDedupKey(f.bot.id, `bot-owner-request:${question.id}`)).toEqual([]);
    const noticeId = (await channelRepository.find(f.workspace.id, source.id))!.meta.failureNoticeId as string;
    const notice = (await channelRepository.find(f.workspace.id, noticeId))!;
    expect(notice.body).toBe(botFailureText('owner_denied', 'en'));
    await expect(botSafetyService.approved(f.workspace.id, f.bot.id, source.id, notice.body, notice.id)).resolves.toMatchObject({ bindingId: f.binding.id });
    await expect(botOwnerRequestService.decide(f.workspace.id, question.id, 'approve', 'app')).rejects.toThrow('BOT_OWNER_REQUEST_DECIDED');
  });

  it('holds strangers in an approved-only chat, asks the owner once and answers them after approval', async () => {
    const f = await fixture({}, 'approved');
    const post = (body: string, senderId: string, sender: string) => channelService.postExternal(f.workspace.id, f.bot.id, { body, via: 'telegram', bindingId: f.binding.id,
      expectedBindingScope: botSafetyService.bindingScope(f.binding), senderId, sender, externalId: uuidv7() });
    const first = await post('Hi, I need a quote', 'stranger-1', 'Bruno');
    const second = await post('Hello?', 'stranger-1', 'Bruno');
    for (const message of [first, second]) {
      expect((await channelRepository.find(f.workspace.id, message.id))!.meta.accessHeld).toBe(true);
      expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).toEqual([]);
    }
    const access = (await questions(f.workspace.id, f.bot.id)).filter(item => ownerRequestOf(item)?.kind === 'access');
    expect(access).toHaveLength(1);
    expect(access[0].meta.options).toEqual(['Approve access', 'Deny']);
    const noticeId = (await channelRepository.find(f.workspace.id, first.id))!.meta.failureNoticeId as string;
    expect((await channelRepository.find(f.workspace.id, noticeId))!.body).toBe(botFailureText('access_pending', 'en'));

    await channelService.postOwner(f.workspace.id, `dm:${f.bot.id}`, { body: 'Approve access', replyToId: access[0].id });
    const safety = botSafetyService.settings(((await workspaceRepository.getNode(f.bot.id))!.payload as TerminalNodePayload).botSafety);
    expect(safety).toMatchObject({ ownerMessages: true, ownerSenders: [{ kind: 'telegram', senderId: 'stranger-1' }] });
    for (const message of [first, second]) expect((await channelRepository.find(f.workspace.id, message.id))!.meta).toMatchObject({ accessHeld: false, accessReleasedAt: expect.any(String) });
    expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).toHaveLength(2);
    // Approved people now go straight to the bot.
    await post('Thanks!', 'stranger-1', 'Bruno');
    expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).toHaveLength(3);

    // A refused person is told once and not asked about again for a while.
    const refused = await post('Hi', 'stranger-2', 'Carla');
    const [carla] = (await questions(f.workspace.id, f.bot.id)).filter(item => ownerRequestOf(item)?.senderId === 'stranger-2');
    const later = await post('Hello again', 'stranger-2', 'Carla');
    await botOwnerRequestService.decide(f.workspace.id, carla.id, 'deny', 'app');
    const deniedNotice = (await channelRepository.find(f.workspace.id, later.id))!.meta.failureNoticeId as string;
    expect((await channelRepository.find(f.workspace.id, deniedNotice))!.body).toBe(botFailureText('access_denied', 'en'));
    expect((await channelRepository.find(f.workspace.id, refused.id))!.meta.accessHeld).toBe(true);
    await post('Please?', 'stranger-2', 'Carla');
    expect((await questions(f.workspace.id, f.bot.id)).filter(item => ownerRequestOf(item)?.senderId === 'stranger-2')).toHaveLength(1);
  });

  it('decides from the owner\'s own WhatsApp chat with 1/2, by quote or when only one request waits', async () => {
    const f = await fixture();
    const connectionId = uuidv7();
    const ask = async (senderId: string, noticeId: string) => channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'agent', authorNodeId: f.bot.id,
      kind: 'question', body: `${senderId} wants access`, meta: { options: ['Approve access', 'Deny'], ownerRequest: { version: 1, kind: 'access', state: 'pending', nodeId: f.bot.id,
        bindingId: f.binding.id, bindingKind: 'telegram', sourceId: uuidv7(), senderId, sender: senderId, connectionId, noticeId } } });
    const sendMessage = vi.fn(async (_jid: string, _payload: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
    const link = { connection: { id: connectionId, workspaceId: f.workspace.id }, socket: { user: { id: '5521999990000:7@s.whatsapp.net', lid: '123456789:7@lid' }, sendMessage } };
    const service = new WhatsAppBotService() as unknown as { selfChats: (link: unknown) => string[]; ownerReply: (link: unknown, chat: string, content: unknown) => Promise<boolean> };
    expect(service.selfChats(link)).toEqual(['5521999990000@s.whatsapp.net', '123456789@lid']);
    const self = '5521999990000@s.whatsapp.net';
    expect(await service.ownerReply(link, self, { conversation: '1' })).toBe(false);
    const one = await ask('person-1', 'NOTICE-1');
    expect(await service.ownerReply(link, self, { conversation: 'remember to buy milk' })).toBe(false);
    expect(await service.ownerReply(link, self, { conversation: '1' })).toBe(true);
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, one.id))).toMatchObject({ state: 'approved', decidedVia: 'whatsapp' });
    expect(sendMessage).toHaveBeenLastCalledWith(self, { text: '✅ Approved.' }, expect.any(Object));
    const two = await ask('person-2', 'NOTICE-2'), three = await ask('person-3', 'NOTICE-3');
    expect(await service.ownerReply(link, self, { conversation: '2' })).toBe(true);
    expect(String((sendMessage.mock.calls.at(-1)![1] as { text: string }).text)).toContain('2 requests');
    expect(await service.ownerReply(link, self, { extendedTextMessage: { text: '2', contextInfo: { stanzaId: 'SOMETHING-ELSE' } } })).toBe(false);
    expect(await service.ownerReply(link, self, { extendedTextMessage: { text: 'no', contextInfo: { stanzaId: 'NOTICE-3' } } })).toBe(true);
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, three.id))).toMatchObject({ state: 'denied' });
    expect(ownerRequestOf(await channelRepository.find(f.workspace.id, two.id))).toMatchObject({ state: 'pending' });
  });
});
