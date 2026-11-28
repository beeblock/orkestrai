import { knowledgeNormalize, type KnowledgePassage } from './knowledge.js';

/** Owner-uploaded reference files a personal bot may cite when answering. */
export const BOT_KNOWLEDGE_EXTENSIONS = ['pdf', 'txt', 'md', 'csv', 'docx'] as const;
export type BotKnowledgeExtension = typeof BOT_KNOWLEDGE_EXTENSIONS[number];
export const BOT_KNOWLEDGE_LIMITS = Object.freeze({
  maxFiles: 20,
  maxFileBytes: 10 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
  /** Extracted text cached for search, across every file of one bot. */
  maxCachedCharacters: 300_000,
});
export type BotKnowledgeLimits = { maxFiles: number; maxFileBytes: number; maxTotalBytes: number; maxCachedCharacters: number };
export const BOT_KNOWLEDGE_MIME: Record<BotKnowledgeExtension, string> = {
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
export const BOT_KNOWLEDGE_SEARCH = Object.freeze({ defaultResults: 5, maxResults: 8, excerptCharacters: 600, totalCharacters: 3_600, maxQueryCharacters: 300 });

export type BotKnowledgeStatus = 'processing' | 'ready' | 'failed' | 'too_large';
export type BotKnowledgeFailure = 'empty' | 'unsupported' | 'encrypted' | 'timeout' | 'unreadable' | 'secret' | 'missing';
export type BotKnowledgeChunk = { locator: string; page?: number; section?: string; text: string };
export type BotKnowledgeFileSummary = {
  id: string; nodeId: string; name: string; extension: BotKnowledgeExtension; mimeType: string; size: number;
  sha256: string; path: string; status: BotKnowledgeStatus; failure: BotKnowledgeFailure | null;
  pages: number | null; characters: number; partial: boolean; createdAt: string; updatedAt: string;
};
export type BotKnowledgeOverview = {
  files: BotKnowledgeFileSummary[];
  usage: { files: number; bytes: number; characters: number };
  limits: BotKnowledgeLimits;
};
export type BotKnowledgeHit = { fileId: string; file: string; locator: string; page?: number; section?: string; excerpt: string; score: number };

export function botKnowledgeExtension(name: string): BotKnowledgeExtension | null {
  const extension = name.split('.').at(-1)?.toLowerCase() ?? '';
  return name.includes('.') && (BOT_KNOWLEDGE_EXTENSIONS as readonly string[]).includes(extension) ? extension as BotKnowledgeExtension : null;
}

/** A display name only: never a path, control character or bidirectional override. */
export function botKnowledgeDisplayName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const clean = base.normalize('NFC').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').replace(/\s+/g, ' ').trim();
  return (clean.replace(/^\.+/, '') || 'document').slice(0, 180);
}

/** Magic bytes must match the declared type; a renamed binary is not text. */
export function botKnowledgeContentMatches(extension: BotKnowledgeExtension, bytes: Uint8Array): boolean {
  if (extension === 'pdf') return bytes.length > 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-';
  if (extension === 'docx') return bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  return !bytes.subarray(0, 8192).includes(0);
}

export function decodeKnowledgeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  // Windows editors may still save legacy ANSI text; decode it instead of failing.
  catch { text = new TextDecoder('windows-1252').decode(bytes); }
  return text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

const CHUNK = 800;
function split(text: string): string[] {
  const parts: string[] = [];
  let current = '';
  const push = () => { if (current.trim()) parts.push(current.trim()); current = ''; };
  for (const line of text.split('\n')) {
    if (current.length + line.length + 1 > CHUNK && current) push();
    if (line.length <= CHUNK) { current += `${line}\n`; continue; }
    // An overlong line is cut at word boundaries so a passage keeps whole words.
    for (const word of line.split(/(\s+)/)) {
      if (current.length + word.length > CHUNK && current) push();
      current += word.slice(0, CHUNK);
    }
    current += '\n';
  }
  push();
  return parts;
}

