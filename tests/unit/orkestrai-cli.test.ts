import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { executeMcpTool } from '../../packages/orkestrai-cli/src/mcp.js';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { PassThrough } from 'node:stream';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isPortFree, run } from '../../packages/orkestrai-cli/src/cli.js';

/**
 * Testa a CLI `orkestrai` contra um servidor HTTP falso que emula a bridge.
 */
describe('orkestrai CLI', () => {
  it('marks workspace attention items read through CLI and MCP', async () => {
    const bridge = vi.fn().mockResolvedValue({ count: 3 });
    await executeMcpTool({ bridge, selfAgent: 'agent' }, 'attention_mark_all_read', {});
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/attention/read-all', {});
  });
  it('exposes bounded task filters, cursor history and a full-detail read through MCP', async () => {
    const bridge = vi.fn().mockResolvedValue({ items: [], nextCursor: 'next' });
    const context = { bridge, findFreePort: async () => 4000, selfAgent: 'agent' };
    await executeMcpTool(context, 'task_list', { assignee: 'Backend', limit: 5, cursor: 'cursor', status: 'doing' });
    expect(bridge).toHaveBeenLastCalledWith('GET', '/api/agent-room/bridge/tasks?status=doing&assignee=Backend&limit=5&cursor=cursor');
    await executeMcpTool(context, 'task_history', { limit: 10, cursor: 'older' });
    expect(bridge).toHaveBeenLastCalledWith('GET', '/api/agent-room/bridge/tasks/history?limit=10&cursor=older');
    await executeMcpTool(context, 'task_read', { taskId: 'task' });
    expect(bridge).toHaveBeenLastCalledWith('GET', '/api/agent-room/bridge/tasks/task');
  });
  let server: ReturnType<typeof createServer>;
  let apiUrl: string;
  let cwd: string;
  const requests: Array<{ method: string | undefined; url: string | undefined; body: any; auth: string | undefined; agentToken: string | string[] | undefined }> = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push({
          method: req.method,
          url: req.url,
          body: body ? JSON.parse(body) : undefined,
          auth: req.headers.authorization,
          agentToken: req.headers['x-orkestrai-agent-token'],
        });
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/agent-room/bridge/tasks/t1' && req.method === 'PATCH') {
          res.end(JSON.stringify({ data: { id: 't1', status: JSON.parse(body).status } }));
          return;
        }
        if (req.url === '/api/agent-room/bridge/floors/audit') {
          res.end(JSON.stringify({ data: [{ floorId: 'floor-1', revision: 'a'.repeat(64), safeToRemove: true }] }));
          return;
        }
        if (req.url === '/api/agent-room/bridge/floors/cleanup') {
          res.end(JSON.stringify({ data: JSON.parse(body).entries.map((entry: { floorId: string; revision: string }) => ({ floorId: entry.floorId, removed: entry.revision === 'a'.repeat(64) })) }));
          return;
        }
        if (req.url === '/api/agent-room/bridge/git' && req.method === 'GET') {
          res.end(JSON.stringify({ data: { status: { branch: 'main', changes: [{ path: 'README.md', status: 'M', staged: false }] }, commits: [{ hash: 'a'.repeat(40) }] } }));
        } else if (req.url === '/api/agent-room/bridge/git/preview' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { operation: 'checkout', summary: 'Switch to review', command: ['git', 'switch', 'review'], revision: 'a'.repeat(64), confirmationRequired: false } }));
        } else if (req.url === '/api/agent-room/bridge/git/execute' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { output: 'Switched to branch review' } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/notes') && req.method === 'GET' && !req.url.includes('/n9')) {
          res.end(JSON.stringify({ data: [] }));
        } else if (req.url?.includes('/api1/runners/smoke/execute')) {
          res.end(JSON.stringify({ data: { runnerName: 'Smoke', passed: true, executions: 2, stopReason: null, runs: [] } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/api-clients/') && req.url.endsWith('/execute')) {
          res.end(JSON.stringify({ data: { status: 200, statusText: 'OK', durationMs: 12, size: 11, ok: true, body: '{"ok":true}' } }));
        } else if (req.url?.endsWith('/api1/export')) {
          res.end(JSON.stringify({ data: { kind: 'postman', path: '/workspace/exports/project.postman_collection.json', files: 1 } }));
        } else if (req.url === '/api/agent-room/bridge/api-clients/import' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { nodeId: 'api3', title: 'Repository API', repository: { linked: true, kind: 'bruno', path: 'tests/api' } } }));
        } else if (req.url === '/api/agent-room/bridge/api-clients/api1/sync' && req.method === 'POST') {
          const request = JSON.parse(body || '{}');
          res.end(JSON.stringify({ data: request.action === 'status'
            ? { linked: true, sourceKind: 'bruno', sourceChanged: false, localChanged: false, conflict: false }
            : { status: 'complete', direction: request.action } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/api-clients/api1?')) {
          res.end(JSON.stringify({ data: { nodeId: 'api1', title: 'Project API', fingerprint: 'a'.repeat(64), collection: { requests: [] } } }));
        } else if (req.url === '/api/agent-room/bridge/api-clients/api1' && req.method === 'PUT') {
          res.end(JSON.stringify({ data: { nodeId: 'api1', title: 'Project API', fingerprint: 'b'.repeat(64), collection: { requests: [] } } }));
        } else if (req.url === '/api/agent-room/bridge/api-clients' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { nodeId: 'api2', title: 'Agent API', fingerprint: 'a'.repeat(64), collection: { requests: [] } } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/api-clients')) {
          res.end(JSON.stringify({ data: [{ nodeId: 'api1', title: 'Project API', requests: [{ requestId: 'r1', method: 'GET', name: 'Health', url: 'https://example.test/health', authType: 'bearer' }] }] }));
        } else if (req.url?.split('?')[0] === '/api/agent-room/bridge/image-workflows' && req.method === 'GET') {
          res.end(JSON.stringify({ data: [{ nodeId: 'img1', title: 'Character poses', status: 'idle', references: [{ nodeId: 'ref1' }], outputs: [] }] }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { nodeId: 'img2', title: 'Instagram carousel', status: 'idle', references: [], outputs: [] } }));
        } else if (req.url?.split('?')[0] === '/api/agent-room/bridge/image-workflows/img1' && req.method === 'GET') {
          res.end(JSON.stringify({ data: { nodeId: 'img1', title: 'Character poses', status: 'idle', config: { prompt: 'Create a pose' } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1' && req.method === 'PATCH') {
          res.end(JSON.stringify({ data: { nodeId: 'img1', title: 'Carousel directions', status: 'idle', config: { count: 10 } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { runId: '00000000-0000-7000-8000-000000000001', outputPaths: Array.from({ length: 10 }, (_, index) => `generated/images/pose-${index + 1}.png`) } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/connections' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { edgeId: 'edge-image', workflow: { nodeId: 'img1' } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/connections' && req.method === 'DELETE') {
          res.end(JSON.stringify({ data: { disconnected: true, edgeId: 'edge-image', workflow: { nodeId: 'img1' } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/references' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { reference: { nodeId: 'ref2', title: 'Character', path: 'references/character.png' }, workflow: { nodeId: 'img1' } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/complete' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { outputPaths: ['generated/images/pose-1.png', 'generated/images/pose-2.png'], outputNodeIds: ['out1', 'out2'] } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/validate' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { path: 'generated/images/pose-1.png', valid: true, errorCode: null, repair: null } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/fail' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { run: { id: '00000000-0000-7000-8000-000000000001', status: 'failed' } } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1' && req.method === 'DELETE') {
          res.end(JSON.stringify({ data: { cancelled: true, runId: 'run1' } }));
        } else if (req.url === '/api/agent-room/bridge/image-workflows/img1/remove' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { deleted: true, nodeId: 'img1' } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph' && req.method === 'GET') {
          res.end(JSON.stringify({ data: { projects: [{ id: '00000000-0000-7000-8000-000000000020', name: 'Web', status: 'ready', stats: { files: 12, symbols: 80, edges: 140 } }], totals: { files: 12, symbols: 80, edges: 140 }, indexing: false } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { projects: [], stats: { files: 12, symbols: 80, edges: 140 } } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/changes?')) {
          res.end(JSON.stringify({ data: { scopes: [{ files: [{ path: 'src/order.ts' }] }], impact: { nodes: [{ id: 's1' }], edges: [], truncated: false }, likelyTests: ['tests/order.test.ts'], conflicts: [], truncated: false } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/contracts?')) {
          res.end(JSON.stringify({ data: { endpoints: [{ id: 'e1' }], requests: [{ id: 'r1' }], matches: [{ id: 'm1' }], conflicts: [], schemas: [], gateways: [], unmatchedRequestIds: [], unmatchedEndpointIds: [], graph: { nodes: [], edges: [], truncated: false }, truncated: false } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/quality?')) {
          res.end(JSON.stringify({ data: { generatedAt: '2026-08-31T12:00:00.000Z', findings: [], counts: { findings: 3, errors: 1, warnings: 2, duplicates: 0, cycles: 0, deadCode: 1 }, dataFlow: { resources: [], edges: [], byType: { environment: 0, file: 1, network: 1, database: 0, ipc: 0 } }, graph: { nodes: [], edges: [], centerSymbolId: null, truncated: false }, truncated: false } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/semantic' && req.method === 'GET') {
          res.end(JSON.stringify({ data: { state: 'ready', model: 'orkestrai-code-subword-v1', dimensions: 384, indexedSymbols: 80, totalSymbols: 80, builtAt: '2026-08-31T12:00:00.000Z' } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/semantic' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { state: 'ready', model: 'orkestrai-code-subword-v1', dimensions: 384, indexedSymbols: 80, totalSymbols: 80, builtAt: '2026-08-31T12:00:00.000Z' } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/semantic?')) {
          res.end(JSON.stringify({ data: [{ score: 92, reasons: ['semantic'], symbol: { id: 's1', kind: 'function', qualifiedName: 'src/order::calculateTotal', path: 'src/order.ts' } }] }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/evidence' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { id: 'run1', label: 'lcov.info', stats: { coveredSymbols: 4, failures: 0, observedCalls: 0, runtimeOnlyCalls: 0 } } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/evidence?')) {
          res.end(JSON.stringify({ data: { counts: { runs: 1, coveredSymbols: 4, failures: 0, observedCalls: 0, runtimeOnlyCalls: 0 }, runs: [], graph: { nodes: [], edges: [] } } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/context' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { markdown: '# Orkestrai code context\n\ncheckoutTotal', estimatedTokens: 120, symbols: [{ id: 's1' }], relationships: [] } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/operations') {
          res.end(JSON.stringify({ data: { agents: [{ nodeId: 'n1' }], graph: { nodes: [{ id: 's1' }], edges: [] }, conflicts: [] } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/relationships/00000000-0000-7000-8000-000000000030') {
          res.end(JSON.stringify({ data: { summary: 'checkoutTotal calls add', classification: 'static', provenance: { confidence: 100, runtimeOnly: false } } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/locate?')) {
          res.end(JSON.stringify({ data: { id: 's1', name: 'checkoutTotal', path: 'src/order.ts', startLine: 12 } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/revisions?')) {
          res.end(JSON.stringify({ data: [{ id: 'rev2', projectName: 'Web', sequence: 2, current: true, gitHead: null, sourceHash: 'abcdef123456' }] }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/compare?')) {
          res.end(JSON.stringify({ data: { added: [{ name: 'checkoutCurrency' }], removed: [], modified: [{ after: { name: 'checkoutTotal' } }], unchanged: 10, relationships: { added: [{}], removed: [], modified: [], unchanged: 20 }, truncated: false } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/investigations' && req.method === 'GET') {
          res.end(JSON.stringify({ data: [{ id: '00000000-0000-7000-8000-000000000050', name: 'Checkout trace', state: { viewMode: 'overview' } }] }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/investigations' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { id: '00000000-0000-7000-8000-000000000050', name: 'Checkout trace', state: JSON.parse(body).state } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/investigations/00000000-0000-7000-8000-000000000050' && req.method === 'DELETE') {
          res.end(JSON.stringify({ data: { deleted: true } }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/handoffs' && req.method === 'POST') {
          res.end(JSON.stringify({ data: { kind: 'task', scopeId: 'workspace', artifact: { id: 'task-1', title: 'Investigate impact', status: 'todo' } } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/search?')) {
          res.end(JSON.stringify({ data: [{ id: '00000000-0000-7000-8000-000000000010', kind: 'class', qualifiedName: 'src/order::OrderService', projectName: 'Web', path: 'src/order.ts', startLine: 4 }] }));
        } else if (req.url === '/api/agent-room/bridge/code-graph/symbols/00000000-0000-7000-8000-000000000010') {
          res.end(JSON.stringify({ data: { id: '00000000-0000-7000-8000-000000000010', kind: 'class', qualifiedName: 'src/order::OrderService' } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/code-graph/symbols/00000000-0000-7000-8000-000000000010/graph?')) {
          res.end(JSON.stringify({ data: { nodes: [{ id: '00000000-0000-7000-8000-000000000010', kind: 'class', qualifiedName: 'src/order::OrderService' }], edges: [], truncated: false } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/agents')) {
          const identified = req.url.includes('agentNodeId=n1');
          res.end(JSON.stringify({ data: {
            workspace: {
              id: 'w1',
              name: 'Teste',
              workingDir: 'C:\\projects\\current', wslWorkingDir: '/mnt/c/projects/current', wslDistribution: 'Ubuntu-24.04',
              repository: { reference: '.', primary: true, isGit: true, runtimeKind: 'wsl', wslDistribution: 'Ubuntu-24.04' },
            },
            agents: [{ nodeId: 'n1', title: 'Claude', provider: 'claude', sessionAlive: true }],
            notes: [],
            portals: [{ id: 'p1', title: 'Checkout', url: 'http://localhost:5173', connected: identified }],
          } }));
        } else if (req.url === '/api/agent-room/bridge/usage') {
          res.end(JSON.stringify({ data: {
            providers: [
              { provider: 'claude', plan: 'Pro', windows: [{ kind: '5h', label: '5 hours', usedPercent: 96, resetsAt: null }], error: null, fetchedAt: new Date(0).toISOString(), status: 'near_limit', monitoredUsedPercent: 96 },
              { provider: 'codex', plan: null, windows: [{ kind: '5h', label: '5 hours', usedPercent: 18, resetsAt: null }], error: null, fetchedAt: new Date(0).toISOString(), status: 'available', monitoredUsedPercent: 18 },
            ],
            policy: { enabled: true, sourceProvider: 'claude', fallbackProvider: 'codex', windowKind: '5h', thresholdPercent: 90 },
            shouldFallback: true,
            recommendedProvider: 'codex',
          } }));
        } else if (req.url === '/api/agent-room/bridge/huddles') {
          res.end(JSON.stringify({ data: { huddles: [{ id: 'h1', title: 'Release room', status: 'active', turnCount: 2 }] } }));
        } else if (req.url === '/api/agent-room/bridge/huddles/h1/turns') {
          res.end(JSON.stringify({ data: { id: 'h1', title: 'Release room', status: 'active' } }));
        } else if (req.url?.startsWith('/api/agent-room/bridge/memory') && req.method === 'GET') {
          res.end(JSON.stringify({ data: [{ id: 'm1', title: 'Architecture', kind: 'decision', revision: 1 }] }));
        } else if (req.url === '/api/agent-room/bridge/memory' && req.method === 'POST') {
          const request = JSON.parse(body || '{}');
          res.end(JSON.stringify({ data: { ...request, id: 'm1', revision: 1 } }));
        } else if (req.url === '/api/agent-room/bridge/memory/m1' && req.method === 'PATCH') {
          const request = JSON.parse(body || '{}');
          res.end(JSON.stringify({ data: { ...request, id: 'm2', revision: 2 } }));
        } else if (req.url === '/api/agent-room/bridge/memory/m1' && req.method === 'DELETE') {
          res.end(JSON.stringify({ data: { id: 'm1', title: 'Architecture' } }));
        } else if (req.url === '/api/agent-room/bridge/ask') {
          const request = JSON.parse(body || '{}');
          const timedOut = ['SemResposta', 'Trabalhando'].includes(request.to);
          res.end(JSON.stringify({ data: {
            to: request.to,
            reply: timedOut ? '' : 'resposta do claude',
            delivered: true,
            replyConfirmed: !timedOut,
            timedOut,
            deliveryState: request.to === 'Trabalhando' ? 'delivered' : undefined,
          } }));
        } else if (req.url === '/api/agent-room/bridge/task-columns') {
          res.end(JSON.stringify({ data: [{ key: 'review', name: 'Revisão', color: '#9675ff' }] }));
        } else if (req.url === '/api/agent-room/bridge/portal/create') {
          const request = JSON.parse(body || '{}');
          res.statusCode = 201;
          res.end(JSON.stringify({ data: {
            nodeId: 'p2',
            title: request.title ?? 'Portal',
            url: request.url,
            connectedTo: 'Claude',
            reused: false,
          } }));
        } else if (req.url === '/api/agent-room/bridge/portal' && JSON.parse(body || '{}').nodeId === 'broken') {
          res.statusCode = 400;
          res.end(JSON.stringify({ data: { ok: false, error: 'Portal indisponível: servidor ainda não respondeu.' } }));
        } else if (req.url === '/api/agent-room/bridge/notes/n9' && req.method === 'GET') {
          res.end(JSON.stringify({ data: { nodeId: 'n9', title: 'nota', content: 'conteudo da nota' } }));
        } else if (req.url?.endsWith('/delivery/preview')) {
          res.end(JSON.stringify({ data: { path: 'src/lib/Card.svelte', content: '<article>Card</article>', status: 'create', existingHash: null } }));
        } else if (req.url?.endsWith('/delivery/apply')) {
          res.end(JSON.stringify({ data: { path: 'src/lib/Card.svelte', status: 'create', revision: 5 } }));
        } else if (req.url?.endsWith('/delivery/import')) {
          res.end(JSON.stringify({ data: { elements: [{ id: 'e1' }], rootIds: ['e1'], revision: 5 } }));
        } else {
          res.end(JSON.stringify({ data: { ok: true } }));
        }
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    apiUrl = `http://127.0.0.1:${server.address().port}`;

    cwd = mkdtempSync(join(tmpdir(), 'orkestrai-cli-'));
    mkdirSync(join(cwd, '.orkestrai'));
    writeFileSync(join(cwd, '.orkestrai', 'workspace.json'), JSON.stringify({ token: 'tok123', apiUrl }));
  });

  afterAll(() => { server.close(); if (cwd) rmSync(cwd, { recursive: true, force: true }); });

  it('audits and cleans selected Floors in one call and returns a failure code for preserved entries', async () => {
    const lines: string[] = [];
    const out = (line: string) => lines.push(line);
    const env = { ORKESTRAI_NODE_ID: 'leader', ORKESTRAI_AGENT_TOKEN: 'test-live-token' };
    expect(await run(['floor', 'audit'], { cwd, out, env })).toBe(0);
    expect(JSON.parse(lines.at(-1)!)[0].safeToRemove).toBe(true);
    const entries = [{ floorId: 'floor-1', revision: 'a'.repeat(64) }, { floorId: 'floor-2', revision: 'b'.repeat(64) }];
    writeFileSync(join(cwd, 'selected-floors.json'), JSON.stringify(entries));
    expect(await run(['floor', 'cleanup', '--file', 'selected-floors.json', '--task', 'task-1'], { cwd, out, env })).toBe(1);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/floors/cleanup', agentToken: 'test-live-token', body: { entries, taskId: 'task-1', from: 'leader' } });
    expect(JSON.parse(lines.at(-1)!)).toEqual([{ floorId: 'floor-1', removed: true }, { floorId: 'floor-2', removed: false }]);
  });

  function capture() {
    const lines = [];
    return { lines, out: (line) => lines.push(String(line)) };
  }
  it('lists and starts a configured workflow with live bot identity and no setup task', async () => {
    const input = { nodeId: '00000000-0000-7000-8000-000000000001', workflowId: '00000000-0000-7000-8000-000000000002' };
    const { out } = capture();
    expect(await run(['bot', 'workflow_start', '--input', JSON.stringify(input)], { cwd, out,
      env: { ORKESTRAI_NODE_ID: input.nodeId, ORKESTRAI_AGENT_TOKEN: 'native-bot-token' } })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ url: '/api/agent-room/bridge/bots', agentToken: 'native-bot-token', body: { input: { command: 'workflow_start', ...input } } });
    expect(requests.at(-1)!.body).not.toHaveProperty('taskId');
    const bridge = vi.fn().mockResolvedValue({ started: true });
    await executeMcpTool({ bridge, selfAgent: input.nodeId }, 'bot_command', { input: { command: 'workflow_start', ...input } });
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'workflow_start', ...input } });
  });

  it('routes a native bot schedule through CLI and MCP with an exact source and no setup task', async () => {
    const sourceMessageId = '00000000-0000-7000-8000-000000000003';
    const definition = { name: 'Hourly rate', prompt: 'Fetch the current rate and source.', trigger: 'interval', intervalMinutes: 60, delivery: 'current_chat' };
    const { out } = capture();
    expect(await run(['automation', 'save', JSON.stringify({ definition }), '--source-message', sourceMessageId, '--idempotency', 'hourly-rate-test'], {
      cwd, out, env: { ORKESTRAI_NODE_ID: 'bot', ORKESTRAI_AGENT_TOKEN: 'test-native-bot-token' },
    })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ url: '/api/agent-room/bridge/automations', agentToken: 'test-native-bot-token',
      body: { from: 'bot', sourceMessageId, idempotencyKey: 'hourly-rate-test', input: { command: 'save', definition } } });
    expect(requests.at(-1)!.body).not.toHaveProperty('taskId');
    const bridge = vi.fn().mockResolvedValue({ id: 'routine' });
    await executeMcpTool({ bridge, selfAgent: 'bot' }, 'automation_save', { sourceMessageId, idempotencyKey: 'hourly-rate-test', definition });
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/automations', {
      from: 'bot', sourceMessageId, taskId: undefined, idempotencyKey: 'hourly-rate-test', input: { command: 'save', definition },
    });
  });
  it('requests file selection through the authenticated desktop bridge', async () => {
    const { out } = capture();
    const env = { ORKESTRAI_NODE_ID: 'leader', ORKESTRAI_AGENT_TOKEN: 'live-agent-token' };
    expect(await run(['fs', 'reveal', 'assets/my image.png'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/fs/open-folder',
      agentToken: 'live-agent-token', body: { path: 'assets/my image.png', select: true } });
  });

  it('exposes native Canvas operations to any assigned agent without Computer', async () => {
    const { out } = capture();
    const env = { ORKESTRAI_NODE_ID: '00000000-0000-7000-8000-000000000001', ORKESTRAI_AGENT_TOKEN: 'terminal-token' };
    const taskId = '00000000-0000-7000-8000-000000000099';
    const nodeId = '00000000-0000-7000-8000-000000000002';
    expect(await run(['canvas', 'list', '--archived', '--limit', '20'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'GET', url: '/api/agent-room/bridge/canvas?includeArchived=true&limit=20' });
    for (const [command, input, expected] of [
      ['layout', { updates: [{ nodeId, revision: 'a'.repeat(64), changes: { x: 1, y: 2 } }] }, 'layout'],
      ['remove-images', { images: [{ nodeId, revision: 'c'.repeat(64) }] }, 'remove_images'],
      ['shell', { nodeId, title: 'Dev server', startupCommand: 'npm run dev', start: false }, 'create_shell'],
      ['shell-update', { nodeId, revision: 'b'.repeat(64), changes: { startupCommand: 'npm run start' } }, 'update_shell'],
      ['portal-hosts', { nodeId, revision: 'b'.repeat(64), allowedHosts: ['localhost', '127.0.0.1', '[::1]'] }, 'configure_portal_hosts'],
      ['shell-restart', { nodeId, revision: 'b'.repeat(64), expectedSessionId: null }, 'restart_shell'],
      ['archive', { nodeId }, 'archive_note'], ['restore', { nodeId }, 'restore_note'],
    ] as const) {
      expect(await run(['canvas', command, '--task', taskId, '--input', JSON.stringify(input)], { cwd, out, env })).toBe(0);
      expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/canvas', agentToken: 'terminal-token',
        body: { from: env.ORKESTRAI_NODE_ID, taskId, input: { ...input, command: expected } } });
    }
  });

  it('routes audio creation and discovery through the same authenticated creative bridge', async () => {
    const { out } = capture();
    const env = { ORKESTRAI_NODE_ID: '00000000-0000-7000-8000-000000000001', ORKESTRAI_AGENT_TOKEN: 'terminal-token' };
    const taskId = '00000000-0000-7000-8000-000000000099';
    expect(await run(['audio', 'models', '--task', taskId], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/creative-media', body: { command: 'models', taskId, input: { modality: 'audio' } }, agentToken: 'terminal-token' });
    const input = { title: 'Narration', config: { modelId: 'fal-ai/elevenlabs/tts/eleven-v3', parameters: { text: 'Literal narration.' } } };
    expect(await run(['audio', 'create', '--task', taskId, '--input', JSON.stringify(input)], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).body.input).toMatchObject({ ...input, config: { ...input.config, modality: 'audio', outputDirectory: 'generated/audio', filePrefix: 'orkestrai-audio' } });
    await expect(run(['audio', 'run'], { cwd, out, env: {} })).rejects.toThrow('active terminal identity');
  });

  it('opens an output folder through the authenticated bridge, not Computer', async () => {
    const { out } = capture();
    expect(await run(['fs', 'open-folder', 'generated/images/my campaign'], { cwd, out, env: { ORKESTRAI_AGENT_TOKEN: 'terminal-token' } })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/fs/open-folder', body: { path: 'generated/images/my campaign' }, agentToken: 'terminal-token' });
    await expect(run(['fs', 'open-folder'], { cwd, out, env: {} })).rejects.toThrow('Usage:');
  });

  it('marks all workspace attention items read without accepting a foreign scope', async () => {
    const { out } = capture();
    expect(await run(['attention', 'read-all'], { cwd, out, env: { ORKESTRAI_AGENT_TOKEN: 'terminal-token' } })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/attention/read-all', body: {}, agentToken: 'terminal-token' });
    await expect(run(['attention', 'resolve-all'], { cwd, out, env: {} })).rejects.toThrow('Usage:');
  });

  it('list mostra agentes do workspace', async () => {
    const { lines, out } = capture();
    const code = await run(['list'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('Claude');
    expect(lines.join('\n')).toContain('Repositorio principal: . (Git · WSL Ubuntu-24.04)');
    expect(lines.join('\n')).toContain('Project folder (host): C:\\projects\\current');
    expect(lines.join('\n')).toContain('Project folder (WSL Ubuntu-24.04): /mnt/c/projects/current');
    expect(requests.at(-1).auth).toBe('Bearer tok123');
  });

  it('consulta, revisa e executa operacoes Git rastreadas', async () => {
    const { lines, out } = capture();
    const env = { ORKESTRAI_NODE_ID: 'n1', ORKESTRAI_AGENT_TOKEN: 'terminal-token' };
    expect(await run(['git', 'status'], { cwd, out, env })).toBe(0);
    expect(lines.join('\n')).toContain('main');
    expect(await run(['git', 'preview', 'checkout', '--ref', 'review'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/git/preview', body: { operation: 'checkout', ref: 'review' } });
    expect(await run(['git', 'execute', 'checkout', '--ref', 'review', '--revision', 'a'.repeat(64), '--task', '00000000-0000-7000-8000-000000000099'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/git/execute', body: { operation: 'checkout', ref: 'review', from: 'n1' } });
    expect(requests.at(-1).agentToken).toBe('terminal-token');
  });

  it('list usa a identidade automatica e diferencia portais conectados', async () => {
    const { lines, out } = capture();
    const code = await run(['list'], { cwd, out, env: { ORKESTRAI_NODE_ID: 'n1' } });
    expect(code).toBe(0);
    expect(requests.at(-1).url).toContain('agentNodeId=n1');
    expect(lines.join('\n')).toContain('Portal [conectado a este agente]: Checkout');
  });

  it('consulta e registra memoria com fonte explicita', async () => {
    const listed = capture();
    expect(await run(['memory', 'list', 'architecture', '--json'], { cwd, out: listed.out, env: {} })).toBe(0);
    expect(JSON.parse(listed.lines.join('\n'))[0].id).toBe('m1');

    const added = capture();
    expect(await run(['memory', 'add', 'Architecture', '--content', 'Use repositories', '--kind', 'decision', '--source-label', 'User direction'], { cwd, out: added.out, env: { ORKESTRAI_NODE_ID: '00000000-0000-7000-8000-000000000001' } })).toBe(0);
    const request = requests.findLast((item) => item.url === '/api/agent-room/bridge/memory' && item.method === 'POST');
    expect(request.body).toMatchObject({ title: 'Architecture', kind: 'decision', createdByNodeId: '00000000-0000-7000-8000-000000000001', sources: [{ type: 'user', label: 'User direction' }] });
  });

  it('ask envia mensagem e imprime a resposta', async () => {
    const { lines, out } = capture();
    const code = await run(['ask', 'Claude', 'como vai?'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('resposta do claude');
    expect(requests.at(-1).body).toMatchObject({ to: 'Claude', message: 'como vai?' });
  });

  it('ask preserva mensagens sem aspas e falha quando a resposta nao e confirmada', async () => {
    const { lines, out } = capture();
    const ok = await run(['ask', 'Claude', 'revise', 'este', 'diff'], { cwd, out, env: {} });
    expect(ok).toBe(0);
    expect(requests.at(-1).body.message).toBe('revise este diff');
    expect(lines.join('\n')).toContain('Resposta confirmada de Claude');

    const timedOut = await run(['ask', 'SemResposta', 'ping'], { cwd, out, env: {} });
    expect(timedOut).toBe(2);
    expect(lines.join('\n')).toContain('Resposta nao confirmada');
  });

  it('distinguishes delivered messages awaiting a reply without advising duplicate submission', async () => {
    const { lines, out } = capture();
    expect(await run(['ask', 'Trabalhando', 'review'], { cwd, out, env: {} })).toBe(2);
    expect(lines.join('\n')).toContain('entregue a Trabalhando');
    expect(lines.join('\n')).toContain('Nao reenvie a mensagem');
    expect(lines.join('\n')).not.toContain('Resposta confirmada');
  });

  it('usage mostra status e recomendacao de roteamento', async () => {
    const { lines, out } = capture();
    const code = await run(['usage'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('claude');
    expect(lines.join('\n')).toContain('codex');
    expect(lines.join('\n')).toContain('codex');
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/usage');
  });

  it('consulta e percorre o mesmo grafo de codigo exposto no canvas', async () => {
    const { lines, out } = capture();
    const symbolId = '00000000-0000-7000-8000-000000000010';
    const projectId = '00000000-0000-7000-8000-000000000020';

    expect(await run(['graph', 'status'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Web: ready');
    expect(await run(['graph', 'index', '--project', projectId, '--force'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/code-graph', body: { projectIds: [projectId], force: true } });
    expect(await run(['graph', 'search', 'OrderService', '--kinds', 'class'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('src/order::OrderService');
    expect(await run(['graph', 'symbol', symbolId], { cwd, out, env: {} })).toBe(0);
    expect(await run(['graph', 'neighbors', symbolId, '--direction', 'incoming', '--depth', '3'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1).url).toContain('/graph?direction=incoming&depth=3');
    expect(await run(['graph', 'changes', '--depth', '2'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1).url).toContain('/code-graph/changes?depth=2');
    expect(await run(['graph', 'contracts', '--limit', '300', '--graph'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1).url).toContain('/code-graph/contracts?limit=300&includeGraph=true');
    expect(lines.join('\n')).toContain('Contracts: 1 endpoints');
    expect(await run(['graph', 'quality', '--limit', '300', '--graph'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1).url).toContain('/code-graph/quality?limit=300&includeGraph=true');
    expect(lines.join('\n')).toContain('Quality: 3 findings');
    expect(await run(['graph', 'semantic', 'status'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Semantic index: ready');
    expect(await run(['graph', 'semantic', 'search', 'compute', 'checkout', 'total'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('calculateTotal');
    expect(await run(['graph', 'evidence', 'import', projectId, 'coverage/lcov.info', '--kind', 'coverage'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/code-graph/evidence', body: { projectId, path: 'coverage/lcov.info', kind: 'coverage' } });
    expect(await run(['graph', 'context', symbolId, '--purpose', 'review', '--tokens', '2000'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Orkestrai code context');
    expect(requests.at(-1).body).toMatchObject({ selection: { symbolIds: [symbolId] }, purpose: 'review', maxTokens: 2000 });
    expect(await run(['graph', 'operations'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Operations: 1 agents');
    expect(await run(['graph', 'explain', '00000000-0000-7000-8000-000000000030'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('checkoutTotal calls add');
    expect(await run(['graph', 'locate', 'src/order.ts', '12'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1).url).toContain('path=src%2Forder.ts&line=12');
    expect(await run(['graph', 'revisions', projectId, '--limit', '10'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Web #2 [current]');
    expect(await run(['graph', 'compare', projectId, '00000000-0000-7000-8000-000000000040', '00000000-0000-7000-8000-000000000041'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Revision comparison: symbols +1 · -0 · ~1; relationships +1 · -0 · ~0');
    const state = JSON.stringify({ projectId: null, viewMode: 'overview', query: '', searchMode: 'lexical', selectedSymbolIds: [symbolId], direction: 'both', depth: 2, camera: null, openPath: 'src/order.ts' });
    expect(await run(['graph', 'investigation', 'save', 'Checkout trace', '--state', state], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/code-graph/investigations' });
    expect(await run(['graph', 'investigation', 'list'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('Checkout trace');
    expect(await run(['graph', 'investigation', 'delete', '00000000-0000-7000-8000-000000000050'], { cwd, out, env: {} })).toBe(0);
    expect(await run(['graph', 'handoff', 'task', 'workspace', 'Investigate', 'impact'], { cwd, out, env: {} })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/code-graph/handoffs' });
  });

  it('huddle lista sessoes e registra a fala do agente identificado', async () => {
    const listed = capture();
    expect(await run(['huddle', 'list'], { cwd, out: listed.out, env: {} })).toBe(0);
    expect(listed.lines.join('\n')).toContain('Release room');

    const spoken = capture();
    expect(
      await run(['huddle', 'say', 'h1', 'Release', 'approved'], {
        cwd,
        out: spoken.out,
        env: { ORKESTRAI_NODE_ID: 'n1' },
      }),
    ).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/agent-room/bridge/huddles/h1/turns',
      body: { from: 'n1', text: 'Release approved' },
    });
  });

  it('device encaminha comandos estruturados para a sessao do workspace', async () => {
    const { out } = capture();
    const code = await run(['device', 'attach', 'simulator-1', '--platform', 'ios'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/agent-room/bridge/devices',
      body: { command: 'start', platform: 'ios', deviceId: 'simulator-1' },
    });

    await run(['device', 'swipe', '0.1', '0.2', '0.8', '0.7', '--duration', '450'], { cwd, out, env: {} });
    expect(requests.at(-1).body).toEqual({
      command: 'swipe',
      fromX: 0.1,
      fromY: 0.2,
      toX: 0.8,
      toY: 0.7,
      durationMs: 450,
    });
  });

  it('portal preserva o detalhe retornado pela ponte em erros HTTP 400', async () => {
    await expect(run(['portal', 'broken', 'dom'], { cwd, out: () => {}, env: {} })).rejects.toThrow(
      'Portal indisponível: servidor ainda não respondeu.'
    );
  });

  it('portal create exige intencao explicita para encaminhar forceNew', async () => {
    const { lines, out } = capture();
    expect(await run(['portal', 'create', 'localhost:4173', '--title', 'QA', '--force-new'], {
      cwd,
      out,
      env: { ORKESTRAI_NODE_ID: 'n1' },
    })).toBe(0);
    expect(requests.at(-1).body).toMatchObject({ from: 'n1', title: 'QA', forceNew: true });
    expect(lines.join('\n')).toContain('Portal criado: "QA"');
  });

  it('note read imprime o conteudo da nota', async () => {
    const { lines, out } = capture();
    const code = await run(['note', 'read', 'n9'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('conteudo da nota');
  });

  it('note write envia o conteudo via PUT', async () => {
    const { out } = capture();
    const code = await run(['note', 'write', 'n9', 'novo', 'texto'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(requests.at(-1).method).toBe('PUT');
    expect(requests.at(-1).body.content).toBe('novo texto');
  });

  it('note create repassa content e connect (parseFlags generico)', async () => {
    const { out } = capture();
    await run(['note', 'create', 'Minha nota', '--content', 'corpo da nota', '--connect', 'Claude'], { env: {}, cwd, out });
    const request = requests.find((entry) => entry.url === '/api/agent-room/bridge/notes' && entry.method === 'POST');
    expect(request.body.title).toBe('Minha nota');
    expect(request.body.content).toBe('corpo da nota');
    expect(request.body.connect).toBe('Claude');
  });

  it('note create identifica o autor e nao compartilha com o time por padrao', async () => {
    const { out } = capture();
    await run(['note', 'create', 'Spec X'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/notes' && entry.method === 'POST').at(-1);
    expect(request.body.from).toBe('n1');
    expect(request.body.connect).toBeUndefined();
  });

  it('design apply envia operacoes e revisao sem editar o arquivo diretamente', async () => {
    const { out } = capture();
    await run([
      'design',
      'apply',
      'design-1',
      JSON.stringify({ kind: 'update', elementId: 'element-1', changes: { x: 80 } }),
      '--revision',
      '4',
      '--summary',
      'Move heading',
      '--task',
      '00000000-0000-7000-8000-000000000003',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/designs/design-1').at(-1);
    expect(request.method).toBe('PATCH');
    expect(request.body).toMatchObject({
      baseRevision: 4,
      summary: 'Move heading',
      from: 'designer-1',
      taskId: '00000000-0000-7000-8000-000000000003',
      operations: [{ kind: 'update', elementId: 'element-1', changes: { x: 80 } }],
    });
  });

  it('design page envia operacao tipada pela mesma bridge', async () => {
    const { out } = capture();
    await run([
      'design', 'page', 'design-1', 'create', '--revision', '4', '--name', 'Exploration',
      '--width', '1920', '--height', '1080', '--background', '#ffffff', '--order', '2',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/designs/design-1').at(-1);
    expect(request.method).toBe('PATCH');
    expect(request.body).toMatchObject({
      baseRevision: 4,
      from: 'designer-1',
      operations: [{
        kind: 'create-page',
        page: { name: 'Exploration', width: 1920, height: 1080, background: '#ffffff', order: 2 },
      }],
    });
    expect(request.body.operations[0].page.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('design prototype cria fluxos e interacoes pelo command bus tipado', async () => {
    const { out } = capture();
    const frameId = '00000000-0000-7000-8000-000000000021';
    const sourceElementId = '00000000-0000-7000-8000-000000000022';
    await run([
      'design', 'prototype-flow', 'design-1', 'create', JSON.stringify({ name: 'Checkout', startFrameId: frameId }), '--revision', '4',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body).toMatchObject({
      baseRevision: 4,
      operations: [{ kind: 'add-prototype-flow', flow: { name: 'Checkout', startFrameId: frameId } }],
    });

    await run([
      'design', 'prototype-interaction', 'design-1', 'create',
      JSON.stringify({ sourceElementId, action: { type: 'navigate', targetFrameId: frameId } }), '--revision', '5',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body).toMatchObject({
      baseRevision: 5,
      operations: [{ kind: 'add-prototype-interaction', interaction: {
        sourceElementId,
        action: { type: 'navigate', targetFrameId: frameId },
        trigger: { type: 'click', delayMs: 0 },
      } }],
    });
  });

  it('design arrange e vector usam operacoes tipadas revisionadas', async () => {
    const { out } = capture();
    await run([
      'design', 'arrange', 'design-1', 'tidy',
      '00000000-0000-7000-8000-000000000002,00000000-0000-7000-8000-000000000003',
      '--page', '00000000-0000-7000-8000-000000000001', '--revision', '5', '--spacing', '24',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body).toMatchObject({
      baseRevision: 5,
      operations: [{ kind: 'arrange-elements', mode: 'tidy', spacing: 24 }],
    });

    await run([
      'design', 'vector', 'design-1', '00000000-0000-7000-8000-000000000002',
      JSON.stringify({ pathPoints: [{ x: 0, y: 0 }, { x: 100, y: 80 }], pathClosed: false }),
      '--revision', '6',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body).toMatchObject({ baseRevision: 6 });
    expect(requests.at(-1)?.body.operations[0]).toMatchObject({
      kind: 'update',
      elementId: '00000000-0000-7000-8000-000000000002',
      changes: { pathClosed: false },
    });
  });

  it('design layout e typography limitam propriedades e usam o command bus', async () => {
    const { out } = capture();
    await run([
      'design', 'layout', 'design-1', '00000000-0000-7000-8000-000000000002',
      JSON.stringify({ layoutMode: 'horizontal', layoutGap: 24, widthSizing: 'hug' }), '--revision', '7',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body).toMatchObject({
      baseRevision: 7,
      operations: [{ kind: 'update', changes: { layoutMode: 'horizontal', layoutGap: 24, widthSizing: 'hug' } }],
    });

    await run([
      'design', 'layout-apply', 'design-1', '00000000-0000-7000-8000-000000000002', '--revision', '8',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body.operations).toEqual([{ kind: 'apply-auto-layout', frameId: '00000000-0000-7000-8000-000000000002' }]);

    await run([
      'design', 'typography', 'design-1', '00000000-0000-7000-8000-000000000003',
      JSON.stringify({ fontFamily: 'Inter Variable', fontSize: 32, textAutoResize: 'height' }), '--revision', '9',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    expect(requests.at(-1)?.body.operations[0].changes).toMatchObject({ fontSize: 32, textAutoResize: 'height' });

    await expect(run([
      'design', 'layout', 'design-1', '00000000-0000-7000-8000-000000000002',
      JSON.stringify({ text: 'not layout' }), '--revision', '10',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out })).rejects.toThrow('Propriedades invalidas');
  });

  it('design import-code le arquivos e registra a importacao pela bridge', async () => {
    writeFileSync(join(cwd, 'card.html'), '<article class="p-4">Card</article>');
    writeFileSync(join(cwd, 'card.css'), 'article { color: red; }');
    const { out } = capture();
    await run([
      'design', 'import-code', 'design-1', 'card.html', '--format', 'html', '--name', 'Card',
      '--revision', '4', '--css', 'card.css', '--task', '00000000-0000-7000-8000-000000000003',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/designs/design-1/delivery/import').at(-1);
    expect(request.body).toMatchObject({
      baseRevision: 4,
      format: 'html',
      name: 'Card',
      markup: '<article class="p-4">Card</article>',
      css: 'article { color: red; }',
      from: 'designer-1',
    });
  });

  it('design generate sempre faz preview e so escreve com hash e revisao', async () => {
    const { out } = capture();
    const elementIds = JSON.stringify(['00000000-0000-7000-8000-000000000001']);
    await run([
      'design', 'generate', 'design-1', elementIds, '--framework', 'svelar', '--output', 'src/lib/Card.svelte',
      '--name', 'Card', '--write', '--revision', '4',
    ], { env: { ORKESTRAI_NODE_ID: 'designer-1' }, cwd, out });
    const calls = requests.filter((entry) => entry.url?.includes('/api/agent-room/bridge/designs/design-1/delivery/'));
    expect(calls.at(-2)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/designs/design-1/delivery/preview' });
    expect(calls.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/agent-room/bridge/designs/design-1/delivery/apply',
      body: { baseRevision: 4, expectedExistingHash: null, from: 'designer-1' },
    });
  });

  it('task assign usa o flag --assign', async () => {
    const { out } = capture();
    await run(['task', 'add', 'Revisar PR', '--assign', 'Claude'], { env: {}, cwd, out });
    const request = requests.find((entry) => entry.url === '/api/agent-room/bridge/tasks' && entry.method === 'POST');
    expect(request.body.assignee).toBe('Claude');
  });

  it('task done envia a identidade e mostra o handoff ao lider', async () => {
    const { lines, out } = capture();
    await run(['task', 'done', 't1'], { env: { ORKESTRAI_NODE_ID: 'codex-node' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/tasks/t1' && entry.method === 'PATCH').at(-1);
    expect(request.body).toEqual({ status: 'done', from: 'codex-node' });
    expect(lines.join('\n')).toContain('Tarefa marcada como concluida');
  });

  it('forwards leader review intent through the normal assignment path', async () => {
    const { out } = capture();
    await run(['task', 'assign', 't1', 'Leader', '--leader-work', 'review'], { env: {}, cwd, out });
    const request = requests.filter(entry => entry.url === '/api/agent-room/bridge/tasks/t1' && entry.method === 'PATCH').at(-1);
    expect(request.body).toEqual({ assignee: 'Leader', leaderWork: 'review' });
  });

  it('notify classifica atencao e conclusao de projeto sem ambiguidade', async () => {
    const { out } = capture();
    await run(['notify', 'Preciso de aprovacao', '--kind', 'attention', '--title', 'Checkout'], { env: {}, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/notify').at(-1);
    expect(request.body).toEqual({ message: 'Preciso de aprovacao', kind: 'attention', title: 'Checkout' });
  });

  it('task columns lista etapas e task add/move usam a etapa escolhida', async () => {
    const { lines, out } = capture();
    await run(['task', 'columns'], { env: {}, cwd, out });
    expect(lines.join('\n')).toContain('Revisão [review]');

    await run(['task', 'add', 'Revisar campanha', '--column', 'Revisão'], { env: {}, cwd, out });
    let request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/tasks' && entry.method === 'POST').at(-1);
    expect(request.body.status).toBe('Revisão');

    await run(['task', 'move', 't1', 'Revisão'], { env: {}, cwd, out });
    request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/tasks/t1' && entry.method === 'PATCH').at(-1);
    expect(request.body).toEqual({ status: 'Revisão' });
  });

  it('sem token retorna erro claro', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'orkestrai-cli-empty-'));
    await expect(run(['list'], {
      cwd: emptyDir,
      out: () => {},
      env: { ORKESTRAI_TOKEN: '', ORKESTRAI_RUNTIME_FILE: '' },
    })).rejects.toThrow('Token');
  });

  it('MCP completa o handshake mesmo fora de um workspace Orkestrai', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'orkestrai-mcp-empty-'));
    const input = new PassThrough();
    const chunks: string[] = [];
    const done = run(['mcp'], {
      cwd: emptyDir,
      env: { ORKESTRAI_RUNTIME_FILE: '' },
      input,
      write: (chunk: string) => chunks.push(chunk),
    });
    input.end(`${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {} },
    })}\n`);
    await done;

    const response = chunks.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line))[0];
    expect(response.result.serverInfo.name).toBe('orkestrai');
  });

  it('env ORKESTRAI_TOKEN tem precedencia sobre arquivo', async () => {
    const { lines, out } = capture();
    await run(['list'], { cwd, out, env: { ORKESTRAI_TOKEN: 'env-tok', ORKESTRAI_API_URL: apiUrl } });
    expect(requests.at(-1).auth).toBe('Bearer env-tok');
    expect(lines.length).toBeGreaterThan(0);
  });

  it('keeps the workspace bridge config when an agent changes into a scratch directory', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'orkestrai-agent-scratch-'));
    const configPath = join(cwd, '.orkestrai', 'workspace.json');
    const { lines, out } = capture();

    const code = await run(['list'], {
      cwd: scratch,
      out,
      env: { ORKESTRAI_WORKSPACE_CONFIG: configPath },
    });

    expect(code).toBe(0);
    expect(requests.at(-1).auth).toBe('Bearer tok123');
    expect(lines.join('\n')).toContain('Claude');
  });

  it('does not silently replace an invalid configured workspace file', async () => {
    const scratch = mkdtempSync(join(tmpdir(), 'orkestrai-agent-scratch-invalid-'));
    const invalidConfig = join(scratch, 'workspace.json');
    writeFileSync(invalidConfig, '{broken');

    await expect(run(['list'], {
      cwd,
      out: () => undefined,
      env: { ORKESTRAI_WORKSPACE_CONFIG: invalidConfig },
    })).rejects.toThrow('Config da ponte invalido');
  });

  it('recruit usa ORKESTRAI_NODE_ID como --from padrao', async () => {
    const { out } = capture();
    await run(['recruit', 'Dev Frontend', '--provider', 'claude', '--model', 'opus', '--effort', 'high', '--floor', 'floor-1'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out });
    const request = requests.find((entry) => entry.url === '/api/agent-room/bridge/recruit');
    expect(request.body.from).toBe('n1');
    expect(request.body.floorId).toBe('floor-1');
    expect(request.body.model).toBe('opus');
    expect(request.body.effort).toBe('high');
  });

  it('switches a named account with task identity and supports an explicit default profile', async () => {
    await run(['agent-profile', 'Worker', '--profile', 'Work', '--task', 'task-1'], { env: { ORKESTRAI_NODE_ID: 'n1', ORKESTRAI_AGENT_TOKEN: 'terminal-test' }, cwd, out: () => undefined });
    expect(requests.at(-1)).toMatchObject({ url: '/api/agent-room/bridge/agent-profile', agentToken: 'terminal-test', body: { from: 'n1', agent: 'Worker', profile: 'Work', taskId: 'task-1' } });
    await run(['agent-profile', '--default-profile', '--task', 'task-1'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out: () => undefined });
    expect(requests.at(-1).body).toEqual({ from: 'n1', profile: null, taskId: 'task-1' });
    const before = requests.length;
    await expect(run(['agent-profile', '--profile', 'Work', '--default-profile', '--task', 'task-1'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out: () => undefined })).rejects.toThrow('Usage:');
    expect(requests).toHaveLength(before);
  });

  it('recruit rejeita --profile sem --provider antes de chamar a bridge', async () => {
    const before = requests.length;
    await expect(run(['recruit', 'QA', '--profile', 'Work'], {
      env: { ORKESTRAI_NODE_ID: 'n1' },
      cwd,
      out: () => undefined,
    })).rejects.toThrow('--profile exige --provider');
    expect(requests).toHaveLength(before);
  });

  it('leaves an omitted profile for server-side leader inheritance and supports an explicit default account', async () => {
    await run(['recruit', 'Inherited', '--provider', 'claude'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out: () => undefined });
    const inherited = requests.at(-1).body;
    expect(inherited).not.toHaveProperty('profile');
    expect(inherited).not.toHaveProperty('defaultProfile');
    await run(['recruit', '--default-profile', 'Default', '--provider', 'claude'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out: () => undefined });
    expect(requests.at(-1).body).toMatchObject({ title: 'Default', provider: 'claude', defaultProfile: true });
    const before = requests.length;
    await expect(run(['recruit', 'Conflict', '--provider', 'claude', '--profile', 'Work', '--default-profile'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out: () => undefined })).rejects.toThrow('nao ambos');
    expect(requests).toHaveLength(before);
  });

  it('flag --from explicito tem precedencia sobre o env', async () => {
    const { out } = capture();
    await run(['recruit', 'QA', '--from', 'Outro'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out });
    const request = requests.filter((entry) => entry.url === '/api/agent-room/bridge/recruit').at(-1);
    expect(request.body.from).toBe('Outro');
  });

  it('list usa ORKESTRAI_NODE_ID como --agent padrao', async () => {
    const { out } = capture();
    await run(['list'], { env: { ORKESTRAI_NODE_ID: 'n1' }, cwd, out });
    expect(requests.at(-1).url).toContain('agentNodeId=n1');
  });

  it('runtime.json tem precedencia sobre o apiUrl do workspace.json', async () => {
    // workspace.json com porta obsoleta; runtime.json aponta o servidor atual.
    const staleDir = mkdtempSync(join(tmpdir(), 'orkestrai-cli-stale-'));
    mkdirSync(join(staleDir, '.orkestrai'));
    writeFileSync(join(staleDir, '.orkestrai', 'workspace.json'), JSON.stringify({ token: 'tok123', apiUrl: 'http://127.0.0.1:1' }));
    const runtimeFile = join(staleDir, 'runtime.json');
    writeFileSync(runtimeFile, JSON.stringify({ apiUrl }));

    const { lines, out } = capture();
    const code = await run(['list'], { cwd: staleDir, out, env: { ORKESTRAI_RUNTIME_FILE: runtimeFile } });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('Claude');
  });

  it('fs read busca o arquivo via bridge (path encodado)', async () => {
    const { out } = capture();
    const code = await run(['fs', 'read', 'src/app.ts'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/fs/read?path=src%2Fapp.ts');
  });

  it('fs search passa o termo e o flag --content', async () => {
    const { out } = capture();
    await run(['fs', 'search', 'hello world', '--content'], { cwd, out, env: {} });
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/fs/search?q=hello%20world&content=1');
  });

  it('say posta o texto na bridge', async () => {
    const { out } = capture();
    await run(['say', 'terminei a tarefa'], { cwd, out, env: {} });
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/say');
    expect(requests.at(-1).body).toMatchObject({ text: 'terminei a tarefa' });
  });

  it('run re-despacha a tarefa para o responsavel', async () => {
    const { out } = capture();
    const code = await run(['run', 't1'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/tasks/t1/dispatch');
    expect(requests.at(-1).method).toBe('POST');
  });

  it('notes lista vazia cai na mensagem amigavel', async () => {
    const { lines, out } = capture();
    const code = await run(['notes'], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.join('\n')).toContain('(sem notas)');
  });

  it('api lista e executa requests salvos com variaveis', async () => {
    const { lines, out } = capture();
    expect(await run(['api', 'list'], { cwd, out, env: { ORKESTRAI_NODE_ID: 'n1' } })).toBe(0);
    expect(lines.join('\n')).toContain('GET Health');
    expect(requests.at(-1).url).toContain('agentNodeId=n1');

    expect(await run(['api', 'run', 'api1', 'r1', '--variables', '{"baseUrl":"https://example.test"}'], { cwd, out, env: { ORKESTRAI_NODE_ID: 'n1' } })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/agent-room/bridge/api-clients/api1/execute',
      body: { requestId: 'r1', variables: { baseUrl: 'https://example.test' }, from: 'n1' },
    });
  });

  it('api importa, sincroniza, cria, le, substitui e exporta colecoes completas pela mesma bridge do MCP', async () => {
    const collectionPath = join(cwd, 'agent-api.json');
    writeFileSync(collectionPath, JSON.stringify({ requests: [], folders: [], runners: [], scriptDialect: 'bruno' }));
    const { lines, out } = capture();
    const env = { ORKESTRAI_NODE_ID: 'n1' };

    expect(await run(['api', 'reference'], { cwd, out, env: {} })).toBe(0);
    expect(lines.join('\n')).toContain('api_client_replace');
    expect(await run(['api', 'read', 'api1'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).url).toContain('/api-clients/api1?agentNodeId=n1');
    expect(await run(['api', 'import', 'tests/api', '--kind', 'bruno'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/api-clients/import', body: { path: 'tests/api', kind: 'bruno', syncMode: 'watch', from: 'n1' } });
    expect(await run(['api', 'create', 'Agent API', '--file', 'agent-api.json'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', body: { title: 'Agent API', from: 'n1' } });
    expect(await run(['api', 'replace', 'api1', '--file', 'agent-api.json', '--fingerprint', 'a'.repeat(64)], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'PUT', body: { baseFingerprint: 'a'.repeat(64), syncToSource: true, from: 'n1' } });
    expect(await run(['api', 'sync-status', 'api1'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/api-clients/api1/sync', body: { action: 'status', from: 'n1' } });
    expect(await run(['api', 'pull', 'api1'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).body).toMatchObject({ action: 'pull', from: 'n1' });
    expect(await run(['api', 'push', 'api1', '--force'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).body).toMatchObject({ action: 'push', resolution: 'orkestrai', from: 'n1' });
    expect(await run(['api', 'export', 'api1', 'postman', '--path', 'exports'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/api-clients/api1/export', body: { kind: 'postman', path: 'exports', from: 'n1' } });
    expect(await run(['api', 'run-runner', 'api1', 'smoke', '--max-executions', '20'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/api-clients/api1/runners/smoke/execute', body: { variables: {}, maxExecutions: 20, from: 'n1' } });
  });

  it('controla integralmente fluxos nativos de imagem pela ponte', async () => {
    const { lines, out } = capture();
    const env = { ORKESTRAI_NODE_ID: 'n1' };
    const targetNodeId = '00000000-0000-7000-8000-000000000021';

    expect(await run(['image', 'list'], { cwd, out, env })).toBe(0);
    expect(lines.join('\n')).toContain('Character poses');
    expect(await run(['image', 'read', 'img1'], { cwd, out, env })).toBe(0);
    expect(lines.join('\n')).toContain('Create a pose');
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/image-workflows/img1');
    expect(await run(['image', 'read', 'img1', '--include-history'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/image-workflows/img1?includeHistory=true');
    expect(await run(['image', 'list', '--include-history'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/image-workflows?includeHistory=true');
    expect(await run(['image', 'list', '--include-history', 'false'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1).url).toBe('/api/agent-room/bridge/image-workflows');
    expect(await run(['image', 'create', '--title', 'Instagram carousel', '--count', '10', '--preset', 'instagram-portrait'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows',
      body: { title: 'Instagram carousel', count: '10', outputPreset: 'instagram-portrait', from: 'n1' },
    });
    expect(await run(['image', 'update', 'img1', '--title', 'Carousel directions', '--count', '10', '--width', '1200', '--height', '1500', '--opaque'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'PATCH', url: '/api/agent-room/bridge/image-workflows/img1',
      body: { title: 'Carousel directions', count: '10', outputPreset: 'custom', targetWidth: '1200', targetHeight: '1500', transparentBackground: false, from: 'n1' },
    });
    expect(await run(['image', 'connect', 'img1', targetNodeId, '--order', '0'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/connections',
      body: { targetNodeId, order: '0', from: 'n1' },
    });
    expect(await run(['image', 'disconnect', 'img1', targetNodeId], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'DELETE', url: '/api/agent-room/bridge/image-workflows/img1/connections', body: { targetNodeId, from: 'n1' },
    });
    expect(await run(['image', 'reference', 'img1', 'references/character.png', '--title', 'Character'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/references',
      body: { path: 'references/character.png', title: 'Character', from: 'n1' },
    });
    expect(await run(['image', 'run', 'img1', '--prompt', 'Create a complete carousel', '--transparent', '--count', '10', '--preset', 'tiktok'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST',
      url: '/api/agent-room/bridge/image-workflows/img1',
      body: { prompt: 'Create a complete carousel', transparentBackground: true, count: '10', outputPreset: 'tiktok', from: 'n1' },
    });
    const runId = '00000000-0000-7000-8000-000000000001';
    expect(await run(['image', 'validate', 'img1', runId, 'generated/images/pose-1.png'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/validate',
      body: { runId, outputPath: 'generated/images/pose-1.png', from: 'n1' },
    });
    expect(await run(['image', 'complete', 'img1', runId, 'generated/images/pose-1.png', 'generated/images/pose-2.png'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/complete',
      body: { runId, outputPaths: ['generated/images/pose-1.png', 'generated/images/pose-2.png'], from: 'n1' },
    });
    expect(await run(['image', 'fail', 'img1', runId, '--error', 'image_gen_output_missing'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({
      method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/fail',
      body: { runId, errorCode: 'image_gen_output_missing', from: 'n1' },
    });
    expect(await run(['image', 'cancel', 'img1'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: '/api/agent-room/bridge/image-workflows/img1', body: { from: 'n1' } });
    expect(await run(['image', 'delete', 'img1'], { cwd, out, env })).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', url: '/api/agent-room/bridge/image-workflows/img1/remove', body: { from: 'n1' } });
  });

  it('port devolve uma porta livre (sem precisar de workspace.json)', async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'orkestrai-cli-port-'));
    const { lines, out } = capture();
    const code = await run(['port'], { cwd: emptyDir, out, env: {} });
    expect(code).toBe(0);
    const port = Number(lines.at(-1));
    expect(Number.isInteger(port)).toBe(true);
    expect(port).toBeGreaterThan(1023);
    expect(port).toBeLessThanOrEqual(65535);
    expect(await isPortFree(port)).toBe(true);
  });

  it('port --check distingue porta ocupada de livre', async () => {
    const blocker = createNetServer();
    await new Promise<void>((resolvePromise) => blocker.listen(0, '127.0.0.1', resolvePromise));
    const busy = (blocker.address() as { port: number }).port;
    try {
      const { lines, out } = capture();
      const code = await run(['port', '--check', String(busy)], { cwd, out, env: {} });
      expect(code).toBe(1);
      expect(lines.at(-1)).toBe(`${busy} ocupada`);
    } finally {
      await new Promise((resolvePromise) => blocker.close(resolvePromise));
    }
    const { lines, out } = capture();
    const code = await run(['port', '--check', String(busy)], { cwd, out, env: {} });
    expect(code).toBe(0);
    expect(lines.at(-1)).toBe(`${busy} livre`);
  });
});
