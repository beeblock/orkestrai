import { uuidv7 } from '@beeblock/svelar/support';
import { Connection } from '@beeblock/svelar/database';
import { AgentBotMemory } from '../../domain/models/AgentBotMemory.js';
import { AgentBotMemorySubject } from '../../domain/models/AgentBotMemorySubject.js';
import { AgentBotMemoryVector } from '../../domain/models/AgentBotMemoryVector.js';
import { BOT_MEMORY, type BotMemoryKind, type BotMemoryOrigin } from '../../domain/bot-memory.js';
import type { BotMemoryItem, BotMemorySubjectSummary } from '../../contracts/schemas/bot-memory.schema.js';

export type BotMemorySubjectRecord = Omit<BotMemorySubjectSummary, 'pending' | 'facts' | 'episodes'> & {
  workspaceId: string; nodeId: string; subjectKey: string; bindingId: string | null;
  pendingIds: string[]; attempts: number; nextAttemptAt: string | null; consolidatedAt: string | null;
};
export type BotMemoryIdentity = {
  kind: 'owner' | 'contact'; subjectKey: string; channel: string; chatId: string; senderId: string; label: string; bindingId: string | null;
};
export type NewBotMemory = {
  kind: BotMemoryKind; title: string; content: string; keywords: string[]; origin: BotMemoryOrigin;
  pinned?: boolean; withCustomers?: boolean; sourceIds?: string[]; occurredAt?: string;
};

const iso = (value: unknown) => value ? new Date(value as string).toISOString() : null;
const strings = (value: unknown): string[] => {
  try { const parsed = JSON.parse(String(value ?? '[]')); return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []; } catch { return []; }
};

function subjectRecord(row: AgentBotMemorySubject): BotMemorySubjectRecord {
  const value = (key: string) => row.getAttribute(key);
  return {
    id: String(value('id')), workspaceId: String(value('workspace_id')), nodeId: String(value('node_id')),
    kind: value('kind') === 'owner' ? 'owner' : 'contact', subjectKey: String(value('subject_key')), channel: String(value('channel')),
    chatId: String(value('chat_id') ?? ''), senderId: String(value('sender_id') ?? ''), label: String(value('label') ?? ''),
    bindingId: value('binding_id') ? String(value('binding_id')) : null, status: value('status') === 'opted_out' ? 'opted_out' : 'active',
    pendingIds: strings(value('pending_json')), attempts: Number(value('attempts') ?? 0), nextAttemptAt: iso(value('next_attempt_at')),
    consolidatedAt: iso(value('consolidated_at')), firstSeenAt: iso(value('first_seen_at'))!, lastSeenAt: iso(value('last_seen_at'))!,
  };
}

function memoryItem(row: AgentBotMemory): BotMemoryItem {
  const value = (key: string) => row.getAttribute(key);
  return {
    id: String(value('id')), subjectId: String(value('subject_id')), kind: value('kind') as BotMemoryKind, title: String(value('title')),
    content: String(value('content')), keywords: strings(value('keywords_json')), origin: value('origin') as BotMemoryOrigin,
    pinned: Boolean(value('pinned')), withCustomers: Boolean(value('with_customers')), revision: Number(value('revision') ?? 1),
    occurredAt: iso(value('occurred_at'))!, createdAt: iso(value('created_at'))!, updatedAt: iso(value('updated_at'))!,
    recallCount: Number(value('recall_count') ?? 0), recalledAt: iso(value('recalled_at')),
  };
}

const subjects = (workspaceId: string, nodeId: string) => AgentBotMemorySubject.query().where('workspace_id', workspaceId).where('node_id', nodeId);
const memories = (workspaceId: string, nodeId: string) => AgentBotMemory.query().where('workspace_id', workspaceId).where('node_id', nodeId);

export class BotMemoryRepository {
  async subject(workspaceId: string, nodeId: string, id: string): Promise<BotMemorySubjectRecord | null> {
    const row = await subjects(workspaceId, nodeId).where('id', id).first();
    return row ? subjectRecord(row) : null;
  }

  async subjectByKey(workspaceId: string, nodeId: string, subjectKey: string): Promise<BotMemorySubjectRecord | null> {
    const row = await subjects(workspaceId, nodeId).where('subject_key', subjectKey).first();
    return row ? subjectRecord(row) : null;
  }

  async listSubjects(workspaceId: string, nodeId: string): Promise<BotMemorySubjectRecord[]> {
    return (await subjects(workspaceId, nodeId).orderBy('last_seen_at', 'desc').limit(2_000).get()).map(subjectRecord);
  }

