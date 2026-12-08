import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ fork: vi.fn(), ready: true, download: vi.fn(), remove: vi.fn() }));
vi.mock('node:child_process', () => ({ fork: state.fork }));
vi.mock('$lib/modules/agent-room/infrastructure/embeddings/EmbeddingModel.js', () => ({
  BOT_MEMORY_EMBEDDING_BYTES: 135_390_915,
  BOT_MEMORY_EMBEDDING_MODEL: { id: 'fixture', dimensions: 384, queryPrefix: 'query: ', passagePrefix: 'passage: ' },
  downloadEmbeddingModel: state.download, removeEmbeddingModel: state.remove,
  embeddingModelReady: () => state.ready, embeddingModelDir: () => '/isolated/models', embeddingWorkerPath: () => '/isolated/worker.mjs',
}));
import { BotMemorySemanticService } from '$lib/modules/agent-room/application/services/BotMemorySemanticService.js';

class Worker extends EventEmitter {
  connected = true;
  stderr = null;
  send = vi.fn((_message: unknown, callback?: (error: Error | null) => void) => callback?.(null));
  kill = vi.fn(() => { this.connected = false; return true; });
  answer(index = 0) {
    const message = this.send.mock.calls[index][0] as { id: number };
    const vector = new Float32Array(384); vector[0] = 1;
    this.emit('message', { id: message.id, ok: true, vectors: [vector] });
  }
}

describe('bounded bot memory worker lifecycle', () => {
  const workers: Worker[] = [], services: BotMemorySemanticService[] = [];
  const service = () => { const item = new BotMemorySemanticService(); services.push(item); return item; };
  beforeEach(() => {
    vi.clearAllMocks(); state.ready = true;
    state.fork.mockImplementation(() => { const child = new Worker(); workers.push(child); return child; });
    state.download.mockImplementation(async () => { state.ready = true; });
    state.remove.mockImplementation(() => { state.ready = false; });
  });
  afterEach(async () => {
    for (const item of services.splice(0)) await item.disable();
    workers.length = 0; vi.useRealTimers(); vi.unstubAllEnvs();
  });

  it('does not build an inference backlog after a caller times out', async () => {
    vi.useFakeTimers();
    const item = service();
    const first = item.embed(['first'], 'query', 10);
    await vi.advanceTimersByTimeAsync(10);
    expect(await first).toBeNull();
    expect(await item.embed(['second'], 'query', 10)).toBeNull();
    expect(workers[0].send).toHaveBeenCalledTimes(1);
    workers[0].answer(); // the cold model is now warm, without holding the caller
    const next = item.embed(['second'], 'query', 10);
    workers[0].answer(1);
    expect((await next)?.[0][0]).toBe(1);
    expect(state.fork).toHaveBeenCalledOnce();
  });

  it('terminates a hung worker at its hard deadline instead of keeping CPU work alive', async () => {
    vi.useFakeTimers();
    const item = service();
    const result = item.embed(['first'], 'query', 10);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await result).toBeNull();
    expect(workers[0].kill).toHaveBeenCalledOnce();
    expect(item.status()).toMatchObject({ state: 'failed', error: 'EMBEDDING_TIMEOUT' });
    expect(await item.embed(['another'], 'query', 10)).toBeNull();
    expect(state.fork).toHaveBeenCalledOnce();
  });

  it('replaces a failed model loader instead of retaining its rejected initialization forever', async () => {
    vi.useFakeTimers();
    const item = service();
    const first = item.embed(['first'], 'query');
    const message = workers[0].send.mock.calls[0][0] as { id: number };
    workers[0].emit('message', { id: message.id, ok: false, error: 'temporary model initialization failure' });
    expect(await first).toBeNull();
    expect(workers[0].kill).toHaveBeenCalledOnce();
    expect(item.status()).toMatchObject({ state: 'failed', error: 'EMBEDDING_FAILED' });
    expect(await item.embed(['next'], 'query')).toBeNull();
    expect(state.fork).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    const next = item.embed(['next'], 'query');
    workers[1].answer();
    expect(await next).not.toBeNull();
    expect(item.status().state).toBe('ready');
  });

  it('contains fork errors and never inherits server loaders or unrelated secrets', async () => {
    vi.stubEnv('NODE_OPTIONS', '--import=/server-only-loader.mjs');
    vi.stubEnv('ORKESTRAI_TEST_SECRET', 'fixture-only');
    const item = service();
    const result = item.embed(['first'], 'query');
    const options = state.fork.mock.calls[0][2];
    expect(options.execArgv).toEqual(['--max-old-space-size=512']);
    expect(options.env.NODE_OPTIONS).toBeUndefined();
    expect(options.env.ORKESTRAI_TEST_SECRET).toBeUndefined();
    expect(options.env.ELECTRON_RUN_AS_NODE).toBe('1');
    workers[0].emit('error', new Error('EMFILE'));
    expect(await result).toBeNull();
  });

  it('does not let an old worker exit reject a newer worker request', async () => {
    const item = service();
    const old = item.embed(['old'], 'query');
    await item.disable(); expect(await old).toBeNull();
    state.ready = true;
    const current = item.embed(['new'], 'query');
    workers[0].emit('exit', 0);
    workers[1].answer();
    expect((await current)?.[0][0]).toBe(1);
  });

  it('reuses a bounded query embedding across recall sections', async () => {
    const item = service();
    const first = item.embed(['same query'], 'query');
    workers[0].answer();
    expect(await first).not.toBeNull();
    expect(await item.embed(['same query'], 'query')).not.toBeNull();
    expect(workers[0].send).toHaveBeenCalledOnce();
  });

  it('finishes cancellation and removal before a later enable starts downloading', async () => {
    state.ready = false;
    const order: string[] = [];
    let release!: () => void;
    state.download.mockImplementationOnce(() => { order.push('first download'); return new Promise<void>(resolve => { release = resolve; }); })
      .mockImplementationOnce(async () => { order.push('second download'); state.ready = true; });
    state.remove.mockImplementation(() => { order.push('remove'); state.ready = false; });
    const item = service();
    item.enable(); await Promise.resolve();
    const disabled = item.disable();
    item.enable();
    expect(order).toEqual(['first download']);
    release(); await disabled;
    await vi.waitFor(() => expect(item.status().state).toBe('ready'));
    expect(order).toEqual(['first download', 'remove', 'second download']);
  });
});
