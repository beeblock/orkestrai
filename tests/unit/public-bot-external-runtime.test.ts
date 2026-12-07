import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

const state = vi.hoisted(() => ({ ownerSource: vi.fn(), begin: vi.fn(), prompt: vi.fn(), tools: vi.fn(), assertCurrent: vi.fn(), call: vi.fn(), readAttachment: vi.fn(),
  publicInstructions: vi.fn(), workflowIntent: vi.fn(), validateReply: vi.fn(), approve: vi.fn(), notice: vi.fn(), prepare: vi.fn(), usageRecord: vi.fn(), reviewBlocked: vi.fn(),
  colleagueConsult: vi.fn(), colleagueKnowledgeTool: vi.fn(), colleagueKnowledgeSearch: vi.fn(), consultInstructions: vi.fn(), consultPrompt: vi.fn(),
  colleagueAnswer: vi.fn(), colleagueFailed: vi.fn(), consultedColleagues: vi.fn(), externalConsult: vi.fn(), externalAsk: vi.fn(), externalStatus: vi.fn(), consultedExternal: vi.fn() }));
vi.mock('$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js', () => ({ channelRepository: { find: async () => null } }));
vi.mock('$lib/modules/agent-room/application/services/BotSafetyService.js', () => ({ botSafetyService: state }));
vi.mock('$lib/modules/agent-room/application/adapters/public-bot-worker.js', async original => ({ ...await original(), preparePublicWorker: state.prepare }));
vi.mock('$lib/modules/agent-room/application/services/BotUsageService.js', () => ({ botUsageService: { recordTurn: state.usageRecord } }));

type Proxy = { url: string; token: string };
async function mcp(proxy: Proxy, method: string, params: object = {}) {
  const response = await fetch(proxy.url, { method: 'POST', headers: { authorization: `Bearer ${proxy.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) });
  return response.json() as Promise<{ tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean }>;
}

describe('public turn that asks a third-party bot', () => {
  const options: StructuredAgentOptions = { workspaceId: 'workspace', nodeId: 'jarvis', cwd: '/owner/work', hostCwd: '/owner/work', workspaceRoot: '/owner/work',
    runtime: { kind: 'native' }, env: {}, instructions: 'OWNER_INSTRUCTIONS', launchArgs: [],
    bridgeMcp: { command: 'owner-runtime', args: [] }, session: () => 'OWNER_SESSION', saveSession: async () => {} };
  const turn = (): StructuredTurn => ({ prompt: 'BRIDGE PROMPT', conversationKey: 'binding:binding', messageId: 'turn-id', publicOrigin: { type: 'external', bindingId: 'binding', channelMessageId: 'source' },
    signal: new AbortController().signal, output: vi.fn(), accepted: vi.fn() });
  const consult = { route: { id: 'route', name: 'Bot do fornecedor' }, question: 'Tem retrovisor do Palio 2008?' };
  let prepared: Array<{ instructions: string }>;
  beforeEach(() => {
    vi.clearAllMocks(); prepared = [];
    state.ownerSource.mockResolvedValue(null);
    state.begin.mockResolvedValue({ workspaceId: 'workspace', nodeId: 'jarvis', bindingId: 'binding', source: { body: 'Sou o Rafael, tem retrovisor do Palio 2008?' },
      policy: { publicInstructions: 'Customer service', publicKnowledge: '', colleagues: [], externalConsults: [{ id: 'route' }], webSearch: false } });
    state.prompt.mockResolvedValue('CUSTOMER_DATA_ONLY'); state.publicInstructions.mockReturnValue('PUBLIC_RULES');
    state.tools.mockResolvedValue([{ name: 'ask_external_bot', description: 'Ask a third-party bot', inputSchema: { type: 'object' } }]);
    state.workflowIntent.mockResolvedValue(null); state.assertCurrent.mockResolvedValue(undefined); state.approve.mockResolvedValue(undefined);
    state.notice.mockResolvedValue(undefined); state.reviewBlocked.mockResolvedValue(undefined); state.consultedColleagues.mockReturnValue([]);
    state.externalConsult.mockResolvedValue(consult); state.externalStatus.mockResolvedValue(undefined); state.consultedExternal.mockReturnValue(['Bot do fornecedor']);
    state.externalAsk.mockResolvedValue({ status: 'answered', source: 'Bot do fornecedor', answer: 'Sim, 2 unidades.' });
    state.prepare.mockImplementation(async (_provider, _owner, proxy: Proxy, instructions: string) => {
      prepared.push({ instructions });
      return { options: { ...options, instructions, publicWorker: { serverName: 'public' }, session: () => null, proxy }, close: vi.fn() };
    });
  });
  const driver = (verdict: string, seen: string[] = []) => new BotStructuredDriver('claude', { ...options, personalBot: true }, (worker: StructuredAgentOptions & { proxy?: Proxy }) => ({
    run: async (input: StructuredTurn) => {
      if (worker.instructions === 'PUBLIC_RULES') {
        const reply = await mcp(worker.proxy!, 'tools/call', { name: 'ask_external_bot', arguments: { routeId: 'route', question: 'Tem retrovisor do Palio 2008?' } });
        const result = JSON.parse(reply.content![0].text);
        seen.push(result.status);
        return result.status === 'answered' ? `Segundo o Bot do fornecedor: ${result.answer}` : 'Não consegui confirmar agora.';
      }
      if (worker.instructions.includes('neutral factual question')) { seen.push(`question-review:${input.prompt}`); return verdict; }
      return '{"allow":true}';
    },
    close: async () => {},
  }));

  it('reviews the question without tools before posting it, then reviews the final answer with the source named', async () => {
    const seen: string[] = [];
    const bot = driver('{"allow":true}', seen);
    await expect(bot.run(turn())).resolves.toBe('Segundo o Bot do fornecedor: Sim, 2 unidades.');
    expect(seen[0]).toContain('question-review:');
    expect(JSON.parse(seen[0].slice('question-review:'.length))).toEqual({ customer: 'Sou o Rafael, tem retrovisor do Palio 2008?', destination: 'Bot do fornecedor', question: 'Tem retrovisor do Palio 2008?' });
    expect(state.externalAsk).toHaveBeenCalledWith(consult, expect.any(AbortSignal));
    expect(prepared.map(item => item.instructions)).toEqual(['PUBLIC_RULES', expect.stringContaining('neutral factual question'), expect.stringContaining('output safety reviewer')]);
    await bot.close();
  });

  it('never posts a question the review blocks, and tells the model to ask a cleaner one', async () => {
    const seen: string[] = [];
    const bot = driver('{"allow":false}', seen);
    await expect(bot.run(turn())).resolves.toBe('Não consegui confirmar agora.');
    expect(seen).toContain('blocked');
    expect(state.externalAsk).not.toHaveBeenCalled();
    expect(state.externalStatus).toHaveBeenCalledWith(consult, 'blocked');
    await bot.close();
  });

  it('skips the review and the send when the server already found personal data', async () => {
    state.externalConsult.mockRejectedValue(new Error('BOT_EXTERNAL_PERSONAL_DATA'));
    const seen: string[] = [];
    const bot = driver('{"allow":true}', seen);
    await expect(bot.run(turn())).resolves.toBe('Não consegui confirmar agora.');
    expect(seen).toEqual(['blocked']);
    expect(prepared.some(item => item.instructions.includes('neutral factual question'))).toBe(false);
    expect(state.externalAsk).not.toHaveBeenCalled();
    await bot.close();
  });
});
