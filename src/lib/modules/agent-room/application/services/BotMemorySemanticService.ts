import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { botMemoryRepository } from '../../infrastructure/repositories/BotMemoryRepository.js';
import { BOT_MEMORY_EMBEDDING_BYTES, BOT_MEMORY_EMBEDDING_MODEL, downloadEmbeddingModel, embeddingModelDir, embeddingModelReady,
  embeddingWorkerPath, removeEmbeddingModel } from '../../infrastructure/embeddings/EmbeddingModel.js';
import type { BotMemoryItem } from '../../contracts/schemas/bot-memory.schema.js';

export type BotMemorySemanticStatus = { state: 'off' | 'downloading' | 'ready' | 'failed'; progress: number; sizeBytes: number; error: string | null };
/** Text a memory is embedded from; a change in it makes its vector stale. */
export const memoryPassage = (item: Pick<BotMemoryItem, 'title' | 'content' | 'keywords'>) =>
  `${item.title}. ${item.content}${item.keywords.length ? `\n${item.keywords.join(', ')}` : ''}`.slice(0, 2_000);
export const passageHash = (item: Pick<BotMemoryItem, 'title' | 'content' | 'keywords'>) => createHash('sha256').update(memoryPassage(item)).digest('hex');

/**
 * e5 similarities sit in a narrow band (unrelated text is rarely below 0.75). A meaning-only match
 * counts when it clears this floor and is close to the best match of the same search.
 */
export const SEMANTIC_MIN_SIMILARITY = 0.835;
export const SEMANTIC_BEST_MARGIN = 0.03;

/** Embeds through a forked worker; injectable in tests. */
export type MemoryEmbedder = (texts: string[], timeoutMs: number) => Promise<Float32Array[]>;

/**
 * Meaning-based memory search, shared by every bot on this computer: a local multilingual model the
 * owner turns on once (a pinned, verified download), a vector per memory stored next to it, and
 * cosine similarity at search time. Without the model, search stays keyword-based.
 */
