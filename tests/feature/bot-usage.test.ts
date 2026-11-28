import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredAgentDriver, StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.js';
import { BotUsageService, botUsageService, usageConversationKey } from '$lib/modules/agent-room/application/services/BotUsageService.js';
import { botUsageRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotUsageRepository.js';
import { AgentBotUsageRecord } from '$lib/modules/agent-room/domain/models/AgentBotUsageRecord.js';
import { botWorkflowRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotWorkflowRepository.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { personalBotService } from '$lib/modules/agent-room/application/services/PersonalBotService.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { PersonalBotCommandDto } from '$lib/modules/agent-room/application/dto/PersonalBotCommandDto.js';
import type { BotUsageSummary } from '$lib/modules/agent-room/contracts/schemas/bot-service-desk.schema.js';

const roots: string[] = [];
const HOUR = 3_600_000, DAY = 24 * HOUR;
const COLUMNS = ['cached_input_tokens', 'conversation_key', 'created_at', 'id', 'input_tokens', 'node_id', 'outcome', 'output_tokens', 'provider', 'turn_kind', 'workspace_id'];

describe('bot usage records', () => {
  useSvelarTest({ refreshDatabase: true });
  beforeEach(() => { vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!); });
  afterEach(async () => { vi.restoreAllMocks(); for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true }); });

  async function fixture() {
    const root = await mkdtemp(join(tmpdir(), 'bot-usage-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Usage', workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { personalBot: true, provider: 'codex', agentTransport: 'structured' } as never });
    const other = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Other', payload: { personalBot: true, provider: 'claude', agentTransport: 'structured' } as never });
    const summary = (nodeId = bot.id) => personalBotService.execute(PersonalBotCommandDto.from(workspace.id, { command: 'usage', nodeId })) as Promise<BotUsageSummary>;
    return { workspace, bot, other, summary };
  }
  function driverFor(workspaceId: string, nodeId: string, reply: (turn: StructuredTurn) => Promise<string>) {
    const options: StructuredAgentOptions = { workspaceId, nodeId, personalBot: true, cwd: '/project', hostCwd: '/project', workspaceRoot: '/project', runtime: { kind: 'native' },
      env: {}, instructions: 'Private owner rules', launchArgs: [], bridgeMcp: { command: 'node', args: [] }, session: () => null, saveSession: async () => {} };
    return new BotStructuredDriver('codex', options, () => ({ run: reply, close: async () => {} }) as StructuredAgentDriver);
  }
  const rows = () => AgentBotUsageRecord.query().orderBy('created_at', 'asc').get();
  const waitForRows = async (count: number) => { await vi.waitFor(async () => expect(await AgentBotUsageRecord.query().count()).toBe(count)); return rows(); };

  it('stores one compact record per native turn, with provider tokens and never message content', async () => {
    const f = await fixture();
    const driver = driverFor(f.workspace.id, f.bot.id, async turn => {
      turn.accepted('session', turn.messageId);
      if (turn.prompt.startsWith('MEASURED')) {
        turn.usage?.({ inputTokens: 1_200, outputTokens: 80, cachedInputTokens: 1_000 });
        turn.usage?.({ inputTokens: 300, outputTokens: 20, cachedInputTokens: 0 });
      }
      return 'SECRET-ANSWER: the vault code is 4242';
    });
    const run = (prompt: string) => driver.run({ prompt, conversationKey: 'owner', messageId: uuidv7(), signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() });
    await expect(run('MEASURED SECRET-PROMPT: my card is 4111')).resolves.toContain('SECRET-ANSWER');
    let saved = await waitForRows(1);
    await run('SECRET-PROMPT without provider counters');
    saved = await waitForRows(2);
    for (const row of saved) {
      const attributes = row.toJSON() as Record<string, unknown>;
      expect(Object.keys(attributes).sort()).toEqual(COLUMNS);
      for (const secret of ['SECRET', '4242', '4111', 'vault', 'Private owner rules']) expect(JSON.stringify(attributes)).not.toContain(secret);
    }
    expect(saved.map(row => [row.getAttribute('turn_kind'), row.getAttribute('conversation_key'), row.getAttribute('provider'), row.getAttribute('outcome')]))
      .toEqual([['owner', 'owner', 'codex', 'completed'], ['owner', 'owner', 'codex', 'completed']]);
    expect(saved.map(row => [row.getAttribute('input_tokens'), row.getAttribute('output_tokens'), row.getAttribute('cached_input_tokens')]))
      .toEqual([[1_500, 100, 1_000], [null, null, null]]);

    const failing = driverFor(f.workspace.id, f.other.id, async turn => { turn.accepted('session', turn.messageId); throw new Error('PROVIDER_DOWN'); });
    await expect(failing.run({ prompt: 'x', conversationKey: 'owner', messageId: uuidv7(), signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() })).rejects.toThrow('PROVIDER_DOWN');
    await waitForRows(3);
    const summary = await f.summary();
    expect(summary.metered).toBe(true);
    expect(summary.windows[0]).toMatchObject({ window: '24h', turns: 2, reportedTurns: 1, inputTokens: 1_500, outputTokens: 100, cachedInputTokens: 1_000, failedTurns: 0 });
    // A bot whose provider never reported tokens shows unknown, not zero.
    expect((await f.summary(f.other.id)).windows[0]).toMatchObject({ turns: 1, failedTurns: 1, reportedTurns: 0, inputTokens: null, outputTokens: null, cachedInputTokens: null });
    const terminal = await workspaceRepository.createNode({ workspaceId: f.workspace.id, type: 'terminal', title: 'Terminal bot', payload: { personalBot: true, provider: 'codex', agentTransport: 'terminal' } as never });
    expect(await f.summary(terminal.id)).toMatchObject({ metered: false, windows: [{ turns: 0, inputTokens: null }, { turns: 0 }, { turns: 0 }] });
  });

  it('counts human takeover replies as outbound messages', async () => {
    const f = await fixture();
    const channel = `dm:${f.bot.id}`;
    await channelRepository.save({ workspaceId: f.workspace.id, channel, authorKind: 'owner', body: 'My private request.' });
    await channelRepository.save({ workspaceId: f.workspace.id, channel, authorKind: 'external', body: 'Customer question.' });
    await channelRepository.save({ workspaceId: f.workspace.id, channel, authorKind: 'owner', body: 'A personal answer to the customer.', meta: { humanReply: { version: 1, bindingId: uuidv7(), takeoverId: uuidv7() } } });
    expect((await f.summary()).windows[0]).toMatchObject({ messagesIn: 2, messagesOut: 1 });
  });

  it('classifies owner, public, workflow, routine and group turns from identifiers only', async () => {
    const f = await fixture();
    const source = await channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'owner', body: 'Investigate the checkout' });
    const ackTurn = uuidv7(), resultTurn = uuidv7(), binding = uuidv7(), routine = uuidv7(), group = uuidv7(), run = uuidv7();
    await botWorkflowRepository.create({ id: source.id, workspaceId: f.workspace.id, nodeId: f.bot.id, state: 'queued', plan: { trigger: '', when: 'Bugs', acknowledgment: 'Hi', steps: [{ nodeId: f.other.id, instructions: 'Work' }] },
      index: 0, acknowledgmentId: ackTurn, finalId: uuidv7(), errorId: uuidv7(), intake: true, steps: [{ messageId: uuidv7() }] });
    const service = new BotUsageService();
    const base = { workspaceId: f.workspace.id, nodeId: f.bot.id, provider: 'claude', usage: null, outcome: 'completed' as const };
    service.expect(ackTurn, { workflowResult: false, sourceId: source.id });
    service.expect(resultTurn, { workflowResult: true, sourceId: source.id });
    await service.recordTurn({ ...base, turnId: ackTurn, conversationKey: 'owner', audience: 'owner' });
    await service.recordTurn({ ...base, turnId: resultTurn, conversationKey: 'owner', audience: 'owner' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `binding:${binding}`, audience: 'public' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `binding:${binding}`, audience: 'owner' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `routine:${routine}`, audience: 'owner' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `group:${group}`, audience: 'owner' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `workflow:${run}:${uuidv7()}`, audience: 'owner' });
    await service.recordTurn({ ...base, turnId: uuidv7(), conversationKey: `peer:${f.other.id}`, audience: 'owner' });
    expect((await rows()).map(row => [row.getAttribute('turn_kind'), row.getAttribute('conversation_key')])).toEqual([
      ['workflow_ack', 'owner'], ['workflow', 'owner'], ['public', `binding:${binding}`], ['owner', `binding:${binding}`],
      ['routine', `routine:${routine}`], ['group', `group:${group}`], ['workflow', `workflow:${run}`], ['other', 'peer'],
    ]);
    expect(usageConversationKey('binding:not-an-id; DROP TABLE')).toBeNull();
    const day = (await f.summary()).windows[0];
    expect(day.byKind).toEqual({ owner: 1, public: 1, workflow_ack: 1, workflow: 2, routine: 1, group: 1, other: 1 });
    expect(day.conversations).toBe(2);
  });

  it('aggregates 24-hour, 7-day and 30-day windows per bot, including channel message counts', async () => {
    const f = await fixture();
    const now = Date.now();
    const at = (age: number) => new Date(now - age).toISOString();
    const record = (age: number, input: number | null, conversationKey: string, nodeId = f.bot.id) => botUsageRepository.record({ workspaceId: f.workspace.id, nodeId, provider: 'codex', kind: 'owner',
      conversationKey, outcome: 'completed', inputTokens: input, outputTokens: input === null ? null : input / 10, cachedInputTokens: input === null ? null : input / 2, createdAt: at(age) });
    await record(1 * HOUR, 1_000, 'owner');
    await record(3 * DAY, 2_000, `binding:${uuidv7()}`);
    await record(20 * DAY, null, `binding:${uuidv7()}`);
    await record(40 * DAY, 8_000, 'owner');
    await record(1 * HOUR, 9_999, 'owner', f.other.id);
    const channel = `dm:${f.bot.id}`;
    for (const [age, authorKind] of [[2 * HOUR, 'owner'], [2 * HOUR, 'agent'], [4 * DAY, 'external'], [4 * DAY, 'agent'], [25 * DAY, 'external'], [45 * DAY, 'owner']] as const) {
      await channelRepository.save({ workspaceId: f.workspace.id, channel, authorKind, authorNodeId: authorKind === 'agent' ? f.bot.id : null, body: 'counted, not stored in usage', createdAt: at(age),
        meta: authorKind === 'external' ? { via: 'whatsapp', bindingId: uuidv7(), sender: 'Customer' } : {} });
    }
    const summary = await botUsageService.summary(f.workspace.id, f.bot.id, now);
    expect(summary.windows.map(window => window.window)).toEqual(['24h', '7d', '30d']);
    expect(summary.windows.map(window => [window.turns, window.reportedTurns, window.inputTokens, window.outputTokens, window.cachedInputTokens, window.conversations]))
      .toEqual([[1, 1, 1_000, 100, 500, 1], [2, 2, 3_000, 300, 1_500, 2], [3, 2, 3_000, 300, 1_500, 3]]);
    expect(summary.windows.map(window => [window.messagesIn, window.messagesOut])).toEqual([[1, 1], [2, 2], [3, 2]]);
    expect(summary).toMatchObject({ nodeId: f.bot.id, retentionDays: 90, firstRecordAt: at(40 * DAY) });
    expect((await botUsageService.summary(f.workspace.id, f.other.id, now)).windows[2].inputTokens).toBe(9_999);
  });

  it('prunes records older than 90 days in bounded, throttled batches', async () => {
    const f = await fixture();
    const now = Date.now();
    for (const age of [91 * DAY, 95 * DAY, 89 * DAY]) await botUsageRepository.record({ workspaceId: f.workspace.id, nodeId: f.bot.id, provider: 'codex', kind: 'owner',
      conversationKey: 'owner', outcome: 'completed', inputTokens: null, outputTokens: null, cachedInputTokens: null, createdAt: new Date(now - age).toISOString() });
    const service = new BotUsageService();
    expect(await service.prune(now, true)).toBe(2);
    expect(await service.prune(now)).toBe(0);
    expect(await AgentBotUsageRecord.query().count()).toBe(1);
    expect(await botUsageRepository.prune(new Date(now).toISOString(), 1)).toBe(1);
  });
});
