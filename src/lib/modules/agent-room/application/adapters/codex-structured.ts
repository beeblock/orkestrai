import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { StructuredAgentProcess, type StructuredAgentDriver, type StructuredTurn, type StructuredTurnUsage } from '../../infrastructure/pty/StructuredAgentProcess.ts';
import { spawnStructuredAgent, stopStructuredAgent } from './structured-launch.js';
import type { StructuredAgentOptions } from './structured-types.js';
import { BotStructuredDriver } from './public-bot-structured.js';

type Json = Record<string, unknown>;
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
type CodexTokens = { input: number; cached: number; output: number; total: number };
const ZERO_TOKENS: CodexTokens = { input: 0, cached: 0, output: 0, total: 0 };

/** One `TokenUsageBreakdown` of `thread/tokenUsage/updated`; null unless every counter is a whole number. */
export function codexTokens(value: unknown): CodexTokens | null {
  const breakdown = object(value);
  const whole = (key: string) => typeof breakdown[key] === 'number' && Number.isSafeInteger(breakdown[key]) && (breakdown[key] as number) >= 0 ? breakdown[key] as number : null;
  const input = whole('inputTokens'), cached = whole('cachedInputTokens'), output = whole('outputTokens'), total = whole('totalTokens');
  return input === null || cached === null || output === null || total === null ? null : { input, cached, output, total };
}

/**
 * Codex reports thread-cumulative totals plus the last response. A turn is the
 * difference between its final total and the total before it: zero for a new
 * thread or the previous turn's total when this process saw it. A resumed
 * thread without that baseline stays unknown: its first update may repeat an
 * earlier response, and `last` does not identify every response of this turn.
 */
export class CodexTurnUsage {
  private base: CodexTokens | null;
  private latest: CodexTokens | null = null;
  constructor(base: CodexTokens | null) { this.base = base; }
  update(tokenUsage: unknown): void {
    const info = object(tokenUsage), total = codexTokens(info.total);
    if (!total) return;
    if (this.base && (total.input < this.base.input || total.cached < this.base.cached || total.output < this.base.output || total.total < this.base.total)) this.base = null;
    this.latest = total;
  }
  get total(): CodexTokens | null { return this.latest; }
  result(): StructuredTurnUsage | null {
    if (!this.base || !this.latest) return null;
    const input = this.latest.input - this.base.input, cached = this.latest.cached - this.base.cached, output = this.latest.output - this.base.output;
    if (input < 0 || cached < 0 || output < 0 || input + output === 0) return null;
    return { inputTokens: input, outputTokens: output, cachedInputTokens: cached };
  }
}

/** Codex's documented JSON-RPC transport. There is no terminal input here. */
export class CodexStructuredDriver implements StructuredAgentDriver {
  private child: ChildProcessWithoutNullStreams | null = null;
  private initialized: Promise<void> | null = null;
  private id = 0;
  private buffer = '';
  private readonly pending = new Map<number, { resolve: (value: Json) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private notification: ((method: string, params: Json) => void) | null = null;
  private failure: ((error: Error) => void) | null = null;
  private readonly loaded = new Set<string>();
  /** Last cumulative token total seen per thread, the baseline of its next turn. */
  private readonly threadTotals = new Map<string, CodexTokens>();
  private closed = false;
  get pid() { return this.child?.pid ?? 0; }

  constructor(private readonly options: StructuredAgentOptions,
    private readonly launch: typeof spawnStructuredAgent = spawnStructuredAgent) {}

  private start(): Promise<void> {
    if (this.closed) return Promise.reject(new Error('CODEX_APP_SERVER_CLOSED'));
    return this.initialized ??= (async () => {
      const child = this.launch('codex', ['app-server', ...this.options.launchArgs], this.options);
      this.child = child;
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (text: string) => this.read(text));
      // Never forward diagnostic stderr, which can contain MCP credentials.
      child.stderr.resume();
      child.on('error', () => this.fail(new Error('CODEX_APP_SERVER_START_FAILED')));
      child.on('exit', () => {
        if (this.child !== child) return;
        this.fail(new Error('CODEX_APP_SERVER_EXITED'));
        this.child = null; this.initialized = null; this.loaded.clear(); this.buffer = '';
      });
      // The first start of the dedicated public state database takes ~30 s (measured on
      // Codex 0.172); later starts take milliseconds. Do not fail that one cold start.
      await this.request('initialize', { clientInfo: { name: 'orkestrai', title: 'Orkestrai', version: '0.55.0-beta.1' } }, this.options.publicWorker ? 120_000 : 30_000);
      this.write({ method: 'initialized', params: {} });
      if (this.options.publicWorker) {
        const config = object((await this.request('config/read', { includeLayers: false })).config);
        const servers = object(config.mcp_servers), features = object(config.features);
        const safe = this.options.publicWorker;
        if (config.web_search !== (safe.webSearch ? 'live' : 'disabled') || config.model_catalog_json !== safe.codexCatalog || config.developer_instructions !== ''
          || config.project_doc_max_bytes !== 0 || config.include_environment_context !== false
          || safe.disabledFeatures?.some(name => features[name] !== false)
          || Object.entries(servers).some(([name, value]) => name !== safe.serverName && object(value).enabled !== false)
          || !servers[safe.serverName] || object(servers[safe.serverName]).enabled === false) {
          await stopStructuredAgent(child); throw new Error('BOT_PUBLIC_RUNTIME_UNVERIFIED');
        }
      }
    })();
  }

