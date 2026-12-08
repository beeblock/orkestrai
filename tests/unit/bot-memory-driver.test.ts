import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

const state = vi.hoisted(() => ({ ownerSource: vi.fn(), ownerContext: vi.fn(), prepare: vi.fn(), usageRecord: vi.fn() }));
vi.mock('$lib/modules/agent-room/application/services/BotSafetyService.js', () => ({ botSafetyService: { ownerSource: state.ownerSource } }));
vi.mock('$lib/modules/agent-room/application/services/BotMemoryService.js', () => ({ botMemoryService: { ownerContext: state.ownerContext } }));
vi.mock('$lib/modules/agent-room/application/adapters/public-bot-worker.js', async original => ({ ...await original(), preparePublicWorker: state.prepare }));
vi.mock('$lib/modules/agent-room/application/services/BotUsageService.js', () => ({ botUsageService: { recordTurn: state.usageRecord } }));

describe('bot memory inside the structured driver', () => {
  const options: StructuredAgentOptions = { workspaceId: 'workspace', nodeId: 'jarvis', cwd: '/owner/work', hostCwd: '/owner/work', workspaceRoot: '/owner/work',
    runtime: { kind: 'native' }, env: {}, instructions: 'OWNER_INSTRUCTIONS', launchArgs: [], personalBot: true,
    bridgeMcp: { command: 'owner-runtime', args: [] }, session: () => 'OWNER_SESSION', saveSession: async () => {} };
  const turn = (prompt: string, extra: Partial<StructuredTurn> = {}): StructuredTurn => ({ prompt, conversationKey: 'owner', messageId: 'turn-id',
    signal: new AbortController().signal, output: vi.fn(), accepted: vi.fn(), ...extra });
  let seen: Array<{ instructions: string; prompt: string; conversationKey: string }>;
  const driver = (extra: Partial<StructuredAgentOptions> = {}) => new BotStructuredDriver('claude', { ...options, ...extra }, worker => ({
    run: async (input: StructuredTurn) => { seen.push({ instructions: worker.instructions, prompt: input.prompt, conversationKey: input.conversationKey }); input.usage?.({ inputTokens: 10, outputTokens: 5, cachedInputTokens: null }); return '{"facts":[],"episode":null}'; },
    close: async () => {},
  }));
  beforeEach(() => {
    vi.clearAllMocks(); seen = [];
    state.ownerSource.mockResolvedValue(null);
    state.ownerContext.mockResolvedValue('LONG-TERM MEMORY\nAbout the owner:\n- Aniversário: 3 de março');
    state.prepare.mockImplementation(async (_provider, _owner, _proxy, instructions: string) => ({ options: { ...options, instructions, publicWorker: { serverName: 'public' }, session: () => null }, close: vi.fn() }));
  });

  it('puts relevant memory before an owner turn, chosen from the owner message', async () => {
    await driver().run(turn('Quando é meu aniversário?'));
    expect(state.ownerContext).toHaveBeenCalledWith('workspace', 'jarvis', 'Quando é meu aniversário?');
    expect(seen[0].prompt).toBe('LONG-TERM MEMORY\nAbout the owner:\n- Aniversário: 3 de março\n\nQuando é meu aniversário?');
  });

  it('chooses memory from the owner words of a verified chat command, not from the wrapper', async () => {
    state.ownerSource.mockResolvedValue({ id: 'source' });
    await driver().run(turn('E o pedido do João?', { conversationKey: 'binding:binding', publicOrigin: { type: 'external', bindingId: 'binding', channelMessageId: 'source' } }));
    expect(state.ownerContext).toHaveBeenCalledWith('workspace', 'jarvis', 'E o pedido do João?');
    expect(seen[0].prompt.startsWith('LONG-TERM MEMORY')).toBe(true);
    expect(seen[0].prompt).toContain('Authenticated owner command');
  });

  it('keeps the turn unchanged when memory is empty or unavailable, and for agents that are not bots', async () => {
    state.ownerContext.mockResolvedValueOnce('');
    await driver().run(turn('Oi'));
    expect(seen.at(-1)?.prompt).toBe('Oi');
    state.ownerContext.mockRejectedValueOnce(new Error('database is locked'));
    await driver().run(turn('Oi de novo'));
    expect(seen.at(-1)?.prompt).toBe('Oi de novo');
    await driver({ personalBot: false }).run(turn('Sem memória'));
    expect(seen.at(-1)?.prompt).toBe('Sem memória');
  });

  it('organizes memory in a separate tool-free call that never touches a conversation', async () => {
    const bot = driver();
    const text = await bot.sideCall({ instructions: 'ORGANIZE', prompt: '{"conversation":[]}', signal: new AbortController().signal });
    expect(text).toBe('{"facts":[],"episode":null}');
    expect(state.prepare).toHaveBeenCalledWith('claude', expect.objectContaining({ nodeId: 'jarvis' }), expect.objectContaining({ url: expect.any(String) }), 'ORGANIZE');
    expect(seen).toEqual([{ instructions: 'ORGANIZE', prompt: '{"conversation":[]}', conversationKey: 'memory' }]);
    expect(state.ownerContext).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(state.usageRecord).toHaveBeenCalledWith(expect.objectContaining({ conversationKey: 'memory', audience: 'owner', outcome: 'completed',
      usage: { inputTokens: 10, outputTokens: 5, cachedInputTokens: null } })));
    expect(await driver({ personalBot: false }).sideCall({ instructions: 'x', prompt: 'y', signal: new AbortController().signal })).toBeNull();
    await bot.close();
    expect(await bot.sideCall({ instructions: 'x', prompt: 'y', signal: new AbortController().signal })).toBeNull();
  });
});
