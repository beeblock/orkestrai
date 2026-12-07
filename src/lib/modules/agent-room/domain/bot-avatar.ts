import { z } from 'zod/v3';
import type { BotPresetId } from './bot-preset-types.js';

/**
 * A bot's face: an animated mascot (shape + color + face) or a picture cropped to the shape.
 * Purely visual; it never changes what a bot may do.
 */
export const BOT_AVATAR_SHAPES = ['circle', 'squircle', 'diamond', 'hexagon', 'blob', 'shield'] as const;
export const BOT_AVATAR_FACES = ['dots', 'ovals', 'happy', 'sleepy', 'wink', 'visor'] as const;
/** Named swatches resolve to theme-tuned colors in the UI, so a bot stays legible in light and dark. */
export const BOT_AVATAR_COLORS = ['violet', 'blue', 'teal', 'green', 'lime', 'amber', 'orange', 'coral', 'pink', 'slate'] as const;

export type BotAvatarShape = (typeof BOT_AVATAR_SHAPES)[number];
export type BotAvatarFace = (typeof BOT_AVATAR_FACES)[number];
export type BotAvatarColor = (typeof BOT_AVATAR_COLORS)[number];

export const botAvatarSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('mascot'), shape: z.enum(BOT_AVATAR_SHAPES), color: z.enum(BOT_AVATAR_COLORS), face: z.enum(BOT_AVATAR_FACES) }).strict(),
  z.object({
    kind: z.literal('image'),
    shape: z.enum(BOT_AVATAR_SHAPES),
    /** Workspace-relative picture uploaded through the attachments API. */
    path: z.string().trim().min(1).max(512).regex(/^\.orkestrai\/attachments\/[^/\\]+\.(?:png|jpe?g|webp|gif)$/i).refine(path => !path.includes('..')),
  }).strict(),
]);
export type BotAvatar = z.infer<typeof botAvatarSchema>;

/** Deterministic mascot for a bot without a saved avatar, so every bot has a face from day one. */
export function defaultBotAvatar(seed: string): BotAvatar {
  let hash = 2166136261;
  for (const char of seed) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619) >>> 0; }
  return { kind: 'mascot', shape: BOT_AVATAR_SHAPES[hash % BOT_AVATAR_SHAPES.length], color: BOT_AVATAR_COLORS[(hash >>> 8) % BOT_AVATAR_COLORS.length],
    face: BOT_AVATAR_FACES[(hash >>> 16) % BOT_AVATAR_FACES.length] };
}

/** A random mascot for "Shuffle"; `random` is injectable for tests. */
export function randomBotAvatar(random: () => number = Math.random): BotAvatar {
  const pick = <T,>(items: readonly T[]) => items[Math.min(items.length - 1, Math.floor(random() * items.length))];
  return { kind: 'mascot', shape: pick(BOT_AVATAR_SHAPES), color: pick(BOT_AVATAR_COLORS), face: pick(BOT_AVATAR_FACES) };
}

/** The face each built-in preset starts with; the owner can change it before or after creating the bot. */
export const PRESET_AVATARS: Readonly<Record<BotPresetId, BotAvatar>> = Object.freeze({
  assistant: { kind: 'mascot', shape: 'circle', color: 'violet', face: 'ovals' },
  support: { kind: 'mascot', shape: 'squircle', color: 'blue', face: 'happy' },
  sales: { kind: 'mascot', shape: 'diamond', color: 'orange', face: 'wink' },
  calendar: { kind: 'mascot', shape: 'squircle', color: 'teal', face: 'dots' },
  research: { kind: 'mascot', shape: 'hexagon', color: 'slate', face: 'ovals' },
  reports: { kind: 'mascot', shape: 'hexagon', color: 'green', face: 'visor' },
  developer: { kind: 'mascot', shape: 'shield', color: 'blue', face: 'visor' },
  devops: { kind: 'mascot', shape: 'shield', color: 'slate', face: 'dots' },
  writer: { kind: 'mascot', shape: 'blob', color: 'pink', face: 'happy' },
  social: { kind: 'mascot', shape: 'blob', color: 'coral', face: 'wink' },
  teacher: { kind: 'mascot', shape: 'circle', color: 'amber', face: 'happy' },
  coach: { kind: 'mascot', shape: 'circle', color: 'lime', face: 'ovals' },
  finance: { kind: 'mascot', shape: 'diamond', color: 'green', face: 'dots' },
  travel: { kind: 'mascot', shape: 'blob', color: 'teal', face: 'happy' },
  community: { kind: 'mascot', shape: 'squircle', color: 'amber', face: 'wink' },
  creative: { kind: 'mascot', shape: 'diamond', color: 'pink', face: 'ovals' },
});

/** The face shown for a bot node: its saved avatar, its preset's, or a stable default from its ID. */
export function botAvatarOf(nodeId: string, payload: { botAvatar?: BotAvatar | null; botPresetId?: BotPresetId | null }): BotAvatar {
  return payload.botAvatar ?? (payload.botPresetId ? PRESET_AVATARS[payload.botPresetId] : undefined) ?? defaultBotAvatar(nodeId);
}
