import { BOT_TRANSFER_EXTENSION, BOT_TRANSFER_FORMAT, BOT_TRANSFER_VERSION, BOT_TRANSFER_MAX_BYTES, botTransferDocumentSchema,
  type BotImportSettings, type BotTransferDocument } from '../contracts/schemas/bot-transfer.schema.js';
import type { BotSafetySettings } from '../contracts/schemas/bot-safety.schema.js';
import type { BotWorkflow } from '../contracts/schemas/bot-workflow.schema.js';
import type { BotPresetId } from './bot-preset-types.js';

export type BotTransferSource = {
  title: string; instructions: string; safety: BotSafetySettings; presetId?: BotPresetId | null;
  provider: string; model: string | null; effort: string | null; workflows: BotWorkflow[];
};

/**
 * Builds the portable file from an explicit allowlist. Nothing is spread from
 * the stored payload, so channels, accounts, trusted senders, approved actions,
 * profiles, sessions and history can never leak into it.
 */
export function buildBotTransferDocument(source: BotTransferSource, agentTitles: ReadonlyMap<string, string>): BotTransferDocument {
  const workflows = source.workflows.map(plan => ({
    ...(plan.name ? { name: plan.name } : {}), trigger: plan.trigger, ...(plan.when ? { when: plan.when } : {}),
    ...(plan.acknowledgmentMode ? { acknowledgmentMode: plan.acknowledgmentMode } : {}), acknowledgment: plan.acknowledgment,
    ...(plan.publicChat !== undefined ? { publicChat: plan.publicChat } : {}),
    ...(plan.outputDirectories?.length ? { outputDirectories: [...plan.outputDirectories] } : {}),
    steps: plan.steps.map(step => {
      const agent = agentTitles.get(step.nodeId);
      if (!agent) throw new Error('BOT_EXPORT_AGENT_MISSING');
      return { agent, instructions: step.instructions, ...(step.validation ? { validation: step.validation } : {}) };
    }),
  }));
  const provider = /^[A-Za-z0-9._-]{1,60}$/.test(source.provider) ? source.provider : null;
  const parsed = botTransferDocumentSchema.safeParse({
    format: BOT_TRANSFER_FORMAT, schemaVersion: BOT_TRANSFER_VERSION,
    title: source.title.trim().slice(0, 48).trim() || 'Bot', instructions: source.instructions,
    publicRole: source.safety.publicInstructions, publicKnowledge: source.safety.publicKnowledge, webSearch: source.safety.webSearch,
    limits: { requestsPerMinute: source.safety.requestsPerMinute, maxReplyCharacters: source.safety.maxReplyCharacters },
    ...(source.presetId ? { presetId: source.presetId } : {}),
    ...(provider ? { preferences: { provider, model: source.model?.trim() || null, effort: source.effort?.trim() || null } } : {}),
    workflows,
  });
  // The strict schema is the last gate: a stored value outside the portable bounds fails loudly.
  if (!parsed.success) throw new Error('BOT_EXPORT_INVALID');
  // UI and CLI save the same pretty-printed UTF-8 JSON; every export must fit the importer.
  if (new TextEncoder().encode(`${JSON.stringify(parsed.data, null, 2)}\n`).byteLength > BOT_TRANSFER_MAX_BYTES) throw new Error('BOT_EXPORT_TOO_LARGE');
  return parsed.data;
}

/** Every owner-authored text in the file, for the shared credential scan. */
export function botTransferTexts(document: BotTransferDocument): string[] {
  const strings = (value: unknown): string[] => typeof value === 'string' ? [value]
    : Array.isArray(value) ? value.flatMap(strings) : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
  return strings(document);
}

export function botTransferFileName(title: string): string {
  const slug = title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  return `${slug || 'bot'}${BOT_TRANSFER_EXTENSION}`;
}

/** Distinct stage agent titles, in first-use order. */
export function botTransferAgentTitles(document: Pick<BotTransferDocument, 'workflows'>): string[] {
  return [...new Set(document.workflows.flatMap(plan => plan.steps.map(step => step.agent)))];
}

export type BotTransferAgentCandidate = { id: string; title: string };
export type BotTransferAgentMatch = { title: string; nodeId: string | null; status: 'matched' | 'ambiguous' | 'missing' };

const exactTitle = (value: string) => value.trim().normalize('NFC');
const looseTitle = (value: string) => exactTitle(value).toLowerCase();

/** A stage maps automatically only to the single Canvas agent with the same title. */
export function matchBotTransferAgents(titles: string[], candidates: BotTransferAgentCandidate[]): BotTransferAgentMatch[] {
  return titles.map(title => {
    for (const normalize of [exactTitle, looseTitle]) {
      const found = candidates.filter(candidate => normalize(candidate.title) === normalize(title));
      if (found.length === 1) return { title, nodeId: found[0].id, status: 'matched' as const };
      if (found.length > 1) return { title, nodeId: null, status: 'ambiguous' as const };
    }
    return { title, nodeId: null, status: 'missing' as const };
  });
}

/**
 * Replaces stage titles by Canvas agents. Explicit choices win; otherwise only a
 * unique same-title agent is accepted. An unresolved or foreign agent rejects
 * the whole import, so a stage is never dropped or assigned to a guessed agent.
 */
export function resolveBotTransferWorkflows(document: Pick<BotTransferDocument, 'workflows'>, candidates: BotTransferAgentCandidate[],
  explicit: BotImportSettings['agents']): BotWorkflow[] {
  const allowed = new Set(candidates.map(candidate => candidate.id));
  const chosen = new Map(explicit.map(entry => [exactTitle(entry.title), entry.nodeId]));
  const matches = new Map(matchBotTransferAgents(botTransferAgentTitles(document), candidates).map(match => [match.title, match.nodeId]));
  return document.workflows.map(plan => ({
    ...plan,
    steps: plan.steps.map(({ agent, ...step }) => {
      const nodeId = chosen.get(exactTitle(agent)) ?? matches.get(agent) ?? null;
      if (!nodeId) throw new Error('BOT_IMPORT_AGENT_UNMAPPED');
      if (!allowed.has(nodeId)) throw new Error('BOT_IMPORT_AGENT_INVALID');
      return { nodeId, ...step };
    }),
  }));
}