  async ensureSubject(workspaceId: string, nodeId: string, identity: BotMemoryIdentity, now: string): Promise<BotMemorySubjectRecord> {
    const existing = await this.subjectByKey(workspaceId, nodeId, identity.subjectKey);
    if (existing) return existing;
    try {
      await AgentBotMemorySubject.create({ id: uuidv7(), workspace_id: workspaceId, node_id: nodeId, kind: identity.kind, subject_key: identity.subjectKey,
        channel: identity.channel, chat_id: identity.chatId, sender_id: identity.senderId, label: identity.label, binding_id: identity.bindingId,
        status: 'active', pending_json: '[]', pending_count: 0, attempts: 0, next_attempt_at: null, consolidated_at: null,
        first_seen_at: now, last_seen_at: now, created_at: now, updated_at: now });
    } catch (error) { if (!await this.subjectByKey(workspaceId, nodeId, identity.subjectKey)) throw error; }
    return (await this.subjectByKey(workspaceId, nodeId, identity.subjectKey))!;
  }

  /** Queues one exchange to organize later; returns the subject, or null when this person opted out. */
  async notePending(workspaceId: string, nodeId: string, identity: BotMemoryIdentity, messageIds: string[], now: string): Promise<BotMemorySubjectRecord | null> {
    return Connection.transaction(async () => {
      const subject = await this.ensureSubject(workspaceId, nodeId, identity, now);
      const pending = [...new Set([...subject.pendingIds, ...messageIds])].slice(-BOT_MEMORY.maxPendingExchanges * 2);
      const exchanges = Math.ceil(pending.length / 2);
      const due = exchanges >= BOT_MEMORY.consolidateAfterExchanges ? now : new Date(Date.parse(now) + BOT_MEMORY.idleMs).toISOString();
      const values: Record<string, unknown> = { last_seen_at: now, updated_at: now, label: identity.label || subject.label, binding_id: identity.bindingId ?? subject.bindingId };
      if (subject.status === 'active') Object.assign(values, { pending_json: JSON.stringify(pending), pending_count: pending.length, next_attempt_at: due, attempts: 0 });
      await subjects(workspaceId, nodeId).where('id', subject.id).update(values);
      return subject.status === 'active' ? (await this.subject(workspaceId, nodeId, subject.id)) : null;
    });
  }

  async due(now: string, limit = 10): Promise<BotMemorySubjectRecord[]> {
    return (await AgentBotMemorySubject.query().where('pending_count', '>', 0).where('next_attempt_at', '<=', now)
      .orderBy('next_attempt_at', 'asc').limit(limit).get()).map(subjectRecord);
  }

  /** Retries later; an attempt is counted only when the model actually ran and failed. */
  async defer(subject: BotMemorySubjectRecord, at: string, countAttempt: boolean): Promise<void> {
    const attempts = subject.attempts + (countAttempt ? 1 : 0);
    if (attempts >= BOT_MEMORY.maxAttempts) { await this.consume(subject, subject.pendingIds); return; }
    await subjects(subject.workspaceId, subject.nodeId).where('id', subject.id).update({ attempts, next_attempt_at: at, updated_at: new Date().toISOString() });
  }

  /** Removes the organized message ids only; exchanges that arrived meanwhile stay queued. */
  async consume(subject: BotMemorySubjectRecord, ids: string[], consolidatedAt?: string): Promise<void> {
    const fresh = await this.subject(subject.workspaceId, subject.nodeId, subject.id);
    if (!fresh) return;
    const done = new Set(ids);
    const pending = fresh.pendingIds.filter(id => !done.has(id));
    await subjects(subject.workspaceId, subject.nodeId).where('id', subject.id).update({ pending_json: JSON.stringify(pending), pending_count: pending.length, attempts: 0,
      next_attempt_at: pending.length ? new Date(Date.now() + BOT_MEMORY.idleMs).toISOString() : null,
      ...(consolidatedAt ? { consolidated_at: consolidatedAt } : {}), updated_at: new Date().toISOString() });
  }

  async memoriesOf(workspaceId: string, nodeId: string, subjectId: string, status: 'active' | 'archived' = 'active'): Promise<BotMemoryItem[]> {
    return (await memories(workspaceId, nodeId).where('subject_id', subjectId).where('status', status)
      .orderBy('occurred_at', 'desc').limit(1_000).get()).map(memoryItem);
  }

