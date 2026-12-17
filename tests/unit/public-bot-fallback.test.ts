import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredAgentDriver, StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

const state = vi.hoisted(() => ({ ownerSource: vi.fn(), begin: vi.fn(), prompt: vi.fn(), tools: vi.fn(), assertCurrent: vi.fn(), call: vi.fn(), readAttachment: vi.fn(),
  publicInstructions: vi.fn(), workflowIntent: vi.fn(), validateReply: vi.fn(), approve: vi.fn(), notice: vi.fn(), prepare: vi.fn(), usageRecord: vi.fn(), reviewBlocked: vi.fn(),
  nodes: [] as Array<{ type: string; payload: Record<string, unknown> }> }));
vi.mock('$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js', () => ({ channelRepository: { find: async () => null } }));
vi.mock('$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js', () => ({ workspaceRepository: { listNodes: async () => state.nodes } }));
vi.mock('$lib/modules/agent-room/application/services/BotSafetyService.js', () => ({ botSafetyService: state }));
vi.mock('$lib/modules/agent-room/application/adapters/public-bot-worker.js', async original => ({ ...await original(), preparePublicWorker: state.prepare }));
vi.mock('$lib/modules/agent-room/application/services/BotUsageService.js', () => ({ botUsageService: { recordTurn: state.usageRecord } }));

const options: StructuredAgentOptions = { workspaceId: 'workspace', nodeId: 'bot', cwd: '/w', hostCwd: '/w', workspaceRoot: '/w', runtime: { kind: 'native' },
  env: {}, instructions: 'OWNER', launchArgs: [], bridgeMcp: { command: 'x', args: [] }, personalBot: true, model: 'gpt-x', session: () => null, saveSession: async () => {} };
const turn = (): StructuredTurn => ({ prompt: 'p', conversationKey: 'binding:binding', messageId: 'turn-id', publicOrigin: { type: 'external', bindingId: 'binding', channelMessageId: 'source' },
  signal: new AbortController().signal, output: vi.fn(), accepted: vi.fn() });
/** A provider whose answer turn returns `answer` (or throws it) and whose review allows it. */
const provider = (answer: string | Error, onRun?: (input: StructuredTurn, call: number) => Promise<void>) => {
  let calls = 0;
  return vi.fn((_options: StructuredAgentOptions): StructuredAgentDriver => ({ run: async (input: StructuredTurn) => {
    const index = calls++;
    await onRun?.(input, index);
    if (index === 0 && answer instanceof Error) throw answer;
    input.accepted('session', `turn-${index}`); input.usage?.({ inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 });
    return index === 0 ? answer as string : '{"allow":true}';
  }, close: async () => {} }));
};

describe('customer turn on the other provider when its own cannot serve', () => {
  let proxies: Array<{ url: string; token: string }>;
  beforeEach(() => {
    vi.clearAllMocks(); proxies = []; state.nodes = [];
    state.ownerSource.mockResolvedValue(null);
    state.begin.mockResolvedValue({ workspaceId: 'workspace', nodeId: 'bot', bindingId: 'binding', source: { body: 'q' }, policy: { publicInstructions: '', publicKnowledge: '', maxActionsPerTurn: 4, maxReplyCharacters: 0 } });
    state.prompt.mockResolvedValue('CUSTOMER'); state.tools.mockResolvedValue([{ name: 'start_workflow', description: 'x', inputSchema: { type: 'object' } }]);
    state.publicInstructions.mockReturnValue('RULES'); state.workflowIntent.mockResolvedValue(null); state.assertCurrent.mockResolvedValue(undefined);
    state.approve.mockResolvedValue(undefined); state.notice.mockResolvedValue(undefined); state.call.mockResolvedValue({ started: true });
    state.prepare.mockImplementation(async (selected: string, owner: StructuredAgentOptions, proxy: { url: string; token: string }, instructions: string) => {
      proxies.push(proxy);
      if (selected === 'codex' && owner.model === 'unverified') throw new Error('BOT_PUBLIC_RUNTIME_UNVERIFIED');
      return { options: { ...owner, instructions, provider: selected }, close: vi.fn() };
    });
  });
  const tool = async () => {
    const proxy = proxies.at(-1)!;
    await fetch(proxy.url, { method: 'POST', headers: { authorization: `Bearer ${proxy.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'start_workflow', arguments: { workflowId: 'w' } } }) });
  };

  it('answers on Claude when the installed Codex fails the isolation check, without a safety notice', async () => {
    const codex = provider('never'), claude = provider('Answer from Claude');
    const driver = new BotStructuredDriver('codex', { ...options, model: 'unverified' }, codex, async other => { expect(other).toBe('claude'); return claude; });
    await expect(driver.run(turn())).resolves.toBe('Answer from Claude');
    expect(codex).not.toHaveBeenCalled();
    // The other provider runs with its own default model, never the first provider's.
    expect(claude.mock.calls[0][0]).toMatchObject({ provider: 'claude', model: null });
    expect(state.notice).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(state.usageRecord).toHaveBeenCalledWith(expect.objectContaining({ provider: 'claude', audience: 'public', outcome: 'completed' })));
    await driver.close();
  });

  it('answers on Codex when Claude reached its usage limit before any tool ran', async () => {
    const claude = provider(new Error("You've hit your usage limit. Upgrade or try again later.")), codex = provider('Answer from Codex');
    const driver = new BotStructuredDriver('claude', options, claude, async () => codex);
    await expect(driver.run(turn())).resolves.toBe('Answer from Codex');
    expect(state.notice).not.toHaveBeenCalled();
    await driver.close();
  });

  it('never repeats a turn whose tool already ran: the message waits for the owner instead', async () => {
    const claude = provider(new Error('usage limit reached'), async (_input, call) => { if (call === 0) await tool(); }), codex = provider('must not run');
    const driver = new BotStructuredDriver('claude', options, claude, async () => codex);
    await expect(driver.run(turn())).rejects.toThrow('BOT_PUBLIC_USAGE_LIMIT');
    expect(state.call).toHaveBeenCalledOnce();
    expect(codex).not.toHaveBeenCalled();
    await driver.close();
  });

  it('respects the Usage rule: disabled, tied to an account profile, or not about this provider', async () => {
    for (const payload of [{ enabled: false }, { sourceProvider: 'claude:profile:p1', fallbackProvider: 'codex' }, { sourceProvider: 'kimi', fallbackProvider: 'opencode' }]) {
      state.nodes = [{ type: 'usage', payload }];
      const codex = provider('must not run');
      const driver = new BotStructuredDriver('claude', options, provider(new Error('usage limit reached')), async () => codex);
      await expect(driver.run(turn())).rejects.toThrow('BOT_PUBLIC_USAGE_LIMIT');
      expect(codex).not.toHaveBeenCalled();
      await driver.close();
    }
  });

  it('does not switch for a real safety block, and the switched provider never switches again', async () => {
    const blocked = new BotStructuredDriver('claude', options, provider('x'), async () => provider('must not run'));
    state.validateReply.mockImplementationOnce(() => { throw new Error('BOT_PUBLIC_OUTPUT_BLOCKED'); });
    await expect(blocked.run(turn())).rejects.toThrow('BOT_PUBLIC_OUTPUT_BLOCKED');
    expect(state.notice).toHaveBeenCalledOnce();
    await blocked.close();
    const both = new BotStructuredDriver('claude', options, provider(new Error('usage limit reached')), async () => provider(new Error('usage limit reached')));
    await expect(both.run(turn())).rejects.toThrow('BOT_PUBLIC_USAGE_LIMIT');
    await both.close();
  });
});
