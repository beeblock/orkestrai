import { z } from 'zod/v3';
import { BOT_KNOWLEDGE_LIMITS, BOT_KNOWLEDGE_SEARCH, botKnowledgeExtension } from '../../domain/bot-knowledge.js';

/** Accept attribute and client-side pre-checks share these server bounds. */
export const BOT_KNOWLEDGE_ACCEPT = '.pdf,.txt,.md,.csv,.docx';

export const botKnowledgeUploadSchema = z.object({
  nodeId: z.string().uuid(),
  file: z.custom<File>(value => typeof File !== 'undefined' && value instanceof File, 'Select a file.')
    .refine(file => file instanceof File && file.size > 0 && file.size <= BOT_KNOWLEDGE_LIMITS.maxFileBytes, 'BOT_KNOWLEDGE_FILE_SIZE')
    .refine(file => file instanceof File && file.name.length <= 255 && botKnowledgeExtension(file.name) !== null, 'BOT_KNOWLEDGE_TYPE'),
});

export const botKnowledgeCommandSchemas = [
  z.object({ command: z.literal('knowledge_list'), nodeId: z.string().uuid() }).strict(),
  z.object({ command: z.literal('knowledge_add'), nodeId: z.string().uuid(), path: z.string().trim().min(1).max(1024) }).strict(),
  z.object({ command: z.literal('knowledge_remove'), nodeId: z.string().uuid(), fileId: z.string().uuid() }).strict(),
  z.object({ command: z.literal('knowledge_reprocess'), nodeId: z.string().uuid(), fileId: z.string().uuid() }).strict(),
  z.object({ command: z.literal('knowledge_search'), nodeId: z.string().uuid(), query: z.string().trim().min(1).max(BOT_KNOWLEDGE_SEARCH.maxQueryCharacters),
    limit: z.number().int().min(1).max(BOT_KNOWLEDGE_SEARCH.maxResults).default(BOT_KNOWLEDGE_SEARCH.defaultResults) }).strict(),
] as const;

export type BotKnowledgeUploadInput = z.infer<typeof botKnowledgeUploadSchema>;
