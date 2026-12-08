import { describe, expect, it } from 'vitest';
import { BOT_MEMORY, botMemoryTextAllowed, parseBotMemoryConsolidation, rankBotMemories, withinBudget, type BotMemorySearchDocument } from '$lib/modules/agent-room/domain/bot-memory.js';
import { botMemorySubjectKey } from '$lib/modules/agent-room/application/services/BotMemoryService.js';
import { usageTurnKind } from '$lib/modules/agent-room/application/services/BotUsageService.js';
import { botMemorySettingsSchema } from '$lib/modules/agent-room/contracts/schemas/bot-memory.schema.js';

const doc = (id: string, title: string, content: string, keywords: string[] = [], extra: Partial<BotMemorySearchDocument> = {}): BotMemorySearchDocument =>
  ({ id, kind: 'fact', title, content, keywords, occurredAt: '2026-10-01T12:00:00.000Z', pinned: false, ...extra });

describe('bot memory rules', () => {
  it('never keeps passwords, tokens or payment card numbers, but keeps order numbers and phones', () => {
    expect(botMemoryTextAllowed('Senha: abc12345 do portal')).toBe(false);
    expect(botMemoryTextAllowed('Cartão 4111 1111 1111 1111 com final 1111')).toBe(false);
    expect(botMemoryTextAllowed('token sk-ant-api03-abcdefghijklmnopqrstuvwxyz')).toBe(false);
    expect(botMemoryTextAllowed('Pedido 4111111111111112 entregue')).toBe(true);
    expect(botMemoryTextAllowed('Pedido #48213 de 2 pneus, telefone +55 21 99999-1234')).toBe(true);
    expect(botMemoryTextAllowed('Cartão 4222222222222')).toBe(false);
    expect(botMemoryTextAllowed('Cartão 30569309025904')).toBe(false);
  });

  it('applies only well-formed model output and bounds every field', () => {
    expect(parseBotMemoryConsolidation('Não há nada para lembrar.')).toBeNull();
    expect(parseBotMemoryConsolidation('{"facts": "x"}')).toBeNull();
    const parsed = parseBotMemoryConsolidation('```json\n{"facts":[{"op":"add","title":"' + 'T'.repeat(400) + '","content":"Comprou 2 pneus","keywords":["Pneu","pneu","  Entrega  "]}],"episode":null}\n```');
    expect(parsed?.facts[0].title).toHaveLength(BOT_MEMORY.maxTitleCharacters);
    expect(parsed?.facts[0].keywords).toEqual(['pneu', 'entrega']);
    expect(parsed?.procedures).toEqual([]);
    expect(parsed?.episode).toBeNull();
  });

  it('finds a memory written with other words through its saved synonyms, accents and word stems', () => {
    const memories = [
      doc('late', 'Pedido atrasado em novembro', 'Reclamou que o pedido 48213 chegou 5 dias depois.', ['atraso', 'entrega', 'demora', 'reclamação']),
      doc('tires', 'Comprou pneus', 'Comprou 2 pneus aro 15 em outubro.', ['pneu', 'compra']),
      doc('name', 'Prefere ser chamado de Beto', 'Roberto prefere Beto.', ['nome', 'apelido']),
    ];
    expect(rankBotMemories(memories, 'a entrega demorou de novo')[0].document.id).toBe('late');
    expect(rankBotMemories(memories, 'reclamacao')[0].document.id).toBe('late');
    expect(rankBotMemories(memories, 'os pneus que comprei')[0].document.id).toBe('tires');
    expect(rankBotMemories(memories, 'entregue')[0].document.id).toBe('late');
    expect(rankBotMemories(memories, '')).toEqual([]);
    expect(rankBotMemories(memories, 'xyzzy')).toEqual([]);
  });

  it('prefers recent conversations and pinned memories when the match is equal', () => {
    const old = doc('old', 'Troca de óleo', 'Fez troca de óleo.', [], { kind: 'episode', occurredAt: '2025-01-01T00:00:00.000Z' });
    const recent = doc('recent', 'Troca de óleo', 'Fez troca de óleo.', [], { kind: 'episode', occurredAt: '2026-12-01T00:00:00.000Z' });
    expect(rankBotMemories([old, recent], 'troca de óleo', { now: Date.parse('2026-12-08T00:00:00.000Z') })[0].document.id).toBe('recent');
    const pinned = doc('pinned', 'Troca de óleo', 'Fez troca de óleo.', [], { pinned: true });
    expect(rankBotMemories([doc('plain', 'Troca de óleo', 'Fez troca de óleo.'), pinned], 'óleo')[0].document.id).toBe('pinned');
  });

  it('fits items into a character budget in order', () => {
    expect(withinBudget(['aaaa', 'bbbbbbbbbb', 'cc'], 7, item => item.length)).toEqual(['aaaa', 'cc']);
  });

  it('separates the owner and each person in each chat', () => {
    const owner = botMemorySubjectKey({ kind: 'owner' });
    expect(owner).toBe(botMemorySubjectKey({ kind: 'owner' }));
    const ana = botMemorySubjectKey({ kind: 'contact', channel: 'whatsapp', chatId: 'group-1', senderId: 'ana' });
    expect(new Set([owner, ana, botMemorySubjectKey({ kind: 'contact', channel: 'whatsapp', chatId: 'group-2', senderId: 'ana' }),
      botMemorySubjectKey({ kind: 'contact', channel: 'whatsapp', chatId: 'group-1', senderId: 'bia' })]).size).toBe(4);
  });

  it('is on by default, keeps customers for a year and meters its upkeep apart from conversations', () => {
    expect(botMemorySettingsSchema.parse({})).toEqual({ enabled: true, customers: true, retentionDays: 365 });
    expect(botMemorySettingsSchema.safeParse({ retentionDays: 12 }).success).toBe(false);
    expect(usageTurnKind('memory', 'owner')).toBe('other');
    expect(usageTurnKind('owner', 'owner')).toBe('owner');
  });
});
