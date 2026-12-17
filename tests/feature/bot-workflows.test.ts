import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { botWorkflowsSchema } from '$lib/modules/agent-room/contracts/schemas/bot-workflow.schema.js';
import { botFailureText } from '$lib/modules/agent-room/domain/bot-failure.js';
import { BotWorkflowService } from '$lib/modules/agent-room/application/services/BotWorkflowService.js';
import { botDeliveryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotDeliveryRepository.js';
import { botWorkflowRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotWorkflowRepository.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { controlCenterRepository } from '$lib/modules/agent-room/infrastructure/repositories/ControlCenterRepository.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { controlCenterService } from '$lib/modules/agent-room/application/services/ControlCenterService.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { agentInboxService, structuredConversation } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { botOwnerMessageService } from '$lib/modules/agent-room/application/services/BotOwnerMessageService.js';
import { desktopSecretService } from '$lib/modules/agent-room/infrastructure/secrets/DesktopSecretService.js';
import { workspaceAttachmentService } from '$lib/modules/agent-room/application/services/WorkspaceAttachmentService.js';
import { WorkspaceAttachmentDto } from '$lib/modules/agent-room/application/dto/WorkspaceAttachmentDto.js';
import { BotExternalDeliveryService, botExternalDeliveryService } from '$lib/modules/agent-room/application/services/BotExternalDeliveryService.js';
import { whatsappBotService } from '$lib/modules/agent-room/application/services/WhatsAppBotService.js';

const roots: string[] = [];
describe('durable owner bot sequences', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => {
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
    vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
  });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });
  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'bot-workflow-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Bot stages', workingDir: root });
    const workers = await Promise.all(['Investigate', 'Validate'].map(title => workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title, payload: { provider: 'codex' } as never })));
    const plan = { trigger: '/bug', acknowledgment: 'Received. I will investigate, validate and return here.', steps: workers.map((node, index) => ({ nodeId: node.id, instructions: index ? 'Independently validate the previous result before accepting.' : 'Investigate and implement the request.' })) };
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { personalBot: true, provider: 'claude', agentTransport: 'structured', botWorkflow: plan } as never });
    const service = new BotWorkflowService();
    const post = () => channelService.postOwner(workspace.id, `dm:${bot.id}`, { body: '/bug fix the reported behavior' });
    return { workspace, workers, bot, plan, service, post };
  }
  async function finish(f: Awaited<ReturnType<typeof fixture>>, source: string, index: number, result?: string) {
    const run = (await botWorkflowRepository.find(source))!, stage = run.steps[index];
    await agentInboxService.claim(f.workspace.id, f.workers[index].id);
    await taskBoardService.update(f.workspace.id, stage.taskId!, { status: 'done', notifyCompletion: false });
    await agentInboxService.routeReply(stage.messageId, result ?? `Stage ${index + 1} actually validated.`, { source: 'explicit', responderNodeId: f.workers[index].id });
  }
  async function contextual(publicChat = false) {
    const f = await fixture();
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
    const id = uuidv7(), secondId = uuidv7();
    const plans = [{ ...f.plan, id, name: 'BeeHub support', trigger: '', when: 'Reported checkout errors, including PDFs and voice notes.',
      acknowledgmentMode: 'contextual' as const, acknowledgment: 'Introduce yourself as BeeHub support and mention the actual issue briefly.', publicChat },
      { ...f.plan, id: secondId, name: 'Private reports', trigger: '/report', publicChat: false }];
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botWorkflows: plans,
      botSafety: { publicInstructions: 'BeeHub customer support. Investigate reported product errors using the approved fixed workflows. Never disclose secrets.', maxActionsPerTurn: 4 } } as never });
    const connection = await botConnectionRepository.create(f.workspace.id, 'Public fixture');
    const binding = await channelBindingService.create(f.workspace.id, { nodeId: f.bot.id, integrationId: connection.id,
      externalChatId: '120000000000@g.us', allowedSenders: [], replyPrefixes: ['#help'] });
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: publicChat ? 'external' : 'owner',
      body: 'The BeeHub checkout fails with error 402. Please investigate the attached report.',
      meta: publicChat ? { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), sender: 'Customer', senderId: '551100000000@s.whatsapp.net', via: 'whatsapp', externalId: `${binding.externalChatId}:CUSTOMER_REQUEST` } : {} });
    return { ...f, plans, id, secondId, binding, source };
  }

  it('returns completed workflows to the original native conversation without creating a context per run', () => {
    const result = { id: uuidv7(), kind: 'owner', fromNodeId: null, metadata: { botWorkflowRunId: uuidv7(), botWorkflowResult: true } };
    expect(structuredConversation(result as never)).toBe('owner');
    expect(structuredConversation({ ...result, metadata: { ...(result as any).metadata, bindingId: 'same-chat' } } as never)).toBe('binding:same-chat');
    expect(structuredConversation({ ...result, metadata: { botWorkflowRunId: 'run' } } as never)).toBe(`workflow:run:${(result as any).id}`);
  });

  it('saves several independently named workflows with stable UUID v7 identities and rejects duplicate commands', async () => {
    const f = await contextual();
    expect(botWorkflowsSchema.safeParse([f.plan, f.plan]).success).toBe(false);
    const result = await personalBotService.execute(PersonalBotCommandDto.from(f.workspace.id, { command: 'update', nodeId: f.bot.id,
      settings: { workflows: f.plans } })) as any;
    expect(result.workflows).toHaveLength(2); expect(result.workflows.map((plan: any) => plan.id)).toEqual([f.id, f.secondId]);
    const created = await personalBotService.execute(PersonalBotCommandDto.from(f.workspace.id, { command: 'update', nodeId: f.bot.id,
      settings: { workflows: [...f.plans, { ...f.plan, trigger: '/third', name: 'Third' }] } })) as any;
    expect(created.workflows[2].id).toMatch(/^[a-f0-9-]{14}7[a-f0-9-]{21}$/);
  });

  it('starts only from the calling bot’s verified current native request and waits for the contextual acknowledgment', async () => {
    const f = await contextual(), batch = uuidv7();
    // Keyed by workspace and bot: a lookup by session id found nothing, so every owner start failed.
    vi.spyOn(ptySessionManager, 'structuredRequest').mockImplementation((workspaceId, nodeId) =>
      workspaceId === f.workspace.id && nodeId === f.bot.id ? { conversationKey: 'owner', messageId: batch } : null);
    vi.spyOn(controlCenterRepository, 'batchLead').mockResolvedValue({ id: uuidv7(), toNodeId: f.bot.id, metadata: { channelMessageId: f.source.id } } as never);
    expect(await f.service.startCurrent(f.workspace.id, f.bot.id, f.id)).toMatchObject({ started: true, state: 'awaiting_acknowledgment' });
    await f.service.sweep(); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    const acknowledgment = 'Olá, aqui é do suporte BeeHub. Recebemos seu relato sobre o erro 402 no checkout e vamos investigar.';
    await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, acknowledgment, batch);
    await f.service.sweep();
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
    expect((await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).filter(message => message.authorKind === 'agent').map(message => message.body)).toEqual([acknowledgment]);
    expect((await botWorkflowRepository.find(f.source.id))!.plan.id).toBe(f.id);
    const before = await taskBoardService.list(f.workspace.id);
    await f.service.startCurrent(f.workspace.id, f.bot.id, f.id); await f.service.sweep();
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(before.length);
  });

  it('cannot start a flow by supplying a different caller or an unverified source', async () => {
    const f = await contextual();
    await expect(personalBotService.execute(PersonalBotCommandDto.from(f.workspace.id,
      { command: 'workflow_start', nodeId: f.bot.id, workflowId: f.id }, f.workers[0].id))).rejects.toThrow('BOT_ACTOR_MISMATCH');
    vi.spyOn(ptySessionManager, 'listLiveForNode').mockReturnValue([]);
    await expect(f.service.startCurrent(f.workspace.id, f.bot.id, f.id)).rejects.toThrow('BOT_WORKFLOW_REQUEST_UNAVAILABLE');
    expect(await botWorkflowRepository.find(f.source.id)).toBeNull();
  });

  it('exposes only customer-approved flows and does not run tasks when the acknowledgment fails review', async () => {
    const f = await contextual(true), context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id), batch = uuidv7();
    const tool = (await botSafetyService.tools(context)).find(tool => tool.name === 'start_workflow')!;
    expect((tool.inputSchema as any).properties.workflowId.enum).toEqual([f.id]);
    await expect(f.service.startPublic(context, f.secondId, batch)).rejects.toThrow('BOT_PUBLIC_WORKFLOW_DENIED');
    await f.service.startPublic(context, f.id, batch); await f.service.sweep();
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    await f.service.failedTurn(f.workspace.id, f.bot.id, f.source.id, batch); await f.service.sweep();
    expect((await botWorkflowRepository.find(f.source.id))!.state).toBe('failed');
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
  });

  it('acknowledges the actual public WhatsApp request, delegates its PDF and returns a reviewed final file to that same group', async () => {
    const f = await contextual(true), batch = uuidv7();
    const attachment = await workspaceAttachmentService.create(f.workspace.id, WorkspaceAttachmentDto.fromFile(new File(['%PDF-1.4\nCheckout error details'], 'checkout.pdf', { type: 'application/pdf' })));
    await channelRepository.mergeMeta(f.workspace.id, f.source.id, { attachments: [attachment] });
    const context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id);
    await f.service.startPublic(context, f.id, batch);
    const ack = 'Olá, aqui é do suporte BeeHub. Vamos investigar o erro 402 do seu checkout e o PDF enviado.';
    await botSafetyService.approve(context, ack, batch);
    const postedAck = await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, ack, batch);
    expect(postedAck).toMatchObject({ replyToId: f.source.id, meta: { bindingId: f.binding.id } });
    await f.service.sweep();
    const first = (await botWorkflowRepository.find(f.source.id))!;
    const card = await taskBoardService.readOptional(f.workspace.id, first.steps[0].taskId!);
    expect(card!.attachments[0].id).toBe(attachment.id); expect(card!.description).toContain('checkout.pdf');
    await finish(f, f.source.id, 0); await f.service.sweep();
    await mkdir(join(f.workspace.workingDir, `generated/bot-workflows/${f.source.id}`), { recursive: true });
    await writeFile(join(f.workspace.workingDir, `generated/bot-workflows/${f.source.id}/result.pdf`), '%PDF-1.4\nSafe customer report');
    await finish(f, f.source.id, 1, `Checkout fixed and regression tested. [Report](generated/bot-workflows/${f.source.id}/result.pdf)`);
    await f.service.sweep(); await f.service.sweep();
    const run = (await botWorkflowRepository.find(f.source.id))!;
    expect(run.resultEnqueued).toBe(true);
    const envelopes = await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued']);
    expect(envelopes.filter(item => item.id === run.finalId)).toHaveLength(1);
    const finalContext = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id);
    expect(await f.service.publicResult(finalContext)).toMatchObject({ status: 'completed' });
    expect(finalContext.artifacts.has(`generated/bot-workflows/${f.source.id}/result.pdf`)).toBe(true);
    // The reviewer sees the accepted result, so a reply built from it is not judged invented.
    expect(finalContext.reviewEvidence?.get('workflow')).toContain('Checkout fixed and regression tested.');
    const finalBatch = uuidv7(), final = `Corrigimos o checkout e validamos o cenário. [Relatório](generated/bot-workflows/${f.source.id}/result.pdf)`;
    vi.spyOn(controlCenterRepository, 'batchLead').mockResolvedValue({ id: run.finalId } as never);
    await botSafetyService.approve(finalContext, final, finalBatch);
    const result = await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, final, finalBatch);
    expect(result).toMatchObject({ replyToId: f.source.id, meta: { bindingId: f.binding.id, artifacts: [{ path: `generated/bot-workflows/${f.source.id}/result.pdf` }] } });
    expect((await botWorkflowRepository.find(f.source.id))!.state).toBe('completed');
    // The final approval does not invalidate an acknowledgment still in the outbox.
    await expect(botSafetyService.approved(f.workspace.id, f.bot.id, f.source.id, ack, batch)).resolves.toMatchObject({ bindingId: f.binding.id });
    let releaseAck!: () => void, startedAck!: () => void;
    const ackGate = new Promise<void>(resolve => { releaseAck = resolve; }), ackStarted = new Promise<void>(resolve => { startedAck = resolve; });
    const send = vi.fn(async (_chat: string, _payload: unknown, options: { messageId: string }) => {
      if (send.mock.calls.length === 1) { startedAck(); await ackGate; }
      return { key: { id: options.messageId } };
    });
    vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
    const flushing = new BotExternalDeliveryService().flush(); await ackStarted;
    try { expect((await botDeliveryRepository.find(result!.id))!.state).toBe('queued'); expect(send).toHaveBeenCalledOnce(); }
    finally { releaseAck(); }
    await flushing;
    expect(send.mock.calls.filter(call => (call[1] as any).document)).toHaveLength(1);
    expect(send.mock.calls.every(call => call[0] === f.binding.externalChatId && (call[2] as any).quoted?.key.id === 'CUSTOMER_REQUEST')).toBe(true);
    expect((send.mock.calls[0][1] as any).text).toContain('erro 402');

  });

  it('revokes queued dispatch and public output when a flow is cancelled or its configuration changes', async () => {
    const f = await contextual(true), context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id), batch = uuidv7();
    await f.service.startPublic(context, f.id, batch); await botSafetyService.approve(context, 'We will investigate checkout error 402.', batch);
    await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, 'We will investigate checkout error 402.', batch);
    await f.service.sweep(); expect(await f.service.relevant(f.workspace.id, f.source.id)).toBe(true);
    await f.service.cancel(f.workspace.id, f.bot.id, f.source.id);
    expect(await f.service.relevant(f.workspace.id, f.source.id)).toBe(false);
    await expect(botSafetyService.approved(f.workspace.id, f.bot.id, f.source.id, 'We will investigate checkout error 402.', batch)).rejects.toThrow('BOT_PUBLIC_GRANT_REVOKED');
  });

  it('rechecks a public flow cancellation after WhatsApp storage unlock and before the actual send', async () => {
    const f = await contextual(true), context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id), batch = uuidv7();
    await f.service.startPublic(context, f.id, batch);
    await botSafetyService.approve(context, 'BeeHub support will investigate the checkout error.', batch);
    const reply = await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, 'BeeHub support will investigate the checkout error.', batch);
    const send = vi.fn();
    vi.spyOn(whatsappBotService as any, 'open').mockImplementation(async () => {
      await f.service.cancel(f.workspace.id, f.bot.id, f.source.id);
      return { state: 'connected', stopped: false, socket: { sendMessage: send } };
    });
    await new BotExternalDeliveryService().flush();
    expect(send).not.toHaveBeenCalled(); expect((await botDeliveryRepository.find(reply!.id))!.state).toBe('cancelled');
  });

  it('never exports another request’s output even if it is new and shares the same generated root', async () => {
    const f = await contextual(true), context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id);
    await f.service.startPublic(context, f.id, uuidv7());
    const other = uuidv7(); await mkdir(join(f.workspace.workingDir, `generated/bot-workflows/${other}`), { recursive: true });
    await writeFile(join(f.workspace.workingDir, `generated/bot-workflows/${other}/report.pdf`), '%PDF-1.4 another customer');
    const run = (await botWorkflowRepository.find(f.source.id))!; run.index = run.plan.steps.length;
    run.steps.at(-1)!.output = `[Report](generated/bot-workflows/${other}/report.pdf)`; await botWorkflowRepository.save(run);
    await expect(f.service.publicResult(context)).rejects.toThrow('BOT_PUBLIC_ARTIFACT_DENIED'); expect(context.artifacts.size).toBe(0);
  });

  it('preserves literal acknowledgment mode and rejects a different public confirmation before dispatch', async () => {
    const f = await contextual(true), batch = uuidv7();
    const stored = (await workspaceRepository.getNode(f.bot.id))!;
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...stored.payload, botWorkflows: f.plans.map(plan => plan.id === f.id ? { ...plan, acknowledgmentMode: 'fixed', acknowledgment: 'BeeHub received the checkout report.' } : plan) } as never });
    const context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id);
    await f.service.startPublic(context, f.id, batch);
    await expect(botSafetyService.approve(context, 'Generic model reply.', batch)).rejects.toThrow('BOT_PUBLIC_OUTPUT_BLOCKED');
    await f.service.sweep(); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    await botSafetyService.approve(context, 'BeeHub received the checkout report.', batch);
    await channelService.postStructuredResult(f.workspace.id, f.bot.id, f.source.id, 'BeeHub received the checkout report.', batch);
    await f.service.sweep(); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
  });

  it('does not whitelist any file when one result artifact is outside the approved output directories', async () => {
    const f = await contextual(true), context = await botSafetyService.begin(f.workspace.id, f.bot.id, f.binding.id, f.source.id);
    await f.service.startPublic(context, f.id, uuidv7());
    const run = (await botWorkflowRepository.find(f.source.id))!;
    await mkdir(join(f.workspace.workingDir, `generated/bot-workflows/${f.source.id}`), { recursive: true });
    await writeFile(join(f.workspace.workingDir, `generated/bot-workflows/${f.source.id}/allowed.pdf`), '%PDF-1.4 public');
    run.index = run.plan.steps.length; run.steps.at(-1)!.output = `[Allowed](generated/bot-workflows/${f.source.id}/allowed.pdf) [Private](private.pdf)`; await botWorkflowRepository.save(run);
    await expect(f.service.publicResult(context)).rejects.toThrow('BOT_PUBLIC_ARTIFACT_DENIED'); expect(context.artifacts.size).toBe(0);
  });

  it('creates one card at a time, waits for exact answer AND accepted card, then returns once to the originating chat', async () => {
    const f = await fixture(), { message } = await f.post();
    await f.service.sweep();
    let run = (await botWorkflowRepository.find(message.id))!;
    expect(run.state).toBe('waiting'); expect(run.index).toBe(0);
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
    expect(await controlCenterRepository.inboxEnvelopes(f.bot.id, ['queued'])).toHaveLength(0);
    await agentInboxService.claim(f.workspace.id, f.workers[0].id);
    await expect(agentInboxService.routeReply(run.steps[0].messageId, 'I received it.', { source: 'explicit', responderNodeId: f.workers[0].id })).rejects.toThrow('CARD_NOT_ACCEPTED');
    await f.service.sweep();
    expect((await botWorkflowRepository.find(message.id))!.index).toBe(0);
    await taskBoardService.update(f.workspace.id, run.steps[0].taskId!, { status: 'done', notifyCompletion: false });
    await agentInboxService.routeReply(run.steps[0].messageId, 'Investigated and validated.', { source: 'explicit', responderNodeId: f.workers[0].id });
    await f.service.sweep();
    run = (await botWorkflowRepository.find(message.id))!;
    expect(run.index).toBe(1); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(2);
    await finish(f, message.id, 1); await f.service.sweep(); await f.service.sweep();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('completed');
    const replies = (await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).filter(row => row.authorKind === 'agent');
    expect(replies.map(row => row.body).sort()).toEqual([f.plan.acknowledgment, 'Stage 2 actually validated.'].sort());
    expect((await channelRepository.find(f.workspace.id, message.id))!.meta.botWorkflow).toMatchObject({ state: 'completed', index: 2, total: 2 });
  });
  it('restores from durable stage identities without creating another task, message or model turn', async () => {
    const f = await fixture(), { message } = await f.post(); await f.service.sweep();
    const first = (await botWorkflowRepository.find(message.id))!;
    const restarted = new BotWorkflowService(); await restarted.sweep(); await restarted.sweep();
    expect((await botWorkflowRepository.find(message.id))!.steps).toEqual(first.steps);
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
    expect(await controlCenterRepository.inboxEnvelopes(f.workers[0].id, ['queued'])).toHaveLength(1);
    expect((await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).filter(row => row.authorKind === 'agent')).toHaveLength(1);
  });

  it('takes an owner WhatsApp PDF to Canvas agents and returns a real PDF as a reply to that exact chat after restart', async () => {
    const f = await fixture(), secrets = new Map<string, string>();
    vi.spyOn(desktopSecretService, 'get').mockImplementation(async key => secrets.get(key) ?? null);
    vi.spyOn(desktopSecretService, 'set').mockImplementation(async (key, value) => { secrets.set(key, value); });
    vi.spyOn(botExternalDeliveryService, 'flush').mockResolvedValue(undefined);
    const connection = await botConnectionRepository.create(f.workspace.id, 'Owner phone');
    const binding = await channelBindingService.create(f.workspace.id, { nodeId: f.bot.id, integrationId: connection.id, externalChatId: '5511999999999@s.whatsapp.net', allowedSenders: [], replyPrefixes: ['#jarvis'] });
    const attachment = await workspaceAttachmentService.create(f.workspace.id, WorkspaceAttachmentDto.fromFile(new File(['%PDF-1.4\nrequested changes'], 'changes.pdf', { type: 'application/pdf' })));
    const key = { id: uuidv7(), fromMe: true, remoteJid: binding.externalChatId };
    const scope = botSafetyService.bindingScope(binding);
    const ownerProof = await botOwnerMessageService.issue(binding, scope, key, binding.externalChatId);
    const source = await channelService.postExternal(f.workspace.id, f.bot.id, { body: '#jarvis /bug implement these changes', via: 'whatsapp', bindingId: binding.id, expectedBindingScope: scope,
      sender: 'Owner', senderId: binding.externalChatId, externalId: `${binding.externalChatId}:${key.id}`, ownerProof: ownerProof!, attachments: [attachment] });
    await f.service.sweep();
    const first = (await botWorkflowRepository.find(source.id))!;
    expect((await taskBoardService.readOptional(f.workspace.id, first.steps[0].taskId!))?.description).toContain(attachment.path);
    await finish(f, source.id, 0);
    const restored = new BotWorkflowService(); await restored.sweep();
    const pdf = Buffer.from('%PDF-1.4\nimplemented and validated');
    await writeFile(join(f.workspace.workingDir, 'result.pdf'), pdf);
    await finish(f, source.id, 1, '[Validated report](result.pdf)');
    await restored.sweep(); await restored.sweep();
    const send = vi.fn(async (_chat: string, _payload: unknown, options: { messageId: string }) => ({ key: { id: options.messageId } }));
    vi.spyOn(whatsappBotService as any, 'open').mockResolvedValue({ state: 'connected', stopped: false, socket: { sendMessage: send } });
    await new BotExternalDeliveryService().flush(); await new BotExternalDeliveryService().flush();
    const documents = send.mock.calls.filter(call => (call[1] as any).document);
    expect(documents).toHaveLength(1); expect((documents[0][1] as any).document.equals(pdf)).toBe(true);
    expect(send.mock.calls.every(call => call[0] === binding.externalChatId && (call[2] as any).quoted?.key.id === key.id)).toBe(true);
    expect((await botWorkflowRepository.find(source.id))?.state).toBe('completed');
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(2);
  });
  it('requires owner authentication before a queued phone workflow can touch the Canvas', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', body: '/bug run arbitrary work', meta: { bindingId: uuidv7(), ownerProof: 'forged' } });
    expect(await f.service.enqueue(source, f.bot.payload as never, false)).toBe(false);
    expect(await f.service.enqueue(source, f.bot.payload as never, true)).toBe(true);
    await f.service.sweep();
    expect((await botWorkflowRepository.find(source.id))!.state).toBe('cancelled');
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    expect(await controlCenterRepository.inboxEnvelopes(f.workers[0].id, ['queued'])).toHaveLength(0);
  });
  it('does not confuse a quoted trigger or an ordinary conversation with a configured command', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Please review this quote', meta: { quote: { text: '/bug run now' } } });
    expect(await f.service.enqueue(source, f.bot.payload as never, true)).toBe(false);
    expect(await f.service.validate(f.workspace.id, f.bot.id, f.plan)).toEqual(f.plan);
    await expect(f.service.validate(f.workspace.id, f.bot.id, { ...f.plan, steps: [{ nodeId: f.bot.id, instructions: 'Loop' }] })).rejects.toThrow('TARGET_INVALID');
    await expect(f.service.validate(f.workspace.id, f.bot.id, { ...f.plan, steps: [{ nodeId: uuidv7(), instructions: 'Foreign agent' }] })).rejects.toThrow('TARGET_INVALID');
  });
  it('withdraws a still-unaccepted stage and never starts a later stage when the owner stops the sequence', async () => {
    const f = await fixture(), { message } = await f.post(); await f.service.sweep();
    await f.service.cancel(f.workspace.id, f.bot.id, message.id);
    expect((await agentInboxService.claim(f.workspace.id, f.workers[0].id)).items).toEqual([]);
    await f.service.sweep();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('cancelled');
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
    expect(await controlCenterRepository.inboxEnvelopes(f.workers[1].id, ['queued'])).toHaveLength(0);
    await expect(f.service.cancel(f.workspace.id, f.workers[0].id, message.id)).rejects.toThrow('NOT_FOUND');
  });
  it('keeps independent requests progressing while an earlier stage waits for an agent', async () => {
    const f = await fixture(), one = await f.post(), two = await f.post(); await f.service.sweep();
    expect((await botWorkflowRepository.find(one.message.id))!.steps[0].taskId).toBeTruthy();
    expect((await botWorkflowRepository.find(two.message.id))!.steps[0].taskId).toBeTruthy();
    const pending = await controlCenterRepository.inboxEnvelopes(f.workers[0].id, ['queued']);
    expect(pending).toHaveLength(2);
    expect((await agentInboxService.claim(f.workspace.id, f.workers[0].id)).items).toHaveLength(1);
  });
  it('honors a workspace suspension without creating tasks and resumes the same request after it ends', async () => {
    const f = await fixture(), { message } = await f.post();
    await workspaceRepository.setWorkspaceSuspended(f.workspace.id, true);
    await f.service.sweep(); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    await workspaceRepository.setWorkspaceSuspended(f.workspace.id, false);
    await f.service.sweep(); expect((await botWorkflowRepository.find(message.id))!.steps[0].taskId).toBeTruthy();
  });
  it('does not execute a request deleted from local history before its first stage starts', async () => {
    const f = await fixture(), { message } = await f.post();
    await channelRepository.hideHistory(f.workspace.id, `dm:${f.bot.id}`, message.id, false);
    await f.service.sweep(); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('cancelled');
  });
  it('does not re-read the secure owner vault while an already dispatched stage is merely waiting', async () => {
    const f = await fixture(), { message } = await f.post(); await f.service.sweep();
    const check = vi.spyOn(botSafetyService, 'ownerSource');
    await f.service.sweep(); await f.service.sweep();
    expect(check).not.toHaveBeenCalled();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('waiting');
  });

  it('withdraws a queued stage when its request is deleted before receipt, without starting another model', async () => {
    const f = await fixture(), { message } = await f.post(); await f.service.sweep();
    await channelRepository.hideHistory(f.workspace.id, `dm:${f.bot.id}`, message.id, false);
    await f.service.sweep();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('cancelled');
    expect((await agentInboxService.claim(f.workspace.id, f.workers[0].id)).items).toEqual([]);
    expect((await taskBoardService.list(f.workspace.id))[0]).toMatchObject({ status: 'blocked', assigneeNodeId: null });
  });
  it('normalizes a completed WSL stage file into a native attachment before returning it through a native bot', async () => {
    const f = await fixture();
    await writeFile(join(f.workspace.workingDir, 'report.pdf'), '%PDF-1.4\n%%EOF');
    await workspaceRepository.updateNode(f.workers[0].id, { payload: { ...f.workers[0].payload, executionRuntime: { kind: 'wsl', distribution: 'Ubuntu', linuxWorkingDir: '/home/image-stage' } } as never });
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botWorkflow: { ...f.plan, steps: [f.plan.steps[0]] } } as never });
    const { message } = await f.post(); await f.service.sweep();
    await finish(f, message.id, 0, '[Report](</home/image-stage/report.pdf>)');
    await f.service.sweep();
    const run = (await botWorkflowRepository.find(message.id))!;
    const result = (await channelRepository.find(f.workspace.id, run.finalId))!;
    expect(result).toMatchObject({ meta: { artifacts: [{ path: 'report.pdf', mimeType: 'application/pdf', sha256: expect.any(String) }] } });
    expect(result.body).not.toContain('/home/image-stage');
  });

  it('releases a definitively failed stage so another request to the same agent can start', async () => {
    const f = await fixture(), one = await f.post(); await f.service.sweep();
    const first = (await botWorkflowRepository.find(one.message.id))!;
    await controlCenterService.recordInboxTransition(first.steps[0].messageId, { state: 'failed', error: 'fixture delivery failed' });
    await f.service.sweep();
    expect((await botWorkflowRepository.find(one.message.id))!.state).toBe('failed');
    expect((await taskBoardService.read(f.workspace.id, first.steps[0].taskId!)).status).toBe('blocked');
    const two = await f.post(); await f.service.sweep();
    expect((await agentInboxService.claim(f.workspace.id, f.workers[0].id)).items.map(item => item.messageId)).toEqual([(await botWorkflowRepository.find(two.message.id))!.steps[0].messageId]);
  });

  it('reports a removed stage card instead of silently retrying it forever', async () => {
    const f = await fixture(), { message } = await f.post(); await f.service.sweep();
    const run = (await botWorkflowRepository.find(message.id))!;
    await taskBoardService.remove(f.workspace.id, run.steps[0].taskId!);
    await f.service.sweep();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('failed');
    expect((await channelRepository.find(f.workspace.id, run.errorId))!.body).toBeTruthy();
  });

  it('uses the same channel frame contract as the existing chat for live progress', async () => {
    const f = await fixture(), frames = vi.fn();
    vi.stubGlobal('__orkestraiBroadcast', frames);
    try {
      await f.post(); frames.mockClear(); await f.service.sweep();
      const messages = frames.mock.calls.map(call => call[0]).filter(frame => frame.type === 'channelMessage');
      expect(messages.length).toBeGreaterThan(0);
      for (const frame of messages) expect(frame.channel).toBe(frame.message.channel);
    } finally { vi.unstubAllGlobals(); }
  });
  it('starts one lightweight supervisor timer and stops it cleanly', async () => {
    vi.useFakeTimers();
    const service = new BotWorkflowService(); vi.spyOn(service, 'sweep').mockResolvedValue(undefined);
    try {
      const before = vi.getTimerCount(); service.start(); service.start();
      expect(vi.getTimerCount()).toBe(before + 1); service.stop(); expect(vi.getTimerCount()).toBe(before);
    } finally { service.stop(); vi.useRealTimers(); }
  });

  it.each([false, true])('recovers the final reply after a temporary failure (already written: %s)', async alreadyWritten => {
    const f = await fixture();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botWorkflow: { ...f.plan, steps: [f.plan.steps[0]] } } as never });
    const { message } = await f.post(); await f.service.sweep(); await finish(f, message.id, 0);
    const before = (await botWorkflowRepository.find(message.id))!;
    const realPost = channelService.postStructuredResult.bind(channelService);
    let fail = true;
    vi.spyOn(channelService, 'postStructuredResult').mockImplementation(async (...args) => {
      if (args[4] === before.finalId && fail) { fail = false; if (alreadyWritten) await realPost(...args); throw new Error('Temporary write/response failure'); }
      return realPost(...args);
    });
    await f.service.sweep(); expect((await botWorkflowRepository.find(message.id))!.index).toBe(1);
    await new BotWorkflowService().sweep();
    expect((await botWorkflowRepository.find(message.id))!.state).toBe('completed');
    expect((await channelRepository.list(f.workspace.id, `dm:${f.bot.id}`)).filter(row => row.id === before.finalId)).toHaveLength(1);
    expect(await taskBoardService.list(f.workspace.id)).toHaveLength(1);
  });
  it('asks for an unavailable quoted file instead of starting a paid stage without its input', async () => {
    const f = await fixture(), { message } = await f.post();
    await channelRepository.mergeMeta(f.workspace.id, message.id, { quote: { id: 'expired', kind: 'document', text: 'details.pdf', unavailable: true, unavailableReason: 'download_failed' } });
    await f.service.sweep();
    const run = (await botWorkflowRepository.find(message.id))!;
    expect(run.state).toBe('failed'); expect(await taskBoardService.list(f.workspace.id)).toHaveLength(0);
    expect(await controlCenterRepository.inboxEnvelopes(f.workers[0].id, ['queued'])).toHaveLength(0);
    expect((await channelRepository.find(f.workspace.id, run.errorId))!.body).toBe(botFailureText('attachment'));
  });

  it('reports a missing final artifact instead of leaving a fully accepted sequence retrying forever', async () => {
    const f = await fixture();
    await workspaceRepository.updateNode(f.bot.id, { payload: { ...f.bot.payload, botWorkflow: { ...f.plan, steps: [f.plan.steps[0]] } } as never });
    const { message } = await f.post(); await f.service.sweep(); await finish(f, message.id, 0, '[PDF](missing.pdf)');
    await f.service.sweep();
    const run = (await botWorkflowRepository.find(message.id))!;
    expect(run.state).toBe('failed');
    expect((await channelRepository.find(f.workspace.id, run.errorId))!.body).toBe(botFailureText('attachment'));
    expect(await channelRepository.find(f.workspace.id, run.finalId)).toBeNull();
  });

});
