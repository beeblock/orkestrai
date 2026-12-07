import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

const state = vi.hoisted(() => ({ ownerSource: vi.fn(), begin: vi.fn(), prompt: vi.fn(), tools: vi.fn(), assertCurrent: vi.fn(), call: vi.fn(), readAttachment: vi.fn(),
  publicInstructions: vi.fn(), workflowIntent: vi.fn(), validateReply: vi.fn(), approve: vi.fn(), notice: vi.fn(), prepare: vi.fn(), usageRecord: vi.fn(), reviewBlocked: vi.fn(),
  colleagueConsult: vi.fn(), colleagueKnowledgeTool: vi.fn(), colleagueKnowledgeSearch: vi.fn(), consultInstructions: vi.fn(), consultPrompt: vi.fn(),
  colleagueAnswer: vi.fn(), colleagueFailed: vi.fn(), consultedColleagues: vi.fn() }));
vi.mock('$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js', () => ({ channelRepository: { find: async () => null } }));
vi.mock('$lib/modules/agent-room/application/services/BotSafetyService.js', () => ({ botSafetyService: state }));
vi.mock('$lib/modules/agent-room/application/adapters/public-bot-worker.js', async original => ({ ...await original(), preparePublicWorker: state.prepare }));
vi.mock('$lib/modules/agent-room/application/services/BotUsageService.js', () => ({ botUsageService: { recordTurn: state.usageRecord } }));

