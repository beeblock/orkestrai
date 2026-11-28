import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { channelBindingService } from '$lib/modules/agent-room/application/services/ChannelBindingService.js';
import { botConnectionRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotConnectionRepository.js';
import { BridgeController } from '$lib/modules/agent-room/interface/http/controllers/BridgeController.js';
import { bridgeService } from '$lib/modules/agent-room/application/services/BridgeService.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { BOT_TRANSFER_FORMAT, BOT_TRANSFER_VERSION, botTransferDocumentSchema, parseBotTransferDocument,
  type BotTransferDocument } from '$lib/modules/agent-room/contracts/schemas/bot-transfer.schema.js';
import { botTransferFileName, matchBotTransferAgents } from '$lib/modules/agent-room/domain/bot-transfer.js';
import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';

type Exported = { fileName: string; document: BotTransferDocument };
type Imported = PersonalBotSummary & { imported: { workflows: number; omittedWorkflows: number } };

describe('bot export and import', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  beforeEach(() => {
    vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
    vi.spyOn(agentInboxService, 'kick').mockImplementation(() => {});
  });
  afterEach(async () => { agentInboxService.reset(); vi.restoreAllMocks(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

  async function workspace(name: string, agents: string[]) {
    const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-transfer-')); roots.push(root);
    const created = await workspaceRepository.createWorkspace({ name, workingDir: root });
    const nodes = [];
    for (const title of agents) nodes.push(await workspaceRepository.createNode({ workspaceId: created.id, type: 'terminal', title, payload: { provider: 'codex' } as never }));
    const command = <T>(input: unknown, actor: string | null = null) => personalBotService.execute(PersonalBotCommandDto.from(created.id, input, actor)) as Promise<T>;
    const bots = async () => (await personalBotService.list(created.id)).bots;
    return { workspace: created, root, agents: nodes, command, bots };
  }

  it('does not export credentials stored in provider preferences', async () => {
    const f = await workspace('Safe preferences', []);
    const bot = await f.command<PersonalBotSummary>({ command: 'create', settings: { title: 'Safe preferences', provider: 'codex', instructions: 'Owner rules.' } });
    const stored = (await workspaceRepository.getNode(bot.id))!;
    await workspaceRepository.updateNode(bot.id, { payload: { ...(stored.payload as TerminalNodePayload), model: 'sk-proj-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } as never });
    await expect(f.command({ command: 'export', nodeId: bot.id })).rejects.toThrow('BOT_EXPORT_CONTAINS_SECRET');
  });

  it('rejects an export whose UTF-8 file would exceed the import limit', async () => {
    const f = await workspace('Bounded export', ['Worker']);
    const bot = await f.command<PersonalBotSummary>({ command: 'create', settings: { title: 'Bounded export', provider: 'codex', instructions: 'Owner rules.' } });
    const stored = (await workspaceRepository.getNode(bot.id))!;
    const workflows = Array.from({ length: 32 }, (_, index) => ({ trigger: `/flow-${index}`, acknowledgment: 'Received.',
      steps: Array.from({ length: 8 }, () => ({ nodeId: f.agents[0].id, instructions: '界'.repeat(6000), validation: '界'.repeat(3000) })) }));
    await workspaceRepository.updateNode(bot.id, { payload: { ...(stored.payload as TerminalNodePayload), botWorkflows: workflows } as never });
    await expect(f.command({ command: 'export', nodeId: bot.id })).rejects.toThrow('BOT_EXPORT_TOO_LARGE');
  });

  /** A configured source bot that carries every kind of data that must never leave its workspace. */
  async function sourceBot() {
    const source = await workspace('Instructor', ['Investigate', 'Validate']);
    const bot = await source.command<PersonalBotSummary>({ command: 'create', settings: { title: 'Atendente', provider: 'claude', model: 'sonnet',
      effort: null, profileId: null, transport: 'structured', instructions: 'PRIVATE_OWNER_RULES: escalate refunds to the owner.', publicRole: 'Public support persona.', presetId: 'support', presetLocale: 'pt-BR' } });
    const workflows = [
      { name: 'Support', trigger: '', when: 'Reported checkout errors.', acknowledgmentMode: 'contextual', acknowledgment: 'Greet as support and name the issue.', publicChat: true,
        outputDirectories: ['generated'], steps: [
          { nodeId: source.agents[0].id, instructions: 'Investigate the report.', validation: 'Reproduced with evidence.' },
          { nodeId: source.agents[1].id, instructions: 'Validate the fix.' },
        ] },
      { name: 'Report', trigger: '/report', acknowledgment: 'Working on it.', steps: [{ nodeId: source.agents[0].id, instructions: 'Write the weekly report.' }] },
    ];
    const updated = await source.command<PersonalBotSummary>({ command: 'update', nodeId: bot.id, settings: { workflows } });
    const node = (await workspaceRepository.getNode(bot.id))!;
    const connection = await botConnectionRepository.create(source.workspace.id, 'Instructor phone');
    const binding = await channelBindingService.create(source.workspace.id, { nodeId: bot.id, integrationId: connection.id,
      externalChatId: '5511987654321@s.whatsapp.net', allowedSenders: ['5511912345678@s.whatsapp.net'], replyPrefixes: ['#help'] });
    const secrets = { toolId: uuidv7(), profileId: uuidv7(), sessionId: uuidv7(), agentSessionId: uuidv7(), conversation: uuidv7() };
    await workspaceRepository.updateNode(bot.id, { payload: { ...(node.payload as TerminalNodePayload), env: { API_TOKEN: 'ENV_SECRET_VALUE' },
      profileId: secrets.profileId, sessionId: secrets.sessionId, agentSessionId: secrets.agentSessionId,
      structuredConversations: { owner: secrets.conversation }, botProviderSessions: { codex: { agentSessionId: secrets.agentSessionId, structuredConversations: {} } },
      botSafety: { ...updated.safety, publicKnowledge: 'Opening hours: 9-18.', webSearch: false, requestsPerMinute: 3, maxReplyCharacters: 2000, maxActionsPerTurn: 7,
        ownerMessages: true, ownerSenders: [{ kind: 'whatsapp', senderId: '5511955554444@s.whatsapp.net' }],
        actions: [{ toolId: secrets.toolId, revision: 3, outputFields: ['status'], artifactFields: [] }] } } as never });
    return { source, bot, connection, binding, secrets };
  }

  it('round-trips a bot into another workspace, mapping stages to agents with the same title', async () => {
    const { source, bot } = await sourceBot();
    const exported = await source.command<Exported>({ command: 'export', nodeId: bot.id });
    expect(exported.fileName).toBe('atendente.orkestrai-bot.json');
    expect(exported.document).toMatchObject({ format: BOT_TRANSFER_FORMAT, schemaVersion: BOT_TRANSFER_VERSION, title: 'Atendente',
      instructions: 'PRIVATE_OWNER_RULES: escalate refunds to the owner.', publicRole: 'Public support persona.', publicKnowledge: 'Opening hours: 9-18.',
      webSearch: false, limits: { requestsPerMinute: 3, maxReplyCharacters: 2000 }, presetId: 'support',
      preferences: { provider: 'claude', model: 'sonnet', effort: null } });
    expect(exported.document.workflows.map(plan => plan.steps.map(step => step.agent))).toEqual([['Investigate', 'Validate'], ['Investigate']]);
    // The file survives a JSON round trip and the strict schema unchanged.
    const file = JSON.parse(JSON.stringify(exported.document));
    expect(parseBotTransferDocument(file)).toEqual({ ok: true, document: exported.document });

    const target = await workspace('Student', ['Validate', 'Investigate']);
    const imported = await target.command<Imported>({ command: 'import', document: file, settings: { title: 'Meu atendente', provider: 'codex' } });
    expect(imported).toMatchObject({ title: 'Meu atendente', provider: 'codex', profileId: null, transport: 'structured', runtimeMode: 'on_demand',
      instructions: 'PRIVATE_OWNER_RULES: escalate refunds to the owner.', imported: { workflows: 2, omittedWorkflows: 0 } });
    expect(imported.safety).toMatchObject({ publicInstructions: 'Public support persona.', publicKnowledge: 'Opening hours: 9-18.', webSearch: false,
      requestsPerMinute: 3, maxReplyCharacters: 2000, maxActionsPerTurn: 5, ownerSenders: [], actions: [] });
    const [validate, investigate] = target.agents;
    expect(imported.workflows!.map(plan => plan.steps.map(step => step.nodeId))).toEqual([[investigate.id, validate.id], [investigate.id]]);
    expect(imported.workflows![0]).toMatchObject({ name: 'Support', trigger: '', acknowledgmentMode: 'contextual', publicChat: true, outputDirectories: ['generated'] });
    expect(imported.workflows![0].steps[0].validation).toBe('Reproduced with evidence.');
    expect(new Set(imported.workflows!.map(plan => plan.id)).size).toBe(2);
    expect(imported.workflows!.map(plan => plan.id)).not.toContain(undefined);
    const stored = (await workspaceRepository.getNode(imported.id))!.payload as TerminalNodePayload;
    expect(stored).toMatchObject({ personalBot: true, botPresetId: 'support', agentTransport: 'structured' });
    expect(stored.env).toBeUndefined();
    expect((await channelBindingService.list(target.workspace.id))).toEqual([]);
    // Exporting the imported bot reproduces the same portable content.
    const again = await target.command<Exported>({ command: 'export', nodeId: imported.id });
    expect({ ...again.document, title: exported.document.title, preferences: exported.document.preferences }).toEqual(exported.document);
  });

  it('never exports channels, accounts, phone numbers, trusted senders, actions, profiles, sessions or node ids', async () => {
    const { source, bot, connection, binding, secrets } = await sourceBot();
    const { document } = await source.command<Exported>({ command: 'export', nodeId: bot.id });
    expect(Object.keys(document).sort()).toEqual(['format', 'instructions', 'limits', 'preferences', 'presetId', 'publicKnowledge', 'publicRole', 'schemaVersion', 'title', 'webSearch', 'workflows']);
    expect(Object.keys(document.limits).sort()).toEqual(['maxReplyCharacters', 'requestsPerMinute']);
    for (const plan of document.workflows) for (const step of plan.steps) expect(Object.keys(step).sort()).toEqual(expect.arrayContaining(['agent', 'instructions']));
    const text = JSON.stringify(document);
    for (const forbidden of [bot.id, ...source.agents.map(agent => agent.id), source.workspace.id, connection.id, binding.id, ...Object.values(secrets),
      '5511987654321', '5511912345678', '5511955554444', '#help', 'ENV_SECRET_VALUE', 'ownerSenders', 'ownerMessages', 'actions', 'toolId',
      'profileId', 'sessionId', 'nodeId', 'bindings', 'maxActionsPerTurn', 'Instructor phone']) expect(text).not.toContain(forbidden);
    // The server-side sanitizer is authoritative: an extra key cannot be smuggled into an import either.
    expect(() => PersonalBotCommandDto.from(source.workspace.id, { command: 'import', document: { ...document, ownerSenders: [{ kind: 'whatsapp', senderId: '1' }] },
      settings: { provider: 'codex' } })).toThrow();
    expect(() => PersonalBotCommandDto.from(source.workspace.id, { command: 'import', document, settings: { provider: 'codex', bindings: [] } })).toThrow();
  });

  it('rejects malformed, unknown-version and oversized files with strict validation', () => {
    const valid = botTransferDocumentSchema.parse({ format: BOT_TRANSFER_FORMAT, schemaVersion: 1, title: 'Helper', instructions: 'Help.' });
    expect(valid).toMatchObject({ publicRole: '', publicKnowledge: '', webSearch: true, limits: { requestsPerMinute: 6, maxReplyCharacters: 4000 }, workflows: [] });
    const plan = { trigger: '/go', acknowledgment: 'Ok', steps: [{ agent: 'Worker', instructions: 'Do it.' }] };
    expect(parseBotTransferDocument(null)).toEqual({ ok: false, reason: 'format' });
    expect(parseBotTransferDocument([valid])).toEqual({ ok: false, reason: 'format' });
    expect(parseBotTransferDocument({ ...valid, format: 'orkestrai-team-pack' })).toEqual({ ok: false, reason: 'format' });
    expect(parseBotTransferDocument({ ...valid, schemaVersion: 2 })).toEqual({ ok: false, reason: 'version' });
    for (const broken of [
      { ...valid, schemaVersion: 0 }, { ...valid, schemaVersion: '1' },
      { ...valid, channels: [] }, { ...valid, profileId: uuidv7() }, { ...valid, safety: { actions: [] } },
      { ...valid, title: '' }, { ...valid, title: 'x'.repeat(49) }, { ...valid, instructions: 'x'.repeat(24_001) },
      { ...valid, publicRole: 'x'.repeat(6_001) }, { ...valid, publicKnowledge: 'x'.repeat(24_001) },
      { ...valid, limits: { requestsPerMinute: 31, maxReplyCharacters: 4000 } }, { ...valid, limits: { requestsPerMinute: 6, maxReplyCharacters: 4000, maxActionsPerTurn: 5 } },
      { ...valid, preferences: { provider: 'codex', model: null, effort: null, profileId: uuidv7() } }, { ...valid, preferences: { provider: '../codex' } },
      { ...valid, presetId: 'hacker' }, { ...valid, webSearch: 'yes' },
      { ...valid, workflows: Array.from({ length: 33 }, (_, index) => ({ ...plan, trigger: `/go${index}` })) },
      { ...valid, workflows: [plan, plan] },
      { ...valid, workflows: [{ ...plan, steps: [{ nodeId: uuidv7(), instructions: 'Do it.' }] }] },
      { ...valid, workflows: [{ ...plan, id: uuidv7() }] },
      { ...valid, workflows: [{ ...plan, steps: Array.from({ length: 9 }, () => plan.steps[0]) }] },
      { ...valid, workflows: [{ ...plan, steps: [{ agent: 'x'.repeat(121), instructions: 'Do it.' }] }] },
      { ...valid, workflows: [{ ...plan, outputDirectories: ['../outside'] }] },
      { ...valid, workflows: [{ ...plan, trigger: '', when: '' }] },
    ]) expect(parseBotTransferDocument(broken), JSON.stringify(broken).slice(0, 120)).toEqual({ ok: false, reason: 'invalid' });
    expect(parseBotTransferDocument({ ...valid, workflows: [plan] })).toMatchObject({ ok: true });
  });

  it('refuses secrets on export and import without creating anything', async () => {
    const target = await workspace('Student', []);
    const document = { format: BOT_TRANSFER_FORMAT, schemaVersion: 1, title: 'Leaky', instructions: 'Use api_key: sk-proj-abcdefghijklmnopqrstuvwxyz123456 for billing.' };
    await expect(target.command({ command: 'import', document, settings: { provider: 'codex' } })).rejects.toThrow('BOT_IMPORT_CONTAINS_SECRET');
    expect(await target.bots()).toEqual([]);
    const { source, bot } = await sourceBot();
    const node = (await workspaceRepository.getNode(bot.id))!;
    await workspaceRepository.updateNode(bot.id, { payload: { ...(node.payload as TerminalNodePayload), botInstructions: 'Owner token: Bearer abcdefghijklmnopqrstuvwxyz0123456789' } as never });
    await expect(source.command({ command: 'export', nodeId: bot.id })).rejects.toThrow('BOT_EXPORT_CONTAINS_SECRET');
  });

  it('requires an explicit choice for stages without a unique same-title agent and never creates a partial bot', async () => {
    const { source, bot } = await sourceBot();
    const { document } = await source.command<Exported>({ command: 'export', nodeId: bot.id });
    const target = await workspace('Student', ['investigate', 'Reviewer', 'Reviewer']);
    const [investigate, reviewerA, reviewerB] = target.agents;
    // "Validate" has no agent with that title: the whole import is rejected.
    await expect(target.command({ command: 'import', document, settings: { provider: 'codex' } })).rejects.toThrow('BOT_IMPORT_AGENT_UNMAPPED');
    expect(await target.bots()).toEqual([]);
    // An id from another workspace is never accepted as a stage target.
    await expect(target.command({ command: 'import', document, settings: { provider: 'codex', agents: [{ title: 'Validate', nodeId: source.agents[1].id }] } }))
      .rejects.toThrow('BOT_IMPORT_AGENT_INVALID');
    expect(await target.bots()).toEqual([]);
    // Same title ignoring case maps automatically; the explicit choice resolves the rest.
    const imported = await target.command<Imported>({ command: 'import', document, settings: { provider: 'codex', agents: [{ title: 'Validate', nodeId: reviewerB.id }] } });
    expect(imported.workflows!.map(plan => plan.steps.map(step => step.nodeId))).toEqual([[investigate.id, reviewerB.id], [investigate.id]]);
    expect(matchBotTransferAgents(['Investigate', 'Reviewer', 'Validate'], target.agents.map(agent => ({ id: agent.id, title: agent.title ?? '' })))).toEqual([
      { title: 'Investigate', nodeId: investigate.id, status: 'matched' },
      { title: 'Reviewer', nodeId: null, status: 'ambiguous' },
      { title: 'Validate', nodeId: null, status: 'missing' },
    ]);
    expect(reviewerA.id).not.toBe(reviewerB.id);
  });

  it('leaves workflows out only when explicitly asked, e.g. in a workspace without Canvas agents', async () => {
    const { source, bot } = await sourceBot();
    const { document } = await source.command<Exported>({ command: 'export', nodeId: bot.id });
    const empty = await workspace('Empty', []);
    await expect(empty.command({ command: 'import', document, settings: { provider: 'codex' } })).rejects.toThrow('BOT_IMPORT_AGENT_UNMAPPED');
    expect(await empty.bots()).toEqual([]);
    const imported = await empty.command<Imported>({ command: 'import', document, settings: { provider: 'codex', workflows: 'omit' } });
    expect(imported.imported).toEqual({ workflows: 0, omittedWorkflows: 2 });
    expect(imported.workflows).toEqual([]);
    expect(imported.safety.publicInstructions).toBe('Public support persona.');
  });

  it('uses the import provider choice through the normal create validation', async () => {
    const target = await workspace('Student', []);
    const document = { format: BOT_TRANSFER_FORMAT, schemaVersion: 1, title: 'Helper', instructions: 'Help.', preferences: { provider: 'not-installed', model: 'x', effort: 'ultra' } };
    await expect(target.command({ command: 'import', document, settings: { provider: 'missing-provider' } })).rejects.toThrow('AGENT_PROVIDER_UNAVAILABLE');
    await expect(target.command({ command: 'import', document, settings: { provider: 'codex', effort: 'nonsense' } })).rejects.toThrow('BOT_EFFORT_UNSUPPORTED');
    await expect(target.command({ command: 'import', document, settings: { provider: 'codex', profileId: uuidv7() } })).rejects.toThrow('BOT_PROFILE_NOT_FOUND');
    expect(await target.bots()).toEqual([]);
    const imported = await target.command<Imported>({ command: 'import', document, settings: { provider: 'codex' } });
    // Without a public role in the file, the same safe default as Create bot applies; private instructions are never copied into it.
    expect(imported.safety.publicInstructions).toContain('You are a public assistant');
    expect(imported.safety.publicInstructions).not.toContain('Help.');
    expect(imported).toMatchObject({ provider: 'codex', model: null, effort: null });
  });

  it('rejects exports whose stages point to a missing agent or two agents with the same title', async () => {
    const { source, bot } = await sourceBot();
    await workspaceRepository.updateNode(source.agents[1].id, { title: 'Investigate' });
    await expect(source.command({ command: 'export', nodeId: bot.id })).rejects.toThrow('BOT_EXPORT_AGENT_AMBIGUOUS');
    await workspaceRepository.updateNode(source.agents[1].id, { title: 'Validate' });
    await workspaceRepository.deleteNode(source.agents[1].id);
    await expect(source.command({ command: 'export', nodeId: bot.id })).rejects.toThrow('BOT_EXPORT_AGENT_MISSING');
  });

  it('names the file from the bot title', () => {
    expect(botTransferFileName('Atendimento São João!')).toBe('atendimento-sao-joao.orkestrai-bot.json');
    expect(botTransferFileName('🤖')).toBe('bot.orkestrai-bot.json');
    expect(botTransferFileName('a'.repeat(80))).toBe(`${'a'.repeat(60)}.orkestrai-bot.json`);
  });

  it('lets agents export without a task, but import keeps the assigned-task gate', async () => {
    const { source, bot } = await sourceBot();
    const { document } = await source.command<Exported>({ command: 'export', nodeId: bot.id });
    const leader = await workspaceRepository.createNode({ workspaceId: source.workspace.id, type: 'terminal', title: 'Leader', payload: { provider: 'codex', maestro: true } as never });
    vi.spyOn(bridgeService, 'resolveWorkspaceByToken').mockResolvedValue(source.workspace);
    vi.spyOn(ptySessionManager, 'resolveBridgeAgent').mockReturnValue(leader.id);
    const controller = new BridgeController();
    const event = (body: unknown) => ({ url: new URL('http://localhost/api/agent-room/bridge/bots'), request: new Request('http://localhost/api/agent-room/bridge/bots', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer fixture', 'x-orkestrai-agent-token': 'live-token' }, body: JSON.stringify(body) }) });
    const exported = await controller.bots(event({ input: { command: 'export', nodeId: bot.id } }));
    expect(exported.status).toBe(200);
    expect((await exported.json()).data.document).toEqual(document);
    const before = (await source.bots()).length;
    const denied = await controller.bots(event({ input: { command: 'import', document, settings: { provider: 'codex', workflows: 'omit' } } }));
    expect(denied.status).toBe(403);
    expect((await denied.json()).error).toBe('BOT_ASSIGNED_TASK_REQUIRED');
    expect((await source.bots()).length).toBe(before);
    const taskId = uuidv7();
    const read = vi.spyOn(taskBoardService, 'readOptional').mockResolvedValue({ id: taskId, assigneeNodeId: leader.id, status: 'doing' } as never);
    const allowed = await controller.bots(event({ taskId, input: { command: 'import', document, settings: { provider: 'codex', title: 'Copy' } } }));
    expect(allowed.status).toBe(200);
    expect((await allowed.json()).data).toMatchObject({ title: 'Copy', imported: { workflows: 2, omittedWorkflows: 0 } });
    expect(read).toHaveBeenCalledWith(source.workspace.id, taskId);
  });
});