  /** Keyset pages keep background indexing bounded without omitting older customers. */
  async activePage(workspaceId: string, nodeId: string, afterId: string | null, limit = 128): Promise<BotMemoryItem[]> {
    let query = memories(workspaceId, nodeId).where('status', 'active');
    if (afterId) query = query.where('id', '>', afterId);
    return (await query.orderBy('id', 'asc').limit(limit).get()).map(memoryItem);
  }

  async active(workspaceId: string, nodeId: string, kind?: BotMemoryKind, subjectIds?: string[]): Promise<BotMemoryItem[]> {
    if (subjectIds && !subjectIds.length) return [];
    const query = memories(workspaceId, nodeId).where('status', 'active');
    if (kind) query.where('kind', kind);
    if (subjectIds) query.whereIn('subject_id', subjectIds);
    return (await query.orderBy('occurred_at', 'desc').limit(5_000).get()).map(memoryItem);
  }

  async find(workspaceId: string, nodeId: string, id: string): Promise<BotMemoryItem | null> {
    const row = await memories(workspaceId, nodeId).where('id', id).first();
    return row ? memoryItem(row) : null;
  }

  async create(workspaceId: string, nodeId: string, subjectId: string, input: NewBotMemory, now = new Date().toISOString()): Promise<BotMemoryItem> {
    const id = uuidv7();
    await AgentBotMemory.create({ id, workspace_id: workspaceId, node_id: nodeId, subject_id: subjectId, kind: input.kind, title: input.title,
      content: input.content, keywords_json: JSON.stringify(input.keywords), origin: input.origin, pinned: input.pinned ?? false,
      with_customers: input.withCustomers ?? false, status: 'active', source_ids_json: JSON.stringify((input.sourceIds ?? []).slice(0, 24)), revision: 1,
      recall_count: 0, recalled_at: null, occurred_at: input.occurredAt ?? now, created_at: now, updated_at: now });
    return (await this.find(workspaceId, nodeId, id))!;
  }

  /** Optimistic update: a stale revision changes nothing and returns null. */
  async update(workspaceId: string, nodeId: string, id: string, revision: number, values: Partial<Pick<BotMemoryItem, 'title' | 'content' | 'keywords' | 'pinned' | 'withCustomers' | 'origin'>> & { status?: 'active' | 'archived'; sourceIds?: string[] }): Promise<BotMemoryItem | null> {
    const row: Record<string, unknown> = { revision: revision + 1, updated_at: new Date().toISOString() };
    if (values.title !== undefined) row.title = values.title;
    if (values.content !== undefined) row.content = values.content;
    if (values.keywords !== undefined) row.keywords_json = JSON.stringify(values.keywords);
    if (values.pinned !== undefined) row.pinned = values.pinned;
    if (values.withCustomers !== undefined) row.with_customers = values.withCustomers;
    if (values.origin !== undefined) row.origin = values.origin;
    if (values.status !== undefined) row.status = values.status;
    if (values.sourceIds !== undefined) row.source_ids_json = JSON.stringify(values.sourceIds.slice(0, 24));
    const count = await memories(workspaceId, nodeId).where('id', id).where('revision', revision).update(row);
    return count ? this.find(workspaceId, nodeId, id) : null;
  }

  async remove(workspaceId: string, nodeId: string, id: string): Promise<boolean> {
    return Boolean(await memories(workspaceId, nodeId).where('id', id).delete());
  }

  async markRecalled(workspaceId: string, nodeId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const now = new Date().toISOString();
    for (const id of ids.slice(0, 64)) {
      const row = await memories(workspaceId, nodeId).where('id', id).first();
      if (row) await memories(workspaceId, nodeId).where('id', id).update({ recall_count: Number(row.getAttribute('recall_count') ?? 0) + 1, recalled_at: now });
    }
  }

  /** Counts of active memories per person, for the overview. */
  async counts(workspaceId: string, nodeId: string): Promise<Map<string, { facts: number; episodes: number; procedures: number }>> {
    const rows = await memories(workspaceId, nodeId).where('status', 'active').select('subject_id', 'kind').limit(50_000).get();
    const counts = new Map<string, { facts: number; episodes: number; procedures: number }>();
    for (const row of rows) {
      const key = String(row.getAttribute('subject_id'));
      const entry = counts.get(key) ?? { facts: 0, episodes: 0, procedures: 0 };
      const kind = row.getAttribute('kind');
      if (kind === 'fact') entry.facts += 1; else if (kind === 'episode') entry.episodes += 1; else entry.procedures += 1;
      counts.set(key, entry);
    }
    return counts;
  }

