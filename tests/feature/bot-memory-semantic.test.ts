import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from '@beeblock/svelar/support';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { channelBindingRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelBindingRepository.js';
import { botMemoryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotMemoryRepository.js';
import { botMemoryService, botMemorySubjectKey } from '$lib/modules/agent-room/application/services/BotMemoryService.js';
import { BotMemorySemanticService, botMemorySemanticService, passageHash } from '$lib/modules/agent-room/application/services/BotMemorySemanticService.js';
import { BOT_MEMORY_EMBEDDING_MODEL, downloadEmbeddingModel, embeddingModelDir } from '$lib/modules/agent-room/infrastructure/embeddings/EmbeddingModel.js';
import { BotSafetyService, botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { botSafetySchema } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';

/** A stand-in for the model: each concept is one dimension, so meaning matches are exact and words alone do not count. */
const CONCEPTS: Record<string, string[]> = {
  birthday: ['aniversário', 'aniversario', 'anos', 'nascimento', 'birthday', 'cumpleaños'],
  delivery: ['atraso', 'entrega', 'demorou', 'chegou', 'late', 'prazo'],
  tires: ['pneu', 'pneus', 'aro', 'tires'],
  hours: ['horário', 'sábado', 'fecha', 'abrem'],
};
function fakeVector(text: string): Float32Array {
  const vector = new Float32Array(BOT_MEMORY_EMBEDDING_MODEL.dimensions);
  const lower = text.toLocaleLowerCase();
  Object.values(CONCEPTS).forEach((words, index) => { if (words.some(word => lower.includes(word))) vector[index] = 1; });
  vector[383] = 1.9; // a shared background, like the narrow similarity band of the real model
  let norm = 0; for (const value of vector) norm += value * value;
  return vector.map(value => value / Math.sqrt(norm));
}

describe('meaning-based bot memory search', () => {
  useSvelarTest({ refreshDatabase: true });
  const roots: string[] = [];
  const original = { embedder: botMemorySemanticService.embedder, ready: botMemorySemanticService.ready };
  let embedded: string[] = [];
  beforeEach(() => {
    vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
    embedded = [];
    (botMemorySemanticService as unknown as { queryCache: Map<string, unknown> }).queryCache.clear();
    botMemorySemanticService.ready = () => true;
    botMemorySemanticService.embedder = async texts => { embedded.push(...texts); return texts.map(fakeVector); };
  });
  afterEach(async () => {
    Object.assign(botMemorySemanticService, original);
    agentInboxService.reset(); vi.restoreAllMocks();
    for (const path of roots.splice(0)) await rm(path, { recursive: true, force: true });
  });

  async function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'orkestrai-memory-semantic-')); roots.push(root);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Garage', workingDir: root });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis',
      payload: { provider: 'claude', personalBot: true, agentTransport: 'structured', botSafety: botSafetySchema.parse({ publicInstructions: 'Garage customer service.' }) } as never });
    const owner = await botMemoryRepository.ensureSubject(workspace.id, bot.id, { kind: 'owner', subjectKey: botMemorySubjectKey({ kind: 'owner' }), channel: 'app', chatId: '', senderId: '', label: '', bindingId: null }, new Date().toISOString());
    const add = (title: string, content: string, subjectId = owner.id, kind: 'fact' | 'episode' = 'fact') =>
      botMemoryRepository.create(workspace.id, bot.id, subjectId, { kind, title, content, keywords: [], origin: 'conversation' });
    const search = (query: string) => botMemoryService.search(workspace.id, bot.id, { query, limit: 5 });
    return { workspace, bot, owner, add, search };
  }

  it('indexes memories in the background and finds one said with other words', async () => {
    const f = await fixture();
    const birthday = await f.add('Data especial do dono', 'O aniversário dele é em 3 de março.');
    await f.add('Loja', 'A loja fecha às 18h aos sábados.');
    // Not indexed yet: only words count, and these share none with the question.
    expect((await f.search('quando faço anos?')).map(hit => hit.id)).toEqual([]);
    expect(embedded.at(-1)).toBe('query: quando faço anos?');
    embedded = [];
    expect(await botMemorySemanticService.indexPending()).toBe(2);
    expect(embedded.every(text => text.startsWith('passage: '))).toBe(true);
    expect((await f.search('quando faço anos?'))[0]?.id).toBe(birthday.id);
    expect(embedded.every(text => text.startsWith('passage: '))).toBe(true); // reuses the query, without another inference
    expect(await botMemorySemanticService.indexPending()).toBe(0);
  });

  it('pages through older memories with bounded reads and eventually stops indexing', async () => {
    const f = await fixture();
    for (let index = 0; index < 130; index += 1) await f.add(`Date ${index}`, 'March 3.');
    const service = new BotMemorySemanticService(); service.ready = () => true;
    service.embedder = async texts => texts.map(fakeVector);
    const page = vi.spyOn(botMemoryRepository, 'activePage');
    const broad = vi.spyOn(botMemoryRepository, 'active');
    let total = 0;
    for (let sweep = 0; sweep < 8; sweep += 1) total += await service.indexIfNeeded(32);
    expect(total).toBe(130);
    expect(broad).not.toHaveBeenCalled();
    expect(page.mock.calls.every(args => args[2] === null || typeof args[2] === 'string')).toBe(true);
    page.mockClear();
    expect(await service.indexIfNeeded()).toBe(0);
    expect(page).not.toHaveBeenCalled();
  });

  it('puts a memory found by both words and meaning first, and keeps keyword-only matches', async () => {
    const f = await fixture();
    const both = await f.add('Reclamou da entrega', 'O pedido 48213 chegou com atraso de 5 dias.');
    const meaningOnly = await f.add('Prazo estourado', 'Demorou demais para chegar.');
    const wordsOnly = await f.add('Endereço de entrega', 'Rua B, 20.');
    await f.add('Pneus', 'Comprou 2 pneus aro 15.');
    await botMemorySemanticService.indexPending();
    const ids = (await f.search('a entrega atrasou')).map(hit => hit.id);
    expect(ids[0]).toBe(both.id);
    expect(ids).toEqual(expect.arrayContaining([meaningOnly.id, wordsOnly.id]));
  });

  it('ignores a vector made from older text until the memory is indexed again', async () => {
    const f = await fixture();
    const memory = await f.add('Lembrete', 'O aniversário dele é em março.');
    await botMemorySemanticService.indexPending();
    const edited = await botMemoryRepository.update(f.workspace.id, f.bot.id, memory.id, memory.revision, { content: 'Troca de pneus marcada.' });
    expect((await botMemoryRepository.vectors(f.workspace.id, f.bot.id, BOT_MEMORY_EMBEDDING_MODEL.id)).get(memory.id)?.hash).not.toBe(passageHash(edited!));
    expect(await f.search('quando faço anos?')).toEqual([]);
    expect(await botMemorySemanticService.indexPending()).toBe(1);
    expect((await f.search('meus pneus'))[0]?.id).toBe(memory.id);
  });

  it('falls back to keywords when the model fails or is off', async () => {
    const f = await fixture();
    await f.add('Aniversário do dono', 'Em 3 de março.');
    await botMemorySemanticService.indexPending();
    botMemorySemanticService.embedder = async () => { throw new Error('EMBEDDING_TIMEOUT'); };
    expect((await f.search('aniversário'))).toHaveLength(1);
    expect(await f.search('quando faço anos?')).toEqual([]);
    botMemorySemanticService.ready = () => false;
    expect(await botMemorySemanticService.embed(['x'], 'query')).toBeNull();
    expect(await botMemorySemanticService.indexPending()).toBe(0);
  });

  it('searches only the writing customer by meaning in a customer chat', async () => {
    const f = await fixture();
    const binding = await channelBindingRepository.create({ workspaceId: f.workspace.id, nodeId: f.bot.id, integrationId: uuidv7(), kind: 'telegram', externalChatId: 'shop', allowedSenders: [] });
    const say = (senderId: string, body: string) => channelRepository.save({ workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', body,
      meta: { bindingId: binding.id, bindingScope: botSafetyService.bindingScope(binding), senderId, sender: senderId, via: 'telegram', externalId: uuidv7() } });
    const subject = (senderId: string) => botMemoryRepository.ensureSubject(f.workspace.id, f.bot.id, { kind: 'contact', subjectKey: botMemorySubjectKey({ kind: 'contact', channel: 'telegram', chatId: 'shop', senderId }),
      channel: 'telegram', chatId: 'shop', senderId, label: senderId, bindingId: binding.id }, new Date().toISOString());
    const ana = await subject('ana'), bia = await subject('bia');
    for (let index = 0; index < 6; index++) await f.add(`Visita ${index}`, 'Passou na loja.', ana.id, 'episode');
    await f.add('Atraso no pedido', 'O pedido chegou 5 dias depois.', ana.id, 'episode');
    await f.add('Atraso da Bia', 'Entrega da Bia atrasou.', bia.id, 'episode');
    await botMemorySemanticService.indexPending();
    const service = new BotSafetyService();
    const turn = await service.begin(f.workspace.id, f.bot.id, binding.id, (await say('ana', 'Oi')).id);
    const result = await service.call(turn, 'memory_search', { query: 'demorou para chegar' }) as { results: Array<{ title: string }> };
    expect(result.results.map(item => item.title)).toEqual(['Atraso no pedido']);
  });

  it('downloads the model only when every file has the pinned size and hash', async () => {
    const data = mkdtempSync(join(tmpdir(), 'orkestrai-embedding-download-')); roots.push(data);
    vi.stubEnv('ORKESTRAI_DATA_DIR', data);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1_024))));
    await expect(downloadEmbeddingModel(() => undefined, new AbortController().signal)).rejects.toThrow('EMBEDDING_DOWNLOAD_INVALID');
    expect(readdirSync(embeddingModelDir())).toEqual([]);
    const service = new BotMemorySemanticService();
    expect(service.status()).toMatchObject({ state: 'off', sizeBytes: 135_390_915 });
    expect(service.enable().state).toBe('downloading');
    await vi.waitFor(() => expect(service.status()).toMatchObject({ state: 'failed', error: 'EMBEDDING_DOWNLOAD_INVALID' }));
    expect((await service.disable()).state).toBe('off');
    expect(existsSync(embeddingModelDir())).toBe(false);
    vi.unstubAllGlobals(); vi.unstubAllEnvs();
  });

  it('reports meaning search in the Memory overview', async () => {
    const f = await fixture();
    expect((await botMemoryService.overview(f.workspace.id, f.bot.id)).semantic).toMatchObject({ state: 'ready', sizeBytes: 135_390_915 });
  });

  it('retries background indexing after a transient model failure', async () => {
    const f = await fixture();
    await f.add('Data especial', 'O aniversário é em março.');
    const service = new BotMemorySemanticService();
    service.ready = () => true;
    service.embedder = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockImplementation(async (texts: string[]) => texts.map(fakeVector));
    expect(await service.indexIfNeeded()).toBe(0);
    expect(await service.indexIfNeeded()).toBe(1);
  });

  it('preserves an indexing signal raised while another batch is running', async () => {
    const f = await fixture();
    const memory = await f.add('Data especial', 'O aniversário é em março.');
    const service = new BotMemorySemanticService();
    service.ready = () => true;
    let first = true;
    service.embedder = async texts => {
      if (first) {
        first = false;
        await botMemoryRepository.update(f.workspace.id, f.bot.id, memory.id, memory.revision, { content: 'Aniversário em abril.' });
        service.markDirty();
      }
      return texts.map(fakeVector);
    };
    expect(await service.indexIfNeeded()).toBe(1);
    expect(await service.indexIfNeeded()).toBe(1);
  });
});
