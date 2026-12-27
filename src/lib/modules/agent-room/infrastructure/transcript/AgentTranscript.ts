import { managedTranscriptRoot, managedTranscriptPath } from '../pty/ManagedAgentTranscript.js';
import type { AgentStorageRoots } from './AgentStorageRoots.js';
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { getAgentAdapter, hasAgentAdapter } from '../../application/adapters/registry.js';
import { AgentSessionTracker, agentSessionTracker } from '../pty/AgentSessionTracker.js';
import { findTranscriptFile, recentTranscriptFiles, transcriptRevision, transcriptCwd, transcriptTail } from './TranscriptFiles.js';

/**
 * Le a ULTIMA resposta do agente direto do transcrito da CLI (JSONL em disco)
 * — fonte limpa, sem ANSI/TUI, com a resposta COMPLETA. Substitui a raspagem
 * da tela do terminal (que quebrava em redraws, molduras e caracteres de
 * controle) para a fala de resposta no ciclo de ditado.
 *
 * Formatos:
 * - claude: ~/.claude/projects/<slug>/<sessionId>.jsonl
 *   {type:'assistant', message:{content:[{type:'text',text}|{type:'tool_use'}]}}
 *   {type:'user', message:{content: string | [{type:'tool_result'}]}}
 * - codex: ~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl
 *   {type:'response_item', payload:{type:'message', role, content:[{type:'output_text',text}]}}
 * - kimi: ~/.kimi-code/sessions/<wd_*>/session_<uuid>/*.jsonl (melhor esforco,
 *   mesmo contrato role/content; fallback null -> raspagem de tela)
 */

/** Lida a cauda do arquivo (transcritos longos nao cabem inteiros na memoria). */
const TAIL_BYTES = 512 * 1024;
const MATCH_TAIL_BYTES = 4 * 1024 * 1024;

/** The inbox sweep visits every pending reply in turn, against several recent
 * conversations each. A cache smaller than one round evicts every entry just
 * before it is needed again, and every sweep then reads all files anew. */
const RESULT_CACHE_ENTRIES = 4_096;

/** Parsed results only: enough entries for large teams, with a separate byte
 * ceiling so large replies cannot grow the cache with the team indefinitely. */
class TranscriptResultCache<T> {
  private entries = new Map<string, { revision: string; value: Promise<T | null>; bytes: number }>();
  private bytes = 0;
  private measure: (value: T | null) => number;

  constructor(measure: (value: T | null) => number) { this.measure = measure; }

  read(key: string, revision: string, load: () => Promise<{ value: T | null; cacheable: boolean }>): Promise<T | null> {
    const cached = this.entries.get(key);
    if (cached?.revision === revision) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached.value;
    }
    this.remove(key);
    const entry = { revision, bytes: key.length * 2, value: null as unknown as Promise<T | null> };
    entry.value = load().then(result => {
      if (this.entries.get(key) === entry) {
        if (!result.cacheable) this.remove(key);
        else {
          // V8 substrings can keep an entire transcript alive. Own the parsed
          // value so the byte budget measures retained strings, not just slices.
          result.value = structuredClone(result.value);
          const bytes = key.length * 2 + this.measure(result.value);
          this.bytes += bytes - entry.bytes;
          entry.bytes = bytes;
          this.trim();
        }
      }
      return result.value;
    }).catch(error => {
      if (this.entries.get(key) === entry) this.remove(key);
      throw error;
    });
    this.entries.set(key, entry);
    this.bytes += entry.bytes;
    this.trim();
    return entry.value;
  }

  private remove(key: string): void {
    const entry = this.entries.get(key);
    if (entry) { this.bytes -= entry.bytes; this.entries.delete(key); }
  }

  private trim(): void {
    while (this.entries.size > RESULT_CACHE_ENTRIES || this.bytes > 16 * 1024 * 1024) this.remove(this.entries.keys().next().value!);
  }
}

export type MatchedTranscriptReply = {
  sessionId: string;
  text: string;
  complete: boolean;
};

export type MatchedTranscriptPrompt = {
  sessionId: string;
};

export type TranscriptLookupOptions = AgentStorageRoots & {
  /** Host-visible provider home, such as \\wsl.localhost\Ubuntu\home\user. */
  homeDir?: string;
  /** WSL transcripts store Linux cwd values even when read through a UNC path. */
  posixCwd?: boolean;
  /**
   * Start of the live PTY process (epoch ms). A turn whose recorded activity is
   * all older was left open by a process that no longer exists.
   */
  processStartedAt?: number;
  /**
   * Only a prompt written at or after this time (epoch ms) answers the lookup,
   * so a question repeated in the same conversation is matched to its own
   * turn, never to an earlier one.
   */
  promptNotBefore?: number;
  /**
   * With promptNotBefore, for transcripts that record no time for their
   * prompts: where each conversation (by session id) stood when the line was
   * sent (see `transcriptMarks`). Only a prompt written past that mark
   * answers; a conversation without a mark matches nothing, since an
   * occurrence without a time does not prove it is the new one.
   */
  promptMarks?: Record<string, TranscriptMark>;
};

/**
 * Where a conversation's transcript stood when a line was sent: the size of a
 * JSONL file the CLI appends to, with a hash of the bytes just before it, or,
 * for a transcript it rewrites whole, how many times it held the prompt.
 */
export type TranscriptMark = { bytes: number; hash: string } | { occurrences: number };

/**
 * Which occurrence of a prompt a lookup asks for: one written at or after
 * `notBefore`, or, without a recorded time, one past the `before` that were
 * already there (see `chosenPromptOccurrence`).
 */
export type PromptOccurrence = { notBefore: number; before?: number };

function promptBound(options: TranscriptLookupOptions): PromptOccurrence | undefined {
  return options.promptNotBefore === undefined ? undefined : { notBefore: options.promptNotBefore };
}

// Transcripts that record no time for their prompts, by how the CLI writes them.
const APPENDED_UNTIMED_STORAGES = new Set(['cursor-transcript-jsonl', 'antigravity-workspace-cache']);
const REWRITTEN_UNTIMED_STORAGES = new Set(['cline-session-manifest', 'devin-session-db']);

type ParsedTranscriptTurn = {
  prompt: string | null;
  reply: string | null;
  complete: boolean;
};

type ReadonlySqliteDatabase = {
  prepare(sql: string): { all(...params: unknown[]): unknown[] };
  close(): void;
};

const require = createRequire(import.meta.url);

function openReadonlySqlite(path: string): ReadonlySqliteDatabase {
  try {
    const BetterSqlite = require('better-sqlite3') as new (
      filename: string,
      options: { readonly: boolean; fileMustExist: boolean }
    ) => ReadonlySqliteDatabase;
    return new BetterSqlite(path, { readonly: true, fileMustExist: true });
  } catch {
    const { DatabaseSync } = require('node:sqlite') as {
      DatabaseSync: new (filename: string, options: { readOnly: boolean }) => ReadonlySqliteDatabase;
    };
    return new DatabaseSync(path, { readOnly: true });
  }
}

function readTail(path: string, maxBytes = TAIL_BYTES): string | null {
  let fd: number | null = null;
  try {
    const size = statSync(path).size;
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.allocUnsafe(size - start);
    fd = openSync(path, 'r');
    const bytesRead = readSync(fd, buffer, 0, buffer.length, start);
    const tail = buffer.toString('utf8', 0, bytesRead);
    // Se cortou no meio, joga fora a primeira linha parcial.
    return start > 0 ? tail.slice(tail.indexOf('\n') + 1) : tail;
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** Claude: textos do(s) bloco(s) assistant depois da ultima msg de usuario real. */
export function parseClaudeTranscriptReply(jsonl: string): string | null {
  const parts: string[] = [];
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'assistant') {
      const content = event.message?.content;
      if (!Array.isArray(content)) continue;
      const texts = content
        .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
        .map((block: any) => block.text.trim())
        .filter(Boolean);
      // Assistant com texto vira parte da resposta; so-tool_use segue subindo.
      if (texts.length) parts.unshift(texts.join('\n'));
      continue;
    }
    if (isClaudeUserPrompt(event)) break; // fronteira: a pergunta ditada — para aqui
  }
  const text = parts.join('\n\n').trim();
  return text || null;
}

/** Codex: response_item/message assistant (output_text) depois do ultimo user. */
export function parseCodexTranscriptReply(jsonl: string): string | null {
  const parts: string[] = [];
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = event.payload ?? event;
    if (payload?.type !== 'message' || !Array.isArray(payload.content)) continue;
    // output_text = assistant; input_text/text = fronteira do usuario.
    const texts = payload.content
      .filter((block: any) => ['output_text', 'text', 'input_text'].includes(block?.type) && typeof block.text === 'string')
      .map((block: any) => block.text.trim())
      .filter(Boolean);
    if (!texts.length) continue;
    if (payload.role === 'assistant') {
      parts.unshift(texts.join('\n'));
      continue;
    }
    if (payload.role === 'user') break;
  }
  const text = parts.join('\n\n').trim();
  return text || null;
}

/** Kimi/opencode: tentativa generica role/content (melhor esforco). */
export function parseGenericTranscriptReply(jsonl: string): string | null {
  const events: unknown[] = [];
  for (const line of jsonl.trim().split('\n')) {
    try {
      events.push(JSON.parse(line));
    } catch {
      // Ignora linhas parciais enquanto o agente grava o transcrito.
    }
  }
  return parseStructuredMessagesReply(events);
}

/** Cursor, Cline e Antigravity: formatos variam, mas preservam role + content. */
export function parseStructuredMessagesReply(messages: unknown[]): string | null {
  const parts: string[] = [];
  for (const raw of [...messages].reverse()) {
    if (!raw || typeof raw !== 'object') continue;
    const event = raw as Record<string, any>;
    const message = event.message && typeof event.message === 'object' ? event.message : event.payload ?? event;
    const role = String(message.role ?? message.author?.role ?? message.speaker ?? message.type ?? event.role ?? event.type ?? '').toLowerCase();
    const text = transcriptText(message.content ?? message.parts ?? message.text ?? message.output ?? message.response);
    if (!text) continue;
    if (['assistant', 'agent', 'model'].includes(role)) {
      parts.unshift(text);
      continue;
    }
    if (['user', 'human'].includes(role)) break;
  }
  const text = parts.join('\n\n').trim();
  return text || null;
}