export class BotMemorySemanticService {
  private downloading: { progress: number; abort: AbortController } | null = null;
  private failure: string | null = null;
  private worker: ChildProcess | null = null;
  private readonly pending = new Map<number, { resolve: (vectors: Float32Array[]) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private nextId = 0;
  private indexing = false;
  /** Something may lack a vector: set at start, after a memory changes and when the model arrives. */
  private dirty = true;
  /** Replaceable in tests; production uses the forked worker. */
  embedder: MemoryEmbedder = (texts, timeoutMs) => this.embedWithWorker(texts, timeoutMs);
  /** Replaceable in tests. */
  ready: () => boolean = embeddingModelReady;

  status(): BotMemorySemanticStatus {
    if (this.downloading) return { state: 'downloading', progress: this.downloading.progress, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: null };
    if (this.ready()) return { state: 'ready', progress: 100, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: null };
    return { state: this.failure ? 'failed' : 'off', progress: 0, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: this.failure };
  }

  /** Starts the one-time download in the background; the returned status reports its progress. */
  enable(): BotMemorySemanticStatus {
    if (this.downloading || this.ready()) return this.status();
    this.failure = null;
    const abort = new AbortController();
    const state = { progress: 0, abort };
    this.downloading = state;
    void downloadEmbeddingModel(progress => { state.progress = progress; }, abort.signal)
      .then(() => { this.dirty = true; this.changed(); })
      .catch(error => {
        if (!abort.signal.aborted) { this.failure = error instanceof Error && /^EMBEDDING_[A-Z_]+$/.test(error.message) ? error.message : 'EMBEDDING_DOWNLOAD_FAILED'; console.warn('[bot-memory] The meaning-search model could not be downloaded.'); }
      })
      .finally(() => { if (this.downloading === state) this.downloading = null; this.changed(); });
    this.changed();
    return this.status();
  }

  /** Stops a download or removes the model; memory search goes back to keywords. Vectors stay for a later re-enable. */
  async disable(): Promise<BotMemorySemanticStatus> {
    this.downloading?.abort.abort();
    this.downloading = null;
    this.failure = null;
    this.stopWorker();
    removeEmbeddingModel();
    this.changed();
    return this.status();
  }

  private changed(): void {
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'botMemorySemanticChanged' });
  }

  private stopWorker(): void {
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(new Error('EMBEDDING_STOPPED')); }
    this.pending.clear();
    this.worker?.kill();
    this.worker = null;
  }

  private spawn(): ChildProcess {
    if (this.worker?.connected) return this.worker;
    const child = fork(embeddingWorkerPath(), [], {
      // The server's own runtime flags (loaders, eval modes, heap limits) are not the worker's.
      execArgv: [],
      env: { ...process.env, EMBEDDING_MODEL_DIR: embeddingModelDir() },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced',
    });
    child.stderr?.on('data', () => undefined);
    child.on('message', (message: { id: number; ok: boolean; vectors?: Float32Array[]; error?: string }) => {
      const job = this.pending.get(message.id);
      if (!job) return;
      this.pending.delete(message.id); clearTimeout(job.timer);
      if (message.ok && Array.isArray(message.vectors)) job.resolve(message.vectors); else job.reject(new Error(message.error ?? 'EMBEDDING_FAILED'));
    });
    child.on('exit', () => {
      if (this.worker === child) this.worker = null;
      for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(new Error('EMBEDDING_WORKER_EXITED')); }
      this.pending.clear();
    });
    this.worker = child;
    return child;
  }

  private embedWithWorker(texts: string[], timeoutMs: number): Promise<Float32Array[]> {
    const child = this.spawn();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('EMBEDDING_TIMEOUT')); }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      child.send({ id, texts });
    });
  }

  /** Unit vectors, or null when the model is off or did not answer in time (callers fall back to keywords). */
  async embed(texts: string[], kind: 'query' | 'passage', timeoutMs = 8_000): Promise<Float32Array[] | null> {
    if (!texts.length || !this.ready()) return null;
    const prefix = kind === 'query' ? BOT_MEMORY_EMBEDDING_MODEL.queryPrefix : BOT_MEMORY_EMBEDDING_MODEL.passagePrefix;
    try {
      const vectors = await this.embedder(texts.map(text => prefix + text), timeoutMs);
      return vectors.length === texts.length && vectors.every(vector => vector.length === BOT_MEMORY_EMBEDDING_MODEL.dimensions) ? vectors : null;
    } catch { return null; }
  }

  /**
   * Memories whose meaning matches the query, best first. Only memories that already have a current
   * vector take part; the rest are indexed in the background and still found by keywords.
   */
  async similar<T extends BotMemoryItem>(workspaceId: string, nodeId: string, items: readonly T[], query: string, limit = 20): Promise<Array<{ document: T; similarity: number }>> {
    if (!items.length || !query.trim() || !this.ready()) return [];
    const [queryVector] = await this.embed([query.slice(0, 1_000)], 'query', 4_000) ?? [];
    if (!queryVector) return [];
    const vectors = await botMemoryRepository.vectors(workspaceId, nodeId, BOT_MEMORY_EMBEDDING_MODEL.id);
    const scored: Array<{ document: T; similarity: number }> = [];
    for (const item of items) {
      const stored = vectors.get(item.id);
      if (!stored || stored.hash !== passageHash(item) || stored.vector.length !== queryVector.length) continue;
      let dot = 0;
      for (let index = 0; index < queryVector.length; index += 1) dot += queryVector[index] * stored.vector[index];
      scored.push({ document: item, similarity: dot });
    }
    scored.sort((a, b) => b.similarity - a.similarity);
    const best = scored[0]?.similarity ?? 0;
    return scored.filter(hit => hit.similarity >= SEMANTIC_MIN_SIMILARITY && hit.similarity >= best - SEMANTIC_BEST_MARGIN).slice(0, limit);
  }

  markDirty(): void { this.dirty = true; }

  /** The background sweep: indexes only after something changed, until nothing is left. */
  async indexIfNeeded(batch = 32): Promise<number> {
    if (!this.dirty || !this.ready()) return 0;
    const indexed = await this.indexPending(batch);
    if (indexed < batch) this.dirty = false;
    return indexed;
  }

  /** Gives vectors to new or edited memories, a few at a time, while the model is on. */
  async indexPending(batch = 32): Promise<number> {
    if (this.indexing || !this.ready()) return 0;
    this.indexing = true;
    let indexed = 0;
    try {
      for (const { workspaceId, nodeId } of await botMemoryRepository.nodes()) {
        if (indexed >= batch) break;
        const [items, hashes] = await Promise.all([botMemoryRepository.active(workspaceId, nodeId), botMemoryRepository.vectorHashes(workspaceId, nodeId, BOT_MEMORY_EMBEDDING_MODEL.id)]);
        const stale = items.filter(item => hashes.get(item.id) !== passageHash(item)).slice(0, batch - indexed);
        if (!stale.length) continue;
        const embedded = await this.embed(stale.map(memoryPassage), 'passage', 60_000);
        if (!embedded) break;
        for (const [index, item] of stale.entries()) {
          await botMemoryRepository.saveVector({ memoryId: item.id, workspaceId, nodeId, model: BOT_MEMORY_EMBEDDING_MODEL.id, hash: passageHash(item), vector: embedded[index] });
          indexed += 1;
        }
      }
    } finally { this.indexing = false; }
    return indexed;
  }
}

const globalRef = globalThis as unknown as { __orkestraiBotMemorySemanticService?: BotMemorySemanticService };
export const botMemorySemanticService = (globalRef.__orkestraiBotMemorySemanticService ??= new BotMemorySemanticService());
