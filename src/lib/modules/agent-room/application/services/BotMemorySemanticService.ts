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
  private readonly pending = new Map<number, { child: ChildProcess; resolve: (vectors: Float32Array[]) => void; reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>; deadline: ReturnType<typeof setTimeout>; settled: boolean }>();
  private readonly queryCache = new Map<string, { vector: Float32Array; expiresAt: number }>();
  private modelOperations: Promise<void> = Promise.resolve();
  private removals = 0;
  private cooldownUntil = 0;
  private nextId = 0;
  private indexing = false;
  /** Something may lack a vector: set at start, after a memory changes and when the model arrives. */
  private dirty = true;
  private dirtySignals = 0;
  private indexFailed = false;
  private readonly indexCursors = new Map<string, string>();
  /** Replaceable in tests; production uses the forked worker. */
  embedder: MemoryEmbedder = (texts, timeoutMs) => this.embedWithWorker(texts, timeoutMs);
  /** Replaceable in tests. */
  ready: () => boolean = embeddingModelReady;

  private usable(): boolean { return !this.removals && !this.downloading && this.ready(); }

  status(): BotMemorySemanticStatus {
    if (this.downloading) return { state: 'downloading', progress: this.downloading.progress, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: null };
    if (this.failure) return { state: 'failed', progress: 0, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: this.failure };
    if (this.usable()) return { state: 'ready', progress: 100, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: null };
    return { state: this.failure ? 'failed' : 'off', progress: 0, sizeBytes: BOT_MEMORY_EMBEDDING_BYTES, error: this.failure };
  }

  /** Starts the one-time download in the background; the returned status reports its progress. */
  enable(): BotMemorySemanticStatus {
    if (this.downloading) return this.status();
    this.failure = null;
    this.cooldownUntil = 0;
    if (this.usable()) { this.markDirty(); this.changed(); return this.status(); }
    const abort = new AbortController();
    const state = { progress: 0, abort };
    this.downloading = state;
    const task = this.modelOperations.then(() => {
      abort.signal.throwIfAborted();
      return downloadEmbeddingModel(progress => { state.progress = progress; }, abort.signal);
    });
    this.modelOperations = task.catch(() => undefined);
    void task
      .then(() => { if (!abort.signal.aborted) this.markDirty(); })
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
    this.queryCache.clear();
    this.removals += 1;
    const task = this.modelOperations.then(() => { removeEmbeddingModel(); });
    this.modelOperations = task.catch(() => undefined);
    try { await task; } finally { this.removals -= 1; }
    this.changed();
    return this.status();
  }

  private changed(): void {
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'botMemorySemanticChanged' });
  }

  private stopWorker(): void {
    for (const job of this.pending.values()) {
      clearTimeout(job.timer); clearTimeout(job.deadline);
      if (!job.settled) job.reject(new Error('EMBEDDING_STOPPED'));
    }
    this.pending.clear();
    this.worker?.kill();
    this.worker = null;
  }

  private spawn(): ChildProcess {
    if (this.worker?.connected) return this.worker;
    const child = fork(embeddingWorkerPath(), [], {
      // The server's own runtime flags (loaders, eval modes, heap limits) are not the worker's.
      execArgv: ['--max-old-space-size=512'],
      env: Object.fromEntries([
        ...['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap(name => {
          const key = Object.keys(process.env).find(key => key.toUpperCase() === name.toUpperCase());
          return key && process.env[key] !== undefined ? [[name, process.env[key]!]] : [];
        }),
        ['EMBEDDING_MODEL_DIR', embeddingModelDir()], ['ELECTRON_RUN_AS_NODE', '1'],
      ]),
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'], serialization: 'advanced',
    });
    child.stderr?.on('data', () => undefined);
    child.on('message', (message: { id: number; ok: boolean; vectors?: Float32Array[]; error?: string }) => {
      const job = this.pending.get(message.id);
      if (!job || job.child !== child) return;
      this.pending.delete(message.id); clearTimeout(job.timer); clearTimeout(job.deadline);
      if (!message.ok) {
        // The child's loader caches its initialization promise. Retaining a
        // rejected loader would make every later attempt fail forever.
        this.cooldownUntil = Date.now() + 30_000;
        this.failure = 'EMBEDDING_FAILED';
        if (this.worker === child) { this.worker = null; child.kill(); }
        this.changed();
      } else if (this.failure) { this.failure = null; this.changed(); }
      if (!job.settled) {
        if (message.ok && Array.isArray(message.vectors)) job.resolve(message.vectors); else job.reject(new Error('EMBEDDING_FAILED'));
      }
    });
    const exited = () => {
      if (this.worker === child) this.worker = null;
      let interrupted = false;
      for (const [id, job] of this.pending) if (job.child === child) {
        interrupted = true;
        clearTimeout(job.timer); clearTimeout(job.deadline);
        if (!job.settled) job.reject(new Error('EMBEDDING_WORKER_EXITED'));
        this.pending.delete(id);
      }
      if (interrupted) {
        this.cooldownUntil = Date.now() + 30_000;
        this.failure = 'EMBEDDING_WORKER_EXITED'; this.changed();
      }
    };
    child.on('exit', exited);
    child.on('error', exited);
    this.worker = child;
    return child;
  }

  private embedWithWorker(texts: string[], timeoutMs: number): Promise<Float32Array[]> {
    // No inference queue: a caller gets keyword search while the one worker is
    // occupied. A soft timeout may leave a cold model warming up, but it cannot
    // accumulate more requests or outlive the hard deadline.
    if (this.pending.size || Date.now() < this.cooldownUntil) return Promise.reject(new Error('EMBEDDING_BUSY'));
    const child = this.spawn();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const job = this.pending.get(id);
        if (!job || job.child !== child) return;
        job.settled = true;
        reject(new Error('EMBEDDING_TIMEOUT'));
      }, timeoutMs);
      timer.unref?.();
      const deadline = setTimeout(() => {
        if (this.pending.get(id)?.child !== child) return;
        this.cooldownUntil = Date.now() + 30_000;
        this.failure = 'EMBEDDING_TIMEOUT';
        this.stopWorker(); this.changed();
      }, Math.max(timeoutMs, 60_000));
      deadline.unref?.();
      this.pending.set(id, { child, resolve, reject, timer, deadline, settled: false });
      const failed = () => {
        const job = this.pending.get(id);
        if (!job || job.child !== child) return;
        clearTimeout(job.timer); clearTimeout(job.deadline); this.pending.delete(id);
        if (!job.settled) reject(new Error('EMBEDDING_WORKER_EXITED'));
      };
      try { child.send({ id, texts }, error => { if (error) failed(); }); } catch { failed(); }
    });
  }

  /** Unit vectors, or null when the model is off or did not answer in time (callers fall back to keywords). */
  async embed(texts: string[], kind: 'query' | 'passage', timeoutMs = 8_000): Promise<Float32Array[] | null> {
    if (!texts.length || !this.usable()) return null;
    const prefix = kind === 'query' ? BOT_MEMORY_EMBEDDING_MODEL.queryPrefix : BOT_MEMORY_EMBEDDING_MODEL.passagePrefix;
    const cacheKey = kind === 'query' && texts.length === 1 ? createHash('sha256').update(prefix + texts[0]).digest('hex') : null;
    const cached = cacheKey ? this.queryCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > Date.now()) return [cached.vector];
    try {
      const vectors = await this.embedder(texts.map(text => prefix + text), timeoutMs);
      if (!this.usable() || vectors.length !== texts.length || !vectors.every(vector => vector instanceof Float32Array
        && vector.length === BOT_MEMORY_EMBEDDING_MODEL.dimensions && vector.every(Number.isFinite))) return null;
      if (cacheKey) {
        this.queryCache.delete(cacheKey);
        this.queryCache.set(cacheKey, { vector: vectors[0], expiresAt: Date.now() + 60_000 });
        while (this.queryCache.size > 32) this.queryCache.delete(this.queryCache.keys().next().value!);
      }
      return vectors;
    } catch { return null; }
  }

  /**
   * Memories whose meaning matches the query, best first. Only memories that already have a current
   * vector take part; the rest are indexed in the background and still found by keywords.
   */
  async similar<T extends BotMemoryItem>(workspaceId: string, nodeId: string, items: readonly T[], query: string, limit = 20): Promise<Array<{ document: T; similarity: number }>> {
    if (!items.length || !query.trim() || !this.usable()) return [];
    const [queryVector] = await this.embed([query.slice(0, 1_000)], 'query', 4_000) ?? [];
    if (!queryVector) return [];
    const vectors = await botMemoryRepository.vectors(workspaceId, nodeId, BOT_MEMORY_EMBEDDING_MODEL.id, items.map(item => item.id));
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

  markDirty(): void { this.dirty = true; this.dirtySignals += 1; this.indexCursors.clear(); }

  /** The background sweep: indexes only after something changed, until nothing is left. */
  async indexIfNeeded(batch = 32): Promise<number> {
    if (!this.dirty || !this.usable() || this.indexing) return 0;
    const generation = this.dirtySignals;
    const indexed = await this.indexPending(batch);
    if (indexed < batch && !this.indexFailed && generation === this.dirtySignals) this.dirty = false;
    return indexed;
  }

  /** Gives vectors to new or edited memories, a few at a time, while the model is on. */
  async indexPending(batch = 32): Promise<number> {
    if (this.indexing || !this.usable()) return 0;
    this.indexing = true;
    this.indexFailed = false;
    let indexed = 0;
    try {
      const generation = this.dirtySignals;
      let pages = 0;
      for (const { workspaceId, nodeId } of await botMemoryRepository.nodes()) {
        if (indexed >= batch || pages >= 4) { this.indexFailed = true; break; }
        const key = `${workspaceId}:${nodeId}`;
        while (indexed < batch && pages < 4) {
          const items = await botMemoryRepository.activePage(workspaceId, nodeId, this.indexCursors.get(key) ?? null);
          pages += 1;
          const vectors = await botMemoryRepository.vectors(workspaceId, nodeId, BOT_MEMORY_EMBEDDING_MODEL.id, items.map(item => item.id));
          const stale = items.filter(item => vectors.get(item.id)?.hash !== passageHash(item)).slice(0, batch - indexed);
          if (stale.length) {
            const embedded = await this.embed(stale.map(memoryPassage), 'passage', 60_000);
            if (!embedded) { this.indexFailed = true; return indexed; }
            for (const [index, item] of stale.entries()) {
              await botMemoryRepository.saveVector({ memoryId: item.id, workspaceId, nodeId, model: BOT_MEMORY_EMBEDDING_MODEL.id, hash: passageHash(item), vector: embedded[index] });
              indexed += 1;
            }
          }
          if (generation !== this.dirtySignals) { this.indexCursors.delete(key); this.indexFailed = true; break; }
          if (stale.length && indexed >= batch) {
            this.indexCursors.set(key, stale.at(-1)!.id); this.indexFailed = true; break;
          }
          if (items.length < 128) { this.indexCursors.delete(key); break; }
          this.indexCursors.set(key, items.at(-1)!.id);
          if (pages >= 4) this.indexFailed = true;
        }
      }
    } finally { this.indexing = false; }
    return indexed;
  }
}

const globalRef = globalThis as unknown as { __orkestraiBotMemorySemanticService?: BotMemorySemanticService };
export const botMemorySemanticService = (globalRef.__orkestraiBotMemorySemanticService ??= new BotMemorySemanticService());