  /** Deletes everything remembered about one person; `optOut` keeps a marker so nothing new is learned. */
  async forgetSubject(workspaceId: string, nodeId: string, subjectId: string, optOut: boolean): Promise<void> {
    await Connection.transaction(async () => {
      await memories(workspaceId, nodeId).where('subject_id', subjectId).delete();
      if (optOut) await subjects(workspaceId, nodeId).where('id', subjectId).update({ status: 'opted_out', pending_json: '[]', pending_count: 0, next_attempt_at: null, attempts: 0, updated_at: new Date().toISOString() });
      else await subjects(workspaceId, nodeId).where('id', subjectId).delete();
    });
  }

  async nodes(): Promise<Array<{ workspaceId: string; nodeId: string }>> {
    const rows = await AgentBotMemorySubject.query().select('workspace_id', 'node_id').groupBy('workspace_id', 'node_id').limit(10_000).get();
    return rows.map(row => ({ workspaceId: String(row.getAttribute('workspace_id')), nodeId: String(row.getAttribute('node_id')) }));
  }

  /** Customers not seen since the cutoff are forgotten; the owner's own memory is kept. */
  async expireContacts(workspaceId: string, nodeId: string, cutoff: string): Promise<number> {
    // An opt-out is not an expired conversation: retain its marker so a later
    // message cannot silently subscribe that customer to learning again.
    const stale = await subjects(workspaceId, nodeId).where('kind', 'contact').where('status', 'active').where('last_seen_at', '<', cutoff).limit(500).get();
    for (const row of stale) await this.forgetSubject(workspaceId, nodeId, String(row.getAttribute('id')), false);
    return stale.length;
  }

  async purgeArchived(workspaceId: string, nodeId: string, cutoff: string): Promise<void> {
    await memories(workspaceId, nodeId).where('status', 'archived').where('updated_at', '<', cutoff).delete();
  }

  /** Stored meaning vectors of one bot's memories for one model, with the text hash each was made from. */
  async vectors(workspaceId: string, nodeId: string, model: string, memoryIds?: readonly string[]): Promise<Map<string, { hash: string; vector: Float32Array }>> {
    if (memoryIds && !memoryIds.length) return new Map();
    const query = AgentBotMemoryVector.query().where('workspace_id', workspaceId).where('node_id', nodeId).where('model', model);
    if (memoryIds) query.whereIn('memory_id', [...memoryIds]);
    const rows = await query.limit(20_000).get();
    const vectors = new Map<string, { hash: string; vector: Float32Array }>();
    for (const row of rows) {
      const raw = row.getAttribute('vector') as Uint8Array | null;
      if (!raw || raw.byteLength % 4) continue;
      const copy = new Uint8Array(raw.byteLength); copy.set(raw);
      vectors.set(String(row.getAttribute('memory_id')), { hash: String(row.getAttribute('content_hash')), vector: new Float32Array(copy.buffer) });
    }
    return vectors;
  }

  /** Which memories already have a vector for this model, and from which text (no vector bytes read). */
  async vectorHashes(workspaceId: string, nodeId: string, model: string): Promise<Map<string, string>> {
    const rows = await AgentBotMemoryVector.query().select('memory_id', 'content_hash').where('workspace_id', workspaceId).where('node_id', nodeId).where('model', model).limit(20_000).get();
    return new Map(rows.map(row => [String(row.getAttribute('memory_id')), String(row.getAttribute('content_hash'))]));
  }

  async saveVector(input: { memoryId: string; workspaceId: string; nodeId: string; model: string; hash: string; vector: Float32Array }): Promise<void> {
    await Connection.transaction(async () => {
      await AgentBotMemoryVector.query().where('memory_id', input.memoryId).delete();
      if (!await AgentBotMemory.query().where('id', input.memoryId).first()) return;
      await AgentBotMemoryVector.create({ memory_id: input.memoryId, workspace_id: input.workspaceId, node_id: input.nodeId, model: input.model,
        dimensions: input.vector.length, vector: Buffer.from(input.vector.buffer, input.vector.byteOffset, input.vector.byteLength), content_hash: input.hash,
        created_at: new Date().toISOString() });
    });
  }

  async removeNode(workspaceId: string, nodeId: string): Promise<void> {
    await Connection.transaction(async () => {
      await AgentBotMemoryVector.query().where('workspace_id', workspaceId).where('node_id', nodeId).delete();
      await memories(workspaceId, nodeId).delete();
      await subjects(workspaceId, nodeId).delete();
    });
  }
}

export const botMemoryRepository = new BotMemoryRepository();
