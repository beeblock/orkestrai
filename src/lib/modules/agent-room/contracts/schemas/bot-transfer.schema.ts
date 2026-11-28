import { z } from 'zod/v3';
import { botWorkflowFields, botWorkflowStepFields, refineBotWorkflow, refineUniqueBotWorkflows } from './bot-workflow.schema.js';
import { botPresetIds } from '../../domain/bot-preset-types.js';

/**
 * Portable bot file ("bot sheet"). It carries only owner-authored behaviour:
 * no channels, accounts, phone numbers, trusted senders, approved actions,
 * account profiles, sessions, history, files or secrets. Workflow stages name
 * Canvas agents by title because node ids never exist in another workspace.
 */
export const BOT_TRANSFER_FORMAT = 'orkestrai-bot';
export const BOT_TRANSFER_VERSION = 1;
export const BOT_TRANSFER_EXTENSION = '.orkestrai-bot.json';
/** Generous for the field bounds below (about 2.5 MB at their maximum) and far below the request limit. */
export const BOT_TRANSFER_MAX_BYTES = 4 * 1024 * 1024;

/** Same bound as `personalBotSettingsSchema.title`. */
const botTitle = z.string().trim().min(1).max(48);
export const botTransferAgentTitleSchema = z.string().trim().min(1).max(120);

export const botTransferWorkflowSchema = z.object({
  ...botWorkflowFields,
  steps: z.array(z.object({ agent: botTransferAgentTitleSchema, ...botWorkflowStepFields }).strict()).min(1).max(8),
}).strict().superRefine(refineBotWorkflow);

export const botTransferDocumentSchema = z.object({
  format: z.literal(BOT_TRANSFER_FORMAT),
  schemaVersion: z.literal(BOT_TRANSFER_VERSION),
  title: botTitle,
  /** Private owner instructions. The UI labels the file as containing them. */
  instructions: z.string().trim().min(1).max(24_000),
  /** `safety.publicInstructions`: public role and personality. */
  publicRole: z.string().trim().max(6_000).default(''),
  /** `safety.publicKnowledge`: reference information. */
  publicKnowledge: z.string().trim().max(24_000).default(''),
  webSearch: z.boolean().default(true),
  limits: z.object({
    requestsPerMinute: z.number().int().min(1).max(30).default(6),
    maxReplyCharacters: z.number().int().min(200).max(8_000).default(4_000),
  }).strict().default({}),
  presetId: z.enum(botPresetIds).optional(),
  /** Preferences only: the importer chooses an installed provider and its own account. */
  preferences: z.object({
    provider: z.string().trim().min(1).max(60).regex(/^[A-Za-z0-9._-]+$/),
    model: z.string().trim().min(1).max(160).nullable().default(null),
    effort: z.string().trim().min(1).max(24).nullable().default(null),
  }).strict().optional(),
  workflows: z.array(botTransferWorkflowSchema).max(32).superRefine(refineUniqueBotWorkflows).default([]),
}).strict();

export type BotTransferDocument = z.infer<typeof botTransferDocumentSchema>;
export type BotTransferWorkflow = z.infer<typeof botTransferWorkflowSchema>;

/** Explicit choices made on the import preview (or by an agent through the bridge). */
export const botImportSettingsSchema = z.object({
  /** Defaults to the file's title. */
  title: botTitle.optional(),
  provider: z.string().trim().min(1).max(60),
  model: z.string().trim().max(160).nullable().default(null),
  effort: z.string().trim().max(24).nullable().default(null),
  profileId: z.string().uuid().nullable().default(null),
  /** `omit` explicitly leaves the file's workflows out; `include` never drops a stage silently. */
  workflows: z.enum(['include', 'omit']).default('include'),
  /** Stage agent title → Canvas agent. Titles without an entry must match exactly one agent by name. */
  agents: z.array(z.object({ title: botTransferAgentTitleSchema, nodeId: z.string().uuid() }).strict()).max(64).default([])
    .refine(entries => new Set(entries.map(entry => entry.title)).size === entries.length, { message: 'Map each agent title once.' }),
}).strict();
export type BotImportSettings = z.infer<typeof botImportSettingsSchema>;

/** The import preview form: the editable name is required there. */
export const botImportFormSchema = botImportSettingsSchema.extend({ title: botTitle });

export type BotTransferReadFailure = 'format' | 'version' | 'invalid';
/** Distinguishes "not a bot file" and "made by a newer app" from a malformed file, for clear messages. */
export function parseBotTransferDocument(value: unknown): { ok: true; document: BotTransferDocument } | { ok: false; reason: BotTransferReadFailure } {
  const candidate = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  if (!candidate || candidate.format !== BOT_TRANSFER_FORMAT) return { ok: false, reason: 'format' };
  if (candidate.schemaVersion !== BOT_TRANSFER_VERSION) {
    return { ok: false, reason: typeof candidate.schemaVersion === 'number' && candidate.schemaVersion > BOT_TRANSFER_VERSION ? 'version' : 'invalid' };
  }
  const parsed = botTransferDocumentSchema.safeParse(value);
  return parsed.success ? { ok: true, document: parsed.data } : { ok: false, reason: 'invalid' };
}