/** Devin (ATIF JSON): passos agent depois do ultimo passo user. */
export function parseDevinTranscriptReply(json: string): string | null {
  let payload: { steps?: unknown };
  try {
    payload = JSON.parse(json) as { steps?: unknown };
  } catch {
    return null;
  }
  if (!Array.isArray(payload.steps)) return null;

  const parts: string[] = [];
  for (const raw of [...payload.steps].reverse()) {
    if (!raw || typeof raw !== 'object') continue;
    const step = raw as Record<string, unknown>;
    const source = String(step.source ?? '').toLowerCase();
    if (source === 'user') break;
    if (source !== 'agent') continue;
    const text = transcriptText(step.message) ?? transcriptText(step.reasoning_content);
    if (text) parts.unshift(text);
  }
  return parts.join('\n\n').trim() || null;
}

function transcriptText(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (Array.isArray(value)) {
    const parts = value.map(transcriptText).filter((part): part is string => Boolean(part));
    return parts.length ? parts.join('\n') : null;
  }
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (record.type && !['text', 'output_text', 'message'].includes(String(record.type)) && !('text' in record)) return null;
  return transcriptText(record.text ?? record.content ?? record.value);
}

function normalizedPrompt(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Inbox prompts carry a unique message id; any other text may repeat. */
const UNIQUE_PROMPT = /\[orkestrai:message:[0-9a-f-]{36}\]/i;

function promptMatches(storage: string, actual: string, expected: string): boolean {
  if (normalizedPrompt(actual) === normalizedPrompt(expected)) return true;
  // Codex and Claude merge a restored mid-turn prompt with other composer text
  // into one submission. A whole inbox prompt, with its unique message id,
  // inside the submitted one is still its receipt.
  if (UNIQUE_PROMPT.test(expected) && normalizedPrompt(actual).includes(normalizedPrompt(expected))) return true;
  if (storage !== 'claude-project-jsonl' && storage !== 'orkestrai-jsonl') return false;
  // Claude wraps a bracketed paste in the persisted user message. Match the
  // entire envelope and its id, never a substring from several pasted prompts.
  const pasted = /^\s*<pasted_content id="([a-zA-Z0-9_-]+)">\s*([\s\S]*?)\s*<\/pasted_content id="\1">\s*$/.exec(actual);
  return Boolean(pasted && !/<\/?pasted_content\b/.test(pasted[2])
    && normalizedPrompt(pasted[2]) === normalizedPrompt(expected));
}

function isClaudeUserPrompt(event: any): boolean {
  if (claudeQueuedPrompt(event)) return true;
  if (event?.type !== 'user' || event.isMeta === true) return false;
  const content = event.message?.content;
  return typeof content === 'string'
    ? content.trim().length > 0
    : Array.isArray(content) && content.some((block: any) => block?.type === 'text' && String(block.text ?? '').trim().length > 0);
}

function claudeQueuedPrompt(event: any): string | null {
  const attachment = event?.attachment;
  return event?.type === 'attachment' && event.isSidechain !== true
    && attachment?.type === 'queued_command' && attachment.commandMode === 'prompt'
    && typeof attachment.prompt === 'string'
    ? attachment.prompt.trim() || null : null;
}

function claudeTurnComplete(jsonl: string): boolean {
  let sawLifecycle = false;
  let complete = false;
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (isClaudeUserPrompt(event)) break;
    if (event.type !== 'assistant' || typeof event.message?.stop_reason !== 'string') continue;
    sawLifecycle = true;
    if (event.message.stop_reason === 'end_turn') complete = true;
  }
  // Older Claude transcripts did not persist stop_reason. Preserve their
  // previous behavior while current transcripts wait for the real end_turn.
  return !sawLifecycle || complete;
}

function claudePrompt(jsonl: string): string | null {
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isClaudeUserPrompt(event)) continue;
    const queued = claudeQueuedPrompt(event);
    if (queued) return queued;
    const content = event.message?.content;
    if (typeof content === 'string' && content.trim()) return content.trim();
    if (!Array.isArray(content)) continue;
    const text = content
      .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
      .map((block: any) => block.text.trim())
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  return null;
}

function codexPrompt(jsonl: string): string | null {
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = event.payload ?? event;
    if (payload?.type !== 'message' || payload.role !== 'user' || !Array.isArray(payload.content)) continue;
    const text = payload.content
      .filter((block: any) => ['input_text', 'text'].includes(block?.type) && typeof block.text === 'string')
      .map((block: any) => block.text.trim())
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  return null;
}

function kimiPrompt(jsonl: string): string | null {
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type !== 'turn.prompt' || !Array.isArray(event.input)) continue;
    const text = event.input
      .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
      .map((part: any) => part.text.trim())
      .filter(Boolean)
      .join('\n');
    if (text) return text;
  }
  return null;
}

function genericPrompt(jsonl: string): string | null {
  for (const line of jsonl.trim().split('\n').reverse()) {
    let raw: any;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const message = raw?.message && typeof raw.message === 'object' ? raw.message : raw?.payload ?? raw;
    const role = String(message?.role ?? message?.author?.role ?? message?.speaker ?? raw?.role ?? '').toLowerCase();
    if (!['user', 'human'].includes(role)) continue;
    const text = transcriptText(message.content ?? message.parts ?? message.text);
    if (text) return text;
  }
  return null;
}

function structuredPrompt(messages: unknown[]): string | null {
  for (const raw of [...messages].reverse()) {
    if (!raw || typeof raw !== 'object') continue;
    const event = raw as Record<string, any>;
    const message = event.message && typeof event.message === 'object' ? event.message : event.payload ?? event;
    const role = String(message.role ?? message.author?.role ?? message.speaker ?? event.role ?? '').toLowerCase();
    if (!['user', 'human'].includes(role)) continue;
    const text = transcriptText(message.content ?? message.parts ?? message.text);
    if (text) return text;
  }
  return null;
}

function clineTurn(json: string): { prompt: string | null; reply: string | null } {
  try {
    const payload = JSON.parse(json) as unknown;
    const messages = Array.isArray(payload)
      ? payload
      : payload && typeof payload === 'object' && Array.isArray((payload as { messages?: unknown }).messages)
        ? (payload as { messages: unknown[] }).messages
        : [];
    return { prompt: structuredPrompt(messages), reply: parseStructuredMessagesReply(messages) };
  } catch {
    return { prompt: null, reply: null };
  }
}

function devinTurn(json: string): { prompt: string | null; reply: string | null } {
  try {
    const payload = JSON.parse(json) as { steps?: unknown };
    const steps = Array.isArray(payload.steps) ? payload.steps : [];
    const prompt = [...steps].reverse().find((raw) => (
      raw && typeof raw === 'object' && String((raw as { source?: unknown }).source).toLowerCase() === 'user'
    ));
    return {
      prompt: prompt && typeof prompt === 'object' ? transcriptText((prompt as { message?: unknown }).message) : null,
      reply: parseDevinTranscriptReply(json),
    };
  } catch {
    return { prompt: null, reply: null };
  }
}

function codexCompletion(jsonl: string): { reply: string | null; complete: boolean } {
  let turnId: string | null = null;
  let finalReply: string | null = null;
  for (const line of jsonl.trim().split('\n')) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = event.payload ?? event;
    if (payload?.type === 'message' && payload.role === 'user') {
      const candidate = payload.internal_chat_message_metadata_passthrough?.turn_id;
      if (typeof candidate === 'string') turnId = candidate;
      continue;
    }
    if (
      payload?.type === 'task_complete'
      && (!turnId || payload.turn_id === turnId)
      && typeof payload.last_agent_message === 'string'
      && payload.last_agent_message.trim()
    ) {
      finalReply = payload.last_agent_message.trim();
    }
  }
  return {
    reply: finalReply ?? parseCodexTranscriptReply(jsonl),
    complete: Boolean(finalReply),
  };
}

function kimiTurnComplete(jsonl: string): boolean {
  for (const line of jsonl.trim().split('\n').reverse()) {
    try {
      const event = JSON.parse(line) as { type?: unknown };
      if (event.type === 'turn.prompt') return false;
      if (event.type === 'turn.ended') return true;
    } catch {
      // Ignore a partially written line.
    }
  }
  return false;
}

function promptFromJsonlEvent(storage: string, event: any): string | null {
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
    const queued = claudeQueuedPrompt(event);
    if (queued) return queued;
    if (!isClaudeUserPrompt(event)) return null;
    const content = event.message?.content;
    if (typeof content === 'string') return content.trim() || null;
    return Array.isArray(content)
      ? content
          .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
          .map((block: any) => block.text.trim())
          .filter(Boolean)
          .join('\n') || null
      : null;
  }
  if (storage === 'codex-rollout-jsonl') {
    const payload = event?.payload ?? event;
    if (payload?.type !== 'message' || payload.role !== 'user' || !Array.isArray(payload.content)) return null;
    return payload.content
      .filter((block: any) => ['input_text', 'text'].includes(block?.type) && typeof block.text === 'string')
      .map((block: any) => block.text.trim())
      .filter(Boolean)
      .join('\n') || null;
  }
  if (storage === 'kimi-session-dir') {
    if (event?.type !== 'turn.prompt' || !Array.isArray(event.input)) return null;
    return event.input
      .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
      .map((part: any) => part.text.trim())
      .filter(Boolean)
      .join('\n') || null;
  }
  const message = event?.message && typeof event.message === 'object' ? event.message : event?.payload ?? event;
  const role = String(message?.role ?? message?.author?.role ?? message?.speaker ?? event?.role ?? '').toLowerCase();
  return ['user', 'human'].includes(role)
    ? transcriptText(message.content ?? message.parts ?? message.text)
    : null;
}

/** When a transcript event was written (epoch ms): ISO `timestamp` (Claude, Codex) or `time` in ms (Kimi). */
function jsonlEventTime(event: any): number | null {
  const at = typeof event?.timestamp === 'string' ? Date.parse(event.timestamp) : typeof event?.time === 'number' ? event.time : Number.NaN;
  return Number.isFinite(at) ? at : null;
}

