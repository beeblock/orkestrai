// Tokenizer of the XLM-RoBERTa family (SentencePiece Unigram), read from a Hugging Face
// tokenizer.json: Precompiled (SentencePiece charsmap) + Replace normalizers, Metaspace
// pre-tokenizer, Unigram model and the <s> … </s> template. It reproduces the reference
// `tokenizers` library for the multilingual embedding model used by bot memory. Plain ESM
// so the embedding worker runs it directly under Node or Electron's Node mode.

const UNK_PENALTY = 10;
const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' });
const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** SentencePiece's precompiled character map: a double-array trie over UTF-8 bytes. */
export class PrecompiledNormalizer {
  /** @param {string} base64 */
  constructor(base64) {
    const bytes = Uint8Array.from(Buffer.from(base64, 'base64'));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const trieSize = view.getUint32(0, true);
    this.array = new Uint32Array(trieSize / 4);
    for (let index = 0; index < this.array.length; index += 1) this.array[index] = view.getUint32(4 + index * 4, true);
    this.normalized = bytes.subarray(4 + trieSize);
    /** @type {Map<string, string | null>} */
    this.cache = new Map();
  }

  /** First (shortest) mapped prefix of the chunk, as the reference implementation does. @param {string} chunk */
  transform(chunk) {
    const cached = this.cache.get(chunk);
    if (cached !== undefined) return cached;
    let result = null;
    let position = 0;
    let unit = this.array[position];
    position ^= offset(unit);
    for (const byte of encoder.encode(chunk)) {
      if (byte === 0) break;
      position ^= byte;
      unit = this.array[position];
      if (unit === undefined || label(unit) !== byte) break;
      position ^= offset(unit);
      if (hasLeaf(unit)) {
        const start = this.array[position] & 0x7fffffff;
        let end = start;
        while (end < this.normalized.length && this.normalized[end] !== 0) end += 1;
        result = decoder.decode(this.normalized.subarray(start, end));
        break;
      }
    }
    if (this.cache.size < 50_000) this.cache.set(chunk, result);
    return result;
  }

  /** @param {string} text */
  normalize(text) {
    let output = '';
    for (const { segment } of graphemes.segment(text)) {
      if (encoder.encode(segment).length < 6) {
        const whole = this.transform(segment);
        if (whole !== null) { output += whole; continue; }
      }
      for (const character of segment) output += this.transform(character) ?? character;
    }
    return output;
  }
}
/** @param {number} unit */
const hasLeaf = unit => ((unit >>> 8) & 1) === 1;
/** @param {number} unit */
const label = unit => (unit & 0x800000ff) >>> 0;
/** @param {number} unit */
const offset = unit => (unit >>> 10) << ((unit & 512) >>> 6);

/**
 * @param {{ normalizer?: any, pre_tokenizer?: any, model: { type: string, unk_id: number, vocab: Array<[string, number]> }, added_tokens?: Array<{ id: number, content: string, special?: boolean }> }} json
 */
