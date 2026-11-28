import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { CodexStructuredDriver, CodexTurnUsage, codexTokens } from '$lib/modules/agent-room/application/adapters/codex-structured.js';
import { ClaudeStructuredDriver, claudeTurnUsage } from '$lib/modules/agent-room/application/adapters/claude-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';
import type { StructuredTurnUsage } from '$lib/modules/agent-room/infrastructure/pty/StructuredAgentProcess.js';

function options(sessions = new Map<string, string>()): StructuredAgentOptions {
  return { cwd: '/project', hostCwd: '/project', workspaceRoot: '/project', runtime: { kind: 'native' }, env: {}, personalBot: true,
    model: 'test-model', effort: 'low', instructions: 'owner rules', launchArgs: [], bridgeMcp: { command: '/app/runtime', args: ['/app/cli', 'mcp'] },
    session: key => sessions.get(key) ?? null, saveSession: async (key, id) => { sessions.set(key, id); } };
}
const breakdown = (input: number, cached: number, output: number) => ({ inputTokens: input, cachedInputTokens: cached, outputTokens: output, reasoningOutputTokens: 0, totalTokens: input + output });

/** A minimal Codex App Server that emits `thread/tokenUsage/updated` exactly as 0.172 documents it. */
function codexServer(script: (turn: number, send: (method: string, params: Record<string, unknown>) => void) => void) {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
  let turns = 0, threads = 0;
  const frame = (value: unknown) => child.stdout.write(JSON.stringify(value) + '\n');
  child.stdin.on('data', chunk => {
    for (const line of chunk.toString().split('\n').filter(Boolean)) {
      const message = JSON.parse(line);
      if (!message.id) continue;
      if (message.method === 'initialize') frame({ id: message.id, result: {} });
      if (message.method === 'thread/start') frame({ id: message.id, result: { thread: { id: `thread-${++threads}` } } });
      if (message.method === 'thread/resume') frame({ id: message.id, result: { thread: { id: message.params.threadId } } });
      if (message.method === 'turn/start') {
        const turnId = `turn-${++turns}`, threadId = message.params.threadId;
        frame({ id: message.id, result: { turn: { id: turnId } } });
        script(turns, (method, params) => frame({ method, params: { threadId, turnId, ...params } }));
        frame({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text: `answer ${turns}` } } });
        frame({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
      }
    }
  });
  return child;
}