type PromptMatches = { prompts: number[]; matches: Array<{ index: number; at: number | null }> };

/**
 * Which of the prompts that match is the turn asked for. Without a bound, the
 * first one in the scanned history. With one, the first that is provably the
 * new one: written at or after `notBefore`, or, when the transcript records no
 * time for it, past the `before` occurrences its conversation already held
 * when the line was sent. An untimed occurrence without that count matches
 * nothing, even when it is the only one.
 */
function chosenPromptOccurrence({ matches }: PromptMatches, occurrence: PromptOccurrence | undefined): number {
  if (!occurrence) return matches[0]?.index ?? -1;
  const { notBefore, before } = occurrence;
  const chosen = matches.find((match, ordinal) => (
    match.at === null ? before !== undefined && ordinal >= before : match.at >= notBefore
  ));
  return chosen?.index ?? -1;
}

/** The chosen prompt's turn: from it up to the next prompt. */
function turnSpan(found: PromptMatches, occurrence: PromptOccurrence | undefined, length: number): [number, number] | null {
  const match = chosenPromptOccurrence(found, occurrence);
  if (match < 0) return null;
  return [match, found.prompts.find((index) => index > match) ?? length];
}

function jsonlPromptMatches(storage: string, lines: string[], expectedPrompt: string): PromptMatches {
  const expected = normalizedPrompt(expectedPrompt);
  const found: PromptMatches = { prompts: [], matches: [] };
  for (let index = 0; index < lines.length; index += 1) {
    let event: any;
    try {
      event = JSON.parse(lines[index]);
    } catch {
      continue;
    }
    const prompt = promptFromJsonlEvent(storage, event);
    if (!prompt) continue;
    found.prompts.push(index);
    if (promptMatches(storage, prompt, expected)) found.matches.push({ index, at: jsonlEventTime(event) });
  }
  return found;
}

// When OpenCode created each message it stores (epoch ms), kept off the message itself.
const openCodeMessageTimes = new WeakMap<object, number>();

function openCodeMessage<T extends object>(message: T, createdAt: unknown): T {
  const at = Number(createdAt);
  if (createdAt !== null && createdAt !== undefined && Number.isFinite(at) && at > 0) openCodeMessageTimes.set(message, at);
  return message;
}

function structuredPromptMatches(messages: unknown[], expectedPrompt: string): PromptMatches {
  const expected = normalizedPrompt(expectedPrompt);
  const found: PromptMatches = { prompts: [], matches: [] };
  for (let index = 0; index < messages.length; index += 1) {
    const prompt = structuredPrompt([messages[index]]);
    if (!prompt) continue;
    found.prompts.push(index);
    const message = messages[index];
    const at = message && typeof message === 'object' ? openCodeMessageTimes.get(message) ?? null : null;
    if (normalizedPrompt(prompt) === expected) found.matches.push({ index, at });
  }
  return found;
}

function devinPromptMatches(steps: unknown[], expectedPrompt: string): PromptMatches {
  const expected = normalizedPrompt(expectedPrompt);
  const found: PromptMatches = { prompts: [], matches: [] };
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index] as { source?: unknown; message?: unknown };
    if (String(step?.source ?? '').toLowerCase() !== 'user') continue;
    const prompt = transcriptText(step.message);
    if (!prompt) continue;
    found.prompts.push(index);
    if (normalizedPrompt(prompt) === expected) found.matches.push({ index, at: null });
  }
  return found;
}

function clineMessages(transcript: string): unknown[] {
  const payload = JSON.parse(transcript) as unknown;
  return Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { messages?: unknown }).messages)
      ? (payload as { messages: unknown[] }).messages
      : [];
}

function devinSteps(transcript: string): unknown[] {
  const payload = JSON.parse(transcript) as { steps?: unknown };
  return Array.isArray(payload.steps) ? payload.steps : [];
}

function jsonlTurnForPrompt(storage: string, transcript: string, expectedPrompt: string, occurrence?: PromptOccurrence): string | null {
  const lines = transcript.trim().split('\n');
  const span = turnSpan(jsonlPromptMatches(storage, lines, expectedPrompt), occurrence, lines.length);
  return span ? lines.slice(...span).join('\n') : null;
}

function structuredTurnForPrompt(messages: unknown[], expectedPrompt: string, occurrence?: PromptOccurrence): unknown[] | null {
  const span = turnSpan(structuredPromptMatches(messages, expectedPrompt), occurrence, messages.length);
  return span ? messages.slice(...span) : null;
}

function structuredReplyForPrompt(messages: unknown[], expectedPrompt: string, occurrence?: PromptOccurrence): string | null {
  const turn = structuredTurnForPrompt(messages, expectedPrompt, occurrence);
  return turn ? parseStructuredMessagesReply(turn) : null;
}

function transcriptTurnForPrompt(storage: string, transcript: string, expectedPrompt: string, occurrence?: PromptOccurrence): string | null {
  if (storage === 'cline-session-manifest') {
    try {
      const turn = structuredTurnForPrompt(clineMessages(transcript), expectedPrompt, occurrence);
      return turn ? JSON.stringify(turn) : null;
    } catch {
      return null;
    }
  }
  if (storage === 'devin-session-db') {
    try {
      const steps = devinSteps(transcript);
      const span = turnSpan(devinPromptMatches(steps, expectedPrompt), occurrence, steps.length);
      return span ? JSON.stringify({ steps: steps.slice(...span) }) : null;
    } catch {
      return null;
    }
  }
  return jsonlTurnForPrompt(storage, transcript, expectedPrompt, occurrence);
}

/** How many times a transcript holds the prompt, matched as a turn lookup matches it; null when it cannot be parsed. */
function promptOccurrenceCount(storage: string, transcript: string, expectedPrompt: string): number | null {
  try {
    if (storage === 'cline-session-manifest') return structuredPromptMatches(clineMessages(transcript), expectedPrompt).matches.length;
    if (storage === 'devin-session-db') return devinPromptMatches(devinSteps(transcript), expectedPrompt).matches.length;
    return jsonlPromptMatches(storage, transcript.trim().split('\n'), expectedPrompt).matches.length;
  } catch {
    return null;
  }
}

/** Prompts typed during a turn can land together, so a receipt need not be the latest one. */
const RECEIPT_RECENT_PROMPTS = 8;

/**
 * Whether the conversation recorded the expected prompt. The latest prompt
 * always counts. An earlier one counts behind newer prompts (the owner may type
 * right after an automatic message) only when it cannot be an older copy: it
 * carries a unique inbox id, or it was recorded at or after `since`.
 */
export function transcriptContainsPrompt(storage: string, transcript: string, expectedPrompt: string, since?: number): boolean {
  if (FILE_LOOKUP_STORAGES.has(storage)) {
    const expected = normalizedPrompt(expectedPrompt);
    const unique = UNIQUE_PROMPT.test(expected);
    if (!unique && since === undefined) return latestPromptMatches(storage, transcript, expected);
    let prompts = 0;
    for (const line of transcript.trim().split('\n').reverse()) {
      let event: any;
      try { event = JSON.parse(line); } catch { continue; }
      const prompt = promptFromJsonlEvent(storage, event);
      // Behind a newer prompt, only a unique or freshly recorded copy is this delivery's.
      const current = prompts === 0 || unique || (jsonlEventTime(event) ?? -Infinity) >= since! - 2_000;
      if (prompt) {
        if (current && promptMatches(storage, prompt, expected)) return true;
        if (++prompts >= RECEIPT_RECENT_PROMPTS) return false;
        continue;
      }
      // Enqueue proves Enter was accepted, not that the model replied.
      // Removal confirms consumption only for the explicit mid-turn reason.
      if (current && event?.type === 'queue-operation' && typeof event.content === 'string'
        && promptMatches(storage, event.content, expected)) {
        return event.operation === 'enqueue' || (event.operation === 'remove' && event.reason === 'absorbed_mid_turn');
      }
    }
    return false;
  }
  const parser = parserForStorage(storage);
  const prompt = parser?.(transcript).prompt;
  return Boolean(prompt && promptMatches(storage, prompt, expectedPrompt));
}

/** The previous rule for text that may repeat: only the latest prompt is its receipt. */
function latestPromptMatches(storage: string, transcript: string, expected: string): boolean {
  for (const line of transcript.trim().split('\n').reverse()) {
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    const prompt = promptFromJsonlEvent(storage, event);
    if (prompt) return promptMatches(storage, prompt, expected);
    if (event?.type === 'queue-operation' && typeof event.content === 'string' && promptMatches(storage, event.content, expected)) {
      return event.operation === 'enqueue' || (event.operation === 'remove' && event.reason === 'absorbed_mid_turn');
    }
  }
  return false;
}

function parserForStorage(storage: string | undefined): ((jsonl: string) => ParsedTranscriptTurn) | null {
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) return (jsonl) => ({ prompt: claudePrompt(jsonl), reply: parseClaudeTranscriptReply(jsonl), complete: claudeTurnComplete(jsonl) });
  if (storage === 'codex-rollout-jsonl') return (jsonl) => ({ prompt: codexPrompt(jsonl), ...codexCompletion(jsonl) });
  if (storage === 'kimi-session-dir') return (jsonl) => ({ prompt: kimiPrompt(jsonl), reply: parseKimiTranscriptReply(jsonl), complete: kimiTurnComplete(jsonl) });
  if (['opencode-session-json', 'cursor-transcript-jsonl', 'antigravity-workspace-cache'].includes(storage ?? '')) {
    return (jsonl) => ({ prompt: genericPrompt(jsonl), reply: parseGenericTranscriptReply(jsonl), complete: true });
  }
  if (storage === 'cline-session-manifest') return (jsonl) => ({ ...clineTurn(jsonl), complete: true });
  if (storage === 'devin-session-db') return (jsonl) => ({ ...devinTurn(jsonl), complete: true });
  return null;
}

export function parseCodexTranscriptReplyForPrompt(jsonl: string, expectedPrompt: string): string | null {
  return parseTranscriptReplyForPrompt('codex-rollout-jsonl', jsonl, expectedPrompt);
}

