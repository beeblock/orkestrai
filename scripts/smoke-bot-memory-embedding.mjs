/** Runs the optional memory model from the actual packaged Electron runtime. Test data only. */
import { fork } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { downloadEmbeddingModel, embeddingModelDir } from '../src/lib/modules/agent-room/infrastructure/embeddings/EmbeddingModel.ts';

const [runtime, appRoot] = process.argv.slice(2);
assert(runtime && appRoot, 'Usage: node scripts/smoke-bot-memory-embedding.mjs <Electron binary> <app root>');
const root = await mkdtemp(join(tmpdir(), 'orkestrai-embedding-package-'));
const previous = process.env.ORKESTRAI_DATA_DIR;
process.env.ORKESTRAI_DATA_DIR = root;
let child;
try {
  await downloadEmbeddingModel(() => undefined, AbortSignal.timeout(300_000));
  child = fork(resolve(appRoot, 'src/lib/modules/agent-room/infrastructure/embeddings/embedding-worker.mjs'), [], {
    execPath: resolve(runtime), cwd: resolve(appRoot), execArgv: ['--max-old-space-size=512'], serialization: 'advanced',
    env: Object.fromEntries([...['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'].flatMap(name => process.env[name] ? [[name, process.env[name]]] : []),
      ['ELECTRON_RUN_AS_NODE', '1'], ['EMBEDDING_MODEL_DIR', embeddingModelDir()]]),
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  const vectors = await new Promise((accept, reject) => {
    const timer = setTimeout(() => reject(new Error('Packaged embedding timed out')), 120_000);
    const fail = error => { clearTimeout(timer); reject(error); };
    child.once('error', fail); child.once('exit', code => fail(new Error(`Embedding worker exited: ${code}`)));
    child.once('message', result => {
      clearTimeout(timer);
      if (!result.ok) return reject(new Error(`Embedding runtime failed: ${result.error}`));
      accept(result.vectors);
    });
    child.send({ id: 1, texts: ['query: when is my birthday?', 'passage: O aniversário do dono é em 3 de março.', 'passage: A loja vende pneus e troca o óleo.'] });
  });
  assert.equal(vectors.length, 3);
  for (const vector of vectors) {
    assert(vector instanceof Float32Array && vector.length === 384 && vector.every(Number.isFinite));
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    assert(Math.abs(norm - 1) < 0.001);
  }
  const cosine = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  assert(cosine(vectors[0], vectors[1]) > cosine(vectors[0], vectors[2]) + 0.02);
  console.log(`Packaged memory embedding passed (${process.platform}/${process.arch}, 384 finite normalized dimensions, cross-language recall).`);
} finally {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill(); await exited;
  }
  if (previous === undefined) delete process.env.ORKESTRAI_DATA_DIR; else process.env.ORKESTRAI_DATA_DIR = previous;
  await rm(root, { recursive: true, force: true });
}
