import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * The multilingual sentence-embedding model behind meaning-based memory search: multilingual-e5-small
 * (int8 ONNX export), pinned to an exact revision and verified by size and SHA-256. It understands
 * Portuguese, English and Spanish, among others, and runs locally on the CPU.
 */
const REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
const BASE = `https://huggingface.co/Xenova/multilingual-e5-small/resolve/${REVISION}`;
export const BOT_MEMORY_EMBEDDING_MODEL = {
  id: 'multilingual-e5-small-int8-761b726',
  dimensions: 384,
  /** e5 models expect these prefixes on searches and stored passages. */
  queryPrefix: 'query: ',
  passagePrefix: 'passage: ',
  files: [
    { name: 'model.onnx', url: `${BASE}/onnx/model_quantized.onnx`, bytes: 118_308_185, sha256: 'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193' },
    { name: 'tokenizer.json', url: `${BASE}/tokenizer.json`, bytes: 17_082_730, sha256: '0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39' },
  ],
} as const;
export const BOT_MEMORY_EMBEDDING_BYTES = BOT_MEMORY_EMBEDDING_MODEL.files.reduce((sum, file) => sum + file.bytes, 0);

export function embeddingModelDir(): string {
  const base = process.env.ORKESTRAI_DATA_DIR ?? join(process.cwd(), 'storage');
  return join(base, 'embeddings', BOT_MEMORY_EMBEDDING_MODEL.id);
}

/** Every file was downloaded and verified (the marker is written last). */
export function embeddingModelReady(): boolean {
  const dir = embeddingModelDir();
  return existsSync(join(dir, '.complete')) && BOT_MEMORY_EMBEDDING_MODEL.files.every(file => existsSync(join(dir, file.name)));
}

/**
 * Downloads the model files one by one into the model folder. Each file is streamed to a `.part`
 * file, checked for its exact size and SHA-256 and only then renamed; any failure leaves no usable
 * file behind. `onProgress` receives 0-100 over the whole download.
 */
export async function downloadEmbeddingModel(onProgress: (percent: number) => void, signal: AbortSignal): Promise<void> {
  const boundedSignal = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]);
  const dir = embeddingModelDir();
  mkdirSync(dir, { recursive: true });
  rmSync(join(dir, '.complete'), { force: true });
  let done = 0;
  for (const file of BOT_MEMORY_EMBEDDING_MODEL.files) {
    const target = join(dir, file.name), partial = `${target}.part`;
    rmSync(partial, { force: true });
    boundedSignal.throwIfAborted();
    const response = await fetch(file.url, { redirect: 'follow', signal: boundedSignal });
    if (!response.ok || !response.body) throw new Error('EMBEDDING_DOWNLOAD_FAILED');
    const hash = createHash('sha256');
    let received = 0;
    try {
      // pipeline owns every stream error, including ENOSPC/EACCES and errors
      // while waiting for backpressure; none becomes an unhandled Core error.
      await pipeline(Readable.fromWeb(response.body as never), new Transform({
        transform(chunk, _encoding, callback) {
          try {
            received += chunk.byteLength;
            if (received > file.bytes) throw new Error('EMBEDDING_DOWNLOAD_INVALID');
            hash.update(chunk);
            onProgress(Math.min(99, Math.floor(((done + received) / BOT_MEMORY_EMBEDDING_BYTES) * 100)));
            callback(null, chunk);
          } catch (error) { callback(error as Error); }
        },
      }), createWriteStream(partial, { flags: 'wx', mode: 0o600 }), { signal: boundedSignal });
      if (received !== file.bytes || hash.digest('hex') !== file.sha256) throw new Error('EMBEDDING_DOWNLOAD_INVALID');
      renameSync(partial, target);
    } finally {
      rmSync(partial, { force: true });
    }
    done += file.bytes;
  }
  boundedSignal.throwIfAborted();
  const marker = join(dir, '.complete.part');
  rmSync(marker, { force: true });
  writeFileSync(marker, `${BOT_MEMORY_EMBEDDING_MODEL.id}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(marker, join(dir, '.complete'));
  onProgress(100);
}

export function removeEmbeddingModel(): void {
  rmSync(embeddingModelDir(), { recursive: true, force: true });
}

export function embeddingWorkerPath(): string {
  return join(process.cwd(), 'src', 'lib', 'modules', 'agent-room', 'infrastructure', 'embeddings', 'embedding-worker.mjs');
}
