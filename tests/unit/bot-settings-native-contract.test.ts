import { describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http from 'node:http';
import { CodexStructuredDriver } from '$lib/modules/agent-room/application/adapters/codex-structured.js';
import { ClaudeStructuredDriver } from '$lib/modules/agent-room/application/adapters/claude-structured.js';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import { botOwnerInstructions } from '$lib/modules/agent-room/domain/bot-conversation-instructions.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';

// Real installed CLIs against localhost inference, with isolated config/auth.
// No provider account or paid model endpoint is read or used.
describe.skipIf(!process.env.BOT_SETTINGS_NATIVE_CONTRACT)('live bot configuration native contract', () => {
  it.each(['codex', 'claude'] as const)('refreshes %s persona/model/effort and restores defaults in the same native conversation', async provider => {
    const root = await mkdtemp(join(tmpdir(), 'bot-settings-native-'));
    const home = join(root, 'home'), cwd = join(root, 'workspace');
    await mkdir(join(home, '.codex'), { recursive: true }); await mkdir(join(home, '.claude')); await mkdir(cwd);
    const requests: any[] = [];
    const server = http.createServer(async (req, res) => {
      let body = ''; for await (const chunk of req) body += chunk;
      if (req.url?.includes('count_tokens')) { res.setHeader('content-type', 'application/json'); res.end('{"input_tokens":1}'); return; }
      if (!req.url?.includes('responses') && !req.url?.includes('messages')) { res.writeHead(404); res.end('{}'); return; }
      const request = JSON.parse(body); requests.push(request);
      const text = 'CONFIG_APPLIED';
      const item = { type: 'message', id: 'msg_mock', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
      const events: any[] = provider === 'codex' ? [
        { type: 'response.created', response: { id: 'resp_mock', status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
        { type: 'response.output_text.delta', item_id: 'msg_mock', output_index: 0, content_index: 0, delta: text },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id: 'resp_mock', status: 'completed', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
      ] : [
        { type: 'message_start', message: { id: 'msg_mock', type: 'message', role: 'assistant', content: [], model: request.model, stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ];
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    await writeFile(join(home, '.codex/config.toml'), `model="gpt-5.4"\nmodel_reasoning_effort="medium"\nmodel_provider="mock"\n[model_providers.mock]\nname="Mock"\nbase_url="http://127.0.0.1:${port}/v1"\nwire_api="responses"\nrequires_openai_auth=false\n`);
    const mcp = join(root, 'mcp.mjs');
    await writeFile(mcp, `import readline from 'node:readline';for await(const line of readline.createInterface({input:process.stdin})){const m=JSON.parse(line);if(m.id===undefined)continue;process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:m.method==='initialize'?{protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'test',version:'1'}}:m.method==='tools/list'?{tools:[]}:{}})+'\\n');}`);
    let session: string | null = null;
    let current = { model: null as string | null, effort: null as string | null, name: 'Jarvis' };
    const options: StructuredAgentOptions = { cwd, hostCwd: cwd, workspaceRoot: cwd, runtime: { kind: 'native' }, personalBot: true,
      env: { PATH: process.env.PATH!, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'),
        ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, ANTHROPIC_API_KEY: 'isolated-local-fixture', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
      instructions: '', loadOwnerConfiguration: async () => ({ model: current.model, effort: current.effort,
        instructions: botOwnerInstructions(`IDENTITY_NOW=${current.name}`, 'Public default: Jarvis', 'APPROVED_REFERENCE=42', 'Answer identity checks without tools.') }),
      launchArgs: [], bridgeMcp: { command: process.execPath, args: [mcp] },
      session: () => session, saveSession: async (_key, id) => { session = id; } };
    const driver = new BotStructuredDriver(provider, options, input => provider === 'codex' ? new CodexStructuredDriver(input) : new ClaudeStructuredDriver(input));
    try {
      if (provider === 'claude') {
        const { query } = await import('@anthropic-ai/claude-agent-sdk');
        // Seed an old, snapshotted prompt exactly as previous app builds did.
        const legacy = new ClaudeStructuredDriver({ ...options, instructions: 'IDENTITY_NOW=LEGACY_JARVIS' },
          input => query({ ...input, options: { ...input.options, systemPrompt: 'IDENTITY_NOW=LEGACY_JARVIS' } }));
        try { await legacy.run({ prompt: 'Legacy identity check.', conversationKey: 'owner', messageId: crypto.randomUUID(),
          signal: AbortSignal.timeout(45_000), accepted: () => {}, output: () => {} }); } finally { await legacy.close(); }
      }
      const resumedLegacy = session;
      const run = async () => {
        const previousCount = requests.length;
        expect(await driver.run({ prompt: 'Identify yourself briefly.', conversationKey: 'owner', messageId: crypto.randomUUID(),
          signal: AbortSignal.timeout(45_000), accepted: () => {}, output: () => {} })).toBe('CONFIG_APPLIED');
        const request = requests.at(-1); expect(requests.length).toBeGreaterThan(previousCount);
        const system = JSON.stringify(provider === 'codex' ? request.instructions ?? request.input?.filter((item: any) => ['system', 'developer'].includes(item.role)) : request.system);
        expect(system).toContain(`IDENTITY_NOW=${current.name}`); expect(system).toContain('APPROVED_REFERENCE=42');
        return request;
      };
      const defaults = await run(), original = session;
      if (resumedLegacy) expect(original).toBe(resumedLegacy);
      expect(original).toBeTruthy();
      current = { name: 'Galinha Pintadinha', model: provider === 'codex' ? 'gpt-5.4-mini' : 'claude-sonnet-4-6', effort: 'low' };
      const changed = await run(); expect(session).toBe(original);
      expect(changed.model).toBe(current.model);
      expect(provider === 'codex' ? changed.reasoning.effort : changed.output_config.effort).toBe('low');
      current = { name: 'Cactus', model: null, effort: null };
      const reset = await run(); expect(session).toBe(original);
      expect(reset.model).toBe(defaults.model);
      expect(provider === 'codex' ? reset.reasoning.effort : reset.output_config?.effort).toBe(provider === 'codex' ? defaults.reasoning.effort : defaults.output_config?.effort);
    } finally {
      await driver.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  }, 150_000);
});
