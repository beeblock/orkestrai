import { describe, expect, it } from 'vitest';
import {
  BOT_KNOWLEDGE_LIMITS, BOT_KNOWLEDGE_SEARCH, botKnowledgeContentMatches, botKnowledgeDisplayName, botKnowledgeExtension, decodeKnowledgeText,
  knowledgeQueryTerms, passageChunks, searchBotKnowledge, textChunks,
} from '$lib/modules/agent-room/domain/bot-knowledge.js';
import { botKnowledgeUploadSchema } from '$lib/modules/agent-room/contracts/schemas/bot-knowledge.schema.js';

const encode = (text: string) => new TextEncoder().encode(text);

describe('bot knowledge chunking', () => {
  it('cites Markdown sections, text line ranges, PDF pages, CSV rows and DOCX sections', () => {
    const markdown = textChunks('# Acme FAQ\nIntro line\n\n## Returns\nYou can return any widget within 30 days.\n```\n# not a heading\n```\n## Warranty\nTwo years.', true);
    expect(markdown.map(chunk => chunk.section)).toEqual(['Acme FAQ', 'Returns', 'Warranty']);
    expect(markdown[1].text).toContain('# not a heading');
    expect(textChunks('first\nsecond\nthird', false)).toEqual([{ locator: 'lines 1-3', text: 'first\nsecond\nthird' }]);
    const pdf = passageChunks('pdf', [{ locator: 'p.1', page: 1, text: 'Cover' }, { locator: 'p.4', page: 4, text: 'Battery life is 10 hours.' }]);
    expect(pdf.map(chunk => [chunk.locator, chunk.page])).toEqual([['page 1', 1], ['page 4', 4]]);
    const csv = passageChunks('csv', [1, 2, 3].map(row => ({ locator: `sheet1!${row}`, row, text: row === 1 ? 'A1: product | B1: price' : `A${row}: item${row} | B${row}: ${row}0` })));
    expect(csv).toEqual([{ locator: 'rows 1-3', text: 'A1: product | B1: price\nA2: item2 | B2: 20\nA3: item3 | B3: 30' }]);
    const docx = passageChunks('docx', [{ locator: 'Shipping', section: 'Shipping', text: 'Orders ship in 2 days.' }]);
    expect(docx[0]).toMatchObject({ locator: 'Shipping', section: 'Shipping' });
  });

  it('splits long passages into bounded chunks without losing text', () => {
    const long = Array.from({ length: 400 }, (_, index) => `word${index}`).join(' ');
    const chunks = textChunks(long, false);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(chunk => chunk.text.length <= 800)).toBe(true);
    expect(chunks.map(chunk => chunk.text).join(' ').split(/\s+/)).toHaveLength(400);
  });

  it('decodes UTF-8 and legacy Windows text, rejecting binary content', () => {
    expect(decodeKnowledgeText(encode('\uFEFFPreço\r\nok'))).toBe('Preço\nok');
    expect(decodeKnowledgeText(new Uint8Array([0x50, 0x72, 0x65, 0xe7, 0x6f]))).toBe('Preço');
    expect(decodeKnowledgeText(new Uint8Array([0x61, 0x00, 0x62]))).toBeNull();
  });

  it('accepts only supported extensions with matching content and keeps names path-free', () => {
    expect(['faq.PDF', 'notes.txt', 'guide.md', 'prices.csv', 'manual.docx'].map(botKnowledgeExtension)).toEqual(['pdf', 'txt', 'md', 'csv', 'docx']);
    expect(['setup.exe', 'photo.png', 'archive.zip', 'pdf', 'doc.doc'].map(botKnowledgeExtension)).toEqual([null, null, null, null, null]);
    expect(botKnowledgeContentMatches('pdf', encode('%PDF-1.7'))).toBe(true);
    expect(botKnowledgeContentMatches('pdf', encode('<html>'))).toBe(false);
    expect(botKnowledgeContentMatches('docx', new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(true);
    expect(botKnowledgeContentMatches('docx', encode('plain text'))).toBe(false);
    expect(botKnowledgeContentMatches('txt', new Uint8Array([0x61, 0]))).toBe(false);
    expect(botKnowledgeDisplayName('../../etc/passwd.md')).toBe('passwd.md');
    expect(botKnowledgeDisplayName('C:\\Users\\x\\FAQ\u202e.txt')).toBe('FAQ.txt');
    expect(botKnowledgeDisplayName('...')).toBe('document');
  });

  it('validates uploads with the same server bounds as the UI', () => {
    const nodeId = '0190a0a0-0000-7000-8000-000000000001';
    expect(BOT_KNOWLEDGE_LIMITS).toEqual({ maxFiles: 20, maxFileBytes: 10 * 1024 * 1024, maxTotalBytes: 50 * 1024 * 1024, maxCachedCharacters: 300_000 });
    expect(botKnowledgeUploadSchema.safeParse({ nodeId, file: new File(['hello'], 'faq.md') }).success).toBe(true);
    const errors = (file: File) => { const result = botKnowledgeUploadSchema.safeParse({ nodeId, file }); return result.success ? [] : result.error.issues.map(issue => issue.message); };
    expect(errors(new File(['x'], 'setup.exe'))).toContain('BOT_KNOWLEDGE_TYPE');
    expect(errors(new File([], 'empty.md'))).toContain('BOT_KNOWLEDGE_FILE_SIZE');
    expect(errors(new File([new Uint8Array(BOT_KNOWLEDGE_LIMITS.maxFileBytes + 1)], 'big.pdf'))).toContain('BOT_KNOWLEDGE_FILE_SIZE');
    expect(botKnowledgeUploadSchema.safeParse({ nodeId: 'not-a-bot', file: new File(['x'], 'faq.md') }).success).toBe(false);
  });
});

describe('bot knowledge search', () => {
  const files = [
    { id: 'faq', name: 'FAQ.md', chunks: [
      { locator: 'Returns', section: 'Returns', text: 'You can return a product within 30 days. Returns need the original receipt.' },
      { locator: 'Shipping', section: 'Shipping', text: 'Shipping takes two business days inside Brazil.' },
    ] },
    { id: 'manual', name: 'Widget manual.pdf', chunks: [
      { locator: 'page 3', page: 3, text: 'Battery: the widget battery lasts 10 hours. Charge the battery with the USB-C cable.' },
      { locator: 'page 9', page: 9, text: 'Warranty: two years for manufacturing defects. The warranty does not cover water damage.' },
    ] },
  ];

  it('ranks the passage with the query terms first and cites file, page and section', () => {
    expect(searchBotKnowledge(files, 'How long does the battery last?')[0]).toMatchObject({ fileId: 'manual', file: 'Widget manual.pdf', locator: 'page 3', page: 3 });
    const returns = searchBotKnowledge(files, 'devolução? return policy for products');
    expect(returns[0]).toMatchObject({ fileId: 'faq', section: 'Returns' });
    expect(searchBotKnowledge(files, 'warranty water damage')[0].locator).toBe('page 9');
    // Plurals and accents fold on both sides.
    expect(knowledgeQueryTerms('Garantias e preços')).toEqual(['garantia', 'preco']);
    expect(searchBotKnowledge(files, 'the of and')).toEqual([]);
    expect(searchBotKnowledge(files, 'zebra')).toEqual([]);
  });

  it('bounds the number of results, each excerpt and the total output', () => {
    const many = [{ id: 'big', name: 'big.txt', chunks: Array.from({ length: 40 }, (_, index) => ({ locator: `lines ${index}`, text: `refund ${'policy text '.repeat(70)} item ${index}` })) }];
    const defaults = searchBotKnowledge(many, 'refund policy');
    expect(defaults).toHaveLength(BOT_KNOWLEDGE_SEARCH.defaultResults);
    const capped = searchBotKnowledge(many, 'refund policy', { limit: 50 });
    expect(capped.length).toBeLessThanOrEqual(BOT_KNOWLEDGE_SEARCH.maxResults);
    for (const hit of capped) expect(hit.excerpt.length).toBeLessThanOrEqual(BOT_KNOWLEDGE_SEARCH.excerptCharacters + 2);
    expect(capped.reduce((sum, hit) => sum + hit.excerpt.length, 0)).toBeLessThanOrEqual(BOT_KNOWLEDGE_SEARCH.totalCharacters);
    expect(searchBotKnowledge(many, 'refund', { limit: 1 })).toHaveLength(1);
    // Excerpts center on the match instead of always returning the beginning.
    const tail = searchBotKnowledge([{ id: 't', name: 't.txt', chunks: [{ locator: 'lines 1', text: `${'filler '.repeat(150)}the serial number is printed under the lid` }] }], 'serial number');
    expect(tail[0].excerpt).toContain('serial number');
    expect(knowledgeQueryTerms('a'.repeat(5000))).toHaveLength(1);
  });
});
