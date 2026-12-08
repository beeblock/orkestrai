import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { botMemoryRepository } from '$lib/modules/agent-room/infrastructure/repositories/BotMemoryRepository.js';
import { botMemoryService, botMemorySubjectKey } from '$lib/modules/agent-room/application/services/BotMemoryService.js';
import { botMemorySemanticService } from '$lib/modules/agent-room/application/services/BotMemorySemanticService.js';
import { BOT_MEMORY_EMBEDDING_MODEL, embeddingModelDir } from '$lib/modules/agent-room/infrastructure/embeddings/EmbeddingModel.js';

// The real model is a 135 MB download: this runs where ORKESTRAI_TEST_EMBEDDING_DIR holds model.onnx and tokenizer.json.
const source = process.env.ORKESTRAI_TEST_EMBEDDING_DIR ?? '';
const available = Boolean(source) && existsSync(join(source, 'model.onnx')) && existsSync(join(source, 'tokenizer.json'));

describe.skipIf(!available)('meaning-based memory search with the real multilingual model', () => {
  useSvelarTest({ refreshDatabase: true });
  let data = '';
  beforeEach(() => {
    vi.spyOn(workspaceService, 'get').mockImplementation(async id => (await workspaceRepository.getWorkspace(id))!);
    data = mkdtempSync(join(tmpdir(), 'orkestrai-embedding-live-'));
    vi.stubEnv('ORKESTRAI_DATA_DIR', data);
    const dir = embeddingModelDir();
    mkdirSync(dir, { recursive: true });
    for (const file of BOT_MEMORY_EMBEDDING_MODEL.files) symlinkSync(join(source, file.name), join(dir, file.name));
    writeFileSync(join(dir, '.complete'), BOT_MEMORY_EMBEDDING_MODEL.id);
  });
  afterEach(async () => { await botMemorySemanticService.disable(); vi.unstubAllEnvs(); vi.restoreAllMocks(); await rm(data, { recursive: true, force: true }); });

  it('finds memories by meaning across words and languages, and nothing for unrelated questions', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'Live', workingDir: data });
    const bot = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Jarvis', payload: { provider: 'claude', personalBot: true, agentTransport: 'structured' } as never });
    const owner = await botMemoryRepository.ensureSubject(workspace.id, bot.id, { kind: 'owner', subjectKey: botMemorySubjectKey({ kind: 'owner' }), channel: 'app', chatId: '', senderId: '', label: '', bindingId: null }, new Date().toISOString());
    const add = (title: string, content: string) => botMemoryRepository.create(workspace.id, bot.id, owner.id, { kind: 'fact', title, content, keywords: [], origin: 'conversation' });
    const birthday = await add('Aniversário do dono', 'O aniversário do dono é em 3 de março.');
    const late = await add('Reclamou do atraso na entrega', 'O pedido 48213 chegou 5 dias depois do prazo.');
    const hours = await add('Horário da loja', 'A loja fecha às 18h aos sábados.');
    await add('Respostas curtas', 'O dono prefere respostas de no máximo 2 frases.');
    await add('Prefere WhatsApp', 'Ana pediu para receber avisos só pelo WhatsApp.');
    expect(await botMemorySemanticService.indexPending()).toBe(5);
    const top = async (query: string) => (await botMemoryService.search(workspace.id, bot.id, { query, limit: 3 }))[0]?.id;
    expect(await top('quando faço anos?')).toBe(birthday.id);
    expect(await top('when is my birthday?')).toBe(birthday.id);
    expect(await top('my order arrived late')).toBe(late.id);
    expect(await top('o pedido demorou para chegar')).toBe(late.id);
    expect(await top('até que horas vocês abrem no sábado?')).toBe(hours.id);
    const items = await botMemoryRepository.active(workspace.id, bot.id);
    expect(await botMemorySemanticService.similar(workspace.id, bot.id, items, 'receita de bolo de chocolate')).toEqual([]);
  }, 120_000);
});
