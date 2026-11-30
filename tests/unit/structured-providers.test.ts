import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { CodexStructuredDriver } from '$lib/modules/agent-room/application/adapters/codex-structured.js';
import { ClaudeStructuredDriver } from '$lib/modules/agent-room/application/adapters/claude-structured.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';

function setup() {
  const sessions = new Map<string, string>();
  const options: StructuredAgentOptions = {
    cwd: '/project', hostCwd: '/project', workspaceRoot: '/project', runtime: { kind: 'native' },
    env: { CODEX_HOME: '/profile-a', ORKESTRAI_AGENT_TOKEN: 'private' },
    model: 'test-model', effort: 'low', instructions: 'owner rules', launchArgs: [],
    bridgeMcp: { command: '/app/runtime', args: ['/app/cli', 'mcp'] },
    session: key => sessions.get(key) ?? null,
    saveSession: async (key, id) => { sessions.set(key, id); },
  };
  return { options, sessions };
}

describe('structured provider transports', () => {
  it.each([false, true])('bounds a cold Codex startup while allowing public state initialization (public=%s)', async publicWorker => {
    vi.useFakeTimers();
    const { options } = setup();
    if (publicWorker) options.publicWorker = { serverName: 'public', codexCatalog: '/catalog.json', webSearch: false };
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    const send = (frame: unknown) => child.stdout.write(JSON.stringify(frame) + '\n');
    child.stdin.on('data', chunk => {
      const request = JSON.parse(chunk.toString());
      if (!request.id) return;
      if (request.method === 'initialize') setTimeout(() => send({ id: request.id, result: {} }), 40_000);
      if (request.method === 'config/read') send({ id: request.id, result: { config: { web_search: 'disabled', model_catalog_json: '/catalog.json', developer_instructions: '', project_doc_max_bytes: 0, include_environment_context: false, mcp_servers: { public: { enabled: true } } } } });
      if (request.method === 'thread/start') {
        expect(request.params.ephemeral).toBe(publicWorker ? true : undefined);
        send({ id: request.id, result: { thread: { id: 'cold-thread' } } });
      }
      if (request.method === 'turn/start') {
        send({ id: request.id, result: { turn: { id: 'cold-turn' } } });
        send({ method: 'turn/completed', params: { threadId: 'cold-thread', turn: { id: 'cold-turn', status: 'completed' } } });
      }
    });
    const driver = new CodexStructuredDriver(options, () => child as never);
    try {
      const result = driver.run({ prompt: 'hello', conversationKey: 'public', messageId: 'cold-message', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() })
        .then(value => ({ value }), error => ({ error: error.message }));
      await vi.advanceTimersByTimeAsync(40_001);
      expect(await result).toEqual(publicWorker ? { value: '' } : { error: 'CODEX_RPC_TIMEOUT: initialize' });
    } finally {
      child.exitCode = 0 as never; child.emit('exit', 0); await driver.close(); vi.useRealTimers();
    }
  });
  it.each([false, true])('uses Codex JSON-RPC, isolates conversation keys and preserves the authoritative bot persona (bot=%s)', async personalBot => {
    const { options, sessions } = setup();
    options.personalBot = personalBot;
    sessions.set('owner', 'saved-owner');
    const requests: any[] = [];
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    let threads = 0;
    let turns = 0;
    const send = (frame: unknown) => child.stdout.write(JSON.stringify(frame) + '\n');
    child.stdin.on('data', chunk => {
      const message = JSON.parse(chunk.toString()); requests.push(message);
      if (!message.id) return;
      if (message.method === 'initialize') send({ id: message.id, result: {} });
      if (message.method === 'thread/start') send({ id: message.id, result: { thread: { id: `thread-${++threads}` } } });
      if (message.method === 'thread/resume') send({ id: message.id, result: { thread: { id: message.params.threadId } } });
      if (message.method === 'turn/start') {
        const turnId = `turn-${++turns}`; const threadId = message.params.threadId;
        send({ id: message.id, result: { turn: { id: turnId } } });
        send({ method: 'item/agentMessage/delta', params: { threadId, turnId: 'stale-turn', delta: 'PRIVATE OLD REPLY' } });
        send({ method: 'item/agentMessage/delta', params: { threadId: 'another-thread', turnId, delta: 'OTHER CHAT' } });
        send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text: 'I am working' } } });
        send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text: `answer ${turns}` } } });
        send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
      }
    });
    const launch = vi.fn(() => child as any);
    const driver = new CodexStructuredDriver(options, launch);
    const accepted = vi.fn(); const output = vi.fn();
    const turn = (key: string) => driver.run({ prompt: 'hello\nsecond line', conversationKey: key, messageId: 'message', signal: new AbortController().signal, accepted, output });
    await expect(turn('owner')).resolves.toBe('answer 1');
    await expect(turn('binding:a')).resolves.toBe('answer 2');
    await expect(turn('owner')).resolves.toBe('answer 3');
    expect(sessions.size).toBe(2);
    expect(requests.filter(item => item.method === 'thread/start')).toHaveLength(1);
    expect(requests.filter(item => item.method === 'thread/resume')).toHaveLength(1);
    for (const request of requests.filter(item => ['thread/start', 'thread/resume'].includes(item.method))) {
      expect(request.params.developerInstructions).toBe(personalBot ? '' : options.instructions);
      if (personalBot) expect(request.params.baseInstructions).toBe(options.instructions);
      else expect(request.params).not.toHaveProperty('baseInstructions');
    }
    expect(requests.filter(item => item.method === 'turn/start').every(item => item.params.input[0].text === 'hello\nsecond line')).toBe(true);
    expect(accepted).toHaveBeenCalledTimes(3);
    expect(output).not.toHaveBeenCalledWith('PRIVATE OLD REPLY');
    expect(launch).toHaveBeenCalledOnce();
    child.exitCode = 0 as any; child.emit('exit', 0);
    await driver.close();
  });

  it.each([false, true])('uses the Claude SDK with the selected profile, native tools and authoritative bot persona (bot=%s)', async personalBot => {
    const { options, sessions } = setup();
    options.personalBot = personalBot;
    options.bridgeMcp.env = { ORKESTRAI_AGENT_TOKEN: 'PRIVATE_MCP_SENTINEL', ELECTRON_RUN_AS_NODE: '1' };
    const close = vi.fn(), applyFlagSettings = vi.fn(async () => {});
    const prompts: string[] = [];
    const query = vi.fn((input: any) => Object.assign((async function* () {
      if (typeof input.prompt === 'string') prompts.push(input.prompt);
      else for await (const message of input.prompt) prompts.push(message.message.content);
      yield { type: 'system', subtype: 'init', session_id: 'claude-session' };
      yield { type: 'assistant', session_id: 'claude-session', message: { content: [{ type: 'text', text: 'answer' }] } };
      yield { type: 'result', subtype: 'success', session_id: 'claude-session', is_error: false, result: 'final answer' };
    })(), { close, applyFlagSettings }));
    const driver = new ClaudeStructuredDriver(options, query as any);
    const accepted = vi.fn();
    const run = () => driver.run({ prompt: 'exact prompt', conversationKey: 'owner', messageId: 'message', signal: new AbortController().signal, accepted, output: vi.fn() });
    await expect(run()).resolves.toBe('final answer');
    expect(sessions.get('owner')).toBe('claude-session');
    await run();
    expect(prompts).toEqual(['exact prompt', 'exact prompt']);
    expect((query.mock.calls as unknown as Array<[unknown]>)[1][0]).toMatchObject({ options: {
      resume: 'claude-session', env: options.env, settingSources: ['user', 'project', 'local'],
      mcpServers: { orkestrai: { command: '/app/runtime', args: ['/app/cli', 'mcp'] } },
    } });
    expect(accepted).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
    const sdkOptions = (query.mock.calls as unknown as Array<[any]>)[0][0].options;
    expect(sdkOptions.systemPrompt).toEqual(personalBot ? { type: 'custom', prompt: options.instructions, snapshot: false } : { type: 'preset', preset: 'claude_code', append: options.instructions });
    expect(sdkOptions.mcpServersDelivery).toBe('argv');
    expect(applyFlagSettings.mock.calls).toEqual(personalBot ? [[{ model: options.model, effortLevel: options.effort }], [{ model: options.model, effortLevel: options.effort }]] : []);
    expect(JSON.stringify(sdkOptions.mcpServers)).not.toContain(options.bridgeMcp.env.ORKESTRAI_AGENT_TOKEN);
    expect(sdkOptions.mcpServers.orkestrai.env ?? {}).not.toHaveProperty('ORKESTRAI_AGENT_TOKEN');
  });

  it.each(['config', 'catalog'] as const)('resets resumed Codex model and effort to actual %s defaults instead of inheriting old thread settings', async source => {
    const { options, sessions } = setup(); options.personalBot = true; options.model = null; options.effort = null;
    sessions.set('owner', 'saved-thread');
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    const requests: any[] = [];
    const send = (frame: unknown) => child.stdout.write(JSON.stringify(frame) + '\n');
    child.stdin.on('data', chunk => {
      const m = JSON.parse(chunk.toString()); requests.push(m);
      if (!m.id) return;
      if (m.method === 'initialize') send({ id: m.id, result: {} });
      if (m.method === 'config/read') send({ id: m.id, result: { config: source === 'config' ? { model: 'profile-default', model_reasoning_effort: 'medium' } : {} } });
      if (m.method === 'model/list') send({ id: m.id, result: { data: [{ id: 'default-id', model: 'catalog-default', isDefault: true, defaultReasoningEffort: 'low' }] } });
      if (m.method === 'thread/resume') send({ id: m.id, result: { thread: { id: m.params.threadId } } });
      if (m.method === 'turn/start') {
        send({ id: m.id, result: { turn: { id: 'turn' } } });
        send({ method: 'turn/completed', params: { threadId: 'saved-thread', turn: { id: 'turn', status: 'completed' } } });
      }
    });
    const driver = new CodexStructuredDriver(options, () => child as never);
    await driver.run({ prompt: 'new request', conversationKey: 'owner', messageId: 'message', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() });
    const model = source === 'config' ? 'profile-default' : 'catalog-default', effort = source === 'config' ? 'medium' : 'low';
    expect(requests.find(m => m.method === 'thread/resume').params).toMatchObject({ threadId: 'saved-thread', model, config: { model_reasoning_effort: effort } });
    expect(requests.find(m => m.method === 'turn/start').params).toMatchObject({ model, effort });
    child.exitCode = 0 as never; child.emit('exit', 0); await driver.close();
  });

  it('clears old Claude model and effort before releasing the resumed bot prompt', async () => {
    const { options, sessions } = setup(); options.personalBot = true; options.model = null; options.effort = null;
    sessions.set('owner', 'saved-session');
    const events: unknown[] = [];
    const query = vi.fn((input: any) => Object.assign((async function* () {
      for await (const prompt of input.prompt) events.push(prompt.message.content);
      yield { type: 'result', subtype: 'success', session_id: 'saved-session', result: 'new answer' };
    })(), { close: vi.fn(), applyFlagSettings: async (settings: unknown) => { events.push(settings); } }));
    const driver = new ClaudeStructuredDriver(options, query as never);
    await expect(driver.run({ prompt: 'next request', conversationKey: 'owner', messageId: 'id', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() })).resolves.toBe('new answer');
    expect(events).toEqual([{ model: null, effortLevel: null }, 'next request']);
    expect(query.mock.calls[0][0].options.resume).toBe('saved-session'); await driver.close();
  });

  it('observes Codex exit after an output failure before releasing the native writer', async () => {
    const { options } = setup();
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null });
    const send = (frame: unknown) => child.stdout.write(JSON.stringify(frame) + '\n');
    child.stdin.on('data', chunk => {
      const m = JSON.parse(chunk.toString());
      if (m.method === 'initialize') send({ id: m.id, result: {} });
      if (m.method === 'thread/start') send({ id: m.id, result: { thread: { id: 'thread' } } });
      if (m.method === 'turn/start') {
        send({ id: m.id, result: { turn: { id: 'turn' } } });
        send({ method: 'item/agentMessage/delta', params: { threadId: 'thread', turnId: 'turn', delta: 'x'.repeat(2_000_001) } });
      }
    });
    let exited = false;
    child.stdin.on('finish', () => setTimeout(() => { exited = true; child.exitCode = 0 as never; child.emit('exit', 0); }, 15));
    const driver = new CodexStructuredDriver(options, () => child as never);
    await expect(driver.run({ prompt: 'test', conversationKey: 'owner', messageId: 'message', signal: new AbortController().signal, accepted: vi.fn(), output: vi.fn() })).rejects.toThrow('CODEX_OUTPUT_TOO_LARGE');
    expect(exited).toBe(true);
    await driver.close();
  });
});
