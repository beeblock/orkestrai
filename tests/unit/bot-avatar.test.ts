import { describe, expect, it } from 'vitest';
import { BOT_AVATAR_COLORS, BOT_AVATAR_FACES, BOT_AVATAR_SHAPES, PRESET_AVATARS, botAvatarOf, botAvatarSchema, defaultBotAvatar, randomBotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';
import { listBotPresets } from '$lib/modules/agent-room/domain/bot-presets.js';

describe('bot avatars', () => {
  it('accepts mascots and pictures stored as workspace attachments only', () => {
    expect(botAvatarSchema.safeParse({ kind: 'mascot', shape: 'hexagon', color: 'teal', face: 'wink' }).success).toBe(true);
    expect(botAvatarSchema.safeParse({ kind: 'image', shape: 'circle', path: '.orkestrai/attachments/0193-face.png' }).success).toBe(true);
    for (const path of ['.orkestrai/attachments/../secrets.png', '.orkestrai/attachments/a/b.png', 'src/face.png', '/etc/face.png',
      '.orkestrai/attachments/face.svg', '.orkestrai/attachments/face.png?x=1/..', 'https://example.com/face.png']) {
      expect(botAvatarSchema.safeParse({ kind: 'image', shape: 'circle', path }).success, path).toBe(false);
    }
    expect(botAvatarSchema.safeParse({ kind: 'mascot', shape: 'star', color: 'teal', face: 'wink' }).success).toBe(false);
    expect(botAvatarSchema.safeParse({ kind: 'mascot', shape: 'circle', color: '#ff0000', face: 'wink' }).success).toBe(false);
    expect(botAvatarSchema.safeParse({ kind: 'mascot', shape: 'circle', color: 'teal', face: 'wink', extra: true }).success).toBe(false);
  });

  it('gives every preset a face and every bot a stable default', () => {
    for (const preset of listBotPresets('en')) expect(botAvatarSchema.parse(PRESET_AVATARS[preset.id])).toEqual(PRESET_AVATARS[preset.id]);
    expect(defaultBotAvatar('0193b2c4-node')).toEqual(defaultBotAvatar('0193b2c4-node'));
    const variety = new Set(Array.from({ length: 40 }, (_, index) => JSON.stringify(defaultBotAvatar(`node-${index}`))));
    expect(variety.size).toBeGreaterThan(20);
  });

  it('prefers the saved face, then the preset face, then the default', () => {
    const saved = { kind: 'mascot', shape: 'blob', color: 'pink', face: 'happy' } as const;
    expect(botAvatarOf('node', { botAvatar: saved, botPresetId: 'support' })).toEqual(saved);
    expect(botAvatarOf('node', { botPresetId: 'support' })).toEqual(PRESET_AVATARS.support);
    expect(botAvatarOf('node', {})).toEqual(defaultBotAvatar('node'));
  });

  it('shuffles within the catalog', () => {
    expect(randomBotAvatar(() => 0)).toEqual({ kind: 'mascot', shape: BOT_AVATAR_SHAPES[0], color: BOT_AVATAR_COLORS[0], face: BOT_AVATAR_FACES[0] });
    expect(randomBotAvatar(() => 0.9999)).toEqual({ kind: 'mascot', shape: BOT_AVATAR_SHAPES.at(-1), color: BOT_AVATAR_COLORS.at(-1), face: BOT_AVATAR_FACES.at(-1) });
  });
});