export function parseTranscriptReplyForPrompt(storage: string, transcript: string, expectedPrompt: string): string | null {
  return parseTranscriptReplyStateForPrompt(storage, transcript, expectedPrompt)?.text ?? null;
}

export function parseTranscriptReplyStateForPrompt(
  storage: string,
  transcript: string,
  expectedPrompt: string,
  occurrence?: PromptOccurrence,
): { text: string; complete: boolean } | null {
  const parser = parserForStorage(storage);
  if (!parser) return null;
  const scopedTranscript = transcriptTurnForPrompt(storage, transcript, expectedPrompt, occurrence);
  if (!scopedTranscript) return null;
  const turn = parser(scopedTranscript);
  if (!turn.prompt || !promptMatches(storage, turn.prompt, expectedPrompt)) return null;
  const text = turn.reply?.trim();
  return text ? { text, complete: turn.complete } : null;
}

/**
 * Kimi (wire.jsonl): textos do assistente depois do ultimo turn.prompt.
 *   user:      {"type":"turn.prompt","input":[{"type":"text","text":...}]}
 *   assistant: {"type":"context.append_loop_event","event":{"type":"content.part","part":{"type":"text","text":...}}}
 */
export function parseKimiTranscriptReply(jsonl: string): string | null {
  const parts: string[] = [];
  for (const line of jsonl.trim().split('\n').reverse()) {
    let event: any;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === 'turn.prompt') break; // fronteira: a pergunta
    if (event.type === 'context.append_loop_event' && event.event?.type === 'content.part') {
      const part = event.event.part;
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
        parts.unshift(part.text.trim());
      }
    }
  }
  const text = parts.join('\n\n').trim();
  return text || null;
}

function realCwd(cwd: string, posixCwd = false): string {
  if (posixCwd) return posix.normalize(cwd);
  try {
    return realpathSync(cwd);
  } catch {
    return resolve(cwd);
  }
}

function claudeTranscriptPath(cwd: string, sessionId: string, options: TranscriptLookupOptions = {}): string {
  const slug = realCwd(cwd, options.posixCwd).replace(/[^a-zA-Z0-9]/g, '-');
  return join(options.claudeConfigDir ?? join(options.homeDir ?? homedir(), '.claude'), 'projects', slug, `${sessionId}.jsonl`);
}

function findCodexTranscript(sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const root = join(options.codexHome ?? join(options.homeDir ?? homedir(), '.codex'), 'sessions');
  if (!existsSync(root)) return null;
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 4) return null;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        const found = walk(full, depth + 1);
        if (found) return found;
      } else if (entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl') && entry.name.includes(sessionId)) {
        return full;
      }
    }
    return null;
  };
  return walk(root, 0);
}

function findKimiTranscript(sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const root = join(options.homeDir ?? homedir(), '.kimi-code', 'sessions');
  if (!existsSync(root)) return null;
  // sessionId vem como "session_<uuid>" (ver AgentSessionTracker).
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 4) return null;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === sessionId) {
          // Formato real (0.33+): <sessao>/agents/main/wire.jsonl.
          const wire = join(full, 'agents', 'main', 'wire.jsonl');
          if (existsSync(wire)) return wire;
          // Fallback: o jsonl mais recente direto na sessao.
          try {
            const files = readdirSync(full)
              .filter((name) => name.endsWith('.jsonl'))
              .map((name) => ({ name, mtime: statSync(join(full, name)).mtimeMs }))
              .sort((a, b) => b.mtime - a.mtime);
            if (files[0]) return join(full, files[0].name);
          } catch {
            return null;
          }
        }
        const found = walk(full, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(root, 0);
}

function cursorTranscriptPath(cwd: string, sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const slug = realCwd(cwd, options.posixCwd).replace(/^[\\/]+/, '').replace(/[^a-zA-Z0-9]/g, '-');
  for (const projectSlug of [slug, `-${slug}`]) {
    const path = join(options.homeDir ?? homedir(), '.cursor', 'projects', projectSlug, 'agent-transcripts', sessionId, `${sessionId}.jsonl`);
    if (existsSync(path)) return path;
  }
  return null;
}

function antigravityTranscriptPath(sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const path = join(options.homeDir ?? homedir(), '.gemini', 'antigravity-cli', 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
  return existsSync(path) ? path : null;
}

function clineMessagesPath(sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const root = join(options.homeDir ?? homedir(), '.cline', 'data', 'sessions', sessionId);
  const manifestPath = join(root, `${sessionId}.json`);
  try {
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { messages_path?: unknown };
    const configured = typeof manifest.messages_path === 'string' ? manifest.messages_path : null;
    const path = configured || join(root, `${sessionId}.messages.json`);
    return existsSync(path) ? path : null;
  } catch {
    const fallback = join(root, `${sessionId}.messages.json`);
    return existsSync(fallback) ? fallback : null;
  }
}

function devinTranscriptPath(sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  const home = options.homeDir ?? homedir();
  const candidates = [
    !options.homeDir && process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, 'devin', 'cli', 'transcripts', `${sessionId}.json`) : '',
    join(home, '.local', 'share', 'devin', 'cli', 'transcripts', `${sessionId}.json`),
    !options.homeDir && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'devin', 'cli', 'transcripts', `${sessionId}.json`) : '',
    join(home, 'AppData', 'Local', 'devin', 'cli', 'transcripts', `${sessionId}.json`),
  ];
  return candidates.find((path) => Boolean(path) && existsSync(path)) ?? null;
}

type StoredTranscriptTurn = {
  prompt: string | null;
  reply: string | null;
  activity: number;
  messages: unknown[];
};

function openCodeDataRoots(options: TranscriptLookupOptions = {}): string[] {
  const home = options.homeDir ?? homedir();
  return [
    !options.homeDir && process.env.XDG_DATA_HOME ? join(process.env.XDG_DATA_HOME, 'opencode') : '',
    join(home, '.local', 'share', 'opencode'),
    !options.homeDir && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'opencode') : '',
    !options.homeDir && process.env.APPDATA ? join(process.env.APPDATA, 'opencode') : '',
  ].filter((path, index, paths) => Boolean(path) && paths.indexOf(path) === index);
}

function storedJson(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object') return value as Record<string, unknown>;
  if (typeof value !== 'string') return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/** OpenCode 1.x persists sessions, messages and parts in opencode.db. */
function openCodeSqliteTurn(sessionId: string, options: TranscriptLookupOptions = {}): StoredTranscriptTurn | null {
  for (const root of openCodeDataRoots(options)) {
    const path = join(root, 'opencode.db');
    if (!existsSync(path)) continue;
    let database: ReadonlySqliteDatabase | null = null;
    try {
      database = openReadonlySqlite(path);
      const rows = database.prepare(
        `WITH recent AS (
           SELECT id, time_created, time_updated, data
             FROM message
            WHERE session_id = ?
            ORDER BY time_created DESC, id DESC
            LIMIT 60
         )
         SELECT recent.id AS message_id,
                recent.time_created AS message_created,
                recent.time_updated AS message_updated,
                recent.data AS message_data,
                part.time_created AS part_created,
                part.time_updated AS part_updated,
                part.data AS part_data
           FROM recent
           LEFT JOIN part ON part.message_id = recent.id
          ORDER BY recent.time_created ASC, recent.id ASC, part.time_created ASC, part.id ASC`
      ).all(sessionId) as Array<Record<string, unknown>>;
      if (!rows.length) continue;

      const messages = new Map<string, { role: string; content: string[]; createdAt: unknown }>();
      let activity = 0;
      for (const row of rows) {
        const id = typeof row.message_id === 'string' ? row.message_id : '';
        if (!id) continue;
        const message = storedJson(row.message_data);
        const role = typeof message.role === 'string' ? message.role : '';
        const entry = messages.get(id) ?? { role, content: [], createdAt: row.message_created };
        if (!entry.role) entry.role = role;
        const part = storedJson(row.part_data);
        if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          entry.content.push(part.text.trim());
        }
        messages.set(id, entry);
        activity = Math.max(
          activity,
          Number(row.message_updated ?? 0),
          Number(row.message_created ?? 0),
          Number(row.part_updated ?? 0),
          Number(row.part_created ?? 0),
        );
      }
      const structured = [...messages.values()].map((message) => openCodeMessage({
        role: message.role,
        content: message.content.map((text) => ({ type: 'text', text })),
      }, message.createdAt));
      return {
        prompt: structuredPrompt(structured),
        reply: parseStructuredMessagesReply(structured),
        activity,
        messages: structured,
      };
    } catch {
      // Banco em migracao, ocupado ou de uma versao com outro schema.
    } finally {
      database?.close();
    }
  }
  return null;
}

