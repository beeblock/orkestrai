import { Connection } from '@beeblock/svelar/database';
import { uuidv7 } from '@beeblock/svelar/support';
import { BOT_OWNER_REQUESTS, botOwnerRequestSchema, ownerDecision, senderNumber, type BotOwnerRequest } from '../../domain/bot-owner-requests.js';
import { directChannel, type ChannelMessage } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { attentionRepository } from '../../infrastructure/repositories/AttentionRepository.js';
import { botWorkflowRepository, type WorkflowRun } from '../../infrastructure/repositories/BotWorkflowRepository.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { agentInboxService } from './AgentInboxService.js';
import { attentionService } from './AttentionService.js';
import { settingsService } from './SettingsService.js';
import type { PublicBotTurn } from './BotSafetyService.js';
import * as m from '$lib/paraglide/messages.js';

/** Same attention source as owner questions, so "Needs you" in the app and remote answers them alike. */
const QUESTION_SOURCE = 'owner_question';
type Decision = 'approve' | 'deny';
type Via = NonNullable<BotOwnerRequest['decidedVia']>;

const broadcast = (message: ChannelMessage | null) => {
  if (message) (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'channelMessage', workspaceId: message.workspaceId, channel: message.channel, message });
};
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max - 1)}…` : text;

export function ownerRequestOf(message: ChannelMessage | null | undefined): BotOwnerRequest | null {
  if (message?.kind !== 'question') return null;
  const parsed = botOwnerRequestSchema.safeParse(message.meta.ownerRequest);
  return parsed.success ? parsed.data : null;
}

export class BotOwnerRequestService {
  /**
   * Customer lane: asks the owner to approve one request the customer lane cannot do. Nothing runs
   * until the owner approves; the exact request text is what the owner sees and what runs.
   */
  async requestTask(turn: PublicBotTurn, args: Record<string, unknown>) {
    if (!turn.policy.ownerApprovals || Object.keys(args).some(key => key !== 'request' && key !== 'reason')) throw new Error('BOT_PUBLIC_TOOL_DENIED');
    const request = String(args.request ?? '').replace(/\s+/g, ' ').trim();
    const reason = String(args.reason ?? '').replace(/\s+/g, ' ').trim();
    if (!request || request.length > BOT_OWNER_REQUESTS.maxRequestCharacters || reason.length > BOT_OWNER_REQUESTS.maxReasonCharacters) throw new Error('BOT_PUBLIC_TOOL_DENIED');
    const { botSafetyService } = await import('./BotSafetyService.js');
    if (botSafetyService.containsCredential([request, reason])) throw new Error('BOT_PUBLIC_INPUT_CONTAINS_SECRET');
    const binding = await channelBindingRepository.find(turn.workspaceId, turn.bindingId);
    if (!binding?.enabled || binding.nodeId !== turn.nodeId) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    const locale = await settingsService.locale();
    const sender = String(turn.source.meta.sender ?? '').slice(0, 120), senderId = String(turn.source.meta.senderId ?? '').slice(0, 200);
    const next = 'Tell the customer, in one short sentence in your configured voice, that you asked the person in charge for authorization and will send the result in this same chat once it is approved. Do not promise approval, timing or the result.';
    let question: ChannelMessage | null = null, repeated = false;
    await Connection.transaction(async () => {
      const known = await channelRepository.ownerRequests(turn.workspaceId, turn.nodeId);
      if (known.some(item => ownerRequestOf(item)?.sourceId === turn.messageId)) { repeated = true; return; }
      if (await botWorkflowRepository.find(turn.messageId)) throw new Error('BOT_PUBLIC_WORKFLOW_DENIED');
      const hourAgo = Date.now() - 60 * 60 * 1000;
      if (known.filter(item => ownerRequestOf(item)?.state === 'pending').length >= BOT_OWNER_REQUESTS.maxPendingPerBot
        || known.filter(item => { const value = ownerRequestOf(item); return value?.kind === 'task' && value.senderId === senderId && Date.parse(item.createdAt) > hourAgo; }).length
          >= BOT_OWNER_REQUESTS.maxTasksPerSenderPerHour) throw new Error('BOT_PUBLIC_ACTION_LIMIT');
      const who = [sender || m['bots.owner_request_customer']({}, { locale }), senderNumber(senderId)].filter(Boolean).join(' · ');
      const value: BotOwnerRequest = { version: 1, kind: 'task', state: 'pending', nodeId: turn.nodeId, bindingId: binding.id, bindingKind: binding.kind,
        sourceId: turn.messageId, senderId, sender, request, ...(reason ? { reason } : {}), policyDigest: turn.policyDigest, bindingDigest: turn.bindingDigest,
        connectionId: binding.kind === 'whatsapp' ? binding.integrationId : null, noticeId: null };
      question = await this.ask(turn.workspaceId, value, m['bots.owner_request_task']({ customer: who, request, reason: reason || '—' }, { locale }),
        [m['bots.owner_request_approve']({}, { locale }), m['bots.owner_request_deny']({}, { locale })]);
      await channelRepository.mergeMeta(turn.workspaceId, turn.messageId, { ownerRequestId: (question as ChannelMessage).id });
    });
    if (question) await this.announce(question);
    return { status: repeated ? 'already_sent_to_owner' : 'sent_to_owner', next };
  }

  /**
   * Someone wrote in a chat where only approved people may use the bot: the message waits and the
   * owner decides once per person. A person the owner refused is not asked about again for a while.
   */
  async requestAccess(workspaceId: string, nodeId: string, bindingId: string, source: ChannelMessage) {
    const binding = await channelBindingRepository.find(workspaceId, bindingId);
    const senderId = String(source.meta.senderId ?? '').slice(0, 200);
    if (!binding?.enabled || binding.nodeId !== nodeId || binding.accessMode !== 'approved' || !senderId) return;
    const locale = await settingsService.locale();
    let question: ChannelMessage | null = null;
    await Connection.transaction(async () => {
      const known = await channelRepository.ownerRequests(workspaceId, nodeId);
      const mine = known.flatMap(item => { const value = ownerRequestOf(item); return value?.kind === 'access' && value.senderId === senderId && value.bindingKind === binding.kind ? [value] : []; });
      if (mine.some(value => value.state === 'pending')) return;
      const refused = mine.find(value => value.state === 'denied');
      if (refused && Date.now() - Date.parse(refused.decidedAt ?? '') < BOT_OWNER_REQUESTS.deniedQuietMs) return;
      if (known.filter(item => ownerRequestOf(item)?.state === 'pending').length >= BOT_OWNER_REQUESTS.maxPendingPerBot) return;
      const sender = String(source.meta.sender ?? '').slice(0, 120);
      const who = [sender || m['bots.owner_request_customer']({}, { locale }), senderNumber(senderId)].filter(Boolean).join(' · ');
      const value: BotOwnerRequest = { version: 1, kind: 'access', state: 'pending', nodeId, bindingId, bindingKind: binding.kind, sourceId: source.id, senderId, sender,
        connectionId: binding.kind === 'whatsapp' ? binding.integrationId : null, noticeId: null };
      question = await this.ask(workspaceId, value, m['bots.owner_request_access']({ customer: who }, { locale }),
        [m['bots.owner_request_approve_access']({}, { locale }), m['bots.owner_request_deny']({}, { locale })]);
    });
    if (!question) return;
    await this.announce(question);
    const { botStatusService } = await import('./BotStatusService.js');
    await botStatusService.notice(workspaceId, source.id, 'access_pending');
  }

  /** An answer typed or chosen in the app or remote: only Approve/Deny (or 1/2) decide. */
  async answer(workspaceId: string, question: ChannelMessage, body: string, origin: Record<string, unknown>) {
    const options = Array.isArray(question.meta.options) ? question.meta.options.map(String) : [];
    const decision = ownerDecision(body, options);
    if (!decision) throw new Error('BOT_OWNER_REQUEST_CHOICE');
    return this.decide(workspaceId, question.id, decision, origin.via === 'remote' ? 'remote' : 'app');
  }

  async decide(workspaceId: string, questionId: string, decision: Decision, via: Via): Promise<{ message: ChannelMessage; delivered: Array<{ nodeId: string; ok: boolean }> }> {
    let answer: ChannelMessage | null = null, decided: BotOwnerRequest | null = null, release = () => {};
    let releaseIds: string[] = [], denyNotice: string | null = null;
    await Connection.transaction(async () => {
      const question = await channelRepository.find(workspaceId, questionId);
      const value = ownerRequestOf(question);
      if (!question || !value) throw new Error('BOT_OWNER_REQUEST_NOT_FOUND');
      if (value.state !== 'pending' || !(await channelRepository.markAnswered(workspaceId, questionId))) throw new Error('BOT_OWNER_REQUEST_DECIDED');
      const options = Array.isArray(question.meta.options) ? question.meta.options.map(String) : [];
      decided = { ...value, state: decision === 'approve' ? 'approved' : 'denied', decidedAt: new Date().toISOString(), decidedVia: via };
      answer = await channelRepository.save({ workspaceId, channel: question.channel, kind: 'answer', replyToId: question.id, authorKind: 'owner',
        body: options[decision === 'approve' ? 0 : 1] ?? decision, meta: { ownerRequestId: question.id, ...(via === 'remote' ? { via: 'remote' } : {}) } });
      await channelRepository.mergeMeta(workspaceId, question.id, { ownerRequest: decided });
      await attentionRepository.resolveBySource(workspaceId, QUESTION_SOURCE, question.id);
      if (decided.kind === 'task' && decision === 'approve') ({ release } = await this.startTask(workspaceId, question.id, decided, answer));
      else if (decided.kind === 'access' && decision === 'approve') releaseIds = await this.trust(workspaceId, decided);
      else if (decided.kind === 'task') denyNotice = decided.sourceId;
      else denyNotice = (await this.held(workspaceId, decided)).filter(message => typeof message.meta.failureNoticeId !== 'string').at(-1)?.id ?? null;
    });
    release();
    const request = decided as unknown as BotOwnerRequest;
    broadcast(answer); broadcast(await channelRepository.find(workspaceId, questionId));
    attentionService.announce(workspaceId);
    const { channelService } = await import('./ChannelService.js');
    for (const id of releaseIds) await channelService.releaseApprovedSender(workspaceId, id).catch(() => false);
    if (denyNotice) {
      const { botStatusService } = await import('./BotStatusService.js');
      await botStatusService.notice(workspaceId, denyNotice, request.kind === 'task' ? 'owner_denied' : 'access_denied');
    }
    return { message: answer as unknown as ChannelMessage, delivered: decision === 'approve' && request.kind === 'task' ? [{ nodeId: request.nodeId, ok: true }] : [] };
  }

  /** The bot's owner turn for an approved request finished: its result goes to the customer through public review. */
  async recordResult(workspaceId: string, nodeId: string, sourceId: string, body: string) {
    const answer = await channelRepository.find(workspaceId, sourceId);
    const questionId = typeof answer?.meta.ownerRequestId === 'string' ? answer.meta.ownerRequestId : null;
    if (!answer || answer.authorKind !== 'owner' || !questionId) return;
    const value = ownerRequestOf(await channelRepository.find(workspaceId, questionId));
    if (value?.kind !== 'task' || value.state !== 'approved' || value.nodeId !== nodeId) return;
    let advanced = false;
    await Connection.transaction(async () => {
      const run = await botWorkflowRepository.find(value.sourceId);
      if (!run || run.ownerRequestId !== questionId || run.index > 0 || ['completed', 'failed', 'cancelled'].includes(run.state)) return;
      run.steps[0].output = body.slice(0, 20_000); run.index = 1;
      await botWorkflowRepository.save(run);
      await channelRepository.mergeMeta(workspaceId, questionId, { ownerRequest: { ...value, state: 'completed' } });
      advanced = true;
    });
    if (!advanced) return;
    const { botWorkflowService } = await import('./BotWorkflowService.js');
    void botWorkflowService.sweep().catch(() => undefined);
  }

  /** The approved work could not run: the customer gets the fixed failure notice instead of waiting forever. */
  async failedTurn(workspaceId: string, nodeId: string, sourceId: string) {
    const answer = await channelRepository.find(workspaceId, sourceId);
    const questionId = typeof answer?.meta.ownerRequestId === 'string' ? answer.meta.ownerRequestId : null;
    const value = questionId ? ownerRequestOf(await channelRepository.find(workspaceId, questionId)) : null;
    if (answer?.authorKind !== 'owner' || value?.kind !== 'task' || value.nodeId !== nodeId) return;
    const run = await botWorkflowRepository.find(value.sourceId);
    if (!run || run.ownerRequestId !== questionId || run.index > 0 || ['completed', 'failed', 'cancelled'].includes(run.state)) return;
    run.state = 'failed'; await botWorkflowRepository.save(run);
    const { botStatusService } = await import('./BotStatusService.js');
    await botStatusService.failed(workspaceId, value.sourceId);
  }

  /** Pending decisions announced on one linked WhatsApp account, newest first. */
  async pendingForConnection(connectionId: string) {
    return (await channelRepository.openOwnerRequests(connectionId)).filter(message => ownerRequestOf(message)?.state === 'pending');
  }

  private async ask(workspaceId: string, value: BotOwnerRequest, body: string, options: string[]) {
    return channelRepository.save({ workspaceId, channel: directChannel(value.nodeId), authorKind: 'agent', authorNodeId: value.nodeId, kind: 'question',
      body: clip(body, 3_000), meta: { options, ownerRequest: value } });
  }

  /** Shows the decision in "Needs you" and, when a WhatsApp account carried the chat, in the owner's own chat. */
  private async announce(question: ChannelMessage) {
    broadcast(question);
    const value = ownerRequestOf(question)!;
    const options = Array.isArray(question.meta.options) ? question.meta.options.map(String) : [];
    await attentionService.raise({ workspaceId: question.workspaceId, nodeId: value.nodeId, category: 'message', severity: 'warning',
      title: clip(question.body, 200), body: options.join(' · '), sourceType: QUESTION_SOURCE, sourceId: question.id,
      correlationId: `${QUESTION_SOURCE}:${question.id}`, action: { target: 'chat', channel: question.channel, questionId: question.id, options } }).catch(() => undefined);
    if (!value.connectionId) return;
    try {
      const [locale, node] = await Promise.all([settingsService.locale(), workspaceRepository.getNode(value.nodeId)]);
      const { whatsappBotService } = await import('./WhatsAppBotService.js');
      const text = m['bots.owner_request_whatsapp']({ bot: (node?.title ?? 'Bot').slice(0, 80), body: question.body }, { locale });
      const noticeId = await whatsappBotService.notifyOwner(value.connectionId, text, `owner-request:${question.id}`);
      if (noticeId) await Connection.transaction(async () => {
        // Sending can outlive the owner's decision. Attach only the delivery identity to the current request.
        const current = ownerRequestOf(await channelRepository.find(question.workspaceId, question.id));
        if (current) await channelRepository.mergeMeta(question.workspaceId, question.id, { ownerRequest: { ...current, noticeId } });
      });
    } catch { /* The decision still waits in Needs you. */ }
  }

  /** Approved task: a run waits for the bot's owner turn, which gets only the exact approved request. */
  private async startTask(workspaceId: string, questionId: string, value: BotOwnerRequest, answer: ChannelMessage) {
    const source = await channelRepository.find(workspaceId, value.sourceId);
    if (!source || source.hiddenAt || source.channel !== directChannel(value.nodeId) || !value.policyDigest || !value.bindingDigest || !value.request) throw new Error('BOT_OWNER_REQUEST_SOURCE_MISSING');
    const { botSafetyService } = await import('./BotSafetyService.js');
    const scope = await botSafetyService.begin(workspaceId, value.nodeId, value.bindingId, source.id, undefined, false);
    if (scope.policyDigest !== value.policyDigest || scope.bindingDigest !== value.bindingDigest) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    if (await botWorkflowRepository.find(source.id)) throw new Error('BOT_PUBLIC_WORKFLOW_DENIED');
    const locale = await settingsService.locale();
    const messageId = uuidv7();
    const run: WorkflowRun = { id: source.id, workspaceId, nodeId: value.nodeId, state: 'waiting', index: 0,
      plan: { id: questionId, name: m['bots.owner_request_plan']({}, { locale }), trigger: '', when: value.request, acknowledgmentMode: 'contextual', acknowledgment: '',
        publicChat: true, steps: [{ nodeId: value.nodeId, instructions: value.request }] },
      acknowledgmentId: uuidv7(), finalId: uuidv7(), errorId: uuidv7(), intake: true, acknowledged: true, createdAt: new Date().toISOString(),
      publicScope: { bindingId: value.bindingId, bindingDigest: value.bindingDigest, policyDigest: value.policyDigest }, ownerRequestId: questionId,
      ...(source.meta.simulation === true ? { simulation: 'full' as const } : {}), steps: [{ messageId }] };
    await botWorkflowRepository.create(run);
    const directory = `generated/bot-workflows/${source.id}`;
    return agentInboxService.enqueueDeferred({ messageId, workspaceId, toNodeId: value.nodeId, fromNodeId: null, kind: 'owner', dedupKey: `bot-owner-request:${questionId}`,
      content: [
        `The owner approved this customer request, exactly as written: "${value.request}"${value.reason ? ` (reason given: ${value.reason})` : ''}.`,
        `Customer: ${value.sender || 'customer'}. Do only this request, with your full tools and the owner's knowledge; do not start anything else or contact anyone.`,
        `Save every file meant for the customer inside \`${directory}/\` (create it) and link each one in your reply with that relative path.`,
        'Your reply is forwarded to the customer after a safety review: write it as a short customer-facing message, without private notes, credentials, internal paths other than those files, or other people\'s data.',
      ].join('\n'),
      metadata: { channel: answer.channel, channelMessageId: answer.id, botOwnerRequestId: questionId, botWorkflowRunId: source.id } });
  }

  /** Approved person: trusted for this bot (full access, like the owner); their waiting messages are answered next. */
  private async trust(workspaceId: string, value: BotOwnerRequest): Promise<string[]> {
    const node = await workspaceRepository.getNode(value.nodeId);
    const payload = node?.payload as TerminalNodePayload | undefined;
    if (node?.workspaceId !== workspaceId || !payload?.personalBot || value.bindingKind === 'simulator') throw new Error('PERSONAL_BOT_NOT_FOUND');
    const { botSafetyService } = await import('./BotSafetyService.js');
    const settings = botSafetyService.settings(payload.botSafety);
    const known = settings.ownerSenders.some(owner => owner.kind === value.bindingKind && owner.senderId === value.senderId);
    if (!known && settings.ownerSenders.length >= 20) throw new Error('BOT_OWNER_SENDERS_FULL');
    const next = { ...settings, ownerMessages: true, ownerSenders: known ? settings.ownerSenders : [...settings.ownerSenders, { kind: value.bindingKind as 'whatsapp' | 'telegram' | 'slack', senderId: value.senderId }] };
    await workspaceRepository.updateNode(node.id, { payload: { ...payload, botSafety: next, botSafetyRevision: (payload.botSafetyRevision ?? 0) + 1 } as never });
    return (await this.held(workspaceId, value)).map(message => message.id);
  }

  /** Messages from this person kept by the approved-only rule, oldest first. */
  private async held(workspaceId: string, value: BotOwnerRequest) {
    const held: ChannelMessage[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await channelRepository.heldForBinding(workspaceId, directChannel(value.nodeId), value.bindingId, after);
      held.push(...page.filter(message => message.meta.bindingId === value.bindingId && message.meta.senderId === value.senderId));
      if (page.length < 100) return held;
      after = page.at(-1)!.id;
    }
  }
}

const ownerRequestGlobal = globalThis as unknown as { __orkestraiBotOwnerRequests?: BotOwnerRequestService };
export const botOwnerRequestService = (ownerRequestGlobal.__orkestraiBotOwnerRequests ??= new BotOwnerRequestService());