/** Markdown and plain text, with headings (Markdown) or line ranges as citations. */
export function textChunks(text: string, markdown: boolean): BotKnowledgeChunk[] {
  const chunks: BotKnowledgeChunk[] = [];
  const lines = text.split('\n');
  let section: string | undefined, buffer: string[] = [], start = 1, inFence = false;
  const flush = (end: number) => {
    const body = buffer.join('\n');
    buffer = [];
    if (!body.trim()) return;
    let line = start;
    for (const part of split(body)) {
      const count = part.split('\n').length;
      chunks.push({ locator: section ? section : `lines ${line}-${Math.min(end, line + count - 1)}`, ...(section ? { section } : {}), text: part });
      line += count;
    }
  };
  lines.forEach((line, index) => {
    if (markdown && /^\s*(```|~~~)/.test(line)) inFence = !inFence;
    const heading = markdown && !inFence ? /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line) : null;
    if (heading) { flush(index); section = heading[1].slice(0, 160); start = index + 1; }
    buffer.push(line);
  });
  flush(lines.length);
  return chunks;
}

/** Normalizes extractor passages (PDF pages, CSV rows, DOCX sections) into search chunks. */
export function passageChunks(extension: BotKnowledgeExtension, passages: KnowledgePassage[]): BotKnowledgeChunk[] {
  const chunks: BotKnowledgeChunk[] = [];
  if (extension === 'csv') {
    const header = passages.find(passage => passage.row === 1)?.text.slice(0, 300);
    let rows: KnowledgePassage[] = [], length = 0;
    const flush = () => {
      if (!rows.length) return;
      const first = rows[0].row ?? 0, last = rows.at(-1)!.row ?? first;
      const body = rows.map(row => row.text).join('\n');
      chunks.push({ locator: first === last ? `row ${first}` : `rows ${first}-${last}`, text: header && first !== 1 ? `${header}\n${body}` : body });
      rows = []; length = 0;
    };
    for (const passage of passages) {
      if (length + passage.text.length > CHUNK && rows.length) flush();
      rows.push({ ...passage, text: passage.text.slice(0, CHUNK) }); length += Math.min(passage.text.length, CHUNK);
    }
    flush();
    return chunks;
  }
  for (const passage of passages) {
    const page = typeof passage.page === 'number' && passage.page > 0 ? passage.page : undefined;
    const section = typeof passage.section === 'string' && passage.section ? passage.section.slice(0, 160) : undefined;
    for (const text of split(passage.text)) {
      chunks.push({ locator: page ? `page ${page}` : section ?? passage.locator.slice(0, 160), ...(page ? { page } : {}), ...(section ? { section } : {}), text });
    }
  }
  return chunks;
}

export const chunkCharacters = (chunks: BotKnowledgeChunk[]) => chunks.reduce((sum, chunk) => sum + chunk.text.length, 0);

const STOP_WORDS = new Set(('a o as os um uma uns umas de do da dos das em no na nos nas por para com sem que e ou se ao aos à às é ser foi sao são como qual quais quando onde mais menos meu minha seu sua isso isto esse essa este esta ele ela eles elas voce você voces vocês nao não sim tem ter ha há eu me te lhe nos vos ' +
  'the a an of to in on at by for with without and or is are was were be been it its this that these those what which who whom when where why how do does did can could should would my your our their i you we they me us them not no yes from as if then than there here have has had ' +
  'el la los las un una unos unas del al y o en por para con sin que es son fue como cual cuales cuando donde mas más menos mi tu su sus este esta estos estas eso esto ese esa lo le les yo usted ustedes nosotros no si hay tiene tener').split(' ').map(word => knowledgeNormalize(word)));

/** Light, language-neutral plural folding shared by queries and indexed text. */
function fold(token: string): string {
  if (token.length > 4 && token.endsWith('oes')) return `${token.slice(0, -3)}ao`;
  if (token.length > 4 && token.endsWith('aes')) return `${token.slice(0, -3)}ao`;
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 4 && token.endsWith('ns')) return `${token.slice(0, -2)}m`;
  if (token.length > 4 && /[rzl]es$/.test(token)) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

export function knowledgeTokens(text: string): string[] {
  return (knowledgeNormalize(text).match(/[\p{L}\p{N}]+/gu) ?? []).filter(token => token.length > 1 && !STOP_WORDS.has(token)).map(fold);
}

export function knowledgeQueryTerms(query: string): string[] {
  return [...new Set(knowledgeTokens(query.slice(0, BOT_KNOWLEDGE_SEARCH.maxQueryCharacters)))].slice(0, 24);
}

function excerpt(text: string, terms: string[], size: number): string {
  if (text.length <= size) return text;
  const normalized = knowledgeNormalize(text);
  let at = -1;
  for (const term of terms) { const found = normalized.indexOf(term); if (found >= 0 && (at < 0 || found < at)) at = found; }
  const start = Math.max(0, Math.min(text.length - size, at - Math.floor(size / 3)));
  const space = start ? text.indexOf(' ', start) : 0;
  const from = space >= 0 && space - start < 40 ? space + (start ? 1 : 0) : start;
  return `${from ? '…' : ''}${text.slice(from, from + size).trim()}${from + size < text.length ? '…' : ''}`;
}

/**
 * BM25 (k1=1.2, b=0.75) over the cached chunks, with a small boost for terms in
 * the file name or section heading. Local and deterministic: no network or embeddings.
 */
export function searchBotKnowledge(files: Array<{ id: string; name: string; chunks: BotKnowledgeChunk[] }>, query: string,
  options: { limit?: number; excerptCharacters?: number; totalCharacters?: number } = {}): BotKnowledgeHit[] {
  const terms = knowledgeQueryTerms(query);
  if (!terms.length) return [];
  const limit = Math.max(1, Math.min(BOT_KNOWLEDGE_SEARCH.maxResults, options.limit ?? BOT_KNOWLEDGE_SEARCH.defaultResults));
  const excerptSize = Math.max(120, Math.min(BOT_KNOWLEDGE_SEARCH.excerptCharacters, options.excerptCharacters ?? BOT_KNOWLEDGE_SEARCH.excerptCharacters));
  const budget = Math.max(excerptSize, Math.min(BOT_KNOWLEDGE_SEARCH.totalCharacters, options.totalCharacters ?? BOT_KNOWLEDGE_SEARCH.totalCharacters));
  const documents = files.flatMap((file, fileIndex) => file.chunks.map((chunk, chunkIndex) => {
    const tokens = knowledgeTokens(chunk.text);
    const frequencies = new Map<string, number>();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    return { file, chunk, fileIndex, chunkIndex, length: tokens.length, frequencies, labels: new Set(knowledgeTokens(`${file.name} ${chunk.section ?? ''}`)) };
  }));
  if (!documents.length) return [];
  const average = documents.reduce((sum, document) => sum + document.length, 0) / documents.length || 1;
  const frequency = new Map(terms.map(term => [term, documents.filter(document => document.frequencies.has(term) || document.labels.has(term)).length]));
  const scored = documents.map(document => {
    let score = 0;
    for (const term of terms) {
      const df = frequency.get(term) ?? 0;
      if (!df) continue;
      const idf = Math.log(1 + (documents.length - df + 0.5) / (df + 0.5));
      const tf = document.frequencies.get(term) ?? 0;
      if (tf) score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * document.length / average));
      if (document.labels.has(term)) score += idf * 0.5;
    }
    return { document, score };
  }).filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.document.fileIndex - b.document.fileIndex || a.document.chunkIndex - b.document.chunkIndex);
  const hits: BotKnowledgeHit[] = [];
  let used = 0;
  for (const { document, score } of scored) {
    if (hits.length >= limit || budget - used < 80) break;
    const text = excerpt(document.chunk.text, terms, Math.min(excerptSize, budget - used));
    if (!text || used + text.length > budget) break;
    used += text.length;
    hits.push({ fileId: document.file.id, file: document.file.name, locator: document.chunk.locator,
      ...(document.chunk.page ? { page: document.chunk.page } : {}), ...(document.chunk.section ? { section: document.chunk.section } : {}),
      excerpt: text, score: Math.round(score * 1000) / 1000 });
  }
  return hits;
}