  private write(value: Json): void {
    if (!this.child || this.closed || this.child.exitCode !== null) throw new Error('CODEX_APP_SERVER_UNAVAILABLE');
    this.child.stdin.write(`${JSON.stringify(value)}\n`);
  }

  private request(method: string, params: Json, timeoutMs = 30_000): Promise<Json> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Object.assign(new Error(`CODEX_RPC_TIMEOUT: ${method}`), { code: 'STRUCTURED_DELIVERY_UNCONFIRMED' }));
      }, timeoutMs);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      try { this.write({ id, method, params }); } catch (error) {
        clearTimeout(timer); this.pending.delete(id); reject(error);
      }
    });
  }

  private read(text: string): void {
    this.buffer += text;
    if (Buffer.byteLength(this.buffer) > 8 * 1024 * 1024) { this.fail(new Error('CODEX_RPC_FRAME_TOO_LARGE')); this.close(); return; }
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline); this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let frame: Json;
      try { frame = object(JSON.parse(line)); } catch { this.fail(new Error('CODEX_RPC_INVALID_FRAME')); continue; }
      if (typeof frame.id === 'number' && !frame.method) {
        const pending = this.pending.get(frame.id);
        if (!pending) continue;
        this.pending.delete(frame.id); clearTimeout(pending.timer);
        if (frame.error) pending.reject(new Error(`CODEX_RPC_REJECTED: ${String(object(frame.error).code ?? 'unknown')}`));
        else pending.resolve(object(frame.result));
      } else if (typeof frame.method === 'string' && frame.id !== undefined) {
        // Unexpected approvals never become automatic permission grants.
        // The configured run policy is supplied when the thread starts.
        this.write({ id: frame.id, error: { code: -32601, message: 'Use the configured Orkestrai policy and bridge tools.' } });
      } else if (typeof frame.method === 'string') this.notification?.(frame.method, object(frame.params));
    }
  }

  private fail(error: Error): void {
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this.failure?.(error);
  }

  private async selection() {
    let model = this.options.model;
    let effort = this.options.effort;
    if (!this.options.personalBot || model && effort) return { model, effort };
    // Null RPC overrides inherit the resumed thread's old settings. Resolve
    // "Default" against this process's actual provider configuration/catalog.
    const config = object((await this.request('config/read', { includeLayers: false })).config);
    if (!model && typeof config.model === 'string') model = config.model;
    if (!effort && typeof config.model_reasoning_effort === 'string') effort = config.model_reasoning_effort;
    if (!model || !effort) {
      const result = await this.request('model/list', { includeHidden: true, limit: 100 });
      const models = Array.isArray(result.data) ? result.data.map(object) : [];
      const selected = models.find(item => model ? item.model === model || item.id === model : item.isDefault === true);
      if (!model && typeof selected?.model === 'string') model = selected.model;
      if (!effort && typeof selected?.defaultReasoningEffort === 'string') effort = selected.defaultReasoningEffort;
    }
    if (!model || model.length > 160 || !effort || effort.length > 24) throw new Error('BOT_PROVIDER_DEFAULT_UNAVAILABLE');
    return { model, effort };
  }

  async run(turn: StructuredTurn): Promise<string> {
    await this.start();
    if (turn.signal.aborted) throw new Error('STRUCTURED_TURN_CANCELLED');
    const { model, effort } = await this.selection();
    let sessionId = this.options.session(turn.conversationKey);
    const freshThread = !sessionId;
    const configuration = { cwd: this.options.cwd, approvalPolicy: 'never', sandbox: this.options.publicWorker ? 'read-only' : 'danger-full-access',
      // Private bots already carry the complete policy/persona in their base
      // instructions. Do not send the same rules and knowledge twice.
      developerInstructions: this.options.personalBot && !this.options.publicWorker ? '' : this.options.instructions, ...(model ? { model } : {}),
      ...(this.options.personalBot || this.options.publicWorker ? { baseInstructions: this.options.instructions } : {}),
      ...(this.options.publicWorker ? { ephemeral: true } : {}),
      ...(effort ? { config: { model_reasoning_effort: effort } } : {}) };
    if (!sessionId || !this.loaded.has(sessionId)) {
      const result = await this.request(sessionId ? 'thread/resume' : 'thread/start',
        { ...configuration, ...(sessionId ? { threadId: sessionId } : {}) });
      const thread = object(result.thread);
      if (typeof thread.id !== 'string' || thread.id.length > 180) throw new Error('CODEX_THREAD_INVALID');
      sessionId = thread.id;
      await this.options.saveSession(turn.conversationKey, sessionId);
      this.loaded.add(sessionId);
    }
    const threadId = sessionId;
    const metering = new CodexTurnUsage(freshThread ? ZERO_TOKENS : this.threadTotals.get(threadId) ?? null);
    let metered = false;
    const report = () => {
      if (metered) return;
      metered = true;
      const total = metering.total;
      if (total) {
        this.threadTotals.delete(threadId); this.threadTotals.set(threadId, total);
        while (this.threadTotals.size > 256) this.threadTotals.delete(this.threadTotals.keys().next().value!);
      }
      const usage = metering.result();
      if (usage) turn.usage?.(usage);
    };
    let text = '';
    let finalText = '';
    let phased = false;
    let turnId: string | null = null;
    let cancelled = false;
    let cancelDeadline: ReturnType<typeof setTimeout> | null = null;
    const early: Array<{ method: string; params: Json }> = [];
    let earlyBytes = 0;
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const done = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    void done.catch(() => undefined);
    const finish = (result: Json) => {
      report();
      if (cancelled) reject(new Error('STRUCTURED_TURN_CANCELLED'));
      else if (result.status !== 'completed') reject(new Error('CODEX_TURN_FAILED'));
      else resolve((finalText || (phased ? '' : text)).trim());
    };
    this.failure = reject;
    this.notification = (method, params) => {
      if (params.threadId !== threadId) return;
      if (!turnId) {
        earlyBytes += Buffer.byteLength(JSON.stringify(params));
        if (early.length < 256 && earlyBytes <= 8 * 1024 * 1024) early.push({ method, params });
        else reject(new Error('CODEX_EARLY_EVENT_LIMIT'));
        return;
      }
      if (params.turnId !== undefined && params.turnId !== turnId) return;
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        if (text.length + params.delta.length > 2_000_000) { reject(new Error('CODEX_OUTPUT_TOO_LARGE')); return; }
        text += params.delta; turn.output(params.delta);
      }
      if (method === 'item/completed') {
        const item = object(params.item);
        if (item.type === 'agentMessage' && (item.phase === 'commentary' || item.phase === 'final_answer')) phased = true;
        if (item.type === 'agentMessage' && typeof item.text === 'string' && item.phase !== 'commentary') finalText = item.text.slice(0, 2_000_000);
      }
      if (method === 'thread/tokenUsage/updated') metering.update(params.tokenUsage);
      if (method === 'turn/completed') {
        const result = object(params.turn);
        if (result.id === turnId) finish(result);
      }
    };
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (turnId) void this.request('turn/interrupt', { threadId, turnId }).catch(() => undefined);
      cancelDeadline = setTimeout(() => {
        const child = this.child;
        if (!child) { reject(new Error('STRUCTURED_TURN_CANCELLED')); return; }
        void stopStructuredAgent(child).then(() => reject(new Error('STRUCTURED_TURN_CANCELLED')), reject);
      }, 5_000);
      cancelDeadline.unref();
    };
    turn.signal.addEventListener('abort', cancel, { once: true });
    try {
      const result = await this.request('turn/start', { threadId, input: [{ type: 'text', text: turn.prompt }],
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}) });
      const nativeTurn = object(result.turn);
      if (typeof nativeTurn.id !== 'string') throw new Error('CODEX_TURN_INVALID');
      turnId = nativeTurn.id;
      if (turn.signal.aborted && !cancelled) cancel();
      else if (cancelled) void this.request('turn/interrupt', { threadId, turnId }).catch(() => undefined);
      turn.accepted(threadId, turnId);
      for (const event of early) this.notification(event.method, event.params);
      return await done;
    } catch (error) {
      // A failed receipt/output parser must not release the writer while its
      // native turn is still running. Observe process exit before another run.
      if (this.child) await stopStructuredAgent(this.child);
      throw error;
    } finally {
      report();
      if (cancelDeadline) clearTimeout(cancelDeadline);
      turn.signal.removeEventListener('abort', cancel);
      this.notification = null; this.failure = null;
    }
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.fail(new Error('CODEX_APP_SERVER_CLOSED'));
    if (this.child) await stopStructuredAgent(this.child);
  }
}

export const createCodexStructuredProcess = (options: StructuredAgentOptions) => new StructuredAgentProcess(new BotStructuredDriver('codex', options, input => new CodexStructuredDriver(input)));
