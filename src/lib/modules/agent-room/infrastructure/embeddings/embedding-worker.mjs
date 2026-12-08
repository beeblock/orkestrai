// Embedding worker for bot memory. Runs as a forked child (real Node or Electron's Node mode)
// with the multilingual model in EMBEDDING_MODEL_DIR, on the WebAssembly build of ONNX Runtime:
// no native module, the same on macOS, Windows and Linux. It turns texts into unit-length
// vectors and exits after a few idle minutes or when its parent goes away.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { createXlmrTokenizer } from './xlmr-tokenizer.mjs';

const IDLE_MS = 5 * 60_000;
const MAX_TOKENS = 512;
const directory = process.env.EMBEDDING_MODEL_DIR ?? '';
ort.env.wasm.numThreads = 1;

/** @type {Promise<{ tokenizer: ReturnType<typeof createXlmrTokenizer>, session: ort.InferenceSession }> | null} */
let loading = null;
function load() {
  loading ??= (async () => {
    const tokenizer = createXlmrTokenizer(JSON.parse(await readFile(join(directory, 'tokenizer.json'), 'utf8')));
    const session = await ort.InferenceSession.create(await readFile(join(directory, 'model.onnx')), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { tokenizer, session };
  })();
  return loading;
}

/** Mean of the token vectors (attention-weighted), then unit length. @param {string} text */
async function embed(text) {
  const { tokenizer, session } = await load();
  const ids = tokenizer.encode(text, MAX_TOKENS);
  const shape = [1, ids.length];
  /** @type {Record<string, ort.Tensor>} */
  const feeds = {
    input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, id => BigInt(id)), shape),
    attention_mask: new ort.Tensor('int64', new BigInt64Array(ids.length).fill(1n), shape),
  };
  if (session.inputNames.includes('token_type_ids')) feeds.token_type_ids = new ort.Tensor('int64', new BigInt64Array(ids.length), shape);
  const outputs = await session.run(feeds);
  const hidden = outputs.last_hidden_state ?? outputs[session.outputNames[0]];
  const [, tokens, dimensions] = hidden.dims;
  const data = /** @type {Float32Array} */ (hidden.data);
  const vector = new Float32Array(dimensions);
  for (let token = 0; token < tokens; token += 1) for (let index = 0; index < dimensions; index += 1) vector[index] += data[token * dimensions + index];
  let norm = 0;
  for (let index = 0; index < dimensions; index += 1) { vector[index] /= tokens; norm += vector[index] * vector[index]; }
  norm = Math.sqrt(norm) || 1;
  for (let index = 0; index < dimensions; index += 1) vector[index] /= norm;
  return vector;
}

let timer = setTimeout(() => process.exit(0), IDLE_MS);
process.on('disconnect', () => process.exit(0));
process.on('message', async (/** @type {{ id: number, texts: string[] }} */ message) => {
  clearTimeout(timer);
  try {
    const vectors = [];
    for (const text of message.texts) vectors.push(await embed(String(text)));
    process.send?.({ id: message.id, ok: true, vectors });
  } catch (error) {
    process.send?.({ id: message.id, ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'EMBEDDING_FAILED' });
  } finally {
    timer = setTimeout(() => process.exit(0), IDLE_MS);
  }
});
