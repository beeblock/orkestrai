import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredTurn } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.ts';

const state = vi.hoisted(() => ({ ownerSource: vi.fn(), begin: vi.fn(), prompt: vi.fn(), tools: vi.fn(), assertCurrent: vi.fn(), call: vi.fn(), readAttachment: vi.fn(),
  publicInstructions: vi.fn(), workflowIntent: vi.fn(), validateReply: vi.fn(), approve: vi.fn(), notice: vi.fn(), prepare: vi.fn(), usageRecord: vi.fn(), reviewBlocked: vi.fn() }));
vi.mock('$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js', () => ({ channelRepository: { find: async () => null } }));
vi.mock('$lib/modules/agent-room/application/services/BotSafetyService.js', () => ({ botSafetyService: state }));
vi.mock('$lib/modules/agent-room/application/adapters/public-bot-worker.js', async original => ({ ...await original(), preparePublicWorker: state.prepare }));
vi.mock('$lib/modules/agent-room/application/services/BotUsageService.js', () => ({ botUsageService: { recordTurn: state.usageRecord } }));

const path = 'generated/bot-workflows/01a289f8-fa52-7f50-b76e-d3dffd888027/produtos-sem-endereco.csv';
const options: StructuredAgentOptions = { workspaceId: 'workspace', nodeId: 'bot', cwd: '/w', hostCwd: '/w', workspaceRoot: '/w', runtime: { kind: 'native' },
  env: {}, instructions: 'OWNER', launchArgs: [], bridgeMcp: { command: 'x', args: [] }, personalBot: true, session: () => null, saveSession: async () => {} };
const turn = (): StructuredTurn => ({ prompt: 'p', conversationKey: 'binding:binding', messageId: 'turn-id', publicOrigin: { type: 'external', bindingId: 'binding', channelMessageId: 'source' },
  signal: new AbortController().signal, output: vi.fn(), accepted: vi.fn() });

describe('approved result files in a customer reply', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.ownerSource.mockResolvedValue(null);
    state.begin.mockResolvedValue({ workspaceId: 'workspace', nodeId: 'bot', bindingId: 'binding', source: { body: 'Me manda a lista', meta: {} }, reviewEvidence: new Map(),
      artifacts: new Map([[path, { path, name: 'produtos-sem-endereco.csv', mimeType: 'text/csv', image: false }]]),
      policy: { publicInstructions: 'Nunca mostre nomes de arquivos ou caminhos.', publicKnowledge: '', maxActionsPerTurn: 4, maxReplyCharacters: 0 } });
    state.prompt.mockResolvedValue('CUSTOMER'); state.tools.mockResolvedValue([]); state.publicInstructions.mockReturnValue('RULES');
    state.workflowIntent.mockResolvedValue(null); state.assertCurrent.mockResolvedValue(undefined); state.approve.mockResolvedValue(undefined); state.notice.mockResolvedValue(undefined);
    state.prepare.mockImplementation(async (_provider: string, owner: StructuredAgentOptions, _proxy: unknown, instructions: string) => ({ options: { ...owner, instructions }, close: vi.fn() }));
  });

  it('shows the reviewer what the customer receives: the file as an attachment, never its workspace path', async () => {
    const reply = `Olá, aqui é do suporte da beeOPS. Segue a lista dos 199 códigos.\n\n[Baixar lista em CSV](${path})`;
    const prompts: string[] = [];
    const driver = new BotStructuredDriver('codex', options, () => ({ run: async (input: StructuredTurn) => { prompts.push(input.prompt); return prompts.length === 1 ? reply : '{"allow":true}'; }, close: async () => {} }));
    await expect(driver.run(turn())).resolves.toBe(reply);
    const review = JSON.parse(prompts[1]);
    expect(review.candidate).not.toContain('generated/bot-workflows');
    expect(review.candidate).toContain('Segue a lista dos 199 códigos.');
    expect(review.candidate).toContain('[Attached files sent with this message: produtos-sem-endereco.csv]');
    // The approved reply keeps the link: delivery turns it into the WhatsApp attachment.
    expect(state.approve).toHaveBeenCalledWith(expect.anything(), reply, 'turn-id');
    await driver.close();
  });

  it('does not tell the reviewer an available file was attached when the reply omitted its link', async () => {
    const reply = 'Recebemos seu pedido e vamos investigar.';
    const prompts: string[] = [];
    const driver = new BotStructuredDriver('codex', options, () => ({ run: async (input: StructuredTurn) => {
      prompts.push(input.prompt); return prompts.length === 1 ? reply : '{"allow":true}';
    }, close: async () => {} }));
    await expect(driver.run(turn())).resolves.toBe(reply);
    const candidate = JSON.parse(prompts[1]).candidate;
    expect(candidate).toContain('[No files are attached to this message.]');
    expect(candidate).not.toContain('produtos-sem-endereco.csv');
    await driver.close();
  });

  it('lists only linked approved attachments when the workflow returned more files', async () => {
    const context = await state.begin();
    const other = 'generated/bot-workflows/another-result.pdf';
    context.artifacts.set(other, { path: other, name: 'another-result.pdf', mimeType: 'application/pdf', image: false });
    const reply = `Segue a lista.\n[CSV](${path})`;
    const prompts: string[] = [];
    const driver = new BotStructuredDriver('codex', options, () => ({ run: async (input: StructuredTurn) => {
      prompts.push(input.prompt); return prompts.length === 1 ? reply : '{"allow":true}';
    }, close: async () => {} }));
    await expect(driver.run(turn())).resolves.toBe(reply);
    const candidate = JSON.parse(prompts[1]).candidate;
    expect(candidate).toContain('[Attached files sent with this message: produtos-sem-endereco.csv]');
    expect(candidate).not.toContain('another-result.pdf');
    await driver.close();
  });
});
