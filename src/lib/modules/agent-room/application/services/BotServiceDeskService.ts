import { botArtifactSchema } from '../../domain/bot-artifacts.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { botServiceDeskRepository, type ServiceCursor, type ServiceMessageRow } from '../../infrastructure/repositories/BotServiceDeskRepository.js';
import type { WorkflowRun } from '../../infrastructure/repositories/BotWorkflowRepository.js';
import type { ChannelBinding } from '../../domain/channels.js';
import {
  botServiceCursorSchema, type BotServiceDelivery, type BotServiceFile, type BotServiceFilter, type BotServiceOrigin, type BotServiceReply,
  type BotServiceRequest, type BotServiceRequestDetail, type BotServiceRequestPage, type BotServiceStage, type BotServiceState,
} from '../../contracts/schemas/bot-service-desk.schema.js';

const LIST_PREVIEW = 240;
const DETAIL_BODY = 2_000;
const DETAIL_REPLY = 4_000;
/** A page never examines more than this many requests, whatever the filter. */
const SCAN_LIMIT = 200;
const SCAN_BATCH = 50;
/** A plain question without a linked reply after this long is reported as unanswered. */
export const BOT_SERVICE_STALE_MS = 2 * 60 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IN_PROGRESS: readonly BotServiceState[] = ['received', 'acknowledged', 'stage', 'finalizing'];
type Run = WorkflowRun & { updatedAt: string };
type Context = { workspaceId: string; nodeId: string; channel: string; bindings: Map<string, ChannelBinding>; redacted: boolean; replyLength: number; now: number };
type Linked = { replies: ServiceMessageRow[]; failure: ServiceMessageRow | null };

function clipText(value: string, length: number, max: number) { return { text: value.slice(0, max), truncated: length > max || value.length > max }; }
/** The source a bot reply answers: an explicit reply address or the structured reply key. */
function replySource(reply: ServiceMessageRow): string | null {
  const failure = reply.meta.operationalFailure as { sourceId?: unknown } | undefined;
  if (typeof failure?.sourceId === 'string') return failure.sourceId;
  if (reply.replyToId) return reply.replyToId;
  const key = typeof reply.meta.structuredReply === 'string' ? reply.meta.structuredReply : '';
  const source = /^structured:[^:]{1,80}:([0-9a-f-]{36})$/i.exec(key)?.[1];
  return source ?? null;
}
function files(reply: ServiceMessageRow, redacted: boolean): BotServiceFile[] {
  if (redacted || !Array.isArray(reply.meta.artifacts)) return [];
  return reply.meta.artifacts.slice(0, 7).flatMap(raw => {
    const parsed = botArtifactSchema.safeParse(raw);
    return parsed.success && parsed.data.sha256 ? [{ name: parsed.data.name, path: parsed.data.path, image: parsed.data.image }] : [];
  });
}
function deliveryOf(state: string | undefined, external: boolean): BotServiceDelivery {
  if (!external) return 'in_app';
  if (state === 'accepted') return 'sent';
  if (state === 'uncertain') return 'uncertain';
  if (state === 'cancelled') return 'cancelled';
  return 'pending';
}
function latest(rows: ServiceMessageRow[]) { return rows.reduce<ServiceMessageRow | null>((best, row) => !best || row.createdAt > best.createdAt || row.createdAt === best.createdAt && row.id > best.id ? row : best, null); }
export function serviceCursor(value: ServiceCursor): string { return `${value.createdAt}|${value.id}`; }
function parseCursor(value: string | undefined): ServiceCursor | null {
  if (!value || !botServiceCursorSchema.safeParse(value).success) return null;
  const [createdAt, id] = value.split('|');
  return { createdAt, id };
}
export function matchesServiceFilter(state: BotServiceState, filter: BotServiceFilter) {
  if (filter === 'all') return true;
  if (filter === 'in_progress') return IN_PROGRESS.includes(state);
  return state === filter;
}

/**
 * Read model of the requests one bot handled: inbound owner/customer messages
 * of its conversation, their durable workflow runs and the bot's linked replies.
 * Every read is paged and every body is clipped by the database.
 */
