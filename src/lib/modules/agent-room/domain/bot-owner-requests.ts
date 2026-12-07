import { z } from 'zod/v3';

/**
 * A decision only the owner makes, kept on a question in the bot's owner chat so it also waits in
 * "Needs you" (app and remote) and can be answered with 1/2 from the owner's own WhatsApp chat.
 * - `task`: a customer asked for something the customer lane cannot do; only the exact approved
 *   request runs with full access, and its result returns to the customer through public review.
 * - `access`: someone wrote in a chat where only approved people may use the bot.
 */
export const BOT_OWNER_REQUESTS = {
  maxRequestCharacters: 600,
  maxReasonCharacters: 300,
  maxPendingPerBot: 10,
  maxTasksPerSenderPerHour: 3,
  /** A sender the owner refused is not asked about again for this long. */
  deniedQuietMs: 7 * 24 * 60 * 60 * 1000,
} as const;

export const botOwnerRequestSchema = z.object({
  version: z.literal(1),
  kind: z.enum(['task', 'access']),
  state: z.enum(['pending', 'approved', 'denied', 'completed']),
  nodeId: z.string().uuid(),
  bindingId: z.string().uuid(),
  bindingKind: z.enum(['whatsapp', 'telegram', 'slack', 'simulator']),
  /** The customer message that asked (task) or was held (access). */
  sourceId: z.string().uuid(),
  senderId: z.string().max(200),
  sender: z.string().max(120),
  request: z.string().max(BOT_OWNER_REQUESTS.maxRequestCharacters).optional(),
  reason: z.string().max(BOT_OWNER_REQUESTS.maxReasonCharacters).optional(),
  /** Task scope frozen when the customer asked; a later policy or route change revokes the run. */
  policyDigest: z.string().max(128).optional(),
  bindingDigest: z.string().max(128).optional(),
  /** Linked WhatsApp account that carried the owner notification, and that notification's message ID. */
  connectionId: z.string().uuid().nullable().optional(),
  noticeId: z.string().max(128).nullable().optional(),
  decidedAt: z.string().optional(),
  decidedVia: z.enum(['app', 'remote', 'whatsapp']).optional(),
}).strict();
export type BotOwnerRequest = z.infer<typeof botOwnerRequestSchema>;

/** Owner replies accepted as a decision, in any of the app languages. */
export function ownerDecision(text: string, options: readonly string[] = []): 'approve' | 'deny' | null {
  const value = text.trim().replace(/[.!*]+$/u, '').trim().toLocaleLowerCase();
  if (!value) return null;
  if (options[0] && value === options[0].toLocaleLowerCase()) return 'approve';
  if (options[1] && value === options[1].toLocaleLowerCase()) return 'deny';
  if (/^(?:1|sim|s|aprovar|aprovo|aprovado|ok|yes|y|approve|approved|sí|si|aprobar|apruebo)$/u.test(value)) return 'approve';
  if (/^(?:2|não|nao|n|negar|nego|negado|no|deny|denied|rechazar|rechazo)$/u.test(value)) return 'deny';
  return null;
}

/** A readable phone number for a WhatsApp phone JID; LIDs and other channels show only the name. */
export function senderNumber(senderId: string): string | null {
  const digits = /^(\d{8,15})@s\.whatsapp\.net$/.exec(senderId)?.[1];
  return digits ? `+${digits}` : null;
}
