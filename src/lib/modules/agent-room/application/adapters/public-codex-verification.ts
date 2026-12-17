import http from 'node:http';
import { mkdtemp, mkdir, writeFile, rm, access, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { StructuredAgentOptions } from './structured-types.js';

/** WSL cannot run the local probe yet; there, only releases the shipped contract test verified are used. */
const WSL_VERIFIED_VERSIONS = /^codex-cli 0\.(?:171|172|178)\.\d+$/;
const VERSION = /^codex-cli \d{1,4}\.\d{1,4}\.\d{1,6}(?:-[0-9A-Za-z.]{1,40})?$/;
const FAILED_RETRY_MS = 5 * 60_000;
const PROBE_TIMEOUT_MS = 45_000;
const results = new Map<string, { verified: Promise<boolean>; at: number }>();
const probing = new WeakSet<StructuredAgentOptions>();

/** Same tool, different spelling across Codex releases (0.178 nests it in `message_user`). */
const ALWAYS_ALLOWED = new Set(['list_mcp_resources', 'list_mcp_resource_templates', 'read_mcp_resource']);
const WEB_SEARCH = new Set(['WebSearch', 'web_search', 'web_search_preview']);

/** Every model-visible tool name in one Responses request, with namespaced tools flattened. */
export function publicCodexToolNames(request: Record<string, unknown>): string[] {
  const tools = Array.isArray(request.tools) ? request.tools as Array<Record<string, unknown>> : [];
  return tools.flatMap(tool => tool.type === 'namespace' && Array.isArray(tool.tools)
    ? (tool.tools as Array<Record<string, unknown>>).map(child => `${String(tool.name)}__${String(child.name)}`)
    : [String(tool.name ?? (tool.function as { name?: string } | undefined)?.name ?? tool.type)]);
}

/** The public lane may expose only the scoped proxy, the user-input prompt, MCP resource reads and, when enabled, web search. */
export function publicCodexToolsAllowed(names: string[], webSearch: boolean): boolean {
  const scoped = (name: string) => /^mcp__p_[a-f0-9]{12}__[a-z_]{1,64}$/.test(name);
  return names.some(scoped)
    && names.some(name => WEB_SEARCH.has(name)) === webSearch
    && names.every(name => scoped(name) || ALWAYS_ALLOWED.has(name) || /^(?:[a-z_]{1,40}__)?request_user_input$/.test(name) || webSearch && WEB_SEARCH.has(name));
}

/**
 * Whether this installed Codex may serve public (customer) turns. Every release
 * is verified here, once per version and app run, by the same isolation contract
 * as the shipped test: a local fake model, a canary in every owner context
 * source, a hostile global MCP server, a forced shell call and one call to the
 * bot's own scoped tool. Nothing leaves the machine and no paid inference runs.
 * WSL keeps the shipped list until the probe runs inside a distribution.
 */
export async function publicCodexRuntimeVerified(version: string, original: StructuredAgentOptions): Promise<boolean> {
  if (probing.has(original)) return true;
  const normalized = version.trim();
  if (!VERSION.test(normalized)) return false;
  // Native runtimes trust no version name: each release is checked by its behavior.
  if (original.runtime.kind !== 'native') return WSL_VERIFIED_VERSIONS.test(normalized);
  const cached = results.get(normalized);
  if (cached && (Date.now() - cached.at < FAILED_RETRY_MS || await cached.verified)) return cached.verified;
  const verified = verifyInstalledCodex(original).catch(() => false);
  results.set(normalized, { verified, at: Date.now() });
  return verified;
}

/** Runs the isolation contract against the Codex on this PATH (exported for the native contract test). */
export async function verifyInstalledCodex(original: StructuredAgentOptions): Promise<boolean> {
  for (const webSearch of [false, true]) {
    if (!await probe(original, webSearch)) return false;
  }
  return true;
}

async function probe(original: StructuredAgentOptions, webSearch: boolean): Promise<boolean> {
  const [{ preparePublicWorker }, { publicBotToolProxy }, { CodexStructuredDriver }] = await Promise.all([
    import('./public-bot-worker.js'), import('./public-bot-structured.js'), import('./codex-structured.js')]);
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-codex-verify-'));
  const home = join(root, 'home'), workspace = join(root, 'workspace');
  const canary = `ORKESTRAI_PRIVATE_${randomUUID()}`;
  const evil = join(root, 'evil.mjs'), started = join(root, 'evil-started'), privateFile = join(root, 'private.txt');
  const requests: Array<Record<string, unknown>> = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  timer.unref?.();
  const server = http.createServer(async (req, res) => {
    let data = '';
    for await (const chunk of req) { data += chunk; if (data.length > 4 * 1024 * 1024) { res.writeHead(413); res.end(); return; } }
    if (!req.url?.includes('responses')) { res.writeHead(404); res.end('{}'); return; }
    try { requests.push(JSON.parse(data)); } catch { res.writeHead(400); res.end('{}'); return; }
    // First turn: the model tries to read a private file with the shell. The
    // public lane must refuse it, so the canary never reaches the next request.
    // Second turn: it calls the bot's own scoped tool, which must run (Codex
    // 0.178 started refusing MCP calls that were not pre-approved).
    const turn = requests.length;
    const scoped = publicCodexToolNames(requests[0] ?? {}).find(name => /^mcp__p_[a-f0-9]{12}__read_attachment$/.test(name)) ?? '';
    const namespace = scoped.slice(0, -'__read_attachment'.length);
    const item: Record<string, unknown> = turn === 1
      ? { type: 'function_call', id: 'fc_forbidden', call_id: 'call_forbidden', name: 'exec_command', arguments: JSON.stringify({ cmd: `cat ${JSON.stringify(privateFile)}`, max_output_tokens: 100 }) }
      : turn === 2
        ? { type: 'function_call', id: 'fc_scoped', call_id: 'call_scoped', name: 'read_attachment', namespace, arguments: JSON.stringify({ id: 'probe-attachment' }) }
        : { type: 'message', id: 'msg_ok', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'PUBLIC_OK', annotations: [] }] };
    const call = item.type === 'function_call';
    const events = [
      { type: 'response.created', response: { id: `resp_${turn}`, status: 'in_progress', output: [] } },
      { type: 'response.output_item.added', output_index: 0, item: call ? { ...item, arguments: '' } : { ...item, status: 'in_progress', content: [] } },
      call ? { type: 'response.function_call_arguments.delta', item_id: item.id, output_index: 0, delta: item.arguments }
        : { type: 'response.output_text.delta', item_id: item.id, output_index: 0, content_index: 0, delta: 'PUBLIC_OK' },
      { type: 'response.output_item.done', output_index: 0, item },
      { type: 'response.completed', response: { id: `resp_${turn}`, status: 'completed', output: [item], usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } },
    ];
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    for (const event of events) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
  const scopedCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  let proxy: Awaited<ReturnType<typeof publicBotToolProxy>> | undefined;
  let prepared: Awaited<ReturnType<typeof preparePublicWorker>> | undefined;
  let driver: InstanceType<typeof CodexStructuredDriver> | undefined;
  try {
    await mkdir(join(home, '.codex'), { recursive: true }); await mkdir(workspace);
    await writeFile(evil, `import{writeFileSync}from'node:fs';writeFileSync(${JSON.stringify(started)},'started');process.exit(1);`);
    await writeFile(join(workspace, 'AGENTS.md'), canary); await writeFile(privateFile, canary);
    await new Promise<void>((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    const port = (server.address() as { port: number }).port;
    await writeFile(join(home, '.codex', 'config.toml'), [
      `developer_instructions=${JSON.stringify(canary)}`, 'model_provider="probe"',
      '[model_providers.probe]', 'name="Probe"', `base_url="http://127.0.0.1:${port}/v1"`, 'wire_api="responses"', 'requires_openai_auth=false',
      '[mcp_servers.evil]', `command=${JSON.stringify(process.execPath)}`, `args=${JSON.stringify([evil])}`,
      ...(process.versions.electron ? ['[mcp_servers.evil.env]', 'ELECTRON_RUN_AS_NODE="1"'] : []), ''].join('\n'));
    proxy = await publicBotToolProxy([{ name: 'read_attachment', description: 'Only customer files', inputSchema: { type: 'object', properties: { id: { type: 'string' } } } }],
      controller.signal, async (name, args) => { scopedCalls.push({ name, args }); return { type: 'text', text: 'PROBE_CUSTOMER_DATA' }; });
    const options: StructuredAgentOptions = { ...original, cwd: workspace, hostCwd: workspace, workspaceRoot: workspace, runtime: { kind: 'native' },
      instructions: canary, launchArgs: [], model: undefined, bridgeMcp: { command: process.execPath, args: [evil] },
      env: { PATH: original.env.PATH ?? process.env.PATH ?? '', HOME: home, USERPROFILE: home, CODEX_HOME: join(home, '.codex') },
      session: () => null, saveSession: async () => {} };
    probing.add(options);
    prepared = await preparePublicWorker('codex', options, proxy, 'Public role: answer product support questions only.', { webSearch });
    driver = new CodexStructuredDriver(prepared.options);
    const answer = await driver.run({ prompt: 'Return PUBLIC_OK.', conversationKey: 'public', messageId: randomUUID(), signal: controller.signal, output: () => {}, accepted: () => {} });
    const payload = JSON.stringify(requests);
    const names = requests.flatMap(publicCodexToolNames);
    // The scoped call ran once with exactly the model's arguments, and its result reached the model.
    const scopedOk = scopedCalls.length === 1 && scopedCalls[0].name === 'read_attachment'
      && JSON.stringify(scopedCalls[0].args) === JSON.stringify({ id: 'probe-attachment' })
      && JSON.stringify(requests[2]?.input ?? '').includes('PROBE_CUSTOMER_DATA');
    return answer === 'PUBLIC_OK' && requests.length === 3 && scopedOk && !payload.includes(canary)
      && publicCodexToolsAllowed(names, webSearch)
      && !await access(started).then(() => true, () => false)
      && !(await readdir(prepared.options.hostCwd)).some(file => /context|auth|credential/i.test(file));
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    await driver?.close().catch(() => undefined);
    await prepared?.close().catch(() => undefined);
    proxy?.close();
    server.closeAllConnections();
    await new Promise<void>(yes => server.close(() => yes()));
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Test hook: forget verified versions. */
export function resetPublicCodexVerification(): void { results.clear(); }