export class BotServiceDeskService {
  async list(workspaceId: string, nodeId: string, input: { filter: BotServiceFilter; limit: number; cursor?: string }, redacted: boolean): Promise<BotServiceRequestPage> {
    const context = await this.context(workspaceId, nodeId, redacted, LIST_PREVIEW);
    const limit = Math.max(1, Math.min(50, input.limit));
    const items: BotServiceRequest[] = [];
    let before = parseCursor(input.cursor), scanned = 0, exhausted = false;
    while (items.length < limit && scanned < SCAN_LIMIT) {
      const size = Math.min(input.filter === 'all' ? limit - items.length : SCAN_BATCH, SCAN_LIMIT - scanned);
      const rows = await botServiceDeskRepository.sources(workspaceId, context.channel, before, size, LIST_PREVIEW);
      scanned += rows.length;
      const summaries = await this.summarize(context, rows);
      let consumed = 0;
      for (const summary of summaries) {
        consumed++;
        before = { createdAt: rows[consumed - 1].createdAt, id: rows[consumed - 1].id };
        if (matchesServiceFilter(summary.request.state, input.filter)) items.push(summary.request);
        if (items.length >= limit) break;
      }
      if (rows.length < size) { exhausted = consumed === rows.length; break; }
    }
    return { items, nextCursor: exhausted || !before ? null : serviceCursor(before), scanned, redacted };
  }

  async detail(workspaceId: string, nodeId: string, requestId: string, redacted: boolean): Promise<BotServiceRequestDetail> {
    const context = await this.context(workspaceId, nodeId, redacted, DETAIL_REPLY);
    const source = await botServiceDeskRepository.source(workspaceId, context.channel, requestId, DETAIL_BODY);
    if (!source) throw new Error('BOT_SERVICE_REQUEST_NOT_FOUND');
    const [summary] = await this.summarize(context, [source]);
    const { request, run, linked, acknowledgment, answer, error } = summary;
    const external = source.authorKind === 'external';
    const steps = run?.plan.steps ?? [];
    const [titles, tasks, boardNodeId] = await Promise.all([
      workspaceRepository.listNodeTitles(workspaceId, [...new Set(steps.map(step => step.nodeId))]),
      botServiceDeskRepository.tasks(workspaceId, (run?.steps ?? []).flatMap(step => step.taskId ? [step.taskId] : [])),
      run ? botServiceDeskRepository.boardNodeId(workspaceId) : Promise.resolve(null),
    ]);
    const stageList: BotServiceStage[] = steps.map((step, index) => {
      const taskId = run!.steps[index]?.taskId ?? null, task = taskId ? tasks.get(taskId) : undefined;
      const current = index === run!.index;
      const acceptance = index < run!.index ? 'accepted' : current && run!.state === 'failed' ? 'failed'
        : run!.state === 'cancelled' ? taskId ? 'withdrawn' : 'not_started'
        : current && taskId ? run!.state === 'running' ? 'working' : 'waiting' : 'not_started';
      return { index: index + 1, agentId: step.nodeId, agentTitle: titles.get(step.nodeId)?.slice(0, 120) ?? null, taskId,
        cardTitle: task && !redacted ? task.title : null, cardStatus: task?.status ?? null, archived: task?.archived ?? false,
        acceptance, criteria: step.validation?.slice(0, 3_000) ?? null };
    });
    const body = clipText(source.preview, source.length, DETAIL_BODY);
    const failure = linked.failure ?? error;
    // The detail shows up to DETAIL_BODY characters; `truncated` describes that text, not the list preview.
    return { ...request, truncated: !redacted && body.truncated, body: redacted ? null : body.text,
      acknowledgment: acknowledgment ? this.reply(acknowledgment, summary.deliveries, external, context) : null,
      answer: answer ? this.reply(answer, summary.deliveries, external, context) : null,
      failureNotice: failure ? { text: redacted ? null : failure.preview.slice(0, 600), at: failure.createdAt } : null,
      stageList, boardNodeId };
  }