export function createXlmrTokenizer(json) {
  if (json.model?.type !== 'Unigram' || !Array.isArray(json.model.vocab)) throw new Error('EMBEDDING_TOKENIZER_UNSUPPORTED');
  const normalizers = json.normalizer?.type === 'Sequence' ? json.normalizer.normalizers : json.normalizer ? [json.normalizer] : [];
  /** @type {Array<(text: string) => string>} */
  const steps = normalizers.map((/** @type {any} */ step) => {
    if (step.type === 'Precompiled') { const precompiled = new PrecompiledNormalizer(step.precompiled_charsmap); return (/** @type {string} */ text) => precompiled.normalize(text); }
    if (step.type === 'Replace' && step.pattern?.Regex !== undefined) { const pattern = new RegExp(step.pattern.Regex, 'gu'); return (/** @type {string} */ text) => text.replace(pattern, step.content); }
    if (step.type === 'Replace' && step.pattern?.String !== undefined) return (/** @type {string} */ text) => text.split(step.pattern.String).join(step.content);
    if (step.type === 'NFKC') return (/** @type {string} */ text) => text.normalize('NFKC');
    throw new Error('EMBEDDING_TOKENIZER_UNSUPPORTED');
  });
  const replacement = json.pre_tokenizer?.replacement ?? '▁';
  const prepend = json.pre_tokenizer?.add_prefix_space !== false && json.pre_tokenizer?.prepend_scheme !== 'never';
  const vocab = new Map();
  let minScore = Infinity, longest = 1;
  json.model.vocab.forEach(([piece, score], id) => {
    if (!vocab.has(piece)) vocab.set(piece, { id, score });
    if (score < minScore) minScore = score;
    longest = Math.max(longest, [...piece].length);
  });
  const unkId = json.model.unk_id;
  const unkScore = minScore - UNK_PENALTY;
  const special = (json.added_tokens ?? []).filter(token => token.special);
  const specialIds = new Map(special.map(token => [token.content, token.id]));
  const specialPattern = special.length ? new RegExp(`(${special.map(token => token.content.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'u') : null;
  const bos = specialIds.get('<s>') ?? 0, eos = specialIds.get('</s>') ?? 2;
  /** @type {Map<string, number[]>} */
  const cache = new Map();

  /** Viterbi over code points, fusing consecutive unknown characters into one <unk>. @param {string} word */
  function unigram(word) {
    const cached = cache.get(word);
    if (cached) return cached;
    const characters = [...word];
    const size = characters.length;
    /** @type {Array<{ score: number, start: number, id: number }>} */
    const best = Array.from({ length: size + 1 }, () => ({ score: 0, start: -1, id: -1 }));
    for (let start = 0; start < size; start += 1) {
      const base = best[start].score;
      let single = false;
      let piece = '';
      for (let length = 1; length <= Math.min(longest, size - start); length += 1) {
        piece += characters[start + length - 1];
        const entry = vocab.get(piece);
        if (!entry) continue;
        const target = best[start + length];
        const candidate = entry.score + base;
        if (target.start < 0 || candidate > target.score) best[start + length] = { score: candidate, start, id: entry.id };
        if (length === 1) single = true;
      }
      if (!single) {
        const target = best[start + 1];
        const candidate = unkScore + base;
        if (target.start < 0 || candidate > target.score) best[start + 1] = { score: candidate, start, id: unkId };
      }
    }
    /** @type {number[]} */
    const ids = [];
    let previousUnknown = false;
    for (let end = size; end > 0;) {
      const node = best[end];
      if (node.id === unkId) { if (!previousUnknown) ids.push(unkId); previousUnknown = true; }
      else { ids.push(node.id); previousUnknown = false; }
      end = node.start;
    }
    ids.reverse();
    if (cache.size < 20_000) cache.set(word, ids);
    return ids;
  }

  /** @param {string} text */
  function segment(text) {
    let normalized = text;
    for (const step of steps) normalized = step(normalized);
    normalized = normalized.replaceAll(' ', replacement);
    if (prepend && !normalized.startsWith(replacement)) normalized = replacement + normalized;
    if (!normalized) return [];
    return normalized.split(new RegExp(`(?=${replacement})`, 'u')).filter(Boolean).flatMap(unigram);
  }

  return {
    vocabSize: json.model.vocab.length,
    /** Token ids with <s> … </s>, truncated to `maxTokens` in total. @param {string} text @param {number} [maxTokens] */
    encode(text, maxTokens = 512) {
      /** @type {number[]} */
      const ids = [];
      for (const part of specialPattern ? text.split(specialPattern) : [text]) {
        if (!part) continue;
        const id = specialIds.get(part);
        if (id !== undefined) ids.push(id); else ids.push(...segment(part));
      }
      return [bos, ...ids.slice(0, Math.max(0, maxTokens - 2)), eos];
    },
  };
}