/** OpenCode anterior ao SQLite: storage/message + storage/part em JSON. */
function openCodeLegacyTurn(sessionId: string, options: TranscriptLookupOptions = {}): StoredTranscriptTurn | null {
  for (const root of openCodeDataRoots(options)) {
    const messagesDir = join(root, 'storage', 'message', sessionId);
    if (!existsSync(messagesDir)) continue;
    let messageFiles: Array<{ path: string; mtime: number }>;
    try {
      messageFiles = readdirSync(messagesDir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => ({ path: join(messagesDir, name), mtime: statSync(join(messagesDir, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 60)
        .sort((a, b) => a.mtime - b.mtime);
    } catch {
      continue;
    }

    const structured: Array<{ role: string; content: Array<{ type: string; text: string }> }> = [];
    let activity = 0;
    for (const file of messageFiles) {
      const message = storedJson(readFileSync(file.path, 'utf8'));
      const id = typeof message.id === 'string' ? message.id : basename(file.path, '.json');
      const role = typeof message.role === 'string' ? message.role : '';
      const content: Array<{ type: string; text: string }> = [];
      const partsDir = join(root, 'storage', 'part', id);
      if (existsSync(partsDir)) {
        try {
          for (const name of readdirSync(partsDir).filter((entry) => entry.endsWith('.json')).sort()) {
            const path = join(partsDir, name);
            const part = storedJson(readFileSync(path, 'utf8'));
            if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
              content.push({ type: 'text', text: part.text.trim() });
            }
            activity = Math.max(activity, statSync(path).mtimeMs);
          }
        } catch {
          // Uma parte pode ser rotacionada enquanto a resposta e gravada.
        }
      }
      const time = message.time && typeof message.time === 'object' ? (message.time as { created?: unknown }).created : undefined;
      structured.push(openCodeMessage({ role, content }, time));
      activity = Math.max(activity, file.mtime);
    }
    return {
      prompt: structuredPrompt(structured),
      reply: parseStructuredMessagesReply(structured),
      activity,
      messages: structured,
    };
  }
  return null;
}

function openCodeTurn(sessionId: string, options: TranscriptLookupOptions = {}): StoredTranscriptTurn | null {
  return openCodeSqliteTurn(sessionId, options) ?? openCodeLegacyTurn(sessionId, options);
}

function preferredTranscriptPath(storage: string | undefined, cwd: string, sessionId: string, options: TranscriptLookupOptions = {}): string | null {
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
    const path = storage === 'orkestrai-jsonl' ? managedTranscriptPath(realCwd(cwd, options.posixCwd), sessionId) : claudeTranscriptPath(cwd, sessionId, options);
    return existsSync(path) ? path : null;
  }
  if (storage === 'codex-rollout-jsonl') return findCodexTranscript(sessionId, options);
  if (storage === 'kimi-session-dir') return findKimiTranscript(sessionId, options);
  if (storage === 'cursor-transcript-jsonl') return cursorTranscriptPath(cwd, sessionId, options);
  if (storage === 'antigravity-workspace-cache') return antigravityTranscriptPath(sessionId, options);
  if (storage === 'cline-session-manifest') return clineMessagesPath(sessionId, options);
  if (storage === 'devin-session-db') return devinTranscriptPath(sessionId, options);
  return null;
}

/**
 * Size of an agent conversation's persisted transcript, or null when it
 * cannot be located. Used to retire conversations too large to resume well.
 */
export async function transcriptSizeBytes(provider: string, cwd: string, sessionId: string, options: TranscriptLookupOptions = {}): Promise<number | null> {
  const file = await conversationFile(provider, cwd, sessionId, options);
  if (!file) return null;
  const { stat } = await import('node:fs/promises');
  return stat(file.path).then(value => value.size, () => null);
}

function recentFiles(
  root: string,
  since: number,
  maxDepth: number,
  match: (name: string, path: string) => boolean,
): string[] {
  if (!existsSync(root)) return [];
  const files: Array<{ path: string; mtime: number }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path, depth + 1);
        continue;
      }
      if (!match(entry.name, path)) continue;
      try {
        const mtime = statSync(path).mtimeMs;
        if (mtime >= since - 2_000) files.push({ path, mtime });
      } catch {
        // The provider may rotate a transcript while it is being inspected.
      }
    }
  };
  walk(root, 0);
  return files.sort((a, b) => b.mtime - a.mtime).map((entry) => entry.path);
}

function candidateTranscriptPaths(storage: string | undefined, cwd: string, since: number, options: TranscriptLookupOptions = {}): string[] {
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
    const dir = storage === 'orkestrai-jsonl' ? managedTranscriptRoot(realCwd(cwd, options.posixCwd)) : dirname(claudeTranscriptPath(cwd, 'placeholder', options));
    return recentFiles(dir, since, 0, (name) => name.endsWith('.jsonl'));
  }
  if (storage === 'codex-rollout-jsonl') {
    const targetCwd = realCwd(cwd, options.posixCwd);
    return recentFiles(join(options.codexHome ?? join(options.homeDir ?? homedir(), '.codex'), 'sessions'), since, 4, (name, path) => (
      name.startsWith('rollout-') && name.endsWith('.jsonl') && codexTranscriptCwd(path, options) === targetCwd
    ));
  }
  if (storage === 'kimi-session-dir') {
    const actualCwd = realCwd(cwd, options.posixCwd);
    const name = actualCwd.split(/[/\\]/).filter(Boolean).at(-1) ?? '';
    const hash = createHash('sha256').update(actualCwd).digest('hex').slice(0, 12);
    return recentFiles(join(options.homeDir ?? homedir(), '.kimi-code', 'sessions', `wd_${name}_${hash}`), since, 5, (entry) => entry.endsWith('.jsonl'));
  }
  return [];
}

async function candidateSessionIds(
  storage: string | undefined,
  cwd: string,
  preferredSessionId: string | null,
  options: TranscriptLookupOptions,
): Promise<string[]> {
  const ids: string[] = [];
  const exclude = new Set<string>(preferredSessionId ? [preferredSessionId] : []);
  const tracker = options.homeDir || options.posixCwd || options.claudeConfigDir || options.codexHome
    ? new AgentSessionTracker(options.homeDir ?? homedir(), options.posixCwd ? posix.normalize : null, options)
    : agentSessionTracker;
  for (let index = 0; index < 12; index += 1) {
    const id = await tracker.findLatestAgentSessionId(storage, cwd, exclude);
    if (!id) break;
    ids.push(id);
    exclude.add(id);
  }
  return ids;
}

function transcriptModifiedSince(path: string, since: number): boolean {
  try {
    return statSync(path).mtimeMs >= since - 2_000;
  } catch {
    return false;
  }
}

function codexTranscriptCwd(path: string, options: TranscriptLookupOptions = {}): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const bytesRead = readSync(fd, buffer, 0, buffer.length, 0);
    const firstLine = buffer.toString('utf8', 0, bytesRead).split('\n', 1)[0] ?? '';
    const entry = JSON.parse(firstLine) as { type?: unknown; payload?: { cwd?: unknown } };
    return entry.type === 'session_meta' && typeof entry.payload?.cwd === 'string'
      ? realCwd(entry.payload.cwd, options.posixCwd)
      : null;
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function sessionIdForPath(storage: string | undefined, path: string): string | null {
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) return basename(path, '.jsonl');
  if (storage === 'codex-rollout-jsonl') {
    return basename(path).match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/)?.[1] ?? null;
  }
  if (storage === 'kimi-session-dir') {
    return path.split(/[\\/]/).find((part) => part.startsWith('session_')) ?? null;
  }
  return basename(path, '.jsonl');
}

function transcriptAtPath(storage: string | undefined, path: string): string | null {
  return ['cline-session-manifest', 'devin-session-db'].includes(storage ?? '')
    ? readFileSync(path, 'utf8')
    : readTail(path, MATCH_TAIL_BYTES);
}

const MARK_CHECK_BYTES = 4 * 1024;

/** Hash of the bytes just before `end`: unchanged only while the file up to there is. */
function hashBefore(fd: number, end: number): string {
  const from = Math.max(0, end - MARK_CHECK_BYTES);
  const buffer = Buffer.allocUnsafe(end - from);
  const read = readSync(fd, buffer, 0, buffer.length, from);
  return createHash('sha256').update(buffer.subarray(0, read)).digest('hex');
}

function appendedMark(path: string): { bytes: number; hash: string } {
  const fd = openSync(path, 'r');
  try {
    const bytes = fstatSync(fd).size;
    return { bytes, hash: hashBefore(fd, bytes) };
  } finally {
    closeSync(fd);
  }
}

/**
 * What a JSONL file gained past a size mark, so any prompt in it was written
 * after the mark. A long stretch is read from its end, which is new as well.
 * Null when the file up to the mark changed since (cut or written anew): that
 * proves nothing.
 */
function appendedSince(path: string, mark: { bytes: number; hash: string }): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, 'r');
    const size = fstatSync(fd).size;
    if (size < mark.bytes || hashBefore(fd, mark.bytes) !== mark.hash) return null;
    const start = Math.max(mark.bytes, size - MATCH_TAIL_BYTES);
    // One byte back tells whether `start` falls inside a line, which is then dropped.
    const from = Math.max(0, start - 1);
    const buffer = Buffer.allocUnsafe(size - from);
    const text = buffer.toString('utf8', 0, readSync(fd, buffer, 0, buffer.length, from));
    return start === 0 ? text : text.slice(text.indexOf('\n') + 1 || text.length);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

/** What a reply lookup reads at `path`, and which occurrence of the prompt it asks for there. */
function transcriptForLookup(
  storage: string, path: string, options: TranscriptLookupOptions, sessionId: string | null,
): { transcript: string | null; occurrence?: PromptOccurrence } {
  const bound = promptBound(options);
  if (!bound) return { transcript: transcriptAtPath(storage, path) };
  const mark = sessionId ? options.promptMarks?.[sessionId] : undefined;
  if (mark && 'bytes' in mark) {
    return APPENDED_UNTIMED_STORAGES.has(storage) ? { transcript: appendedSince(path, mark), occurrence: { ...bound, before: 0 } } : { transcript: null };
  }
  return { transcript: transcriptAtPath(storage, path), occurrence: { ...bound, before: mark?.occurrences } };
}

function replyAtPath(
  storage: string | undefined, path: string, expectedPrompt: string, options: TranscriptLookupOptions, sessionId: string | null,
): { text: string; complete: boolean } | null {
  if (!storage) return null;
  const { transcript, occurrence } = transcriptForLookup(storage, path, options, sessionId);
  return transcript ? parseTranscriptReplyStateForPrompt(storage, transcript, expectedPrompt, occurrence) : null;
}

function promptAtPath(storage: string | undefined, path: string, expectedPrompt: string): boolean {
  const transcript = transcriptAtPath(storage, path);
  return Boolean(transcript && storage && transcriptContainsPrompt(storage, transcript, expectedPrompt));
}

const FILE_LOOKUP_STORAGES = new Set(['orkestrai-jsonl', 'claude-project-jsonl', 'codex-rollout-jsonl', 'kimi-session-dir']);