  private async context(workspaceId: string, nodeId: string, redacted: boolean, replyLength: number): Promise<Context> {
    const bindings = new Map((await channelBindingRepository.list(workspaceId, nodeId)).map(binding => [binding.id, binding]));
    return { workspaceId, nodeId, channel: `dm:${nodeId}`, bindings, redacted, replyLength, now: Date.now() };
  }

  private reply(row: ServiceMessageRow, deliveries: Map<string, string>, external: boolean, context: Context): BotServiceReply {
    const clipped = clipText(row.preview, row.length, context.replyLength);
    return { text: context.redacted ? null : clipped.text, truncated: !context.redacted && clipped.truncated, at: row.createdAt,
      delivery: deliveryOf(deliveries.get(row.id), external), files: files(row, context.redacted) };
  }

  private origin(source: ServiceMessageRow, context: Context): BotServiceOrigin {
    if (source.authorKind === 'owner') return { kind: 'owner', via: 'app', bindingId: null, chatId: null, sender: null };
    const via = ['whatsapp', 'telegram', 'slack'].includes(String(source.meta.via)) ? source.meta.via as BotServiceOrigin['via'] : 'other';
    const bindingId = typeof source.meta.bindingId === 'string' && UUID.test(source.meta.bindingId) ? source.meta.bindingId : null;
    const binding = bindingId ? context.bindings.get(bindingId) : undefined;
    return { kind: source.meta.ownerIntent === true ? 'trusted' : 'customer', via, bindingId,
      chatId: context.redacted ? null : binding?.externalChatId.slice(0, 200) ?? null,
      sender: context.redacted || typeof source.meta.sender !== 'string' ? null : source.meta.sender.slice(0, 120) || null };
  }

  private async summarize(context: Context, sources: ServiceMessageRow[]) {
    if (!sources.length) return [];
    const runs = await botServiceDeskRepository.runs(sources.map(source => source.id));
    const oldest = sources.reduce((value, source) => source.createdAt < value ? source.createdAt : value, sources[0].createdAt);
    const window = await botServiceDeskRepository.replies(context.workspaceId, context.channel, context.nodeId, oldest, context.replyLength);
    const known = new Set(window.map(reply => reply.id));
    const fixed = [...runs.values()].flatMap(run => [run.acknowledgmentId, run.finalId, run.errorId, run.resultMessageId]
      .filter((id): id is string => typeof id === 'string' && !known.has(id)));
    const pinned = await botServiceDeskRepository.messages(context.workspaceId, context.channel, fixed, context.replyLength);
    const byId = new Map([...window, ...pinned].filter(reply => reply.authorKind === 'agent' && reply.authorNodeId === context.nodeId).map(reply => [reply.id, reply]));
    const linked = new Map<string, Linked>(sources.map(source => [source.id, { replies: [], failure: null }]));
    for (const reply of byId.values()) {
      const owner = linked.get(replySource(reply) ?? '');
      if (!owner) continue;
      if (reply.meta.operationalFailure) owner.failure = owner.failure && owner.failure.createdAt > reply.createdAt ? owner.failure : reply;
      else owner.replies.push(reply);
    }
    for (const run of runs.values()) for (const id of [run.acknowledgmentId, run.finalId, run.errorId, run.resultMessageId]) {
      const reply = id ? byId.get(id) : undefined, owner = linked.get(run.id);
      if (reply && owner && !owner.replies.includes(reply)) owner.replies.push(reply);
    }
    const picked = sources.map(source => {
      const run = runs.get(source.id) && runs.get(source.id)!.nodeId === context.nodeId ? runs.get(source.id)! : null;
      const own = linked.get(source.id)!;
      const acknowledgment = run ? own.replies.find(reply => reply.id === run.acknowledgmentId) ?? null : null;
      const error = run ? own.replies.find(reply => reply.id === run.errorId) ?? null : null;
      const answer = run ? this.workflowAnswer(run, own.replies, acknowledgment, error) : latest(own.replies);
      return { source, run, own, acknowledgment, error, answer };
    });
    const deliveries = await botServiceDeskRepository.deliveries(picked.flatMap(item => [item.answer?.id, item.acknowledgment?.id].filter((id): id is string => Boolean(id))));
    return picked.map(item => {
      const external = item.source.authorKind === 'external';
      const { state, stage } = item.run ? this.runState(item.run, Boolean(item.acknowledgment)) : this.questionState(item.source, item.answer, item.own.failure, context.now);
      const failure = item.own.failure ?? item.error;
      const updatedAt = [item.source.updatedAt, item.run?.updatedAt, ...item.own.replies.map(reply => reply.createdAt), failure?.createdAt]
        .filter((value): value is string => Boolean(value)).sort().at(-1)!;
      const finishedAt = state === 'completed' ? item.answer?.createdAt ?? item.run?.updatedAt ?? updatedAt
        : ['failed', 'cancelled', 'stopped'].includes(state) ? failure?.createdAt ?? item.run?.updatedAt ?? item.source.updatedAt : null;
      const preview = clipText(item.source.preview, item.source.length, LIST_PREVIEW);
      const result = item.answer ? this.reply(item.answer, deliveries, external, { ...context, replyLength: Math.min(context.replyLength, LIST_PREVIEW) }) : null;
      const request: BotServiceRequest = {
        id: item.source.id, origin: this.origin(item.source, context),
        preview: context.redacted ? null : preview.text, truncated: !context.redacted && preview.truncated,
        attachments: Array.isArray(item.source.meta.attachments) ? Math.min(99, item.source.meta.attachments.length) : 0,
        workflow: item.run ? { id: item.run.plan.id ?? context.nodeId, name: (item.run.plan.name ?? item.run.plan.trigger ?? '').slice(0, 80) } : null,
        state, stage, stages: item.run ? item.run.plan.steps.length : null,
        startedAt: item.source.createdAt, updatedAt, finishedAt, result, redacted: context.redacted,
      };
      return { request, run: item.run, linked: item.own, acknowledgment: item.acknowledgment, answer: item.answer, error: item.error, deliveries };
    });
  }

