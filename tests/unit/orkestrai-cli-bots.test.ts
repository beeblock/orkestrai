import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../packages/orkestrai-cli/src/cli.js';
import { executeMcpTool, MCP_TOOLS } from '../../packages/orkestrai-cli/src/mcp.js';

const SHEET = { format: 'orkestrai-bot', schemaVersion: 1, title: 'Helper', instructions: 'Owner rules', workflows: [{ trigger: '/go', acknowledgment: 'Ok', steps: [{ agent: 'Worker', instructions: 'Do it.' }] }] };

describe('personal bot CLI/MCP parity', () => {
  let server: Server, cwd: string;
  const requests: any[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => { let raw = ''; req.on('data', chunk => { raw += chunk; }); req.on('end', () => {
      requests.push({ method: req.method, path: req.url, body: raw ? JSON.parse(raw) : null, identity: req.headers['x-orkestrai-agent-token'] });
      const exported = requests.at(-1).body?.input?.command === 'export';
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: exported ? { fileName: 'helper.orkestrai-bot.json', document: SHEET } : { ok: true } }));
    }); });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    cwd = mkdtempSync(join(tmpdir(), 'orkestrai-bot-cli-')); mkdirSync(join(cwd, '.orkestrai'));
    writeFileSync(join(cwd, '.orkestrai/workspace.json'), JSON.stringify({ token: 'workspace-test', apiUrl: `http://127.0.0.1:${(server.address() as any).port}` }));
  });
  afterAll(() => { server.close(); rmSync(cwd, { recursive: true, force: true }); });
  const options = () => ({ cwd, out: () => {}, err: () => {}, env: { ORKESTRAI_AGENT_TOKEN: 'private-test-identity' } });
  it('lists bots through both clients without moving to the legacy team API', async () => {
    expect(await run(['bot', 'list'], options())).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'GET', path: '/api/agent-room/bridge/bots', identity: 'private-test-identity' });
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: null }, 'bot_list');
    expect(bridge).toHaveBeenCalledWith('GET', '/api/agent-room/bridge/bots');
    expect(MCP_TOOLS.some(tool => tool.name === 'bot_command')).toBe(true);
  });
  it('uses the same strict command input and active task on CLI/MCP', async () => {
    const settings = { title: 'Helper', instructions: 'Owner rules', provider: 'codex', transport: 'structured' };
    expect(await run(['bot', 'create', '--task', 'task-id', '--input', JSON.stringify({ settings })], options())).toBe(0);
    const body = requests.at(-1).body;
    expect(body).toEqual({ taskId: 'task-id', input: { command: 'create', settings } });
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: null }, 'bot_command', body);
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', body);
  });
  it('relays Canvas notifications with a stable identity through CLI/MCP and reads their status without a task', async () => {
    const input = { nodeId: 'bot-id', bindingId: 'route-id', messageId: 'stable-message-id', body: 'Validated result. [Report](report.pdf)' };
    expect(await run(['bot', 'notify', '--task', 'task-id', '--input', JSON.stringify(input)], options())).toBe(0);
    const body = requests.at(-1).body;
    expect(body).toEqual({ taskId: 'task-id', input: { command: 'notify', ...input } });
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'sender-id' }, 'bot_command', body);
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', body);
    expect(await run(['bot', 'notify', '--input', JSON.stringify(input)], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'notify', ...input } });
    expect(await run(['bot', 'notification_status', '--input', JSON.stringify({ messageId: input.messageId })], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'notification_status', messageId: input.messageId } });
  });
  it('reads the localized preset catalog through CLI and MCP without a configuration task', async () => {
    expect(await run(['bot', 'preset_list'], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'preset_list' } });
    expect(await run(['bot', 'preset_list', '--input', JSON.stringify({ locale: 'pt-BR' })], options())).toBe(0);
    const body = requests.at(-1).body;
    expect(body).toEqual({ input: { command: 'preset_list', locale: 'pt-BR' } });
    const bridge = vi.fn().mockResolvedValue([]);
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: null }, 'bot_command', body);
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', body);
  });
  it('posts an authenticated group reply without inventing an owner task', async () => {
    const input = { groupId: 'group-id', body: 'Answer' };
    expect(await run(['bot', 'group_post', '--input', JSON.stringify(input)], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'group_post', ...input } });
    expect(await run(['bot', 'group_send', '--input', JSON.stringify(input)], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'group_send', ...input } });
  });
  it('exposes guided setup discovery and prefix rules through the same agent bridge', async () => {
    expect(await run(['bot', 'slack_manifest', '--task', 'task-id', '--input', '{}'], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ taskId: 'task-id', input: { command: 'slack_manifest' } });
    const input = { binding: { nodeId: 'bot-id', integrationId: 'account-id', externalChatId: 'chat-id', allowedSenders: [], replyPrefixes: ['@Helper', '#Helper'] } };
    expect(await run(['bot', 'connect', '--task', 'task-id', '--input', JSON.stringify(input)], options())).toBe(0);
    expect(requests.at(-1).body.input.binding.replyPrefixes).toEqual(['@Helper', '#Helper']);
    const edit = { bindingId: 'binding-id', enabled: true, allowedSenders: ['5511999999999@s.whatsapp.net'], replyPrefixes: ['@Support'] };
    expect(await run(['bot', 'set_binding', '--task', 'task-id', '--input', JSON.stringify(edit)], options())).toBe(0);
    expect(requests.at(-1).body.input).toEqual({ command: 'set_binding', ...edit });
    const bridge = vi.fn().mockResolvedValue([]);
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: null }, 'bot_command', { taskId: 'task-id', input: { command: 'channel_targets', nodeId: 'bot-id', integrationId: 'account-id' } });
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', expect.objectContaining({ input: expect.objectContaining({ command: 'channel_targets' }) }));
  });

  it('manages and searches a bot knowledge base through CLI and MCP with the same bridge commands', async () => {
    const bot = '0190a0a0-0000-7000-8000-0000000000b0', self = { ...options(), env: { ...options().env, ORKESTRAI_NODE_ID: bot } };
    expect(await run(['bot', 'knowledge', 'list'], self)).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'knowledge_list', nodeId: bot } });
    expect(await run(['bot', 'knowledge', 'search', 'warranty', 'water', 'damage', '--bot', 'other-bot', '--limit', '3'], self)).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'knowledge_search', nodeId: 'other-bot', query: 'warranty water damage', limit: 3 } });
    expect(await run(['bot', 'knowledge', 'add', 'docs/faq.pdf', '--task', 'task-id'], self)).toBe(0);
    expect(requests.at(-1).body).toEqual({ taskId: 'task-id', input: { command: 'knowledge_add', nodeId: bot, path: 'docs/faq.pdf' } });
    expect(await run(['bot', 'knowledge', 'remove', 'file-id', '--task', 'task-id'], self)).toBe(0);
    expect(requests.at(-1).body).toEqual({ taskId: 'task-id', input: { command: 'knowledge_remove', nodeId: bot, fileId: 'file-id' } });
    expect(await run(['bot', 'knowledge', 'reprocess', '--task', 'task-id', '--input', JSON.stringify({ nodeId: 'explicit', fileId: 'file-id' })], self)).toBe(0);
    expect(requests.at(-1).body).toEqual({ taskId: 'task-id', input: { command: 'knowledge_reprocess', nodeId: 'explicit', fileId: 'file-id' } });
    const sent = requests.length;
    await expect(run(['bot', 'knowledge', 'add', 'docs/faq.pdf'], self)).rejects.toThrow('--task');
    await expect(run(['bot', 'knowledge', 'delete-everything'], self)).rejects.toThrow('knowledge <list|add|remove|reprocess|search>');
    expect(requests).toHaveLength(sent);

    const tool = MCP_TOOLS.find(item => item.name === 'bot_knowledge_search')!;
    expect(tool.inputSchema).toMatchObject({ required: ['query'], properties: { query: { maxLength: 300 }, limit: { maximum: 8 } } });
    const bridge = vi.fn().mockResolvedValue({ results: [] });
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: bot }, 'bot_knowledge_search', { query: 'battery life' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'knowledge_search', nodeId: bot, query: 'battery life' } });
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'leader' }, 'bot_knowledge_search', { nodeId: bot, query: 'returns', limit: 2 });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'knowledge_search', nodeId: bot, query: 'returns', limit: 2 } });
  });

  it('reads the service desk and usage read-only, without a task, through the same bridge on CLI and MCP', async () => {
    expect(await run(['bot', 'requests', '--bot', 'bot-id', '--filter', 'failed', '--limit', '5'], options())).toBe(0);
    expect(requests.at(-1)).toMatchObject({ method: 'POST', path: '/api/agent-room/bridge/bots', identity: 'private-test-identity' });
    expect(requests.at(-1).body).toEqual({ input: { command: 'service_requests', nodeId: 'bot-id', filter: 'failed', limit: 5 } });
    expect(await run(['bot', 'requests', '--input', JSON.stringify({ nodeId: 'bot-id', cursor: 'next-page' })], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'service_requests', nodeId: 'bot-id', cursor: 'next-page' } });
    expect(await run(['bot', 'requests', '--bot', 'bot-id', '--request', 'request-id', '--filter', 'failed'], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'service_request', nodeId: 'bot-id', requestId: 'request-id' } });
    expect(await run(['bot', 'usage', '--bot', 'bot-id'], options())).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'usage', nodeId: 'bot-id' } });
    await expect(run(['bot', 'requests'], options())).rejects.toThrow('orkestrai bot requests --bot');

    const bridge = vi.fn().mockResolvedValue({});
    const context = { bridge, findFreePort: async () => 0, selfAgent: 'leader' };
    await executeMcpTool(context, 'bot_requests', { nodeId: 'bot-id', filter: 'in_progress', limit: 10, cursor: 'next-page' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'service_requests', nodeId: 'bot-id', filter: 'in_progress', limit: 10, cursor: 'next-page' } });
    await executeMcpTool(context, 'bot_requests', { nodeId: 'bot-id', requestId: 'request-id' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'service_request', nodeId: 'bot-id', requestId: 'request-id' } });
    await executeMcpTool(context, 'bot_usage', { nodeId: 'bot-id' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'usage', nodeId: 'bot-id' } });
    for (const name of ['bot_requests', 'bot_usage']) {
      const tool = MCP_TOOLS.find(item => item.name === name)!;
      expect(tool.inputSchema).toMatchObject({ additionalProperties: false, required: ['nodeId'] });
      expect(tool.description).toMatch(/never message (?:text|content)/);
    }
  });

  it('reconnects an existing WhatsApp account through the authenticated CLI and MCP without replacing its routes', async () => {
    const input = { connectionId: 'connection-id' };
    expect(await run(['bot', 'whatsapp_reconnect', '--task', 'task-id', '--input', JSON.stringify(input)], options())).toBe(0);
    const body = requests.at(-1).body;
    expect(body).toEqual({ taskId: 'task-id', input: { command: 'whatsapp_reconnect', ...input } });
    expect(requests.at(-1).identity).toBe('private-test-identity');
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: null }, 'bot_command', body);
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', body);
  });

  it('configures business hours and the human takeover switch with the same task-bound input on CLI and MCP', async () => {
    const settings = { enabled: true, timezone: 'America/Sao_Paulo', days: [{ day: 1, intervals: [{ open: '09:00', close: '18:00' }] }], outsideHours: 'notice', closedMessage: 'Closed now.' };
    expect(await run(['bot', 'business_hours_update', '--task', 'task-id', '--input', JSON.stringify({ nodeId: 'bot-id', revision: 2, settings })], options())).toBe(0);
    const hours = requests.at(-1).body;
    expect(hours).toEqual({ taskId: 'task-id', input: { command: 'business_hours_update', nodeId: 'bot-id', revision: 2, settings } });
    expect(await run(['bot', 'conversation_takeover', '--task', 'task-id', '--input', JSON.stringify({ bindingId: 'binding-id', enabled: true })], options())).toBe(0);
    const takeover = requests.at(-1).body;
    expect(takeover).toEqual({ taskId: 'task-id', input: { command: 'conversation_takeover', bindingId: 'binding-id', enabled: true } });
    // Configuration needs an assigned task, exactly like the other bot settings.
    await expect(run(['bot', 'conversation_takeover', '--input', JSON.stringify({ bindingId: 'binding-id', enabled: false })], options())).rejects.toThrow('conversation_takeover');
    const bridge = vi.fn().mockResolvedValue({});
    for (const body of [hours, takeover]) {
      await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'agent-id' }, 'bot_command', body);
      expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', body);
    }
    const description = MCP_TOOLS.find(tool => tool.name === 'bot_command')!.description;
    expect(description).toContain('business_hours_update'); expect(description).toContain('conversation_takeover');
    expect(description).toContain('Agents can never send messages as the owner');
  });

  it('forwards an owner-approved sequence and stop identity unchanged through CLI and MCP', async () => {
    const settings = { title: 'Helper', instructions: 'Owner rules', provider: 'codex', workflow: { trigger: '/bug', acknowledgment: 'Received', steps: [{ nodeId: 'agent-id', instructions: 'Validate' }] } };
    expect(await run(['bot', 'update', '--task', 'task-id', '--input', JSON.stringify({ nodeId: 'bot-id', settings })], options())).toBe(0);
    expect(requests.at(-1).body.input.settings.workflow).toEqual(settings.workflow);
    const body = { taskId: 'task-id', input: { command: 'workflow_cancel', nodeId: 'bot-id', sourceId: 'source-id' } };
    expect(await run(['bot', 'workflow_cancel', '--task', 'task-id', '--input', JSON.stringify({ nodeId: 'bot-id', sourceId: 'source-id' })], options())).toBe(0);
    expect(requests.at(-1).body).toEqual(body);
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'bot-id' }, 'bot_command', body);
    expect(bridge).toHaveBeenCalledWith('POST', '/api/agent-room/bridge/bots', body);
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'executor' }, 'image_workflow_create', { prompt: 'Reference edit', sourceMessageId: 'source-id' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/image-workflows', expect.objectContaining({ sourceMessageId: 'source-id', from: 'executor' }));
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'executor' }, 'ask', { agent: 'Next', message: 'Continue', sourceMessageId: 'source-id' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/ask', expect.objectContaining({ sourceMessageId: 'source-id', from: 'executor' }));
  });

  it('exports a bot file without a task and imports one from --file with the task gate, through CLI and MCP', async () => {
    const lines: string[] = [];
    expect(await run(['bot', 'export', '--input', JSON.stringify({ nodeId: 'bot-id' }), '--out', 'helper.orkestrai-bot.json'], { ...options(), out: (line: string) => lines.push(line) })).toBe(0);
    expect(requests.at(-1).body).toEqual({ input: { command: 'export', nodeId: 'bot-id' } });
    expect(JSON.parse(readFileSync(join(cwd, 'helper.orkestrai-bot.json'), 'utf8'))).toEqual(SHEET);
    expect(lines.at(-1)).toContain('private instructions');
    // Never overwrite an existing file silently.
    await expect(run(['bot', 'export', '--input', JSON.stringify({ nodeId: 'bot-id' }), '--out', 'helper.orkestrai-bot.json'], options())).rejects.toThrow();
    const settings = { provider: 'codex', agents: [{ title: 'Worker', nodeId: 'agent-id' }] };
    await expect(run(['bot', 'import', '--file', 'helper.orkestrai-bot.json', '--input', JSON.stringify({ settings })], options())).rejects.toThrow('Use: orkestrai bot');
    expect(await run(['bot', 'import', '--task', 'task-id', '--file', 'helper.orkestrai-bot.json', '--input', JSON.stringify({ settings })], options())).toBe(0);
    const body = requests.at(-1).body;
    expect(body).toEqual({ taskId: 'task-id', input: { command: 'import', settings, document: SHEET } });
    const bridge = vi.fn().mockResolvedValue({});
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'leader' }, 'bot_export', { nodeId: 'bot-id' });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', { input: { command: 'export', nodeId: 'bot-id' } });
    await executeMcpTool({ bridge, findFreePort: async () => 0, selfAgent: 'leader' }, 'bot_import', { taskId: 'task-id', document: SHEET, settings });
    expect(bridge).toHaveBeenLastCalledWith('POST', '/api/agent-room/bridge/bots', body);
    expect(MCP_TOOLS.find(tool => tool.name === 'bot_import')!.inputSchema.required).toEqual(['taskId', 'document', 'settings']);
  });
});