/** A quiet PTY is not proof that a provider has finished its latest turn. */
export function parseLatestTurnComplete(storage: string, transcript: string, processStartedAt?: number): boolean | null {
  if (!FILE_LOOKUP_STORAGES.has(storage)) return null;
  const lines = transcript.trim().split('\n');
  const records = lines.map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  });
  // Scope to the LAST prompt, including repeated prompts. Never reuse an older
  // final answer while a new turn is running or waiting for tool approval.
  const start = records.findLastIndex((event) => event && typeof event === 'object' && promptFromJsonlEvent(storage, event));
  const scoped = records.slice(Math.max(0, start));
  // Our managed transcript is created before the very first prompt. A validated
  // header with no turn work proves that it is a fresh conversation, not a busy
  // Claude session missing its completion record. The PTY idle gate still applies.
  if (storage === 'orkestrai-jsonl' && start < 0
    && scoped.some(record => record?.type === 'system' && record.subtype === 'orkestrai-managed')
    && !scoped.some(record => ['user','assistant','api-request','queue-operation','guest-tool'].includes(record?.type))) return true;
  // Quitting or crashing mid-turn leaves the turn open forever: a resumed CLI
  // starts idle without closing it. Activity older than this process cannot be
  // a running turn, so it must not hold queued work back.
  if (processStartedAt && turnActivityBefore(storage, scoped, processStartedAt)) return true;
  if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
    // Legacy reply extraction tolerates missing stop_reason; proactive work
    // requires an actual completed assistant turn and no queued user input.
    const queue = scoped.findLast((record) => record?.type === 'queue-operation');
    if (queue?.operation === 'enqueue') return false;
    if (scoped.findLastIndex(record => record?.type === 'api-request') > scoped.findLastIndex(record => record?.type === 'assistant')) return false;
    const assistant = scoped.findLast((record) => record?.type === 'assistant');
    if (assistant?.message?.stop_reason !== 'end_turn') return false;
    // Our guest runner owns this explicit completion record. A tool-only turn
    // can finish with no answer text: the composer is free even though there
    // is no reply to mirror or forward. Do not apply this to provider files.
    if (storage === 'orkestrai-jsonl') return true;
  }
  if (storage === 'codex-rollout-jsonl') {
    const lifecycle = scoped.findLast((record) => ['task_started', 'task_complete', 'turn_aborted'].includes(record?.payload?.type));
    if (lifecycle && lifecycle.payload.type !== 'task_complete') return false;
  }
  // Long tool output can push the original prompt outside the bounded tail;
  // a newer end-of-turn record is still evidence, not a reason to stall forever.
  const turn = parserForStorage(storage)!(lines.slice(Math.max(0, start)).join('\n'));
  if (start < 0 && !turn.reply) return null;
  return Boolean(turn.reply && turn.complete);
}

/** Resume and settings records are not turn work; prompts, tools and answers are. */
function turnActivityBefore(storage: string, records: unknown[], before: number): boolean {
  let latest = 0;
  for (const record of records as Array<Record<string, any> | null>) {
    if (!record || typeof record !== 'object') continue;
    const activity = (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')
      ? ['user', 'assistant', 'queue-operation', 'api-request'].includes(record.type)
      : storage === 'codex-rollout-jsonl'
        ? record.type === 'response_item' || (record.type === 'event_msg' && record.payload?.type !== 'thread_settings_applied')
        : false;
    const at = activity && typeof record.timestamp === 'string' ? Date.parse(record.timestamp) : Number.NaN;
    if (Number.isFinite(at) && at > latest) latest = at;
  }
  return latest > 0 && latest < before;
}

/** The exact native/WSL file; callers decide whether its revision needs reading. */
async function conversationFile(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions,
): Promise<{ storage: string; path: string } | null> {
  if (!sessionId || !hasAgentAdapter(provider)) return null;
  const storage = getAgentAdapter(provider).sessionStorage;
  if (!storage || !FILE_LOOKUP_STORAGES.has(storage)) return null;
  const actualCwd = await transcriptCwd(cwd, options.posixCwd);
  const home = options.homeDir ?? homedir();
  const root = storage === 'orkestrai-jsonl' ? managedTranscriptRoot(actualCwd) : storage === 'claude-project-jsonl'
    ? join(options.claudeConfigDir ?? join(home, '.claude'), 'projects', actualCwd.replace(/[^a-zA-Z0-9]/g, '-'))
    : storage === 'codex-rollout-jsonl' ? join(options.codexHome ?? join(home, '.codex'), 'sessions')
      : join(home, '.kimi-code', 'sessions', `wd_${actualCwd.split(/[/\\]/).filter(Boolean).at(-1) ?? ''}_${createHash('sha256').update(actualCwd).digest('hex').slice(0, 12)}`);
  const path = (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl') ? join(root, `${sessionId}.jsonl`)
    : storage === 'codex-rollout-jsonl' ? await findTranscriptFile(root, sessionId, 4)
      : join(root, sessionId, 'agents', 'main', 'wire.jsonl');
  return path ? { storage, path } : null;
}

/** The tail of this PTY's conversation file, from its host-visible home (including WSL). */
async function conversationTail(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions,
): Promise<{ storage: string; text: string } | null> {
  const file = await conversationFile(provider, cwd, sessionId, options);
  const text = file ? await transcriptTail(file.path, TAIL_BYTES) : null;
  return file && text ? { storage: file.storage, text } : null;
}

export type PublicTranscriptMessage = { key: string; text: string; at: string };
type PublicTranscriptUpdates = { messages: PublicTranscriptMessage[]; complete: boolean };
const publicUpdatesCache = new TranscriptResultCache<PublicTranscriptUpdates>(value =>
  value?.messages.reduce((bytes, message) => bytes + message.text.length * 2 + 200, 0) ?? 0);

/** Only user-visible assistant text. Never export reasoning, tool results or nested agents. */
export function parsePublicTranscriptMessages(storage: string, jsonl: string, since: number): PublicTranscriptMessage[] {
  const messages: PublicTranscriptMessage[] = [];
  const seen = new Set<string>();
  for (const line of jsonl.split('\n')) {
    let event: any;
    try { event = JSON.parse(line); } catch { continue; }
    if (!event || typeof event !== 'object' || Array.isArray(event)) continue;
    const at = Date.parse(event.timestamp ?? event.time ?? '');
    if (!Number.isFinite(at) || at < since || event.isSidechain) continue;
    let content: unknown;
    if (storage === 'codex-rollout-jsonl') {
      const item = event.payload;
      if (event.type !== 'response_item' || item?.type !== 'message' || item.role !== 'assistant'
        || (item.channel && !['commentary', 'final'].includes(item.channel))
        || (item.phase && !['commentary', 'final_answer'].includes(item.phase))) continue;
      content = item.content;
    } else if (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl') {
      if (event.type !== 'assistant' || event.message?.role && event.message.role !== 'assistant') continue;
      content = event.message?.content;
    } else if (storage === 'kimi-session-dir') {
      if (event.role !== 'assistant' || event.channel && !['commentary', 'final'].includes(event.channel)) continue;
      content = event.content;
    } else continue;
    const text = (typeof content === 'string' ? content : Array.isArray(content)
      ? content.filter((block: any) => ['text', 'output_text'].includes(block?.type) && typeof block.text === 'string')
        .map((block: any) => block.text).join('\n') : '').trim();
    if (!text) continue;
    const key = createHash('sha256').update(`${at}\0${text}`).digest('hex');
    if (seen.has(key)) continue;
    seen.add(key);
    messages.push({ key, text: text.slice(0, 8_000), at: new Date(at).toISOString() });
  }
  return messages.slice(-80);
}

/** Exact saved conversation only, with bounded asynchronous reads and revision caching. */
export async function publicTranscriptUpdates(
  provider: string, cwd: string, sessionId: string | null, since: number, options: TranscriptLookupOptions = {},
): Promise<PublicTranscriptUpdates | null> {
  if (!sessionId || !/^[a-zA-Z0-9_-]{1,160}$/.test(sessionId)) return null;
  const file = await conversationFile(provider, cwd, sessionId, options);
  if (!file) return null;
  const revision = await transcriptRevision(file.path, since);
  if (!revision) return null;
  return publicUpdatesCache.read(JSON.stringify([file.path, sessionId, since]), revision, async () => {
    const text = await transcriptTail(file.path, MATCH_TAIL_BYTES);
    return { cacheable: text !== null, value: text === null ? null : {
      messages: parsePublicTranscriptMessages(file.storage, text, since),
      complete: parseLatestTurnComplete(file.storage, text) === true,
    } };
  });
}

/** Public conversation text for a provider-neutral leadership handoff. Tool
 * results, credentials/configuration and private reasoning are not exported. */
export async function conversationHandoffTurn(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions = {},
): Promise<{ prompt: string | null; reply: string | null; complete: boolean; coverage: 'latest_bounded_turn' } | null> {
  if (!sessionId || !/^[a-zA-Z0-9_-]{1,160}$/.test(sessionId)) return null;
  const tail = await conversationTail(provider, cwd, sessionId, options);
  if (!tail) return null;
  const turn = parserForStorage(tail.storage)?.(tail.text);
  if (!turn) return null;
  return { prompt: turn.prompt?.slice(0, 8_000) ?? null, reply: turn.reply?.slice(0, 16_000) ?? null,
    complete: turn.complete, coverage: 'latest_bounded_turn' };
}

const turnCompleteCache = new TranscriptResultCache<boolean>(() => 8);

/** Bound to this PTY's conversation and host-visible home (including WSL). */
export async function latestTurnComplete(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions = {},
): Promise<boolean | null> {
  try {
    const file = await conversationFile(provider, cwd, sessionId, options);
    const revision = file ? await transcriptRevision(file.path, 0) : null;
    if (!file || !revision) return null;
    const key = JSON.stringify([file.storage, file.path, options.processStartedAt ?? null]);
    return await turnCompleteCache.read(key, revision, async () => {
      const text = await transcriptTail(file.path, TAIL_BYTES);
      return { value: text ? parseLatestTurnComplete(file.storage, text, options.processStartedAt) : null, cacheable: text !== null };
    });
  } catch {
    return null;
  }
}

export type TranscriptTurnBoundary = { ready: boolean | null; startedAt: number | null; finishedAt: number | null };
const boundaryCache = new TranscriptResultCache<TranscriptTurnBoundary>(() => 64);

/** Composer readiness is distinct from having an answer: an aborted turn has no reply. */
export function parseLatestTurnBoundary(storage: string, transcript: string, processStartedAt?: number): TranscriptTurnBoundary {
  const unknown = { ready: null, startedAt: null, finishedAt: null };
  if (!FILE_LOOKUP_STORAGES.has(storage)) return unknown;
  const records = transcript.trim().split('\n').map(line => { try { return JSON.parse(line); } catch { return null; } });
  const start = records.findLastIndex(event => event && promptFromJsonlEvent(storage, event));
  const scoped = records.slice(Math.max(0, start));
  let ready = parseLatestTurnComplete(storage, transcript, processStartedAt);
  let finish: any = null;
  let beginning = start >= 0 ? records[start] : null;
  if (processStartedAt && turnActivityBefore(storage, scoped, processStartedAt)) {
    return { ready: true, startedAt: jsonlEventTime(beginning), finishedAt: null };
  }
  if (storage === 'codex-rollout-jsonl') {
    const lifecycleIndex = scoped.findLastIndex(event => ['task_started', 'task_complete', 'turn_aborted'].includes(event?.payload?.type));
    const lifecycle = scoped[lifecycleIndex];
    const closedTurns = new Set(records
      .filter(event => event?.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(event.payload?.type)
        && typeof event.payload.turn_id === 'string' && event.payload.turn_id.length > 0)
      .map(event => event.payload.turn_id));
    const isWork = (event: any): boolean => {
      // Background commands can finish hours after their model turn ended,
      // including an errored turn. Their receipt cannot reopen that same turn.
      // Missing/unknown identities remain conservative evidence of new work.
      if (event?.type === 'event_msg' && event.payload?.type === 'item_completed'
        && closedTurns.has(event.payload.turn_id)) return false;
      return event?.type === 'response_item'
        && ['message', 'reasoning', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output'].includes(event.payload?.type)
        || event?.type === 'event_msg' && event.payload?.type === 'item_completed'
          && ['Reasoning', 'McpToolCall', 'CommandExecution', 'AgentMessage'].includes(event.payload.item?.type);
    };
    beginning ??= scoped.find(event => event?.payload?.type === 'task_started' || isWork(event));
    if (lifecycle) {
      ready = lifecycle.payload.type !== 'task_started';
      if (ready) finish = lifecycle;
    }
    // A long tool result can push both prompt and task_started out of the tail.
    // Structured work still proves an open turn; usage/settings records do not.
    if (scoped.findLastIndex(isWork) > lifecycleIndex) { ready = false; finish = null; }
  } else if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
    // Scheduled Claude turns are metadata, not owner prompts. A timestamped
    // API request still proves newer provider work when the original prompt
    // is absent from the bounded tail. Keep prompt/reply matching unchanged.
    const request = scoped.findLast(event => event?.type === 'api-request' && jsonlEventTime(event) !== null);
    if (request && (jsonlEventTime(beginning) === null || jsonlEventTime(request)! > jsonlEventTime(beginning)!)) beginning = request;
    const queue = scoped.findLast(event => event?.type === 'queue-operation');
    const duration = scoped.findLastIndex(event => event?.type === 'system' && event.subtype === 'turn_duration');
    const work = scoped.findLastIndex(event => ['user', 'assistant', 'api-request'].includes(event?.type));
    const completed = scoped.findLastIndex(event => event?.type === 'assistant' && event.message?.stop_reason === 'end_turn');
    // Older CLIs may omit stop_reason. Their explicit turn-duration record is
    // still completion; a silent terminal or a thinking block alone is not.
    if (duration >= 0 && duration > work) ready = true;
    else if (work > completed) ready = false;
    if (queue?.operation === 'enqueue') ready = false;
    if (ready) finish = duration > work ? scoped[duration]
      : scoped.findLast(event => event?.type === 'assistant' && event.message?.stop_reason === 'end_turn');
  } else if (storage === 'kimi-session-dir') {
    const lifecycle = scoped.findLast(event => ['turn.begin', 'turn.prompt', 'turn.ended'].includes(event?.type));
    if (lifecycle?.type === 'turn.ended') { ready = true; finish = lifecycle; }
  }
  return { ready, startedAt: jsonlEventTime(beginning), finishedAt: jsonlEventTime(finish) };
}

/** All boundary evidence comes from one bounded snapshot of the exact native/WSL transcript. */
export async function latestTurnBoundary(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions = {},
): Promise<TranscriptTurnBoundary> {
  try {
    const file = await conversationFile(provider, cwd, sessionId, options);
    const revision = file ? await transcriptRevision(file.path, 0) : null;
    if (!file || !revision) return { ready: null, startedAt: null, finishedAt: null };
    const key = JSON.stringify([file.storage, file.path, options.processStartedAt ?? null]);
    const result = await boundaryCache.read(key, revision, async () => {
      const text = await transcriptTail(file.path, TAIL_BYTES);
      return { value: text ? parseLatestTurnBoundary(file.storage, text, options.processStartedAt) : null, cacheable: text !== null };
    });
    return result ? { ...result } : { ready: null, startedAt: null, finishedAt: null };
  } catch { return { ready: null, startedAt: null, finishedAt: null }; }
}

/** When the conversation's latest prompt was written, in ms; null when the transcript does not say. */
export function parseLatestTurnStart(storage: string, transcript: string): number | null {
  if (!FILE_LOOKUP_STORAGES.has(storage)) return null;
  const records = transcript.trim().split('\n').map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  });
  const prompt = records.findLast((event) => event && typeof event === 'object' && promptFromJsonlEvent(storage, event));
  const at = typeof prompt?.timestamp === 'string' ? Date.parse(prompt.timestamp) : Number.NaN;
  return Number.isFinite(at) ? at : null;
}