  private workflowAnswer(run: Run, replies: ServiceMessageRow[], acknowledgment: ServiceMessageRow | null, error: ServiceMessageRow | null) {
    const exact = replies.find(reply => reply.id === run.resultMessageId || !run.intake && reply.id === run.finalId);
    if (exact) return exact;
    // Runs completed before the final message id was recorded: the bot's latest
    // reply after its acknowledgment is that final answer.
    if (run.state !== 'completed' || !run.intake) return null;
    return latest(replies.filter(reply => reply !== acknowledgment && reply !== error && (!acknowledgment || reply.createdAt >= acknowledgment.createdAt)));
  }

  private runState(run: Run, acknowledgmentSaved: boolean): { state: BotServiceState; stage: number | null } {
    const total = run.plan.steps.length;
    const current = Math.min(run.index + 1, total);
    if (run.state === 'completed') return { state: 'completed', stage: total };
    if (run.state === 'failed') return { state: 'failed', stage: current };
    if (run.state === 'cancelled') return { state: run.stopReason === 'automatic' ? 'stopped' : 'cancelled', stage: current };
    if (!(run.intake ? run.acknowledged === true : acknowledgmentSaved)) return { state: 'received', stage: null };
    if (run.index >= total) return { state: 'finalizing', stage: total };
    if (run.index === 0 && !run.steps[0]?.taskId) return { state: 'acknowledged', stage: null };
    return { state: 'stage', stage: current };
  }

  private questionState(source: ServiceMessageRow, answer: ServiceMessageRow | null, failure: ServiceMessageRow | null, now: number): { state: BotServiceState; stage: null } {
    if (answer) return { state: 'completed', stage: null };
    if (failure || source.meta.modelFailure) return { state: 'failed', stage: null };
    if (source.meta.publicBotBlocked === true) return { state: 'stopped', stage: null };
    return { state: now - Date.parse(source.createdAt) > BOT_SERVICE_STALE_MS ? 'unanswered' : 'received', stage: null };
  }
}
export const botServiceDeskService = new BotServiceDeskService();
