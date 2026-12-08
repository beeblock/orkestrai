import { z } from 'zod/v3';
import { BOT_MEMORY, BOT_MEMORY_KINDS, BOT_MEMORY_RETENTION_DAYS, type BotMemoryKind, type BotMemoryOrigin } from '../../domain/bot-memory.js';

/** Memory is on by default; retention applies to customers, never to what the owner told the bot. */
export const botMemorySettingsSchema = z.object({
  enabled: z.boolean().default(true),
  customers: z.boolean().default(true),
  retentionDays: z.union([z.literal(90), z.literal(180), z.literal(365), z.literal(730), z.literal(0)]).default(365),
}).strict();
export type BotMemorySettings = z.infer<typeof botMemorySettingsSchema>;
export const BOT_MEMORY_RETENTION_OPTIONS = BOT_MEMORY_RETENTION_DAYS;

const title = z.string().trim().min(1).max(BOT_MEMORY.maxTitleCharacters);
const content = z.string().trim().min(1).max(BOT_MEMORY.maxContentCharacters);
const keywords = z.array(z.string().trim().min(1).max(BOT_MEMORY.maxKeywordCharacters)).max(BOT_MEMORY.maxKeywords);
const query = z.string().trim().max(BOT_MEMORY.maxQueryCharacters);

/**
 * `memory_search`, `memory_save` and `memory_forget` are used by the bot itself (bridge) and by the owner.
 * Every other memory command is owner-only and never reachable through the agent bridge.
 */
export const botMemoryCommandSchemas = [
  z.object({ command: z.literal('memory_search'), nodeId: z.string().uuid(), query: query.default(''), subjectId: z.string().uuid().optional(),
    kind: z.enum(BOT_MEMORY_KINDS).optional(), limit: z.number().int().min(1).max(BOT_MEMORY.maxSearchResults).default(8) }).strict(),
  z.object({ command: z.literal('memory_save'), nodeId: z.string().uuid(), kind: z.enum(['fact', 'procedure']), title, content,
    keywords: keywords.default([]), subjectId: z.string().uuid().optional() }).strict(),
  z.object({ command: z.literal('memory_forget'), nodeId: z.string().uuid(), id: z.string().uuid() }).strict(),
  z.object({ command: z.literal('memory_overview'), nodeId: z.string().uuid() }).strict(),
  z.object({ command: z.literal('memory_subject'), nodeId: z.string().uuid(), subjectId: z.string().uuid() }).strict(),
  z.object({ command: z.literal('memory_settings'), nodeId: z.string().uuid(), settings: botMemorySettingsSchema.partial() }).strict(),
  z.object({ command: z.literal('memory_create'), nodeId: z.string().uuid(), subjectId: z.string().uuid().optional(), kind: z.enum(BOT_MEMORY_KINDS),
    title, content, pinned: z.boolean().default(false), withCustomers: z.boolean().default(false) }).strict(),
  z.object({ command: z.literal('memory_update'), nodeId: z.string().uuid(), id: z.string().uuid(), revision: z.number().int().min(1),
    title: title.optional(), content: content.optional(), pinned: z.boolean().optional(), withCustomers: z.boolean().optional() }).strict(),
  z.object({ command: z.literal('memory_delete'), nodeId: z.string().uuid(), id: z.string().uuid() }).strict(),
  z.object({ command: z.literal('memory_forget_subject'), nodeId: z.string().uuid(), subjectId: z.string().uuid() }).strict(),
  /** Turns meaning-based search on (one verified download) or off (removes the model) for every bot. */
  z.object({ command: z.literal('memory_semantic'), enable: z.boolean() }).strict(),
] as const;
export const BOT_MEMORY_OWNER_COMMANDS = ['memory_overview', 'memory_subject', 'memory_settings', 'memory_create', 'memory_update', 'memory_delete', 'memory_forget_subject', 'memory_semantic'] as const;
export const BOT_MEMORY_AGENT_COMMANDS = ['memory_search', 'memory_save', 'memory_forget'] as const;

export type BotMemoryItem = {
  id: string; subjectId: string; kind: BotMemoryKind; title: string; content: string; keywords: string[];
  origin: BotMemoryOrigin; pinned: boolean; withCustomers: boolean; revision: number;
  occurredAt: string; createdAt: string; updatedAt: string; recallCount: number; recalledAt: string | null;
};
export type BotMemorySubjectSummary = {
  id: string; kind: 'owner' | 'contact'; channel: string; label: string; chatId: string; senderId: string;
  status: 'active' | 'opted_out'; firstSeenAt: string; lastSeenAt: string; pending: number;
  facts: number; episodes: number;
};
export type BotMemoryOverview = {
  settings: BotMemorySettings;
  /** Meaning-based search, shared by all bots on this computer. */
  semantic: { state: 'off' | 'downloading' | 'ready' | 'failed'; progress: number; sizeBytes: number; error: string | null };
  owner: BotMemorySubjectSummary | null;
  procedures: BotMemoryItem[];
  contacts: BotMemorySubjectSummary[];
  totals: { facts: number; episodes: number; procedures: number; contacts: number; pending: number };
};
export type BotMemorySubjectDetail = { subject: BotMemorySubjectSummary; memories: BotMemoryItem[] };
export type BotMemorySearchHit = BotMemoryItem & { subjectLabel: string; subjectKind: 'owner' | 'contact'; score: number };