/** When this PTY's conversation started its latest turn (see `parseLatestTurnStart`). */
export async function latestTurnStartedAt(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions = {},
): Promise<number | null> {
  try {
    const tail = await conversationTail(provider, cwd, sessionId, options);
    return tail ? parseLatestTurnStart(tail.storage, tail.text) : null;
  } catch {
    return null;
  }
}

const INTERACTIVE_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', 'request_user_input']);

/** Whether the latest turn left a question to the person unanswered. Its dialog
 * has the input focus, so typed text and Enter would answer it. */
export function parseInteractiveRequestPending(storage: string, transcript: string): boolean {
  const answered = new Set<string>();
  const records = transcript.trim().split('\n');
  for (let index = records.length - 1; index >= 0; index -= 1) {
    let event: any;
    try { event = JSON.parse(records[index]); } catch { continue; }
    if (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl') {
      const content = Array.isArray(event?.message?.content) ? event.message.content : [];
      for (const block of content) {
        if (event.type === 'user' && block?.type === 'tool_result' && typeof block.tool_use_id === 'string') answered.add(block.tool_use_id);
        if (event.type === 'assistant' && block?.type === 'tool_use' && INTERACTIVE_TOOLS.has(block.name)) return !answered.has(block.id);
      }
      if (isClaudeUserPrompt(event)) return false;
    } else if (storage === 'codex-rollout-jsonl') {
      const payload = event?.payload;
      if (event?.type !== 'response_item') continue;
      if (payload?.type === 'function_call_output' && typeof payload.call_id === 'string') answered.add(payload.call_id);
      if (payload?.type === 'function_call' && INTERACTIVE_TOOLS.has(payload.name)) return !answered.has(payload.call_id);
      if (payload?.type === 'message' && payload.role === 'user') return false;
    } else return false;
  }
  return false;
}

/** See `parseInteractiveRequestPending`; an unreadable conversation counts as pending. */
export async function interactiveRequestPending(
  provider: string, cwd: string, sessionId: string | null, options: TranscriptLookupOptions = {},
): Promise<boolean> {
  try {
    const tail = await conversationTail(provider, cwd, sessionId, options);
    return tail ? parseInteractiveRequestPending(tail.storage, tail.text) : true;
  } catch {
    return true;
  }
}

type FileTurn = { sessionId: string; reply: { text: string; complete: boolean } | null };
const fileTurnCache = new TranscriptResultCache<FileTurn>(value => (value?.reply?.text.length ?? 0) * 2);

