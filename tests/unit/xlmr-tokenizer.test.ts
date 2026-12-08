import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM module run by the embedding worker
import { createXlmrTokenizer } from '$lib/modules/agent-room/infrastructure/embeddings/xlmr-tokenizer.mjs';

/** A tiny Unigram vocabulary: <s> <pad> </s> <unk> then scored pieces. */
const tiny = (vocab: Array<[string, number]>, normalizers: object[] = [{ type: 'Replace', pattern: { Regex: ' {2,}' }, content: ' ' }]) => createXlmrTokenizer({
  normalizer: { type: 'Sequence', normalizers },
  pre_tokenizer: { type: 'Metaspace', replacement: '▁', add_prefix_space: true },
  model: { type: 'Unigram', unk_id: 3, vocab: [['<s>', 0], ['<pad>', 0], ['</s>', 0], ['<unk>', 0], ...vocab] },
  added_tokens: [{ id: 0, content: '<s>', special: true }, { id: 2, content: '</s>', special: true }, { id: 3, content: '<unk>', special: true }],
});

describe('XLM-R Unigram tokenizer', () => {
  it('picks the most probable segmentation of each space-separated word', () => {
    const tokenizer = tiny([['▁an', -2], ['▁aniversario', -3], ['iversario', -4], ['▁', -5], ['a', -6], ['n', -6], ['i', -6], ['o', -6]]);
    // One long piece beats several shorter ones.
    expect(tokenizer.encode('aniversario')).toEqual([0, 5, 2]);
    expect(tokenizer.encode('an an')).toEqual([0, 4, 4, 2]);
  });

  it('collapses repeated spaces, fuses unknown characters into one <unk> and keeps special tokens', () => {
    const tokenizer = tiny([['▁a', -1], ['▁', -2], ['a', -3]]);
    expect(tokenizer.encode('a    a')).toEqual([0, 4, 4, 2]);
    expect(tokenizer.encode('a 😀😀')).toEqual([0, 4, 5, 3, 2]);
    expect(tokenizer.encode('<s>a')).toEqual([0, 0, 4, 2]);
  });

  it('truncates to the model limit including <s> and </s>', () => {
    const tokenizer = tiny([['▁a', -1]]);
    const ids = tokenizer.encode('a '.repeat(600), 512);
    expect(ids).toHaveLength(512);
    expect(ids[0]).toBe(0);
    expect(ids.at(-1)).toBe(2);
  });

  it('refuses tokenizers it does not implement instead of guessing', () => {
    expect(() => createXlmrTokenizer({ model: { type: 'BPE', unk_id: 0, vocab: [] } })).toThrow('EMBEDDING_TOKENIZER_UNSUPPORTED');
  });

  // The real tokenizer is a 17 MB download: compared when available (ORKESTRAI_TEST_EMBEDDING_DIR), skipped otherwise.
  const directory = process.env.ORKESTRAI_TEST_EMBEDDING_DIR ?? '';
  it.skipIf(!directory || !existsSync(join(directory, 'tokenizer.json')))('matches the reference tokenizers library on the multilingual model', () => {
    const tokenizer = createXlmrTokenizer(JSON.parse(readFileSync(join(directory, 'tokenizer.json'), 'utf8')));
    const { cases } = JSON.parse(readFileSync(join(process.cwd(), 'tests', 'fixtures', 'xlmr-tokenizer-parity.json'), 'utf8')) as { cases: Array<{ text: string; ids: number[] }> };
    for (const { text, ids } of cases) expect(tokenizer.encode(text, 100_000)).toEqual(ids);
  });
});