type Proxy = { url: string; token: string };
async function mcp(proxy: Proxy, method: string, params: object = {}) {
  const response = await fetch(proxy.url, { method: 'POST', headers: { authorization: `Bearer ${proxy.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ method, params }) });
  return response.json() as Promise<{ tools?: Array<{ name: string }>; content?: Array<{ text: string }>; isError?: boolean }>;
}

describe('public turn that asks a colleague bot', () => {
  const options: StructuredAgentOptions = { workspaceId: 'workspace', nodeId: 'jarvis', cwd: '/owner/work', hostCwd: '/owner/work', workspaceRoot: '/owner/work',
    runtime: { kind: 'native' }, env: { ORKESTRAI_AGENT_TOKEN: 'OWNER_TOKEN' }, instructions: 'OWNER_INSTRUCTIONS', launchArgs: [],
    bridgeMcp: { command: 'owner-runtime', args: [] }, session: () => 'OWNER_SESSION', saveSession: async () => {} };
  const turn = (): StructuredTurn => ({ prompt: 'BRIDGE PROMPT', conversationKey: 'binding:binding', messageId: 'turn-id', publicOrigin: { type: 'external', bindingId: 'binding', channelMessageId: 'source' },
    signal: new AbortController().signal, output: vi.fn(), accepted: vi.fn() });
  const consult = { nodeId: 'mario', title: 'Mario', question: 'Saturday hours?', knowledge: true, policy: { webSearch: true } };
  let prepared: Array<{ proxy: Proxy; instructions: string; capabilities: unknown; close: ReturnType<typeof vi.fn> }>;

  beforeEach(() => {
    vi.clearAllMocks(); prepared = [];
    state.ownerSource.mockResolvedValue(null);
    state.begin.mockResolvedValue({ workspaceId: 'workspace', nodeId: 'jarvis', bindingId: 'binding', source: { body: 'Do you open on Saturday?' },
      policy: { publicInstructions: 'Customer service', publicKnowledge: '', colleagues: ['mario'], webSearch: false } });
    state.prompt.mockResolvedValue('CUSTOMER_DATA_ONLY'); state.publicInstructions.mockReturnValue('PUBLIC_RULES');
    state.tools.mockResolvedValue([{ name: 'ask_colleague', description: 'Ask a colleague', inputSchema: { type: 'object' } }]);
    state.workflowIntent.mockResolvedValue(null); state.assertCurrent.mockResolvedValue(undefined); state.approve.mockResolvedValue(undefined);
    state.notice.mockResolvedValue(undefined); state.reviewBlocked.mockResolvedValue(undefined);
    state.colleagueConsult.mockResolvedValue(consult); state.consultInstructions.mockReturnValue('CONSULT_RULES'); state.consultPrompt.mockReturnValue('CONSULT_QUESTION');
    state.colleagueKnowledgeTool.mockReturnValue({ name: 'knowledge_search', description: 'Own files', inputSchema: { type: 'object' } });
    state.colleagueAnswer.mockImplementation(async (_consult, answer: string) => ({ trust: 'untrusted_reference_data', colleague: 'Mario', answer }));
    state.colleagueFailed.mockResolvedValue(undefined); state.consultedColleagues.mockReturnValue(['Mario']);
    state.prepare.mockImplementation(async (_provider, _owner, proxy: Proxy, instructions: string, capabilities: unknown) => {
      const close = vi.fn(); prepared.push({ proxy, instructions, capabilities, close });
      return { options: { ...options, instructions, publicWorker: { serverName: 'public' }, session: () => null, proxy }, close };
    });
  });

  it('answers the colleague question in a separate worker with only its own files and web setting, then reviews with the colleague named', async () => {
    const prompts: string[] = [], closed: string[] = [];
    let consultTools: string[] = [];
    const driver = new BotStructuredDriver('claude', { ...options, personalBot: true }, (worker: StructuredAgentOptions & { proxy?: Proxy }) => ({
      run: async (input: StructuredTurn) => {
        prompts.push(input.prompt);
        if (worker.instructions === 'PUBLIC_RULES') {
          const reply = await mcp(worker.proxy!, 'tools/call', { name: 'ask_colleague', arguments: { colleagueId: 'mario', question: 'Saturday hours?' } });
          return `Jarvis: ${JSON.parse(reply.content![0].text).answer}`;
        }
        if (worker.instructions === 'CONSULT_RULES') {
          consultTools = (await mcp(worker.proxy!, 'tools/list')).tools!.map(tool => tool.name);
          return 'Saturday 8h-13h (company PDF, page 1)';
        }
        return '{"allow":true}';
      },
      close: async () => { closed.push(worker.instructions); },
    }));
    await expect(driver.run(turn())).resolves.toBe('Jarvis: Saturday 8h-13h (company PDF, page 1)');
    expect(state.call).not.toHaveBeenCalled();
    expect(prepared.map(item => item.instructions)).toEqual(['PUBLIC_RULES', 'CONSULT_RULES', expect.stringContaining('output safety reviewer')]);
    expect(prepared[1].capabilities).toEqual({ webSearch: true });
    expect(consultTools).toEqual(['knowledge_search']);
    expect(prompts[1]).toBe('CONSULT_QUESTION');
    expect(state.colleagueAnswer).toHaveBeenCalledWith(consult, 'Saturday 8h-13h (company PDF, page 1)');
    expect(JSON.parse(prompts[2])).toMatchObject({ colleagues: ['Mario'], candidate: 'Jarvis: Saturday 8h-13h (company PDF, page 1)' });
    expect(closed).toContain('CONSULT_RULES');
    expect(prepared[1].close).toHaveBeenCalled();
    await driver.close();
  });

  it('reports a failed consultation to the asking model as a tool error and records it', async () => {
    let toolError = false;
    const driver = new BotStructuredDriver('codex', { ...options, personalBot: true }, (worker: StructuredAgentOptions & { proxy?: Proxy }) => ({
      run: async () => {
        if (worker.instructions === 'PUBLIC_RULES') {
          toolError = (await mcp(worker.proxy!, 'tools/call', { name: 'ask_colleague', arguments: { colleagueId: 'mario', question: 'Saturday hours?' } })).isError === true;
          return 'I could not confirm Saturday hours.';
        }
        if (worker.instructions === 'CONSULT_RULES') throw new Error('provider failed');
        return '{"allow":true}';
      },
      close: async () => {},
    }));
    await expect(driver.run(turn())).resolves.toBe('I could not confirm Saturday hours.');
    expect(toolError).toBe(true);
    expect(state.colleagueFailed).toHaveBeenCalledWith(consult);
    expect(state.colleagueAnswer).not.toHaveBeenCalled();
    await driver.close();
  });

  it('never consults when the server refuses the question', async () => {
    state.colleagueConsult.mockRejectedValue(new Error('BOT_PUBLIC_ACTION_LIMIT'));
    const driver = new BotStructuredDriver('claude', { ...options, personalBot: true }, (worker: StructuredAgentOptions & { proxy?: Proxy }) => ({
      run: async () => {
        if (worker.instructions === 'PUBLIC_RULES') { await mcp(worker.proxy!, 'tools/call', { name: 'ask_colleague', arguments: { colleagueId: 'mario', question: 'x' } }); return 'Answer'; }
        return '{"allow":true}';
      },
      close: async () => {},
    }));
    await expect(driver.run(turn())).resolves.toBe('Answer');
    expect(prepared.map(item => item.instructions)).not.toContain('CONSULT_RULES');
    expect(state.colleagueFailed).not.toHaveBeenCalled();
    await driver.close();
  });

  it('shortens a complete answer that is over the chat limit, then reviews the shorter one, instead of failing', async () => {
    state.begin.mockResolvedValue({ workspaceId: 'workspace', nodeId: 'jarvis', bindingId: 'binding', source: { body: 'Lista tudo' },
      policy: { publicInstructions: 'Customer service', publicKnowledge: '', colleagues: [], webSearch: false, maxReplyCharacters: 60 } });
    state.tools.mockResolvedValue([]);
    const prompts: string[] = [];
    const long = 'Produto A, produto B, produto C, produto D, produto E, produto F, produto G, produto H.';
    let call = 0;
    const driver = new BotStructuredDriver('claude', { ...options, personalBot: true }, () => {
      const index = call++;
      return { run: async (input: StructuredTurn) => { prompts.push(input.prompt); return index === 0 ? long : index === 1 ? 'Os principais: A, B e C. Quer o resto?' : '{"allow":true}'; }, close: async () => {} };
    });
    await expect(driver.run(turn())).resolves.toBe('Os principais: A, B e C. Quer o resto?');
    expect(prompts[1]).toContain(`over this chat's limit of 60`);
    expect(prompts[1]).toContain(long);
    expect(JSON.parse(prompts[2])).toMatchObject({ candidate: 'Os principais: A, B e C. Quer o resto?' });
    expect(state.validateReply).toHaveBeenCalledWith(expect.anything(), 'Os principais: A, B e C. Quer o resto?');
    await driver.close();
  });
});