describe('native transport token usage', () => {
  it('derives each Codex turn from thread-cumulative totals, ignoring repeated updates and other turns', async () => {
    const child = codexServer((turn, send) => {
      if (turn === 1) {
        send('thread/tokenUsage/updated', { tokenUsage: { total: breakdown(1_000, 600, 50), last: breakdown(1_000, 600, 50), modelContextWindow: 200_000 } });
        send('thread/tokenUsage/updated', { tokenUsage: { total: breakdown(1_000, 600, 50), last: breakdown(1_000, 600, 50) } });
        send('thread/tokenUsage/updated', { turnId: 'another-turn', tokenUsage: { total: breakdown(90_000, 0, 9_000), last: breakdown(90_000, 0, 9_000) } });
      }
      if (turn === 2) {
        // A repeated total from the previous turn, then two responses of this turn.
        send('thread/tokenUsage/updated', { tokenUsage: { total: breakdown(1_000, 600, 50), last: breakdown(1_000, 600, 50) } });
        send('thread/tokenUsage/updated', { tokenUsage: { total: breakdown(2_200, 1_500, 90), last: breakdown(1_200, 900, 40) } });
        send('thread/tokenUsage/updated', { tokenUsage: { total: breakdown(3_500, 2_700, 130), last: breakdown(1_300, 1_200, 40) } });
      }
    });
    const driver = new CodexStructuredDriver(options(), () => child as never);
    const reported: StructuredTurnUsage[] = [];
    const run = () => driver.run({ prompt: 'hello', conversationKey: 'owner', messageId: 'message', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn(), usage: value => reported.push(value) });
    await expect(run()).resolves.toBe('answer 1');
    await expect(run()).resolves.toBe('answer 2');
    await expect(run()).resolves.toBe('answer 3');
    expect(reported).toEqual([
      { inputTokens: 1_000, outputTokens: 50, cachedInputTokens: 600 },
      { inputTokens: 2_500, outputTokens: 80, cachedInputTokens: 2_100 },
    ]);
    child.exitCode = 0 as never; child.emit('exit', 0); await driver.close();
  });

  it('keeps a resumed Codex turn unknown without a trusted pre-turn baseline', () => {
    const resumed = new CodexTurnUsage(null);
    resumed.update({ total: breakdown(50_000, 40_000, 2_000), last: breakdown(3_000, 2_500, 100) });
    resumed.update({ total: breakdown(54_000, 43_000, 2_200), last: breakdown(4_000, 3_000, 200) });
    expect(resumed.result()).toBeNull();
    const next = new CodexTurnUsage(resumed.total);
    next.update({ total: breakdown(55_000, 43_500, 2_300), last: breakdown(1_000, 500, 100) });
    expect(next.result()).toEqual({ inputTokens: 1_000, outputTokens: 100, cachedInputTokens: 500 });
    expect(new CodexTurnUsage(null).result()).toBeNull();
    const malformed = new CodexTurnUsage({ input: 0, cached: 0, output: 0, total: 0 });
    malformed.update({ total: { inputTokens: -1, outputTokens: 'many' }, last: {} });
    expect(malformed.result()).toBeNull();
    expect(codexTokens({ inputTokens: 1, cachedInputTokens: 0, outputTokens: 2, totalTokens: 3 })).toEqual({ input: 1, cached: 0, output: 2, total: 3 });
  });

  it('does not invent a delta after cumulative counters reset mid-turn', () => {
    const metering = new CodexTurnUsage({ input: 1_000, cached: 500, output: 100, total: 1_100 });
    metering.update({ total: breakdown(200, 0, 20) });
    metering.update({ total: breakdown(1_500, 0, 150) });
    expect(metering.result()).toBeNull();
  });

  it('reports Claude Agent SDK result usage with cache reads and writes counted as input, and unknown otherwise', async () => {
    const results = [
      { type: 'result', subtype: 'success', is_error: false, session_id: 'session', result: 'one', usage: { input_tokens: 20, output_tokens: 30, cache_read_input_tokens: 400, cache_creation_input_tokens: 100 } },
      { type: 'result', subtype: 'success', is_error: false, session_id: 'session', result: 'two' },
      { type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'session', usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    ];
    let index = 0;
    const query = vi.fn((input: any) => Object.assign((async function* () {
      for await (const _ of input.prompt) { /* release the prompt */ }
      yield results[index++];
    })(), { close: vi.fn(), applyFlagSettings: async () => {} }));
    const driver = new ClaudeStructuredDriver(options(), query as never);
    const reported: StructuredTurnUsage[] = [];
    const run = () => driver.run({ prompt: 'question', conversationKey: 'owner', messageId: 'id', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn(), usage: value => reported.push(value) });
    await expect(run()).resolves.toBe('one');
    await expect(run()).resolves.toBe('two');
    await expect(run()).rejects.toThrow('CLAUDE_TURN_FAILED');
    expect(reported).toEqual([{ inputTokens: 520, outputTokens: 30, cachedInputTokens: 400 }]);
    expect(claudeTurnUsage({ input_tokens: 5, output_tokens: 6 })).toEqual({ inputTokens: 5, outputTokens: 6, cachedInputTokens: null });
    expect(claudeTurnUsage({ input_tokens: 1.5, output_tokens: 6 })).toBeNull();
    expect(claudeTurnUsage(null)).toBeNull();
  });
});