/** The high-frequency delivery/reply path never walks local or WSL files synchronously. */
async function findFileTurn(
  storage: string, cwd: string, preferredSessionId: string | null, expectedPrompt: string,
  since: number, options: TranscriptLookupOptions, promptOnly: boolean,
): Promise<FileTurn | null> {
  const actualCwd = await transcriptCwd(cwd, options.posixCwd);
  const home = options.homeDir ?? homedir();
  const root = storage === 'orkestrai-jsonl' ? managedTranscriptRoot(actualCwd) : storage === 'claude-project-jsonl'
    ? join(options.claudeConfigDir ?? join(home, '.claude'), 'projects', actualCwd.replace(/[^a-zA-Z0-9]/g, '-'))
    : storage === 'codex-rollout-jsonl' ? join(options.codexHome ?? join(home, '.codex'), 'sessions')
      : join(home, '.kimi-code', 'sessions', `wd_${actualCwd.split(/[/\\]/).filter(Boolean).at(-1) ?? ''}_${createHash('sha256').update(actualCwd).digest('hex').slice(0, 12)}`);
  const read = async (path: string, sessionId: string, knownSession = false) => {
    // Windows/UNC can expose appended bytes before updating the write time.
    // An exact conversation is selected by identity and prompt, not its mtime.
    const revision = await transcriptRevision(path, knownSession ? 0 : since);
    if (!revision) return null;
    const occurrence = promptOnly ? undefined : promptBound(options);
    const key = JSON.stringify([storage, path, sessionId, promptOnly, occurrence ?? null, promptOnly ? since : null, createHash('sha256').update(expectedPrompt).digest('hex')]);
    return fileTurnCache.read(key, revision, async () => {
      const text = await transcriptTail(path, MATCH_TAIL_BYTES);
      if (text === null) return { value: null, cacheable: false };
      const match = promptOnly ? transcriptContainsPrompt(storage, text, expectedPrompt, since) : transcriptTurnForPrompt(storage, text, expectedPrompt, occurrence);
      return { value: match ? { sessionId, reply: promptOnly ? null : parseTranscriptReplyStateForPrompt(storage, text, expectedPrompt, occurrence) } : null, cacheable: true };
    });
  };
  const preferred = preferredSessionId
    ? (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl') ? join(root, `${preferredSessionId}.jsonl`)
      : storage === 'codex-rollout-jsonl' ? await findTranscriptFile(root, preferredSessionId, 4)
        : join(root, preferredSessionId, 'agents', 'main', 'wire.jsonl')
    : null;
  if (preferred && preferredSessionId) {
    const match = await read(preferred, preferredSessionId, true);
    // The prompt is already here. Waiting for its reply is not a reason to
    // search every other conversation, or to select a different agent's turn.
    if (match) return match;
  }
  const paths = await recentTranscriptFiles(root, (storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl') ? 0 : 5);
  for (const entry of paths) {
    if (entry.mtime < since - 2_000 || entry.path === preferred) continue;
    if (storage === 'codex-rollout-jsonl') {
      const header = await transcriptTail(entry.path, 64 * 1024, true);
      try {
        const first = JSON.parse(header?.split('\n', 1)[0] ?? '');
        if (first.type !== 'session_meta' || typeof first.payload?.cwd !== 'string'
          || await transcriptCwd(first.payload.cwd, options.posixCwd) !== actualCwd) continue;
      } catch { continue; }
    }
    const sessionId = sessionIdForPath(storage, entry.path);
    if (!sessionId) continue;
    const match = await read(entry.path, sessionId);
    if (match) return match;
  }
  return null;
}

/**
 * Confirms that the provider persisted the exact injected prompt. Unlike a
 * terminal redraw, this is proof that Enter was accepted and a turn started.
 */
export async function findPromptInTranscript(
  provider: string,
  cwd: string,
  preferredSessionId: string | null,
  expectedPrompt: string,
  since: number,
  options: TranscriptLookupOptions = {},
): Promise<MatchedTranscriptPrompt | null> {
  try {
    const storage = hasAgentAdapter(provider) ? getAgentAdapter(provider).sessionStorage : undefined;
    if (storage && FILE_LOOKUP_STORAGES.has(storage)) {
      const match = await findFileTurn(storage, cwd, preferredSessionId, expectedPrompt, since, options, true);
      return match ? { sessionId: match.sessionId } : null;
    }
    if (storage === 'opencode-session-json') {
      const sessionIds = [preferredSessionId, ...await candidateSessionIds(storage, cwd, preferredSessionId, options)]
        .filter((sessionId): sessionId is string => Boolean(sessionId));
      for (const sessionId of sessionIds) {
        const turn = openCodeTurn(sessionId, options);
        if (
          turn
          && turn.activity >= since - 2_000
          && structuredTurnForPrompt(turn.messages, expectedPrompt)
        ) return { sessionId };
      }
      return null;
    }

    const preferredPath = preferredSessionId
      ? preferredTranscriptPath(storage, cwd, preferredSessionId, options)
      : null;
    if (preferredPath && transcriptModifiedSince(preferredPath, since) && promptAtPath(storage, preferredPath, expectedPrompt)) {
      return { sessionId: preferredSessionId! };
    }
    for (const path of candidateTranscriptPaths(storage, cwd, since, options)) {
      if (path === preferredPath || !promptAtPath(storage, path, expectedPrompt)) continue;
      const sessionId = sessionIdForPath(storage, path);
      if (sessionId) return { sessionId };
    }
    for (const sessionId of await candidateSessionIds(storage, cwd, preferredSessionId, options)) {
      const path = preferredTranscriptPath(storage, cwd, sessionId, options);
      if (!path || path === preferredPath || !transcriptModifiedSince(path, since)) continue;
      if (promptAtPath(storage, path, expectedPrompt)) return { sessionId };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Where each conversation the reply lookup may read stands now, by session id
 * (`promptMarks`). Taken as the line is sent, it lets a transcript that
 * records no time for its prompts tell that line's occurrence from earlier
 * ones. A conversation that cannot be read now gets no mark, so it proves
 * nothing later; transcripts that record prompt times need none.
 */
export async function transcriptMarks(
  provider: string,
  cwd: string,
  preferredSessionId: string | null,
  expectedPrompt: string,
  options: TranscriptLookupOptions = {},
): Promise<Record<string, TranscriptMark>> {
  const marks: Record<string, TranscriptMark> = {};
  const storage = hasAgentAdapter(provider) ? getAgentAdapter(provider).sessionStorage : undefined;
  if (!storage || !(APPENDED_UNTIMED_STORAGES.has(storage) || REWRITTEN_UNTIMED_STORAGES.has(storage))) return marks;
  const sessionIds = [preferredSessionId, ...await candidateSessionIds(storage, cwd, preferredSessionId, options)]
    .filter((sessionId): sessionId is string => Boolean(sessionId));
  for (const sessionId of sessionIds) {
    try {
      const path = preferredTranscriptPath(storage, cwd, sessionId, options);
      if (!path) continue;
      if (APPENDED_UNTIMED_STORAGES.has(storage)) {
        marks[sessionId] = appendedMark(path);
        continue;
      }
      const occurrences = promptOccurrenceCount(storage, readFileSync(path, 'utf8'), expectedPrompt);
      if (occurrences !== null) marks[sessionId] = { occurrences };
    } catch {
      // Being written or replaced right now: no mark, so it proves nothing later.
    }
  }
  return marks;
}

/**
 * Resolves only the turn whose user prompt is the exact injected message.
 * Later turns cannot hide or contaminate that reply. Recent transcripts scoped
 * to the same cwd also repair a stale or not-yet-persisted session id.
 */
export async function findReplyToPrompt(
  provider: string,
  cwd: string,
  preferredSessionId: string | null,
  expectedPrompt: string,
  since: number,
  options: TranscriptLookupOptions = {},
): Promise<MatchedTranscriptReply | null> {
  try {
    const storage = hasAgentAdapter(provider) ? getAgentAdapter(provider).sessionStorage : undefined;
    if (storage && FILE_LOOKUP_STORAGES.has(storage)) {
      const match = await findFileTurn(storage, cwd, preferredSessionId, expectedPrompt, since, options, false);
      return match?.reply ? { sessionId: match.sessionId, ...match.reply } : null;
    }
    if (storage === 'opencode-session-json') {
      const sessionIds = [preferredSessionId, ...await candidateSessionIds(storage, cwd, preferredSessionId, options)]
        .filter((sessionId): sessionId is string => Boolean(sessionId));
      for (const sessionId of sessionIds) {
        const turn = openCodeTurn(sessionId, options);
        if (
          turn
          && turn.activity >= since - 2_000
        ) {
          const reply = structuredReplyForPrompt(turn.messages, expectedPrompt, promptBound(options));
          if (reply) return { sessionId, text: reply, complete: true };
        }
      }
      return null;
    }
    const preferredPath = preferredSessionId ? preferredTranscriptPath(storage, cwd, preferredSessionId, options) : null;
    if (preferredPath && transcriptModifiedSince(preferredPath, since)) {
      const reply = replyAtPath(storage, preferredPath, expectedPrompt, options, preferredSessionId);
      if (reply && preferredSessionId) return { sessionId: preferredSessionId, ...reply };
    }
    for (const path of candidateTranscriptPaths(storage, cwd, since, options)) {
      const sessionId = path === preferredPath ? null : sessionIdForPath(storage, path);
      if (!sessionId) continue;
      const reply = replyAtPath(storage, path, expectedPrompt, options, sessionId);
      if (reply) return { sessionId, ...reply };
    }
    for (const sessionId of await candidateSessionIds(storage, cwd, preferredSessionId, options)) {
      const path = preferredTranscriptPath(storage, cwd, sessionId, options);
      if (!path || path === preferredPath || !transcriptModifiedSince(path, since)) continue;
      const reply = replyAtPath(storage, path, expectedPrompt, options, sessionId);
      if (reply) return { sessionId, ...reply };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ultima resposta do agente pelo transcrito da CLI (null = indisponivel —
 * quem chama cai na raspagem de tela como fallback).
 */
export async function lastReplyText(provider: string, cwd: string, sessionId: string, options: TranscriptLookupOptions = {}): Promise<string | null> {
  try {
    const storage = hasAgentAdapter(provider) ? getAgentAdapter(provider).sessionStorage : undefined;
    if ((storage === 'claude-project-jsonl' || storage === 'orkestrai-jsonl')) {
      const path = storage === 'orkestrai-jsonl' ? managedTranscriptPath(realCwd(cwd, options.posixCwd), sessionId) : claudeTranscriptPath(cwd, sessionId, options);
      if (!existsSync(path)) return null;
      const jsonl = readTail(path);
      return jsonl ? parseClaudeTranscriptReply(jsonl) : null;
    }
    if (storage === 'codex-rollout-jsonl') {
      const path = findCodexTranscript(sessionId, options);
      if (!path) return null;
      const jsonl = readTail(path);
      return jsonl ? parseCodexTranscriptReply(jsonl) : null;
    }
    if (storage === 'kimi-session-dir') {
      const path = findKimiTranscript(sessionId);
      if (!path) return null;
      const jsonl = readTail(path);
      return jsonl ? parseKimiTranscriptReply(jsonl) : null;
    }
    if (storage === 'opencode-session-json') {
      return openCodeTurn(sessionId)?.reply ?? null;
    }
    if (storage === 'cursor-transcript-jsonl') {
      const path = cursorTranscriptPath(cwd, sessionId);
      const jsonl = path ? readTail(path) : null;
      return jsonl ? parseGenericTranscriptReply(jsonl) : null;
    }
    if (storage === 'antigravity-workspace-cache') {
      const path = antigravityTranscriptPath(sessionId);
      const jsonl = path ? readTail(path) : null;
      return jsonl ? parseGenericTranscriptReply(jsonl) : null;
    }
    if (storage === 'cline-session-manifest') {
      const path = clineMessagesPath(sessionId);
      if (!path) return null;
      const payload = JSON.parse(readFileSync(path, 'utf8')) as unknown;
      if (Array.isArray(payload)) return parseStructuredMessagesReply(payload);
      const messages = payload && typeof payload === 'object'
        ? (payload as { messages?: unknown }).messages
        : null;
      return Array.isArray(messages) ? parseStructuredMessagesReply(messages) : null;
    }
    if (storage === 'devin-session-db') {
      const path = devinTranscriptPath(sessionId);
      return path ? parseDevinTranscriptReply(readFileSync(path, 'utf8')) : null;
    }
    return null;
  } catch {
    return null;
  }
}
