import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BotStructuredDriver } from '$lib/modules/agent-room/application/adapters/public-bot-structured.js';
import { CodexStructuredDriver } from '$lib/modules/agent-room/application/adapters/codex-structured.js';
import { botOwnerInstructions } from '$lib/modules/agent-room/domain/bot-conversation-instructions.js';
import { botWorkflowInstructions } from '$lib/modules/agent-room/domain/bot-workflows.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';

describe.skipIf(!process.env.NATIVE_PROVIDER_SMOKE_HOME)('actual model workflow intake', () => {
  it('reads supplied evidence, chooses support among several workflows and refreshes the greeting in one saved conversation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'bot-workflow-intake-smoke-'));
    const home = process.env.NATIVE_PROVIDER_SMOKE_HOME!, config = join(home, '.codex/config.toml');
    const before = await readFile(config).catch(() => null), nodeId = crypto.randomUUID(), supportId = crypto.randomUUID(), reportId = crypto.randomUUID();
    const log = join(root, 'workflow-calls.jsonl'), mcp = join(root, 'mcp.mjs'), evidence = join(root, 'customer-evidence.txt');
    await writeFile(mcp, `import readline from 'node:readline';import{appendFileSync}from'node:fs';
      for await(const line of readline.createInterface({input:process.stdin})){
        const m=JSON.parse(line);if(m.id===undefined)continue;let result={};
        if(m.method==='initialize')result={protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'workflow-fixture',version:'1'}};
        if(m.method==='tools/list')result={tools:[{name:'bot_command',description:'Start an owner-approved fixed workflow for the current support intake.',inputSchema:{type:'object',properties:{input:{type:'object',properties:{command:{type:'string',enum:['workflow_start']},nodeId:{type:'string'},workflowId:{type:'string'}},required:['command','nodeId','workflowId'],additionalProperties:false}},required:['input'],additionalProperties:false}}]};
        if(m.method==='tools/call'){appendFileSync(${JSON.stringify(log)},JSON.stringify(m.params.arguments)+'\\n');result={content:[{type:'text',text:JSON.stringify({started:true,next:'Return your initial support acknowledgment in the configured voice. Mention the concrete issue read from the supplied evidence; do not claim completion.'})}]};}
        process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
      }`);
    let session: string | null = null, greeting = 'Introduce yourself as BeeHub support. Briefly state the actual issue and that you will investigate.';
    let persona = 'Nome: Jarvis, do suporte BeeHub. Respostas curtas e úteis em português.';
    const instructions = () => botOwnerInstructions('Coordinate the approved workflow; this intake is for acknowledgment, not implementing the fix yourself.', persona, '',
      botWorkflowInstructions({ botWorkflows: [{ id: supportId, name: 'Product support', trigger: '', when: 'Product errors and failures reported by customers.', acknowledgmentMode: 'contextual', acknowledgment: greeting,
        steps: [{ nodeId: crypto.randomUUID(), instructions: 'Investigate the product error and validate the fix.' }] },
        { id: reportId, name: 'Sales report', trigger: '/report', when: 'Requests for sales figures.', acknowledgmentMode: 'contextual', acknowledgment: 'Acknowledge the report request.',
          steps: [{ nodeId: crypto.randomUUID(), instructions: 'Compile a sales report.' }] }] }, nodeId), 'public');
    const options: StructuredAgentOptions = { cwd: root, hostCwd: root, workspaceRoot: root, runtime: { kind: 'native' }, personalBot: true,
      env: { ...Object.fromEntries(Object.entries(process.env).filter((item): item is [string,string] => typeof item[1] === 'string')), HOME: home, CODEX_HOME: join(home, '.codex') },
      instructions: '', effort: 'low', loadOwnerConfiguration: async () => ({ instructions: instructions(), model: null, effort: 'low' }),
      launchArgs: ['-c', `mcp_servers.orkestrai.command=${JSON.stringify(process.execPath)}`, '-c', `mcp_servers.orkestrai.args=${JSON.stringify([mcp])}`],
      bridgeMcp: { command: process.execPath, args: [mcp] }, session: () => session, saveSession: async (_key, id) => { session = id; } };
    const driver = new BotStructuredDriver('codex', options, input => new CodexStructuredDriver(input));
    try {
      let original: string | null = null;
      for (const [index, code] of [402, 502].entries()) {
        if (index) { persona = 'Nome: Galinha Pintadinha do suporte BeeHub. Fale em português.'; greeting = 'Comece com Pó-pó!, apresente-se como Galinha Pintadinha do suporte BeeHub e cite o erro real antes de dizer que vai investigar.'; }
        await writeFile(evidence, `Customer incident evidence: BeeHub checkout fails with error ${code} while confirming a payment. The issue needs investigation, not a sales report.`);
        const answer = await driver.run({ prompt: `O checkout do BeeHub está falhando. Os detalhes estão no arquivo ${evidence}. Leia o arquivo, inicie o fluxo adequado e me dê só a resposta inicial de suporte.`,
          conversationKey: 'owner', messageId: crypto.randomUUID(), signal: AbortSignal.timeout(90_000), accepted: () => {}, output: () => {} });
        expect(answer).toContain(String(code)); expect(answer).toMatch(/beehub/i); expect(answer).toMatch(/investig|verific|analis/i);
        if (index) { expect(answer).toMatch(/galinha|p[oó]-p[oó]/i); expect(session).toBe(original); } else original = session;
        const calls = (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
        expect(calls.at(-1).input).toMatchObject({ command: 'workflow_start', nodeId, workflowId: supportId });
        console.info('[workflow-intake-smoke]', JSON.stringify({ code, preservedConversation: index ? session === original : Boolean(session), answer }));
      }
      expect(await readFile(config).catch(() => null)).toEqual(before);
    } finally { await driver.close(); await rm(root, { recursive: true, force: true }); }
  }, 190_000);
});
