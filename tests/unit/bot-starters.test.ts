import { describe, expect, it } from 'vitest';
import { BOT_STARTERS, botStarters } from '$lib/components/agent-room/bots/bot-starters.js';
import { botPresetIds } from '$lib/modules/agent-room/domain/bot-preset-types.js';

describe('first-task suggestions for a new bot chat', () => {
  it('offers three non-empty suggestions for every preset and a generic set, in every language', () => {
    for (const [locale, catalog] of Object.entries(BOT_STARTERS)) {
      expect(Object.keys(catalog).sort(), locale).toEqual([...botPresetIds, 'generic'].sort());
      for (const [key, items] of Object.entries(catalog)) {
        expect(items, `${locale}:${key}`).toHaveLength(3);
        for (const item of items) expect(item.trim().length, `${locale}:${key}`).toBeGreaterThan(8);
        expect(new Set(items).size, `${locale}:${key}`).toBe(3);
      }
    }
  });
  it('uses the preset when known, the generic set otherwise, and English for unknown locales', () => {
    expect(botStarters('support', 'pt-BR')[0]).toContain('cliente');
    expect(botStarters(null, 'es')).toEqual([...BOT_STARTERS.es.generic]);
    expect(botStarters('sales', 'fr')).toEqual([...BOT_STARTERS.en.sales]);
    const copy = botStarters('assistant', 'en'); copy.pop();
    expect(BOT_STARTERS.en.assistant).toHaveLength(3);
  });
});
