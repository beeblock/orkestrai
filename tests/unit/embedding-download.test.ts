import { Writable } from 'node:stream';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const state = vi.hoisted(() => ({ failWrites: false }));
vi.mock('node:fs', async original => {
  const actual = await original<typeof import('node:fs')>();
  return { ...actual, createWriteStream: (...args: Parameters<typeof actual.createWriteStream>) => state.failWrites
    ? new Writable({ write(_chunk, _encoding, callback) { callback(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' })); } })
    : actual.createWriteStream(...args) };
});
import { downloadEmbeddingModel, embeddingModelDir } from '$lib/modules/agent-room/infrastructure/embeddings/EmbeddingModel.js';

const roots: string[] = [];
afterEach(async () => { state.failWrites = false; vi.unstubAllGlobals(); vi.unstubAllEnvs(); for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

it('contains disk write errors and leaves neither a partial file nor a ready model', async () => {
  const root = await mkdtemp(join(tmpdir(), 'embedding-write-failure-')); roots.push(root);
  vi.stubEnv('ORKESTRAI_DATA_DIR', root);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(1024))));
  state.failWrites = true;
  await expect(downloadEmbeddingModel(() => {}, new AbortController().signal)).rejects.toThrow('ENOSPC');
  expect(await readdir(embeddingModelDir())).toEqual([]);
});

it('cancels a stalled response and removes its partial file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'embedding-cancel-')); roots.push(root);
  vi.stubEnv('ORKESTRAI_DATA_DIR', root);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(16)); } }))));
  const controller = new AbortController();
  const result = downloadEmbeddingModel(() => controller.abort(), controller.signal);
  await expect(result).rejects.toThrow();
  expect(await readdir(embeddingModelDir())).toEqual([]);
});
