import { z } from 'zod/v3';
import { BOT_COLLEAGUES } from '../../domain/bot-colleagues.js';
import { BOT_EXTERNAL } from '../../domain/bot-external.js';

const publicField = z.string().trim().min(1).max(160)
  .regex(/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/)
  .refine(value => !value.split('.').some(part => ['__proto__', 'constructor', 'prototype'].includes(part)));

const whatsAppJid = z.string().trim().regex(/^\d{5,22}(?:-\d{1,22})?@(?:s\.whatsapp\.net|g\.us|lid)$/);
export const botExternalRouteSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(60),
  covers: z.string().trim().min(1).max(400),
  connectionId: z.string().uuid(),
  chatId: whatsAppJid,
  botSenders: z.array(whatsAppJid.refine(value => !value.endsWith('@g.us'))).min(1).max(BOT_EXTERNAL.maxSenders)
    .refine(ids => new Set(ids).size === ids.length),
  mention: z.boolean().default(true),
  prefix: z.string().trim().max(40).refine(value => !/[\r\n\x00-\x1f]/.test(value)).default(''),
  timeoutSeconds: z.number().int().min(BOT_EXTERNAL.minTimeoutSeconds).max(BOT_EXTERNAL.maxTimeoutSeconds).default(BOT_EXTERNAL.defaultTimeoutSeconds),
  maxPerHour: z.number().int().min(1).max(60).default(BOT_EXTERNAL.defaultPerHour),
}).strict();
export type BotExternalRoute = z.infer<typeof botExternalRouteSchema>;

/** Owner-controlled capabilities; never inferred from a customer's message. */
export const botSafetySchema = z.object({
  ownerMessages: z.boolean().default(true),
  ownerSenders: z.array(z.object({ kind: z.enum(['whatsapp', 'telegram', 'slack']), senderId: z.string().min(1).max(200).regex(/^[A-Za-z0-9@._:-]+$/) }).strict()).max(20).default([]),
  webSearch: z.boolean().default(true),
  publicInstructions: z.string().trim().max(6_000).default(''),
  publicKnowledge: z.string().trim().max(24_000).default(''),
  actions: z.array(z.object({
    toolId: z.string().uuid(),
    revision: z.number().int().min(1),
    outputFields: z.array(publicField).min(1).max(30),
    artifactFields: z.array(publicField).max(6).default([]),
  }).strict().refine(action => action.artifactFields.every(field => action.outputFields.includes(field)))).max(20).default([])
    .refine(actions => new Set(actions.map(action => action.toolId)).size === actions.length),
  requestsPerMinute: z.number().int().min(1).max(30).default(6),
  maxActionsPerTurn: z.number().int().min(0).max(20).default(5),
  maxReplyCharacters: z.number().int().min(200).max(8_000).default(4_000),
  /**
   * When a customer asks for something the customer lane cannot do (a file, an app, a skill), the bot
   * may ask the owner. Only the exact request the owner approves runs with full access.
   */
  ownerApprovals: z.boolean().default(true),
  /** Other bots of this workspace that may answer this bot's factual questions during a customer chat. */
  colleagues: z.array(z.string().uuid()).max(BOT_COLLEAGUES.maxColleagues).default([])
    .refine(ids => new Set(ids).size === ids.length),
  /** Owner-fixed routes to bots someone else runs, reached through a linked WhatsApp account. */
  externalConsults: z.array(botExternalRouteSchema).max(BOT_EXTERNAL.maxRoutes).default([])
    .refine(routes => new Set(routes.map(route => route.id)).size === routes.length),
}).strict();

export type BotSafetySettings = z.infer<typeof botSafetySchema>;
export const defaultBotSafety = (): BotSafetySettings => botSafetySchema.parse({});
