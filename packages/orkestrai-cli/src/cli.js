import { externalMessages } from './external-messages.js';
import { leadershipCliInput } from './leadership-reference.js';
/**
 * CLI `orkestrai` — ponte entre agentes e o canvas do Orkestrai.
 *
 * Config: usa ORKESTRAI_WORKSPACE_CONFIG quando o terminal muda de cwd ou
 * sobe os diretorios procurando `.orkestrai/workspace.json` ({ token, apiUrl }).
 * ORKESTRAI_TOKEN e ORKESTRAI_API_URL tem precedencia.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { DESIGN_REFERENCE_TOPICS, designReference } from './design-reference.js';
import { apiClientReference } from './api-client-reference.js';
import { KNOWLEDGE_TOOLS, knowledgeCall } from './knowledge-reference.js';
import { portalScreenshotMessage } from './portal-reference.js';

const DESIGN_LAYOUT_FIELDS = new Set([
  'layoutMode', 'layoutWrap', 'layoutGap', 'layoutRowGap', 'layoutColumnGap',
  'layoutPaddingTop', 'layoutPaddingRight', 'layoutPaddingBottom', 'layoutPaddingLeft',
  'layoutGridColumns', 'layoutAlign', 'layoutCrossAlign', 'layoutItemAbsolute', 'clipContent',
  'widthSizing', 'heightSizing', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'constraintHorizontal', 'constraintVertical',
]);
const DESIGN_TYPOGRAPHY_FIELDS = new Set([
  'text', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight',
  'letterSpacing', 'paragraphSpacing', 'textAlign', 'textVerticalAlign',
  'textDecoration', 'textTransform', 'textAutoResize',
]);
const BRIDGE_AGENT_TOKEN = Symbol('bridgeAgentToken');
const INBOX_SINK = Symbol('inboxSink');
/** Mirrors BOT_TRANSFER_MAX_BYTES in the app's bot-transfer schema. */
const BOT_FILE_MAX_BYTES = 4 * 1024 * 1024;

/** Readable digest of inbox items handed over by the bridge. */
export function formatInbox(items, remaining = 0) {
  if (!items?.length) return '';
  const lines = [`--- Orkestrai: ${items.length} mensagem(ns) nova(s) na sua caixa de entrada ---`];
  // The owner reads Chat and waits for an answer there: their messages come
  // first and ask for a reply before the agent goes back to its work.
  const fromOwner = items.filter((item) => item.kind === 'owner');
  if (fromOwner.length) {
    lines.push('O DONO ESTA ESPERANDO NA CONVERSA: responda agora com orkestrai post "<resposta>" (tool MCP channel_post), antes de continuar o trabalho. Se ainda nao pode tratar, diga quando vai tratar.');
  }
  for (const item of [...fromOwner, ...items.filter((candidate) => candidate.kind !== 'owner')]) {
    const from = item.kind === 'owner' ? 'Do dono' : item.fromTitle ? `De ${item.fromTitle}` : 'Orkestrai';
    const task = item.taskId ? ` (tarefa ${item.taskId})` : '';
    const kind = item.kind === 'ask' && item.fromTitle ? ' [pergunta]' : item.kind === 'reply' ? ' [resposta]' : '';
    lines.push(`[${item.messageId}] ${from}${task}${kind}: ${item.content}`);
  }
  if (items.some((item) => item.kind === 'ask' && item.fromTitle)) {
    lines.push('Responda perguntas com: orkestrai reply <messageId> "<resposta>". Nao reenvie mensagens ja recebidas.');
  }
  if (items.some((item) => item.kind === 'reply')) {
    lines.push('Respostas informativas nao exigem outra confirmacao, salvo pedido explicito. Evite responder apenas recebido/ciente/ok; responda perguntas ou decisoes concretas e continue a tarefa.');
  }
  if (remaining > 0) lines.push(`(+${remaining} pendentes: orkestrai inbox)`);
  return lines.join('\n');
}

/** Porta livre de verdade: binda na efemera, le o numero e libera. */
export async function findFreePort() {
  return new Promise((resolvePromise, reject) => {
    const srv = createNetServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePromise(port));
    });
  });
}

/** Testa se uma porta esta livre (probe de bind em 127.0.0.1). */
export async function isPortFree(port) {
  return new Promise((resolvePromise) => {
    const srv = createNetServer();
    srv.unref();
    srv.once('error', () => resolvePromise(false));
    srv.listen(port, '127.0.0.1', () => srv.close(() => resolvePromise(true)));
  });
}

const USAGE = `orkestrai — ponte entre agentes do Orkestrai

Uso:
  orkestrai list [--agent <seuNodeId>] [--json]
  orkestrai usage [--json]
  orkestrai audio <models|list|read|create|update|preview|run|cancel|retry_download|remove> [nodeId-or-runId] --task <taskId> [--input <json>]
  orkestrai video <list|read|import|create|update|preview|run|cancel|retry_download|remove> [nodeId-or-runId] --task <taskId> [--input <json>]
  orkestrai integration list [--json] | integration events [integrationId] [--limit <n>] [--json] | integration execute <integrationId> <action> --input <json> --task <taskId> --idempotency <key> [--json]
  orkestrai tool list [--json] | tool propose --name <nome> --slug <slug> --manifest <json> --task <taskId> | tool update <toolId> --manifest <json> --task <taskId> | tool execute <toolId> --input <json> --task <taskId> --idempotency <key> [--dry-run]
  orkestrai git status [--json] | git preview <operation> [--ref <ref>] [--name <name>] [--remote <remote>] [--force] [--set-upstream] | git execute <operation> --revision <sha256> --task <taskId> [--ref <ref>] [--name <name>] [--remote <remote>] [--confirm] [--force] [--set-upstream] [--json]
  orkestrai graph status | graph metrics | graph index [--project <uuid>] | graph changes | graph contracts | graph quality | graph semantic <status|build|clear|search> [consulta] | graph evidence [import <projectId> <path>] | graph context [symbolIds-csv] [--scope <id>] [--finding <id>] [--purpose investigate|implement|review|test] [--tokens <n>] | graph operations | graph explain <edgeId> | graph locate <path> <line> | graph revisions [projectId] | graph compare <projectId> [fromRevision] [toRevision] | graph investigation <list|read|save|delete> ... | graph handoff <review|task|leader|agent|council> ... | graph search <consulta> | graph symbol <symbolId> | graph neighbors <symbolId> [--json]
  orkestrai memory list [consulta] [--history] [--json]
  orkestrai bot memory search <consulta> | save --kind fact|procedure --title <titulo> <conteudo> | forget <id>   (memoria de longo prazo do proprio bot)
  orkestrai knowledge <create|search|read|attach|refresh|tags> [value] [--file command.json]
  orkestrai learning <search|reflect|skip> [--file lesson.json]
  orkestrai memory add <titulo> --content <texto> --source-label <fonte> [--kind fact|decision|preference|constraint|reference|lesson] [--source-type user|note|task|message|file|url|git|review|council|agent] [--source-id <id>] [--source-uri <path-ou-url>] [--source-excerpt <trecho>] [--tags <csv>] [--confidence <0-100>] [--pin]
  orkestrai memory revise <id> --title <titulo> --content <texto> --kind <tipo> --sources <json> --base-revision <n> --base-updated-at <iso>
  orkestrai memory archive <id>
  orkestrai bot export --input '{"nodeId":"<bot-id>"}' [--out <name>.orkestrai-bot.json]
  orkestrai bot import --task <id> --file <name>.orkestrai-bot.json --input '{"settings":{"provider":"codex"}}'
  orkestrai huddle list [--json]
  orkestrai huddle say <huddleId> <mensagem> [--json]
  orkestrai ask <agente> <mensagem> [--from <agente>] [--task <id>] [--timeout <ms>] [--raw] [--json]
    Agentes ocupados recebem a mensagem pela caixa de entrada; a resposta chega a sua caixa sem reenvio.
  orkestrai inbox [--limit <n>] [--json]
  orkestrai message read|wait <messageId-or-receiptId>
  orkestrai reply <messageId> <resposta>
  orkestrai heavy [--label <texto>] [--task <id>] -- <comando...>
    Builds, E2E e empacotamento aguardam vaga na fila da maquina (sem negociar janelas por mensagem).
  orkestrai stats [--hours <n>] [--json]
  orkestrai note read <nodeId>
  orkestrai note write <nodeId> <conteudo>
  orkestrai note edit <nodeId> <trecho-antigo> <trecho-novo>
  orkestrai note create <titulo> [--content <texto>] [--connect <agente|all>]
  orkestrai checklist read <no> | checklist add <no> <texto> | checklist check|uncheck <no> <itemId> | checklist edit <no> <itemId> <texto> | checklist remove <no> <itemId>
  orkestrai calendar read <no> | calendar add <no> --date AAAA-MM-DD [--time HH:MM] [--notes <texto>] <titulo> | calendar edit <no> <eventId> [--title <titulo>] [--date AAAA-MM-DD] [--time HH:MM|dia-todo] [--notes <texto>] | calendar remove <no> <eventId>
    <no> e o id ou o titulo exato do checklist/calendario no Canvas.
  orkestrai leadership status | command --input <json> | handoff read|brief|acknowledge <id> | review prepare|read|approve|changes
  orkestrai adventure [status] [--json] | adventure equip-best | adventure act '<json>'
    A Aventura do time: status mostra a guilda e o seu heroi; equip-best veste o melhor no seu heroi; act roda uma acao do acampamento ({"type":"raise-skill","heroId":"...","skillId":"..."}). Especialistas mexem so no proprio heroi; o lider tambem abre baus, usa o cubo, compra runas, viaja e equilibra a guilda.
  orkestrai api list [--json] | api reference | api read <nodeId> | api import <path> [--kind auto|bruno|postman|openCollection] [--node <nodeId>] [--title <titulo>] [--manual] | api create <titulo> --file <json> | api replace <nodeId> --file <json> --fingerprint <sha256> [--no-sync] | api sync-status <nodeId> | api pull <nodeId> [--force] | api push <nodeId> [--force] | api export <nodeId> <bruno|postman> [--path <relativo>] | api run <nodeId> <requestId> | api run-runner <nodeId> <runnerId> [--variables <json>] [--max-executions <n>] [--json]
  orkestrai image list | image read <nodeId> | image create [--title <titulo>] [--prompt <texto>] [--count <1-10>] [--preset <auto|instagram-square|instagram-portrait|instagram-story|tiktok|custom>] [--width <px> --height <px>] [--transparent] | image update <nodeId> [--title <titulo>] [--prompt <texto>] [--count <1-10>] [--preset <perfil>] [--width <px> --height <px>] [--transparent|--opaque] | image connect <nodeId> <targetNodeId> [--order <n>] | image disconnect <nodeId> <targetNodeId> | image reference <nodeId> <path> [--title <titulo>] [--order <n>] | image run <nodeId> [--prompt <texto>] [--count <1-10>] [--preset <perfil>] [--width <px> --height <px>] [--transparent] [--output <pasta>] [--prefix <nome>] | image validate <nodeId> <runId> <outputPath> | image complete <nodeId> <runId> <outputPath...> | image fail <nodeId> <runId> [--error image_gen_tool_failed|image_gen_output_missing|image_gen_cancelled] | image cancel <nodeId> | image delete <nodeId>
  orkestrai design list | design read <nodeId> | design reference [${DESIGN_REFERENCE_TOPICS.join('|')}] | design audit <nodeId> | design template <nodeId> <product|marketing|mobile|design-system> --revision <n>
  orkestrai design page <nodeId> <create|update|duplicate|reorder|activate|delete> --revision <n> [--page <pageId>] [--name <nome>] [--width <n>] [--height <n>] [--background <cor>] [--order <n>]
  orkestrai design prototype-flow <nodeId> <create|update|delete> <flow-json> --revision <n>
  orkestrai design prototype-interaction <nodeId> <create|update|delete> <interaction-json> --revision <n>
  orkestrai design layout <nodeId> <elementId> <changes-json> --revision <n>
  orkestrai design layout-apply <nodeId> <frameId> --revision <n>
  orkestrai design typography <nodeId> <elementId> <changes-json> --revision <n>
  orkestrai design arrange <nodeId> <left|hcenter|right|top|vcenter|bottom|distribute-x|distribute-y|tidy> <elementIds-csv> --page <pageId> --revision <n> [--spacing <n>]
  orkestrai design vector <nodeId> <elementId> <geometry-json> --revision <n>
  orkestrai design apply <nodeId> <operations-json> --revision <n> [--summary <texto>] [--task <taskId>]
  orkestrai design import-code <nodeId> <arquivo> --format html|svelte|react|vue --name <nome> --revision <n> [--css <arquivo>]
  orkestrai design generate <nodeId> <elementIds-json> --framework svelar|svelte|react|next|vue|html --output <path> --name <nome> [--write --revision <n>]
  orkestrai role show [nome] | role write <nome> <prompt> | role edit <nome> <antigo> <novo>
  orkestrai portal create <url> [--title <titulo>] [--connect <agente|all>] [--force-new]
  orkestrai portal <nodeId|nome> <navigate|tabs|snapshot|click|type|select|upload|download|wait|extract|screenshot|dom|eval> [...]
  orkestrai notify <mensagem> [--kind info|attention|project|task] [--title <titulo>]
  orkestrai post <mensagem> [--channel owner|team]
  orkestrai ask-owner <pergunta> [--options "Sim|Não"] [--task <id>]
  orkestrai close-question <perguntaId> <resposta ou motivo>
  orkestrai escalate-question <perguntaId> <por que so o dono decide>
  orkestrai status <starting|working|waiting_input|waiting_permission|blocked|idle|done|error|disconnected> [acao] [--task <id>]
  orkestrai agent-profile [agente] --profile <nome-ou-id> | --default-profile --task <id> [--json]
  orkestrai recruit <titulo> --from <maestro> [--provider <id>] [--profile <nome> | --default-profile] [--model <id>] [--effort low|medium|high|xhigh|max|ultra] [--role <papel>] [--replace <agente>] [--floor <id>] [--json]
  orkestrai dismiss <agente> --from <maestro>
  orkestrai connect <de> <para> --from <maestro>
  orkestrai task list [--status open|all|<column>] [--assignee <agent>] [--limit 25] [--cursor <id>] [--json]
  orkestrai task read <taskId> [--json]
  orkestrai task columns [--json]
  orkestrai task dependencies <taskId> [--ids <id,id>]
  orkestrai task add <titulo> [--description <md>] [--assign <agente>] [--note <nota>] [--column <coluna>] [--from <agente>]
  orkestrai task done <taskId>
  orkestrai task move <taskId> <coluna>
  orkestrai task assign <taskId> <agente> [--leader-work coordination|review]
    Assignment dispatches the task automatically. Leaders coordinate/review; specialists implement.
    task add also accepts --leader-work coordination|review for actual leader work.
  orkestrai task link <taskId> <nota> | unlink <taskId>
  orkestrai task archive <taskId> | archive-done | history [--json]
  orkestrai floor list [--json]
  orkestrai floor create <nome> [--branch <b>] [--existing] [--clone]
  orkestrai floor preview <floorId> [--target <branch>]
  orkestrai floor land <floorId> [--target <branch>]
  orkestrai floor audit
  orkestrai floor cleanup --file <selected-audit-entries.json> --task <taskId>
  orkestrai floor remove <floorId> --task <taskId> --revision <revision> [--delete-branch]
  orkestrai device list [--json]
  orkestrai device attach <deviceId> [--platform ios|android]
  orkestrai device tap <x> <y> | swipe <x1> <y1> <x2> <y2> [--duration <ms>]
  orkestrai device pinch <centerX> <centerY> <startDistance> <endDistance> [--duration <ms>]
  orkestrai device type <texto> | button <back|home|lock|app-switcher> | rotate <orientacao>
  orkestrai device install <path> | launch <bundleId|package/activity> | logs | tree | screenshot | stop
  orkestrai device permissions <list|grant|revoke|reset> [permission] [bundleId] [--value <valor>]
  orkestrai computer inspect [--json]
  orkestrai computer prepare --task <id> --idempotency <key>
  orkestrai computer launch <applicationId> --task <id> --idempotency <key>
  orkestrai computer focus <windowId> --task <id> --idempotency <key>
  orkestrai computer click <x:0..1> <y:0..1> --target <windowId> --task <id> --idempotency <key>
  orkestrai computer type <texto> --target <windowId> | secret <secretRef> --target <windowId> | shortcut <key...> --target <windowId>
  orkestrai computer screenshot --target <windowId> | wait <exists|focused> <texto>
  orkestrai computer batch '<steps-json>' --task <id> --idempotency <key>
  orkestrai computer watch '<watch-json>' --task <id> --idempotency <key>
  Computer effects require --task and --idempotency; declare --risk external_publication before sending or publishing.
  orkestrai port [--check <porta>]  — devolve uma porta livre (ou testa uma)
  orkestrai attention read-all — mark workspace alerts read without resolving decisions
  orkestrai fs read <path> | fs write <path> <conteudo> | fs search <termo> [--content] | fs open-folder <path> | fs reveal <path>
  orkestrai say <texto>  — fala no desktop com a voz configurada
  orkestrai run <taskId>  — re-despacha a tarefa para o responsavel
  orkestrai notes | portals  — listagens rapidas
  orkestrai canvas list [--archived] | canvas <layout|portal-hosts|shell|shell-update|shell-restart|remove-images|archive|restore> --task <id> --input '<json>'
  orkestrai clip  — le a area de transferencia local
  orkestrai mcp  — servidor MCP em stdio (tools do canvas para agentes MCP)

Config: ORKESTRAI_WORKSPACE_CONFIG, .orkestrai/workspace.json (token, apiUrl) ou env ORKESTRAI_TOKEN/ORKESTRAI_API_URL.
Identidade: ORKESTRAI_NODE_ID/ORKESTRAI_AGENT_TITLE definem --from/--agent; ORKESTRAI_AGENT_TOKEN autentica mutacoes Git do PTY ativo.
`;

/** The agent shell that started `heavy` is gone (reparented on POSIX, or no longer exists). */
export function heavyOwnerGone(owner, current = process.ppid, probe = (pid) => process.kill(pid, 0)) {
  if (!owner || owner <= 1) return false;
  if (process.platform !== 'win32' && current !== owner) return true;
  try {
    probe(owner);
    return false;
  } catch (error) {
    return error?.code === 'ESRCH';
  }
}

/** Every descendant of a process (POSIX), deepest first, from one process-table snapshot. */
export function descendantPids(root, table = null) {
  let rows = table;
  if (rows === null) {
    try {
      rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8' });
    } catch {
      return [];
    }
  }
  const children = new Map();
  for (const line of rows.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (!pid || !ppid || pid === ppid) continue;
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid).push(pid);
  }
  const order = [];
  const seen = new Set([root]);
  const visit = (pid) => {
    for (const child of children.get(pid) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      visit(child);
      order.push(child);
    }
  };
  visit(root);
  return order;
}

/**
 * Ends a heavy command and only its own descendants: never the process
 * group, which can include the caller's shell and unrelated jobs. Returns the
 * snapshot so survivors can be killed after the command exits.
 */
export function stopHeavyTree(child) {
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { child.kill(); }
    return [];
  }
  const tree = descendantPids(child.pid);
  const signal = (name) => {
    for (const pid of tree) {
      try { process.kill(pid, name); } catch { /* already gone */ }
    }
    try { child.kill(name); } catch { /* exited */ }
  };
  signal('SIGTERM');
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) signal('SIGKILL');
  }, 10_000).unref();
  return tree;
}

/** Descendants that ignored SIGTERM and outlived the command are not left running. */
function reapHeavyTree(tree) {
  for (const pid of tree) {
    try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
  }
}

function readBridgeConfig(candidate, required = false) {
  if (!existsSync(candidate)) {
    if (required) throw new Error(`Config da ponte nao encontrado: ${candidate}`);
    return null;
  }
  try {
    const parsed = JSON.parse(readFileSync(candidate, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('objeto JSON esperado');
    return parsed;
  } catch (error) {
    throw new Error(`Config da ponte invalido em ${candidate}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function findBridgeConfig(startDir, env) {
  const configured = env.ORKESTRAI_WORKSPACE_CONFIG?.trim();
  if (configured) return readBridgeConfig(resolve(configured), true);
  let dir = resolve(startDir);
  for (let i = 0; i < 12; i += 1) {
    // .orkestrai/ e o atual; .pantheon/ e o legado (workspaces antigos).
    for (const folder of ['.orkestrai', '.pantheon']) {
      const candidate = resolve(dir, folder, 'workspace.json');
      if (existsSync(candidate)) return readBridgeConfig(candidate);
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function findRuntimeConfig(env) {
  try {
    // ORKESTRAI_RUNTIME_FILE sobrepoe o caminho ('' desativa — usado em testes).
    const custom = env.ORKESTRAI_RUNTIME_FILE;
    if (custom === '') return {};
    if (!custom && process.env.VITEST) return {};
    const candidate = custom ?? resolve(homedir(), '.orkestrai', 'runtime.json');
    if (existsSync(candidate)) return JSON.parse(readFileSync(candidate, 'utf8'));
  } catch {
    // ignora — cai no workspace.json/default
  }
  return {};
}

function resolveConfig(env, cwd) {
  const fileConfig = findBridgeConfig(cwd, env) ?? {};
  const runtimeConfig = findRuntimeConfig(env);
  const token = env.ORKESTRAI_TOKEN ?? fileConfig.token;
  // A porta do app empacotado e livre (muda a cada execucao): o runtime.json
  // e regravado a cada boot e tem precedencia sobre o apiUrl do workspace.json.
  const apiUrl = (env.ORKESTRAI_API_URL ?? runtimeConfig.apiUrl ?? fileConfig.apiUrl ?? 'http://127.0.0.1:4173').replace(/\/$/, '');
  if (!token) {
    throw new Error('Token da ponte nao encontrado (.orkestrai/workspace.json ou ORKESTRAI_TOKEN).');
  }
  return { token, apiUrl, [BRIDGE_AGENT_TOKEN]: env.ORKESTRAI_AGENT_TOKEN?.trim() || null };
}

async function bridge(config, method, path, body, options = {}) {
  const response = await fetch(`${config.apiUrl}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.token}`,
      ...(config[BRIDGE_AGENT_TOKEN] ? { 'x-orkestrai-agent-token': config[BRIDGE_AGENT_TOKEN] } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  const failed = !response.ok || Boolean(payload.error);
  // Messages that arrived while this agent works ride along with any bridge
  // call, so a busy agent reads them now instead of at its next turn.
  const graph = failed ? undefined : payload.meta?.graph;
  const graphSink = config[INBOX_SINK];
  if (graphSink && ['committed', 'refreshing', 'outdated'].includes(graph?.state) && Array.isArray(graph.revisionIds) && graph.revisionIds.length <= 16 && graph.revisionIds.every(/** @param {unknown} id */ id => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id))) graphSink.graph = graph;
  const pending = Number(response.headers?.get?.('x-orkestrai-inbox') ?? 0);
  const sink = config[INBOX_SINK];
  if (pending > 0 && sink && config[BRIDGE_AGENT_TOKEN] && !path.startsWith('/api/agent-room/bridge/inbox')) {
    try {
      const inbox = await bridge({ ...config, [INBOX_SINK]: null }, 'GET', '/api/agent-room/bridge/inbox');
      sink.items.push(...(inbox?.items ?? []));
      sink.remaining = Number(inbox?.remaining ?? 0);
    } catch {
      // Advisory: the items stay queued and reach the agent at its next turn.
    }
  }
  // A conflict or validation failure still carries newly arrived messages.
  // Preserve the operation error after handing them off; never retry the mutation.
  if (failed) {
    throw new Error(payload.error || payload.data?.error || `Falha na ponte (HTTP ${response.status}).`);
  }
  return options.includeMeta && payload.meta ? { items: payload.data, ...payload.meta } : payload.data;
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  const known = new Set(['raw', 'json', 'default-profile', 'from', 'provider', 'role', 'replace', 'timeout']);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (known.has(arg.slice(2))) {
      if (arg === '--raw') flags.raw = true;
      else if (arg === '--json') flags.json = true;
      else if (arg === '--default-profile') flags['default-profile'] = true;
      else if (arg === '--timeout') flags.timeout = Number(args[++i]);
      else flags[arg.slice(2)] = args[++i];
    } else if (arg.startsWith('--')) {
      // Flags genericos (--content, --connect, --assign, --branch, --clone,
      // --existing, --target, --delete-branch, --agent...): --nome valor ou --nome sozinho.
      const name = arg.slice(2);
      const next = args[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[name] = next;
        i += 1;
      } else {
        flags[name] = true;
      }
    } else positional.push(arg);
  }
  return { flags, positional };
}

function apiCollectionFromDocument(document) {
  const source = document?.collection ?? document?.payload ?? document;
  if (!source || Array.isArray(source) || typeof source !== 'object') throw new Error('O arquivo deve conter uma colecao de API JSON.');
  return Object.fromEntries([
    'requests', 'folders', 'runners', 'selectedRunnerId', 'selectedRequestId', 'variables', 'environments', 'globalVariables',
    'runtimeVariables', 'scriptDialect', 'activeEnvironment', 'collectionPreRequestScript', 'collectionPostResponseScript',
  ].filter((key) => Object.prototype.hasOwnProperty.call(source, key)).map((key) => [key, source[key]]));
}

/** @typedef {{state: string, revisionIds: string[]}} GraphSnapshot */
/** @param {GraphSnapshot | null | undefined} graph */
function formatGraphSnapshot(graph) {
  return graph && graph.state !== 'committed' ? `[orkestrai:graph] ${graph.state === 'refreshing' ? 'Background refresh in progress; results use the last committed graph.' : graph.state === 'outdated' ? 'The committed graph is out of date; refresh may be pending or deferred. Check graph status before relying on freshness.' : 'Results use a committed graph snapshot.'} Observed revisions at request start: ${graph.revisionIds.join(', ')}.` : '';
}

export async function run(argv, options = {}) {
  const sink = { items: [], remaining: 0, graph: /** @type {GraphSnapshot | null} */ (null) };
  try {
    return await runCommand(argv, options, sink);
  } finally {
    const digest = [formatInbox(sink.items, sink.remaining), formatGraphSnapshot(sink.graph)].filter(Boolean).join('\n');
    // stderr keeps --json output parseable while the agent still sees it.
    if (digest) (options.err ?? console.error)(digest);
  }
}

async function runCommand(argv, options, sink) {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const out = options.out ?? console.log;
  const err = options.err ?? console.error;
  // `orkestrai heavy [flags] -- <command...>`: everything after `--` is the command.
  const separator = argv.indexOf('--');
  const passthrough = separator >= 0 ? argv.slice(separator + 1) : [];
  if (separator >= 0) argv = argv.slice(0, separator);

  const { flags, positional } = parseFlags(argv);
  const [command, ...rest] = positional;

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    out(USAGE);
    return 0;
  }

  // Identidade do agente no ambiente (injetada no spawn do terminal): a CLI
  // ja sabe "quem eu sou" — --from e --agent viram opcionais.
  const selfAgent = env.ORKESTRAI_NODE_ID ?? env.ORKESTRAI_AGENT_TITLE;
  if (selfAgent) {
    flags.from = flags.from ?? selfAgent;
    flags.agent = flags.agent ?? selfAgent;
  }

  // `port` e 100% local (nao toca a bridge): resolve ANTES de exigir config.
  if (command === 'port') {
    const check = flags.check ?? rest[0];
    if (check !== undefined && check !== true) {
      const n = Number(check);
      if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error('Uso: orkestrai port [--check <porta>]');
      const free = await isPortFree(n);
      out(free ? `${n} livre` : `${n} ocupada`);
      return free ? 0 : 1;
    }
    out(String(await findFreePort()));
    return 0;
  }

  // A referencia do Design e local e deve funcionar mesmo fora de um
  // workspace provisionado, assim como o handshake do MCP.
  if (command === 'design' && rest[0] === 'reference') {
    out(JSON.stringify(designReference(rest[1] ?? 'quickstart'), null, 2));
    return 0;
  }
  if (command === 'api' && rest[0] === 'reference') {
    out(JSON.stringify(apiClientReference(), null, 2));
    return 0;
  }

  // O MCP e global no Codex e pode subir fora de um workspace Orkestrai.
  // Resolve token/URL apenas quando uma tool realmente tocar a bridge; assim
  // o handshake nunca morre por falta de .orkestrai/workspace.json.
  if (command === 'mcp') {
    const { runMcpServer } = await import('./mcp.js');
    const mcpSink = { items: /** @type {any[]} */ ([]), remaining: 0, graph: /** @type {GraphSnapshot | null} */ (null) };
    const externalClients = new Map();
    /** @type {(method: string, path: string, body?: any) => Promise<any>} */
    const mcpBridge = async (method, path, body) => {
      const resolved = resolveConfig(env, cwd);
      /** @type {(method: string, path: string, body?: any) => Promise<any>} */
      const call = (verb, url, payload) => bridge({ ...resolveConfig(env, cwd), [INBOX_SINK]: mcpSink }, verb, url, payload,
        { includeMeta: verb === 'GET' && /^\/api\/agent-room\/bridge\/tasks(?:\/history)?(?:\?|$)/.test(url) });
      if (selfAgent) return call(method, path, body);
      let client = externalClients.get(resolved.token);
      if (!client) { client = externalMessages({ home: env.HOME || env.USERPROFILE || homedir(), token: resolved.token, call }); externalClients.set(resolved.token, client); }
      if (method === 'POST' && path === '/api/agent-room/bridge/ask' && !body.raw) return client.ask(body);
      if (method === 'POST' && path === '/api/agent-room/bridge/messages/result') return client.result(body.messageId, body.waitMs);
      if (method === 'GET' && path.startsWith('/api/agent-room/bridge/inbox')) return client.inbox(Number(new URL(path, 'http://localhost').searchParams.get('limit')) || 10);
      const value = await call(method, path, body);
      const inbox = await client.inbox().catch(() => ({ items: [] }));
      mcpSink.items.push(...inbox.items); client.acknowledge(inbox.items);
      return value;
    };
    await runMcpServer({
      input: options.input ?? process.stdin,
      write: options.write ?? ((chunk) => process.stdout.write(chunk)),
      bridge: mcpBridge,
      drainInbox: () => {
        const digest = [formatInbox(mcpSink.items, mcpSink.remaining), formatGraphSnapshot(mcpSink.graph)].filter(Boolean).join('\n');
        mcpSink.graph = null;
        mcpSink.items = [];
        mcpSink.remaining = 0;
        return digest;
      },
      findFreePort,
      selfAgent: selfAgent ?? null,
    });
    return 0;
  }

  const config = { ...resolveConfig(env, cwd), [INBOX_SINK]: sink };
  const externalClient = !selfAgent ? externalMessages({ home: env.HOME || env.USERPROFILE || homedir(), token: config.token, call: (method, path, body) => bridge(config, method, path, body) }) : null;

  if (command === 'guide') {
    const data = await bridge(config, 'GET', `/api/agent-room/bridge/guide${rest[0] ? `?topic=${encodeURIComponent(rest.join(' '))}` : ''}`);
    out(data.text ?? data.sections.map(section => `${section.id}: ${section.title}`).join('\n'));
    return 0;
  }

  if (command === 'model-access') {
    const operation = rest[0] ?? 'status';
    const input = flags.input ? JSON.parse(String(flags.input)) : {};
    const body = operation === 'status' ? { operation } : operation === 'propose' ? { operation, taskId: flags.task, input } : operation === 'revoke' ? { ...input,operation,taskId:flags.task,grantId:flags.grant ?? input.grantId,revision:flags.revision === undefined ? input.revision : Number(flags.revision) } : { ...input,operation,taskId:flags.task,connectionId:flags.connection ?? input.connectionId };
    out(JSON.stringify(await bridge(config, 'POST', '/api/agent-room/bridge/model-access', body), null, 2));
    return 0;
  }

  if (command === 'model-access-agent') {
    const { runModelAccessAgent } = await import('./model-access-agent.js');
    await runModelAccessAgent(argv.slice(1), { input: options.input ?? process.stdin, write: options.write ?? ((chunk) => process.stdout.write(chunk)), request: (body, signal) => fetch(`${config.apiUrl}/api/agent-room/bridge/model-access/agent`, { method: 'POST', signal, headers: { 'content-type': 'application/json', authorization: `Bearer ${config.token}`, ...(config[BRIDGE_AGENT_TOKEN] ? { 'x-orkestrai-agent-token': config[BRIDGE_AGENT_TOKEN] } : {}) }, body: JSON.stringify(body) }) });
    return 0;
  }

  switch (command) {
    case 'list': {
      const agentIdentity = flags.agent ?? selfAgent;
      const query = agentIdentity ? `?agentNodeId=${encodeURIComponent(agentIdentity)}` : '';
      const data = await bridge(config, 'GET', `/api/agent-room/bridge/agents${query}`);
      if (flags.json) {
        out(JSON.stringify(data, null, 2));
      } else {
        out(`Workspace: ${data.workspace.name}`);
        if (data.workspace.workingDir) out(`Project folder (host): ${data.workspace.workingDir}`);
        if (data.workspace.wslWorkingDir) out(`Project folder (WSL ${data.workspace.wslDistribution ?? ''}): ${data.workspace.wslWorkingDir}`);
        const primary = data.workspace.repository;
        if (primary) {
          const runtime = primary.runtimeKind === 'wsl'
            ? `WSL ${primary.wslDistribution ?? ''}`.trim()
            : 'native';
          out(`Repositorio principal: ${primary.reference ?? '.'} (${primary.isGit ? 'Git' : 'sem Git'} · ${runtime})`);
        }
        for (const repository of data.repositories ?? []) {
          out(`Repositorio adicional: ${repository.reference}`);
        }
        for (const agent of data.agents) {
          const status = agent.sessionAlive ? 'vivo' : 'sem sessao';
          const badge = agent.maestro ? ' [LIDER]' : '';
          out(`- ${agent.title}${badge} [${agent.provider ?? 'shell'}] (${status}) ${agent.nodeId}`);
        }
        if (data.agents.some((agent) => agent.maestro)) {
          out('O agente com [LIDER] e o maestro do time — fale com ele pelo TITULO (nao existe agente chamado "Maestro").');
        }
        if (data.notes?.length) {
          out(`Notas conectadas: ${data.notes.join(', ')}`);
        }
        for (const portal of data.portals ?? []) {
          const connection = portal.connected === true
            ? 'conectado a este agente'
            : portal.connected === false
              ? 'existe no workspace; nao conectado a este agente'
              : 'existe no workspace';
          out(`Portal [${connection}]: ${portal.title} ${portal.url} (${portal.id})`);
        }
        if (data.portals?.length) {
          out(`Controle o portal com: orkestrai portal <nodeId|nome> <navigate|tabs|snapshot|click|type|select|upload|download|wait|extract|screenshot>`);
        }
        for (const design of data.designs ?? []) {
          out(`Design conectado: ${design.title} (${design.id})`);
        }
        if (data.designs?.length) {
          out('Edite com tools MCP design_* (preferencial) ou orkestrai design read/apply. Leia a revisao novamente apos cada alteracao.');
        }
      }
      return 0;
    }
    case 'ask': {
      const [to, ...messageParts] = rest;
      const message = messageParts.join(' ').trim();
      if (!to || !message) throw new Error('Uso: orkestrai ask <agente> <mensagem> [--from <agente>] [--task <id>] [--timeout ms]');
      /** @type {(body: Record<string, any>) => Promise<any>} */
      const send = externalClient && !flags.from && !flags.raw ? body => externalClient.ask(body) : body => bridge(config, 'POST', '/api/agent-room/bridge/ask', body);
      const data = await send({
        to,
        message,
        from: flags.from,
        taskId: flags.task,
        sourceMessageId: flags['source-message'],
        receiptId: /** @type {any} */ (flags).receipt,
        timeoutMs: flags.timeout,
        raw: flags.raw || undefined,
      });
      if (flags.json) out(JSON.stringify(data, null, 2));
      else if (flags.raw) out(data.sent ? `Mensagem ${data.messageId} entregue para ${data.to}.` : 'Mensagem nao enviada.');
      else if (data.replyConfirmed ?? (!data.timedOut && Boolean(data.reply))) {
        out(`Resposta confirmada de ${data.to} (mensagem ${data.messageId}):`);
        out(data.reply);
      } else if (data.deliveryState === 'failed') {
        out(`Mensagem ${data.messageId} falhou: ${data.error ?? 'consulte o resultado gravado'}`);
      } else if (data.receiptId) {
        out(`Mensagem ${data.messageId} registrada; resposta ainda pendente. Consulte orkestrai message wait ${data.receiptId}. Nao reenvie.`);
      } else if (data.answeredMessageId) {
        out(`Mensagem ${data.messageId} entregue a ${data.to} como resposta a pergunta ${data.answeredMessageId} que ele aguardava.`);
      } else if (data.inbox && data.deliveryState === 'queued') {
        out(`Mensagem ${data.messageId} na caixa de entrada de ${data.to}, que esta no meio de um turno. Ela sera entregue no proximo intervalo do agente e a resposta chegara a sua caixa de entrada (junto das proximas respostas da ponte ou em orkestrai inbox). Nao reenvie; continue seu trabalho.`);
      } else if (data.inbox && data.delivered) {
        out(`Mensagem ${data.messageId} entregue a ${data.to}; a resposta ainda nao veio neste prazo e chegara a sua caixa de entrada. Nao reenvie; continue seu trabalho.`);
      } else if (data.delivered && data.deliveryState === 'delivered') {
        out(`Mensagem ${data.messageId} entregue a ${data.to}; resposta ainda nao confirmada no prazo. Nao reenvie a mensagem nem recarregue o terminal por isso. Acompanhe a tarefa; esta tentativa nao confirma uma conversa concluida.`);
      } else {
        out(`Resposta nao confirmada de ${data.to}: timeout ou interrupcao. Nao trate esta tentativa como uma conversa concluida.`);
      }
      if (flags.raw) return data.sent ? 0 : 2;
      if (data.receiptId) return data.deliveryState === 'failed' ? 2 : 0;
      // The inbox owns delivery and the eventual answer: not a failure.
      if (data.inbox || data.answeredMessageId) return 0;
      return (data.replyConfirmed ?? (!data.timedOut && Boolean(data.reply))) ? 0 : 2;
    }
    case 'inbox': {
      if (externalClient) throw new Error('Outside Canvas use orkestrai message read|wait <receiptId> from your ask; an external terminal has no Canvas inbox.');
      const data = await bridge(config, 'GET', `/api/agent-room/bridge/inbox${flags.limit ? `?limit=${encodeURIComponent(flags.limit)}` : ''}`);
      if (flags.json) out(JSON.stringify(data, null, 2));
      else out(formatInbox(data.items, data.remaining) || '(caixa de entrada vazia)');
      return 0;
    }
    case 'message': {
      const [operation, id] = rest;
      if (!['read', 'wait'].includes(operation) || !id) throw new Error('Usage: orkestrai message read|wait <messageId-or-receiptId>');
      const waitMs = operation === 'wait' ? 25_000 : 0;
      const data = externalClient ? await externalClient.result(id, waitMs)
        : await bridge(config, 'POST', '/api/agent-room/bridge/messages/result', { messageId: id, waitMs });
      out(JSON.stringify(data, null, 2)); return 0;
    }
    case 'reply': {
      const [messageId, ...messageParts] = rest;
      const message = messageParts.join(' ').trim();
      if (!messageId || !message) throw new Error('Uso: orkestrai reply <messageId> <resposta>');
      const data = await bridge(config, 'POST', `/api/agent-room/bridge/messages/${encodeURIComponent(messageId)}/reply`, { from: flags.from, message });
      if (flags.json) out(JSON.stringify(data, null, 2));
      else if (data.alreadyAnswered) out(`A mensagem ${messageId} ja tinha resposta registrada; nada foi reenviado.`);
      else if (data.via === 'none') out(`Resposta registrada, mas a mensagem ${messageId} nao veio de um agente: nada foi encaminhado. Use orkestrai ask para falar com alguem.`);
      else out(`Resposta registrada para ${data.to ?? 'o remetente'} (${data.via === 'external' ? 'disponivel no recibo privado do remetente externo' : data.via === 'waiter' ? 'entregue agora' : 'na caixa de entrada dele'}).`);
      return 0;
    }
    case 'heavy': {
      const commandLine = passthrough.length ? passthrough : rest;
      if (!commandLine.length) throw new Error('Uso: orkestrai heavy [--label <texto>] [--task <id>] -- <comando...>');
      const label = String(flags.label ?? commandLine.join(' ')).slice(0, 120);
      let ticket = null;
      let lease = null;
      let lastDetail = '';
      let cancelled = false;
      let released = false;
      const owner = process.ppid;
      // The agent reads nothing until the command ends, so waiting and heartbeats
      // leave messages queued; releasing the slot hands them over with the result.
      const quiet = { ...config, [INBOX_SINK]: null };
      const leave = async () => {
        const id = lease ?? ticket;
        if (!id || released) return;
        released = true;
        await bridge(config, 'DELETE', `/api/agent-room/bridge/heavy/${encodeURIComponent(id)}`).catch(() => undefined);
      };
      const interrupt = () => {
        cancelled = true;
        if (!lease) void leave();
      };
      process.on('SIGINT', interrupt);
      try {
        while (!lease) {
          if (cancelled) throw new Error('Execucao pesada cancelada antes de iniciar.');
          const slot = await bridge(quiet, 'POST', '/api/agent-room/bridge/heavy', { label, taskId: flags.task ?? null, ticket, waitMs: 20_000 });
          if (slot.granted) lease = slot.leaseId;
          else {
            ticket = slot.ticket;
            if (slot.detail !== lastDetail) err(`[orkestrai heavy] ${slot.detail}`);
            lastDetail = slot.detail;
          }
        }
        err(`[orkestrai heavy] Vaga liberada: ${label}`);
        let child = null;
        let stopped = false;
        let stoppedTree = [];
        const stop = (reason) => {
          if (!child || stopped) return;
          stopped = true;
          err(`[orkestrai heavy] ${reason}`);
          stoppedTree = stopHeavyTree(child);
        };
        const heartbeat = setInterval(() => {
          void bridge(quiet, 'POST', `/api/agent-room/bridge/heavy/${encodeURIComponent(lease)}/heartbeat`, { label, taskId: flags.task ?? null })
            .then((data) => {
              // A lost reservation the server cannot restore, or a nearly full
              // disk, ends the run: the machine never runs more than its slots.
              if (data?.stop) stop(data.stop);
              else if (data?.alive === false) stop('A reserva desta execução pesada foi perdida: execução interrompida.');
            })
            .catch(() => undefined);
        }, Number(env.ORKESTRAI_HEAVY_HEARTBEAT_MS) || 20_000);
        let ownerWatch = null;
        try {
          child = spawn(commandLine[0], commandLine.slice(1), { stdio: 'inherit', shell: commandLine.length === 1, env: process.env });
          const forward = (signal) => child.kill(signal);
          process.on('SIGTERM', forward);
          // A run belongs to the agent that waits for it. When that agent dies
          // (Orkestrai quit, crash or update), nobody reads the result: stop the
          // whole command tree instead of running orphaned outside the queue.
          ownerWatch = setInterval(() => {
            if (!heavyOwnerGone(owner)) return;
            clearInterval(ownerWatch);
            stop('O processo que pediu esta execucao terminou; encerrando o comando.');
          }, 5_000);
          const code = await new Promise((resolvePromise) => {
            child.on('error', (error) => { err(error.message); resolvePromise(127); });
            child.on('exit', (exitCode, signal) => resolvePromise(exitCode ?? (signal ? 1 : 0)));
          });
          process.off('SIGTERM', forward);
          if (stopped) reapHeavyTree(stoppedTree);
          return code;
        } finally {
          clearInterval(heartbeat);
          if (ownerWatch) clearInterval(ownerWatch);
        }
      } finally {
        process.off('SIGINT', interrupt);
        await leave();
      }
    }
    case 'stats': {
      const hours = flags.hours ? Number(flags.hours) : 24;
      const data = await bridge(config, 'GET', `/api/agent-room/bridge/stats?hours=${encodeURIComponent(hours)}`);
      if (flags.json) {
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      const seconds = (value) => (value === null || value === undefined ? '-' : `${Math.round(value)}s`);
      out(`Ultimas ${data.windowHours}h`);
      out(`Mensagens: ${data.messages.total} (respondidas ${data.messages.replied}, falhas ${data.messages.failed}, na fila ${data.messages.queued})`);
      out(`Entrega: p50 ${seconds(data.messages.deliverySeconds.p50)} / p95 ${seconds(data.messages.deliverySeconds.p95)}; resposta: p50 ${seconds(data.messages.replySeconds.p50)} / p95 ${seconds(data.messages.replySeconds.p95)}`);
      for (const inbox of data.inboxes ?? []) out(`Caixa de ${inbox.title}: ${inbox.queued} na fila${inbox.oldestSeconds ? `, mais antiga ha ${seconds(inbox.oldestSeconds)}` : ''}`);
      out(`Tarefas: ${data.tasks.created} criadas, ${data.tasks.done} concluidas, ${data.tasks.open} abertas`);
      out(`Andares: ${data.floors.active} ativos, ${data.floors.landed} aterrissados na janela`);
      out(`Execucoes pesadas: ${data.heavy.active}/${data.heavy.slots} em uso, ${data.heavy.queued} na fila`);
      return 0;
    }
    case 'usage': {
      const data = await bridge(config, 'GET', '/api/agent-room/bridge/usage');
      if (flags.json) {
        out(JSON.stringify(data, null, 2));
      } else {
        for (const provider of data.providers ?? []) {
          const windows = (provider.windows ?? []).map((window) => `${window.kind}: ${window.usedPercent}%`).join(', ');
          out(`- ${provider.provider}: ${provider.status}${windows ? ` (${windows})` : ''}`);
        }
        if (data.shouldFallback) {
          out(`ROTEAMENTO RECOMENDADO: novas tarefas de ${data.policy.sourceProvider} devem ir para ${data.recommendedProvider}.`);
        } else {
          out('Roteamento atual mantido; nenhuma troca de provider recomendada.');
        }
      }
      return 0;
    }
    case 'integration': {
      const [action, integrationId, integrationAction] = rest;
      if (!action || action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/integrations');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.integrations?.length) out('(no connected accounts)');
        else for (const item of data.integrations) out(`- ${item.name} [${item.type}] ${item.status}${item.enabled ? '' : ' (disabled)'} · ${item.permissions.join(', ')}`);
        return 0;
      }
      if (action === 'events') {
        const params = new URLSearchParams();
        if (integrationId) params.set('integrationId', integrationId);
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/integrations/events?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.length) out('(no integration activity)');
        else for (const item of data) out(`- ${item.status} ${item.kind} · ${item.createdAt}${item.error ? ` · ${item.error}` : ''}`);
        return 0;
      }
      if (action === 'execute') {
        if (!selfAgent) throw new Error('identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        if (!integrationId || !integrationAction || !flags.task || !flags.idempotency) throw new Error('integration execute exige integrationId, action, --task e --idempotency.');
        let input = {};
        try { input = flags.input ? JSON.parse(String(flags.input)) : {}; } catch { throw new Error('--input deve ser um objeto JSON valido.'); }
        if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('--input deve ser um objeto JSON.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/integrations', {
          integrationId, action: integrationAction, input, taskId: flags.task,
          idempotencyKey: flags.idempotency, from: selfAgent,
        });
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      throw new Error('Uso: orkestrai integration <list|events|execute> ...');
    }
    case 'tool': {
      const [action, toolId] = rest;
      if (!action || action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/tools');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.tools?.length) out('(no workspace tools)');
        else for (const item of data.tools) out(`- ${item.name} [${item.status}] r${item.currentRevision} · ${item.manifest.executor.kind}`);
        return 0;
      }
      if (!selfAgent) throw new Error('tool exige identidade de um terminal Orkestrai ativo.');
      if (!flags.task) throw new Error('tool exige --task <taskId>.');
      const parseObject = (raw, label) => {
        try { const value = JSON.parse(String(raw ?? '{}')); if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error(); return value; }
        catch { throw new Error(`${label} deve ser um objeto JSON valido.`); }
      };
      if (action === 'propose') {
        if (!flags.name || !flags.slug || !flags.manifest) throw new Error('tool propose exige --name, --slug, --manifest e --task.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/tools', { operation: 'propose', from: selfAgent, taskId: flags.task, input: { name: flags.name, slug: flags.slug, description: flags.description ?? '', manifest: parseObject(flags.manifest, '--manifest'), changeSummary: flags.summary ?? null } });
        out(JSON.stringify(data, null, 2)); return 0;
      }
      if (action === 'update') {
        if (!toolId || !flags.manifest) throw new Error('tool update exige toolId, --manifest e --task.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/tools', { operation: 'update', from: selfAgent, taskId: flags.task, toolId, input: { ...(flags.name ? { name: flags.name } : {}), ...(flags.description ? { description: flags.description } : {}), manifest: parseObject(flags.manifest, '--manifest'), changeSummary: flags.summary ?? null } });
        out(JSON.stringify(data, null, 2)); return 0;
      }
      if (action === 'execute') {
        if (!toolId || !flags.idempotency) throw new Error('tool execute exige toolId, --task e --idempotency.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/tools', { operation: 'execute', from: selfAgent, taskId: flags.task, toolId, input: { input: parseObject(flags.input, '--input'), idempotencyKey: flags.idempotency, dryRun: Boolean(flags['dry-run']) } });
        out(JSON.stringify(data, null, 2)); return 0;
      }
      throw new Error('Uso: orkestrai tool <list|propose|update|execute> ...');
    }
    case 'git': {
      const [action, operation] = rest;
      if (action === 'status') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/git');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`${data.status.branch ?? '(detached)'} · ${data.status.changes.length} changes · ${data.commits.length} commits loaded`);
          for (const change of data.status.changes) out(`- ${change.staged ? 'staged' : 'working'} ${change.status} ${change.path}`);
        }
        return 0;
      }
      const input = {
        operation,
        ref: flags.ref,
        name: flags.name,
        remote: flags.remote,
        message: flags.message,
        force: Boolean(flags.force),
        setUpstream: Boolean(flags['set-upstream']),
      };
      if (!operation) throw new Error('Uso: orkestrai git <preview|execute> <operation> ...');
      if (action === 'preview') {
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/git/preview', input);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(data.summary);
          out(data.command.join(' '));
          out(`revision=${data.revision}${data.confirmationRequired ? ' · confirmation required' : ''}`);
        }
        return 0;
      }
      if (action === 'execute') {
        if (!selfAgent) throw new Error('identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        if (!flags.revision || !flags.task) throw new Error('git execute exige --revision <sha256> e --task <taskId>.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/git/execute', {
          ...input,
          expectedRevision: flags.revision,
          confirmed: Boolean(flags.confirm),
          taskId: flags.task,
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.output || `${operation} completed.`);
        return 0;
      }
      throw new Error('Uso: orkestrai git <status|preview|execute> ...');
    }
    case 'graph': {
      const [action, value, ...queryParts] = rest;
      if (action === 'metrics') {
        out(JSON.stringify(await bridge(config, 'GET', '/api/agent-room/bridge/code-graph/metrics'), null, 2));
        return 0;
      }

      if (action === 'status') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/code-graph');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.projects?.length) out('(no code repositories registered)');
        else for (const project of data.projects) {
          out(`- ${project.name}: ${project.status} · ${project.stats.files} files · ${project.stats.symbols} symbols · ${project.stats.edges} relationships`);
        }
        return 0;
      }
      if (action === 'index') {
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/code-graph', {
          projectIds: flags.project ? [String(flags.project)] : undefined,
          force: Boolean(flags.force),
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Code graph indexed: ${data.stats.files} files · ${data.stats.symbols} symbols · ${data.stats.edges} relationships.`);
        return 0;
      }
      if (action === 'changes') {
        const params = new URLSearchParams();
        if (flags.depth) params.set('depth', String(flags.depth));
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/changes?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          const changedFiles = data.scopes.reduce((total, scope) => total + scope.files.length, 0);
          out(`${changedFiles} changed files · ${data.impact.nodes.length} affected symbols · ${data.likelyTests.length} likely tests · ${data.conflicts.length} Floor conflicts${data.truncated ? ' · truncated' : ''}`);
          for (const conflict of data.conflicts) out(`- ${conflict.severity}: ${conflict.leftFloorName} ↔ ${conflict.rightFloorName}`);
        }
        return 0;
      }
      if (action === 'context') {
        const symbolIds = String(flags.symbols ?? value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
        const selection = {
          symbolIds: symbolIds.length ? symbolIds : undefined,
          scopeId: flags.scope ? String(flags.scope) : undefined,
          findingId: flags.finding ? String(flags.finding) : undefined,
        };
        if (!selection.symbolIds && !selection.scopeId && !selection.findingId) {
          throw new Error('Usage: orkestrai graph context <symbolIds-csv> [--scope <scopeId>] [--finding <findingId>] [--purpose <purpose>] [--tokens <n>]');
        }
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/code-graph/context', {
          selection,
          purpose: flags.purpose ?? 'investigate',
          maxTokens: flags.tokens ? Number(flags.tokens) : 4000,
          depth: flags.depth ? Number(flags.depth) : 2,
          includeSource: !flags['no-source'],
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.markdown);
        return 0;
      }
      if (action === 'operations') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/code-graph/operations');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`Operations: ${data.agents.length} agents · ${data.graph.nodes.length} active symbols · ${data.conflicts.length} conflicts.`);
          for (const conflict of data.conflicts) out(`- ${conflict.severity}: ${conflict.sharedSymbolIds.length} symbols · ${conflict.sharedPaths.join(', ')}`);
        }
        return 0;
      }
      if (action === 'explain') {
        if (!value) throw new Error('Usage: orkestrai graph explain <edgeId>');
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/relationships/${encodeURIComponent(value)}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`${data.summary}\n${data.classification} · confidence ${data.provenance.confidence}${data.provenance.runtimeOnly ? ' · runtime-only' : ''}`);
        return 0;
      }
      if (action === 'locate') {
        const line = Number(queryParts[0]);
        if (!value || !Number.isInteger(line) || line < 1) throw new Error('Usage: orkestrai graph locate <path> <line>');
        const params = new URLSearchParams({ path: value, line: String(line) });
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/locate?${params}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'revisions') {
        const params = new URLSearchParams();
        if (value) params.set('projectId', value);
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/revisions?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else for (const revision of data) out(`- ${revision.projectName} #${revision.sequence}${revision.current ? ' [current]' : ''} ${revision.gitHead ?? revision.sourceHash.slice(0, 10)} (${revision.id})`);
        return 0;
      }
      if (action === 'compare') {
        if (!value) throw new Error('Usage: orkestrai graph compare <projectId> [fromRevision] [toRevision]');
        const params = new URLSearchParams({ projectId: value });
        if (queryParts[0]) params.set('from', queryParts[0]);
        if (queryParts[1]) params.set('to', queryParts[1]);
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/compare?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Revision comparison: symbols +${data.added.length} · -${data.removed.length} · ~${data.modified.length}; relationships +${data.relationships.added.length} · -${data.relationships.removed.length} · ~${data.relationships.modified.length}${data.truncated ? ' · truncated' : ''}.`);
        return 0;
      }
      if (action === 'investigation') {
        if (!value || value === 'list') {
          const data = await bridge(config, 'GET', '/api/agent-room/bridge/code-graph/investigations');
          if (flags.json) out(JSON.stringify(data, null, 2));
          else if (!data.length) out('(no saved investigations)');
          else for (const item of data) out(`- ${item.name} (${item.id}) · ${item.state.viewMode}`);
          return 0;
        }
        if (value === 'read') {
          if (!queryParts[0]) throw new Error('Usage: orkestrai graph investigation read <id>');
          out(JSON.stringify(await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/investigations/${encodeURIComponent(queryParts[0])}`), null, 2));
          return 0;
        }
        if (value === 'save') {
          const name = String(flags.name ?? queryParts[0] ?? '').trim();
          if (!name || !flags.state) throw new Error('Usage: orkestrai graph investigation save <name> --state <json> [--id <uuid>]');
          const body = { name, state: JSON.parse(String(flags.state)) };
          const data = flags.id
            ? await bridge(config, 'PATCH', `/api/agent-room/bridge/code-graph/investigations/${encodeURIComponent(String(flags.id))}`, body)
            : await bridge(config, 'POST', '/api/agent-room/bridge/code-graph/investigations', body);
          out(flags.json ? JSON.stringify(data, null, 2) : `Investigation saved: ${data.name} (${data.id})`);
          return 0;
        }
        if (value === 'delete') {
          if (!queryParts[0]) throw new Error('Usage: orkestrai graph investigation delete <id>');
          await bridge(config, 'DELETE', `/api/agent-room/bridge/code-graph/investigations/${encodeURIComponent(queryParts[0])}`);
          out('Investigation deleted.');
          return 0;
        }
      }
      if (action === 'handoff') {
        const kind = value;
        if (!['review', 'task', 'leader', 'agent', 'council'].includes(kind)) throw new Error('Usage: orkestrai graph handoff <review|task|leader|agent|council> ...');
        const legacyScope = /^(?:workspace|floor:[0-9a-f-]{36})$/i.test(queryParts[0] ?? '') ? queryParts.shift() : undefined;
        const title = String(flags.title ?? queryParts.join(' ')).trim();
        const scopeId = flags.scope ? String(flags.scope) : legacyScope;
        const symbolIds = String(flags.symbols ?? '').split(',').map((item) => item.trim()).filter(Boolean);
        const context = symbolIds.length || scopeId || flags.finding ? {
          selection: { symbolIds: symbolIds.length ? symbolIds : undefined, scopeId, findingId: flags.finding ? String(flags.finding) : undefined },
          purpose: flags.purpose ?? 'implement',
          maxTokens: flags.tokens ? Number(flags.tokens) : 4000,
          depth: flags.depth ? Number(flags.depth) : 2,
          includeSource: !flags['no-source'],
        } : undefined;
        if (!title) throw new Error('Provide a handoff title with positional text or --title.');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/code-graph/handoffs', {
          kind,
          scopeId,
          title,
          locale: flags.locale ?? 'en',
          context,
          targetNodeId: flags.target,
          targetNodeIds: flags.targets ? String(flags.targets).split(',').map((item) => item.trim()).filter(Boolean) : undefined,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`${data.artifact.type ?? data.kind} created: ${data.artifact.title} (${data.artifact.id})`);
        return 0;
      }
      if (action === 'contracts') {
        const params = new URLSearchParams();
        if (flags.limit) params.set('limit', flags.limit);
        params.set('includeGraph', flags.graph ? 'true' : 'false');
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/contracts?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`Contracts: ${data.endpoints.length} endpoints · ${data.requests.length} requests · ${data.matches.length} matches · ${data.conflicts.length} conflicts`);
          for (const conflict of data.conflicts.slice(0, 20)) out(`  conflict ${conflict.method} ${conflict.path}: ${conflict.projectNames.join(', ')}`);
        }
        return 0;
      }
      if (action === 'quality') {
        const params = new URLSearchParams();
        if (flags.limit) params.set('limit', String(flags.limit));
        params.set('includeGraph', flags.graph ? 'true' : 'false');
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/quality?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`Quality: ${data.counts.findings} findings · ${data.counts.errors} errors · ${data.counts.warnings} warnings · ${data.dataFlow.resources.length} resources${data.truncated ? ' · truncated' : ''}`);
          for (const item of data.findings.slice(0, 20)) out(`  ${item.severity} ${item.rule}: ${item.paths.join(', ') || item.projectNames.join(', ')} (${item.confidence}%)`);
        }
        return 0;
      }
      if (action === 'semantic') {
        if (!value || value === 'status') {
          const data = await bridge(config, 'GET', '/api/agent-room/bridge/code-graph/semantic');
          if (flags.json) out(JSON.stringify(data, null, 2));
          else out(`Semantic index: ${data.state} · ${data.indexedSymbols}/${data.totalSymbols} symbols · ${data.model}`);
          return 0;
        }
        if (value === 'build' || value === 'clear') {
          const data = await bridge(config, 'POST', '/api/agent-room/bridge/code-graph/semantic', { action: value });
          if (flags.json) out(JSON.stringify(data, null, 2));
          else out(`Semantic index: ${data.state} · ${data.indexedSymbols}/${data.totalSymbols} symbols.`);
          return 0;
        }
        if (value === 'search') {
          const query = queryParts.join(' ').trim();
          if (!query) throw new Error('Usage: orkestrai graph semantic search <query> [--project <uuid>] [--kinds <csv>]');
          const params = new URLSearchParams({ q: query });
          if (flags.project) params.set('projectId', String(flags.project));
          if (flags.kinds) params.set('kinds', String(flags.kinds));
          if (flags.limit) params.set('limit', String(flags.limit));
          const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/semantic?${params}`);
          if (flags.json) out(JSON.stringify(data, null, 2));
          else if (!data.length) out('(no semantic matches)');
          else for (const match of data) out(`- ${match.score}% ${match.symbol.kind} ${match.symbol.qualifiedName} · ${match.symbol.path ?? ''} (${match.symbol.id})`);
          return 0;
        }
      }
      if (action === 'evidence') {
        if (value === 'import') {
          const [projectId, path] = queryParts;
          if (!projectId || !path) throw new Error('Usage: orkestrai graph evidence import <projectId> <relative-path> [--kind auto|coverage|test|trace] [--label <label>]');
          const data = await bridge(config, 'POST', '/api/agent-room/bridge/code-graph/evidence', {
            projectId,
            path,
            kind: flags.kind ?? 'auto',
            label: flags.label,
          });
          if (flags.json) out(JSON.stringify(data, null, 2));
          else out(`Evidence imported: ${data.label} · ${data.stats.coveredSymbols} covered · ${data.stats.failures} failures · ${data.stats.observedCalls} observed calls.`);
          return 0;
        }
        const params = new URLSearchParams();
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/evidence?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Runtime evidence: ${data.counts.runs} runs · ${data.counts.coveredSymbols} covered · ${data.counts.failures} failures · ${data.counts.observedCalls} observed calls · ${data.counts.runtimeOnlyCalls} runtime-only.`);
        return 0;
      }
      if (action === 'search') {
        const query = [value, ...queryParts].filter(Boolean).join(' ').trim();
        if (!query) throw new Error('Usage: orkestrai graph search <query> [--kinds <csv>]');
        const params = new URLSearchParams({ q: query });
        if (flags.project) params.set('projectId', String(flags.project));
        if (flags.kinds) params.set('kinds', String(flags.kinds));
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/search?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.length) out('(no matching symbols)');
        else for (const symbol of data) out(`- ${symbol.kind} ${symbol.qualifiedName} · ${symbol.projectName ?? ''}/${symbol.path ?? ''}:${symbol.startLine ?? 1} (${symbol.id})`);
        return 0;
      }
      if (action === 'symbol' && value) {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/symbols/${encodeURIComponent(value)}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'neighbors' && value) {
        const params = new URLSearchParams();
        if (flags.direction) params.set('direction', String(flags.direction));
        if (flags.depth) params.set('depth', String(flags.depth));
        if (flags.kinds) params.set('kinds', String(flags.kinds));
        if (flags.limit) params.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/code-graph/symbols/${encodeURIComponent(value)}/graph?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`${data.nodes.length} symbols · ${data.edges.length} relationships${data.truncated ? ' · truncated' : ''}`);
          for (const symbol of data.nodes) out(`- ${symbol.kind} ${symbol.qualifiedName} (${symbol.id})`);
        }
        return 0;
      }
      throw new Error('Usage: orkestrai graph <status|index|changes|contracts|quality|semantic|evidence|handoff|search|symbol|neighbors> ...');
    }
    case 'knowledge': case 'learning': {
      const [action = 'search', ...values] = rest;
      const name = `${command}_${action === 'list' ? 'search' : action}`;
      /** @type {Record<string, unknown>} */
      const options = { ...flags };
      if (!KNOWLEDGE_TOOLS.some(tool => tool.name === name)) throw new Error('Usage: orkestrai knowledge <search|read|attach|refresh|tags> or learning <search|reflect|skip> [--file command.json]');
      let args = options.file ? JSON.parse(readFileSync(resolve(cwd, String(options.file)), 'utf8')) : {};
      if (name === 'knowledge_search') args = { ...args, query: values.join(' ') || args.query, ...(options.kind ? { kind: options.kind } : {}), ...(options.tag ? { tag: options.tag } : {}) };
      if (name === 'knowledge_read') args.id = values[0];
      if (name === 'knowledge_create' && options.title) args.title = options.title;
      if (name === 'learning_search') args = { ...args, query: values.join(' ') || args.query, ...(options.limit ? { limit: Number(options.limit) } : {}) };
      if (name === 'knowledge_attach') args = { ...args, path: values[0] ?? args.path, ...(options.title ? { title: options.title } : {}) };
      if (name === 'knowledge_tags') args = { ...args, nodeId: values[0] ?? args.nodeId, tags: options.tags ? String(options.tags).split(',').map(tag => tag.trim()).filter(Boolean) : args.tags ?? [] };
      out(JSON.stringify(await knowledgeCall(name, args, selfAgent, (method, path, body) => bridge(config, method, path, body)), null, 2));
      return 0;
    }
    case 'memory': {
      const [action, idOrTitle, ...values] = rest;
      if (action === 'list') {
        const query = [idOrTitle, ...values].filter(Boolean).join(' ');
        const params = new URLSearchParams();
        if (query) params.set('q', query);
        if (flags.history) params.set('history', '1');
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/memory?${params}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (!data.length) out('(nenhuma memoria encontrada)');
        else for (const item of data) out(`- ${item.title} [${item.kind}] v${item.revision} (${item.id})`);
        return 0;
      }
      if (action === 'add') {
        if (!idOrTitle || !flags.content || !flags['source-label']) throw new Error('Uso: orkestrai memory add <titulo> --content <texto> --source-label <fonte> [...]');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/memory', {
          title: idOrTitle, content: String(flags.content), kind: flags.kind ?? 'fact', confidence: Number(flags.confidence ?? 100), pinned: Boolean(flags.pin),
          tags: String(flags.tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean), createdByNodeId: selfAgent?.length === 36 ? selfAgent : null,
          sources: [{ type: flags['source-type'] ?? 'user', sourceId: flags['source-id'] ?? null, label: String(flags['source-label']), uri: flags['source-uri'] ?? null, excerpt: flags['source-excerpt'] ?? null }],
        });
        if (flags.json) out(JSON.stringify(data, null, 2)); else out(`Memoria salva: ${data.title} v${data.revision} (${data.id})`);
        return 0;
      }
      if (action === 'revise') {
        if (!idOrTitle || !flags.title || !flags.content || !flags.kind || !flags.sources || !flags['base-revision'] || !flags['base-updated-at']) throw new Error('Uso: orkestrai memory revise <id> --title ... --content ... --kind ... --sources <json> --base-revision <n> --base-updated-at <iso>');
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/memory/${encodeURIComponent(idOrTitle)}`, {
          title: String(flags.title), content: String(flags.content), kind: flags.kind, confidence: Number(flags.confidence ?? 100), pinned: Boolean(flags.pin),
          tags: String(flags.tags ?? '').split(',').map((tag) => tag.trim()).filter(Boolean), createdByNodeId: selfAgent?.length === 36 ? selfAgent : null,
          sources: JSON.parse(String(flags.sources)), baseRevision: Number(flags['base-revision']), baseUpdatedAt: String(flags['base-updated-at']),
        });
        if (flags.json) out(JSON.stringify(data, null, 2)); else out(`Memoria revisada: ${data.title} v${data.revision}`);
        return 0;
      }
      if (action === 'archive') {
        if (!idOrTitle) throw new Error('Uso: orkestrai memory archive <id>');
        const data = await bridge(config, 'DELETE', `/api/agent-room/bridge/memory/${encodeURIComponent(idOrTitle)}`);
        if (flags.json) out(JSON.stringify(data, null, 2)); else out(`Memoria arquivada: ${data.title}`);
        return 0;
      }
      throw new Error('Uso: orkestrai memory <list|add|revise|archive> ...');
    }
    case 'role': {
      const [action, name, ...values] = rest;
      if (action === 'show') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/roles' + (name ? '?name=' + encodeURIComponent(name) : ''));
        if (flags.json) {
          out(JSON.stringify(data, null, 2));
        } else if (Array.isArray(data)) {
          for (const role of data) out('- ' + role.name + ' [' + role.slug + '] (' + role.prompt.length + ' chars)');
        } else {
          out(data.prompt || '(prompt vazio)');
        }
        return 0;
      }
      if (action === 'write') {
        if (!name) throw new Error('Uso: orkestrai role write <nome> <prompt>');
        await bridge(config, 'POST', '/api/agent-room/bridge/roles', { name, prompt: values.join(' ') });
        out('Responsabilidade "' + name + '" salva.');
        return 0;
      }
      if (action === 'edit') {
        if (!name || !values[0]) throw new Error('Uso: orkestrai role edit <nome> <trecho-antigo> <trecho-novo>');
        await bridge(config, 'PATCH', '/api/agent-room/bridge/roles', { name, old: values[0], new: values.slice(1).join(' ') });
        out('Responsabilidade "' + name + '" editada.');
        return 0;
      }
      throw new Error('Uso: orkestrai role <show|write|edit> ...');
    }
    case 'huddle': {
      const [action, huddleId, ...values] = rest;
      if (action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/huddles');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else for (const item of data.huddles ?? []) out(`- ${item.title} (${item.id}) [${item.status}] ${item.turnCount} turnos`);
        return 0;
      }
      if (action === 'say') {
        if (!selfAgent || !huddleId || !values.length) throw new Error('Uso: orkestrai huddle say <huddleId> <mensagem>');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/huddles/${encodeURIComponent(huddleId)}/turns`, { from: selfAgent, text: values.join(' ') });
        if (flags.json) out(JSON.stringify(data, null, 2)); else out(`Fala registrada no huddle ${data.title}.`);
        return 0;
      }
      throw new Error('Uso: orkestrai huddle <list|say> ...');
    }
    case 'bot': {
      const [action] = rest;
      const botFlags = /** @type {Record<string, any>} */ (flags);
      if (action === 'list') {
        out(JSON.stringify(await bridge(config, 'GET', '/api/agent-room/bridge/bots'), null, 2));
        return 0;
      }
      if (action === 'knowledge') {
        const [, sub, ...values] = rest;
        const command = /** @type {Record<string, string>} */ ({ list: 'knowledge_list', add: 'knowledge_add', remove: 'knowledge_remove', reprocess: 'knowledge_reprocess', search: 'knowledge_search' })[sub];
        if (!command) throw new Error('Use: orkestrai bot knowledge <list|add|remove|reprocess|search> [--bot <botId>] [--task <id>] [<path>|<fileId>|<query>] [--limit <n>] [--input <json>]');
        const input = botFlags.input ? JSON.parse(String(botFlags.input)) : {};
        if (sub === 'add' && values[0]) input.path ??= values[0];
        if ((sub === 'remove' || sub === 'reprocess') && values[0]) input.fileId ??= values[0];
        if (sub === 'search' && values.length) input.query ??= values.join(' ');
        if (sub === 'search' && botFlags.limit) input.limit ??= Number(botFlags.limit);
        // Reads need only the live identity; changing the knowledge base needs an assigned active task.
        if (['add', 'remove', 'reprocess'].includes(sub) && !botFlags.task) throw new Error(`Use: orkestrai bot knowledge ${sub} ... --task <id>`);
        const nodeId = input.nodeId ?? (botFlags.bot ? String(botFlags.bot) : selfAgent);
        out(JSON.stringify(await bridge(config, 'POST', '/api/agent-room/bridge/bots', { ...(botFlags.task ? { taskId: String(botFlags.task) } : {}), input: { ...input, nodeId, command } }), null, 2));
        return 0;
      }
      if (action === 'memory') {
        // A personal bot's own long-term memory: only that bot reads or changes it, without a task.
        const [, sub, ...values] = rest;
        const command = /** @type {Record<string, string>} */ ({ search: 'memory_search', save: 'memory_save', forget: 'memory_forget' })[sub];
        if (!command || !selfAgent) throw new Error('Use (inside a personal bot): orkestrai bot memory search <query> | save --kind fact|procedure --title <t> <content> | forget <memoryId>');
        const input = botFlags.input ? JSON.parse(String(botFlags.input)) : {};
        if (sub === 'search') { input.query ??= values.join(' '); if (botFlags.limit) input.limit ??= Number(botFlags.limit); }
        if (sub === 'save') { input.kind ??= String(botFlags.kind ?? 'fact'); if (botFlags.title) input.title ??= String(botFlags.title); if (values.length) input.content ??= values.join(' '); }
        if (sub === 'forget' && values[0]) input.id ??= values[0];
        out(JSON.stringify(await bridge(config, 'POST', '/api/agent-room/bridge/bots', { input: { ...input, nodeId: selfAgent, command } }), null, 2));
        return 0;
      }
      if (action === 'requests' || action === 'usage') {
        // Read-only and task-free; agent identities receive redacted metadata without message text.
        const input = botFlags.input ? JSON.parse(String(botFlags.input)) : {};
        const nodeId = String(botFlags.bot ?? input.nodeId ?? '');
        const requestId = botFlags.request ?? input.requestId;
        if (!nodeId) throw new Error('Use: orkestrai bot requests --bot <nodeId> [--filter all|in_progress|completed|failed] [--limit <1-50>] [--cursor <cursor>] [--request <requestId>] | orkestrai bot usage --bot <nodeId>');
        const command = action === 'usage' ? { command: 'usage', nodeId }
          : requestId ? { command: 'service_request', nodeId, requestId: String(requestId) }
          : { command: 'service_requests', nodeId,
            ...(botFlags.filter ?? input.filter ? { filter: String(botFlags.filter ?? input.filter) } : {}),
            ...(botFlags.limit ?? input.limit ? { limit: Number(botFlags.limit ?? input.limit) } : {}),
            ...(botFlags.cursor ?? input.cursor ? { cursor: String(botFlags.cursor ?? input.cursor) } : {}) };
        out(JSON.stringify(await bridge(config, 'POST', '/api/agent-room/bridge/bots', { input: command }), null, 2));
        return 0;
      }
      if ((!botFlags.task && !['group_post', 'group_send', 'preset_list', 'owner_senders', 'notify', 'notification_status', 'workflow_list', 'workflow_start', 'chat_targets', 'chat_send', 'export'].includes(action)) || (!botFlags.input && action !== 'preset_list')) throw new Error('Use: orkestrai bot <notify|notification_status|history_delete|history_clear|workflow_list|workflow_start|chat_targets|chat_send|workflow_cancel|repair_artifact_delivery|create|export|import|update|remove|group_create|group_update|group_archive|group_send|group_post|connect|set_binding|disconnect|whatsapp_start|whatsapp_reconnect|whatsapp_disconnect|channel_targets|slack_manifest|preset_list|owner_senders|safety_options|safety_update|business_hours_update|conversation_takeover> [--task <id>] --input <json> (import also takes --file <bot.orkestrai-bot.json>; export takes --out <file>)');
      const input = JSON.parse(String(botFlags.input ?? '{}'));
      if (action === 'import' && botFlags.file) {
        // The server validates the document strictly; the CLI only bounds and parses the local file.
        const path = resolve(cwd, String(botFlags.file));
        if (statSync(path).size > BOT_FILE_MAX_BYTES) throw new Error('The bot file is too large.');
        input.document = JSON.parse(readFileSync(path, 'utf8'));
      }
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/bots', { ...(botFlags.task ? { taskId: String(botFlags.task) } : {}), input: { ...input, command: action } });
      if (action === 'export' && botFlags.out && data?.document) {
        const path = resolve(cwd, String(botFlags.out));
        writeFileSync(path, `${JSON.stringify(data.document, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
        out(`Bot file written to ${path}. It includes the bot's private instructions; channels, accounts, phone numbers, approved actions, history and secrets are never exported.`);
        return 0;
      }
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'canvas': {
      const [action] = rest;
      if (action === 'list') {
        const query = new URLSearchParams();
        if (flags.archived) query.set('includeArchived', 'true');
        if (flags.after) query.set('afterId', String(flags.after));
        if (flags.limit) query.set('limit', String(flags.limit));
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/canvas${query.size ? `?${query}` : ''}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      const command = { layout: 'layout', 'portal-hosts': 'configure_portal_hosts', shell: 'create_shell', 'shell-update': 'update_shell', 'shell-restart': 'restart_shell', 'remove-images': 'remove_images', archive: 'archive_note', restore: 'restore_note' }[action];
      if (!command || !selfAgent || !flags.task || !flags.input) throw new Error('Use: orkestrai canvas <layout|portal-hosts|shell|shell-update|shell-restart|remove-images|archive|restore> --task <id> --input <json>');
      const input = JSON.parse(String(flags.input));
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/canvas', { from: selfAgent, taskId: String(flags.task), input: { ...input, command } });
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'note': {
      const [action, nodeId, ...values] = rest;
      if (action === 'create') {
        const title = [nodeId, ...values].join(' ');
        if (!title) throw new Error('Uso: orkestrai note create <titulo> [--content <texto>] [--connect <agente|all>]');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/notes', {
          title,
          content: flags.content,
          from: selfAgent,
          connect: flags.connect,
        });
        out(`Nota criada: "${data.title}" (${data.nodeId})${data.connectedTo ? ` — conectada a ${data.connectedTo}` : ''}`);
        return 0;
      }
      if (!action || !nodeId) throw new Error('Uso: orkestrai note <read|write|edit|create> ...');
      if (action === 'read') {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/notes/${nodeId}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.content);
        return 0;
      }
      if (action === 'write') {
        const content = values.join(' ');
        const data = await bridge(config, 'PUT', `/api/agent-room/bridge/notes/${nodeId}`, { content });
        out(`Nota ${data.nodeId} atualizada (${data.written} caracteres).`);
        return 0;
      }
      if (action === 'edit') {
        const [oldText, newText] = [values[0], values.slice(1).join(' ')];
        if (!oldText) throw new Error('Uso: orkestrai note edit <nodeId> <trecho-antigo> <trecho-novo>');
        await bridge(config, 'PATCH', `/api/agent-room/bridge/notes/${nodeId}`, { old: oldText, new: newText });
        out(`Nota ${nodeId} editada.`);
        return 0;
      }
      throw new Error(`Acao de nota desconhecida: ${action}`);
    }
    case 'leadership': {
      const path = '/api/agent-room/bridge/leadership';
      const data = !rest.length || rest[0] === 'status'
        ? await bridge(config, 'GET', path)
        : await bridge(config, 'POST', path, { input: leadershipCliInput(rest, /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (flags))), from: selfAgent });
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'adventure': {
      const [action = 'status', ...values] = rest;
      const usage = 'Uso: orkestrai adventure [status] | adventure equip-best | adventure act \'<json>\'';
      const read = () => bridge(config, 'GET', `/api/agent-room/bridge/adventure${selfAgent ? `?from=${encodeURIComponent(selfAgent)}` : ''}`);
      let data;
      if (action === 'status') data = await read();
      else if (action === 'equip-best' || action === 'act') {
        if (!selfAgent) throw new Error('A Aventura precisa da identidade do agente (ORKESTRAI_NODE_ID ou --from).');
        let payload;
        if (action === 'equip-best') {
          const view = await read();
          if (!view.you) throw new Error('Voce ainda nao tem um heroi na guilda.');
          payload = { type: 'auto-equip', heroId: view.you.heroId };
        } else {
          try { payload = JSON.parse(values.join(' ')); } catch { throw new Error(usage); }
        }
        const done = await bridge(config, 'POST', '/api/agent-room/bridge/adventure/actions', { action: payload, from: selfAgent });
        if (flags.json) { out(JSON.stringify(done, null, 2)); return 0; }
        data = done.view;
        out(`Feito: ${payload.type}${done.result !== null && done.result !== undefined ? ` — ${JSON.stringify(done.result)}` : ''}`);
      } else throw new Error(usage);
      if (flags.json && action === 'status') { out(JSON.stringify(data, null, 2)); return 0; }
      out(`Aventura — ${data.position.difficulty} ${data.position.act}-${data.position.stage} · ouro ${data.gold} · baus ${Object.values(data.chests).reduce((sum, count) => sum + count, 0)} · mochila ${data.inventory.items}/${data.inventory.capacity}`);
      for (const hero of data.heroes) {
        out(`  ${hero.yours ? '*' : ' '} ${hero.name} — ${hero.classId} nv ${hero.level}${hero.paragon ? ` P${hero.paragon}` : ''} · poder ${hero.power}${hero.agent ? ` · ${hero.agent}` : ' · descansando'}${hero.freeSkillPoints ? ` · ${hero.freeSkillPoints} pontos livres` : ''}`);
      }
      if (data.you) out(`  Seu heroi (${data.you.heroId}): ${data.you.gear.length} pecas · ativas ${data.you.actives.join(', ') || '-'}`);
      return 0;
    }
    case 'checklist': {
      const [action, node, ...values] = rest;
      const usage = 'Uso: orkestrai checklist read <no> | add <no> <texto> | check|uncheck <no> <itemId> | edit <no> <itemId> <texto> | remove <no> <itemId>';
      if (!action || !node) throw new Error(usage);
      const path = `/api/agent-room/bridge/checklists/${encodeURIComponent(node)}`;
      let operation;
      if (action === 'add') operation = { op: 'add', text: values.join(' ') };
      else if (action === 'check' || action === 'uncheck') operation = { op: 'set', itemId: values[0], done: action === 'check' };
      else if (action === 'edit') operation = { op: 'edit', itemId: values[0], text: values.slice(1).join(' ') };
      else if (action === 'remove') operation = { op: 'remove', itemId: values[0] };
      else if (action !== 'read') throw new Error(usage);
      const data = operation
        ? await bridge(config, 'POST', path, { operations: [operation], from: selfAgent })
        : await bridge(config, 'GET', path);
      if (flags.json) out(JSON.stringify(data, null, 2));
      else {
        const done = data.items.filter((item) => item.done).length;
        out(`${data.title || 'Checklist'} (${data.nodeId}) — ${done}/${data.items.length}`);
        for (const item of data.items) out(`  [${item.done ? 'x' : ' '}] ${item.text}  (${item.id})`);
      }
      return 0;
    }
    case 'calendar': {
      const [action, node, ...values] = rest;
      const usage = 'Uso: orkestrai calendar read <no> | add <no> --date AAAA-MM-DD [--time HH:MM] [--notes <texto>] <titulo> | edit <no> <eventId> [--title] [--date] [--time HH:MM|dia-todo] [--notes] | remove <no> <eventId>';
      if (!action || !node) throw new Error(usage);
      const path = `/api/agent-room/bridge/calendars/${encodeURIComponent(node)}`;
      const time = typeof flags.time === 'string' ? (flags.time === 'dia-todo' ? null : flags.time) : undefined;
      let operation;
      if (action === 'add') {
        operation = { op: 'add', title: values.join(' '), date: flags.date, ...(time ? { time } : {}), ...(typeof flags.notes === 'string' ? { notes: flags.notes } : {}) };
      } else if (action === 'edit') {
        operation = {
          op: 'edit', eventId: values[0],
          ...(typeof flags.title === 'string' ? { title: flags.title } : {}),
          ...(typeof flags.date === 'string' ? { date: flags.date } : {}),
          ...(time !== undefined ? { time } : {}),
          ...(typeof flags.notes === 'string' ? { notes: flags.notes } : {}),
        };
      } else if (action === 'remove') operation = { op: 'remove', eventId: values[0] };
      else if (action !== 'read') throw new Error(usage);
      const data = operation
        ? await bridge(config, 'POST', path, { operations: [operation], from: selfAgent })
        : await bridge(config, 'GET', path);
      if (flags.json) out(JSON.stringify(data, null, 2));
      else {
        out(`${data.title || 'Calendario'} (${data.nodeId}) — ${data.events.length} eventos`);
        for (const event of data.events) out(`  ${event.date} ${event.time ?? 'dia todo'}  ${event.title}  (${event.id})${event.notes ? ` — ${event.notes}` : ''}`);
      }
      return 0;
    }
    case 'api': {
      const [action, nodeId, requestId] = rest;
      if (action === 'list') {
        const query = selfAgent ? `?agentNodeId=${encodeURIComponent(selfAgent)}` : '';
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/api-clients${query}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          for (const client of data) {
            out(`- ${client.title} (${client.nodeId})`);
            for (const request of client.requests ?? []) out(`  ${request.method} ${request.name} (${request.requestId}) ${request.url}`);
          }
          if (!data.length) out('(nenhum cliente de API conectado)');
        }
        return 0;
      }
      if (action === 'read' && nodeId) {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}?agentNodeId=${encodeURIComponent(selfAgent ?? '')}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'import' && nodeId) {
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/api-clients/import', {
          path: nodeId,
          kind: flags.kind ?? 'auto',
          nodeId: flags.node,
          title: flags.title,
          syncMode: flags.manual ? 'manual' : 'watch',
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Colecao vinculada: ${data.title} (${data.nodeId}) · ${data.repository?.path ?? nodeId}`);
        return 0;
      }
      if (action === 'create') {
        if (!nodeId || !flags.file) throw new Error('Uso: orkestrai api create <titulo> --file <collection.json>');
        const document = JSON.parse(readFileSync(resolve(cwd, String(flags.file)), 'utf8'));
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/api-clients', { title: nodeId, collection: apiCollectionFromDocument(document), from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Cliente de API criado: ${data.title} (${data.nodeId})`);
        return 0;
      }
      if (action === 'replace' && nodeId) {
        if (!flags.file || !flags.fingerprint) throw new Error('Uso: orkestrai api replace <nodeId> --file <collection.json> --fingerprint <sha256> [--title <titulo>]');
        const document = JSON.parse(readFileSync(resolve(cwd, String(flags.file)), 'utf8'));
        const data = await bridge(config, 'PUT', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}`, {
          title: flags.title,
          baseFingerprint: flags.fingerprint,
          collection: apiCollectionFromDocument(document),
          syncToSource: !flags['no-sync'],
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Cliente de API atualizado: ${data.title} (${data.fingerprint})`);
        return 0;
      }
      if (action === 'sync-status' && nodeId) {
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}/sync`, { action: 'status', from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`${data.sourceKind ?? 'colecao'} · origem ${data.sourceChanged ? 'alterada' : 'atual'} · Orkestrai ${data.localChanged ? 'alterado' : 'atual'}${data.conflict ? ' · CONFLITO' : ''}`);
        return 0;
      }
      if ((action === 'pull' || action === 'push') && nodeId) {
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}/sync`, {
          action,
          ...(flags.force ? { resolution: action === 'pull' ? 'filesystem' : 'orkestrai' } : {}),
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.status === 'conflict' ? 'Conflito de sincronizacao: revise o status antes de forcar.' : `Colecao sincronizada (${action}).`);
        return data.status === 'conflict' ? 2 : 0;
      }
      if (action === 'export' && nodeId && ['bruno', 'postman'].includes(requestId)) {
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}/export`, {
          kind: requestId,
          path: flags.path ?? '.orkestrai/exports',
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Colecao ${requestId} exportada para ${data.path}`);
        return 0;
      }
      if (action === 'run-runner' && nodeId && requestId) {
        const variables = flags.variables ? JSON.parse(String(flags.variables)) : {};
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}/runners/${encodeURIComponent(requestId)}/execute`, {
          variables,
          maxExecutions: flags['max-executions'] ? Number(flags['max-executions']) : 100,
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`${data.runnerName}: ${data.passed ? 'OK' : 'FALHOU'} · ${data.executions} execucoes${data.stopReason ? ` · ${data.stopReason}` : ''}`);
        return data.passed ? 0 : 2;
      }
      if (action === 'run' && nodeId && requestId) {
        let variables = {};
        if (flags.variables) {
          variables = JSON.parse(String(flags.variables));
          if (!variables || Array.isArray(variables) || typeof variables !== 'object') throw new Error('--variables deve ser um objeto JSON.');
        }
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/api-clients/${encodeURIComponent(nodeId)}/execute`, { requestId, variables, from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`${data.status} ${data.statusText} · ${data.durationMs} ms · ${data.size} bytes`);
          if (data.body) out(data.body);
        }
        return data.ok ? 0 : 2;
      }
      throw new Error('Uso: orkestrai api <list|reference|read|import|create|replace|sync-status|pull|push|export|run|run-runner> ...');
    }
    case 'audio':
    case 'video': {
      const [command, id] = rest;
      const { AUDIO_COMMANDS, audioWorkflowInput } = await import('./video-reference.js');
      const audio = positional[0] === 'audio';
      if (audio && !AUDIO_COMMANDS.includes(command)) throw new Error('Unknown audio command.');
      if (!['import', 'sequences', 'recipes', 'brands', 'assets', 'storyboards', 'characters', 'models', 'list', 'read', 'create', 'update', 'preview', 'run', 'cancel', 'retry_download', 'remove'].includes(command)) throw new Error('Unknown video command.');
      const videoFlags = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (flags));
      if (!selfAgent || !videoFlags.task) throw new Error('Video workflows require an active terminal identity and --task.');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/creative-media', {
        command, taskId: String(videoFlags.task),
        ...(id ? ['cancel', 'retry_download'].includes(command) ? { runId: id } : { nodeId: id } : {}),
        ...(audio ? { input: audioWorkflowInput(command, videoFlags.input ? JSON.parse(String(videoFlags.input)) : {}) } : videoFlags.input ? { input: JSON.parse(String(videoFlags.input)) } : {}),
      });
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'image': {
      const [action, nodeId, target] = rest;
      if (action === 'list') {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/image-workflows${flags['include-history'] === true || flags['include-history'] === 'true' ? '?includeHistory=true' : ''}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          for (const workflow of data) out(`- ${workflow.title} [${workflow.status}] (${workflow.nodeId}) · ${workflow.references.length} refs · ${workflow.outputs.length} outputs`);
          if (!data.length) out('(nenhum fluxo de imagem)');
        }
        return 0;
      }
      if (action === 'read' && nodeId) {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}${flags['include-history'] === true || flags['include-history'] === 'true' ? '?includeHistory=true' : ''}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'create') {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/image-workflows', {
          title: flags.title,
          prompt: flags.prompt,
          count: flags.count,
          transparentBackground: flags.transparent === undefined ? undefined : true,
          outputPreset: flags.preset ?? (flags.width || flags.height ? 'custom' : undefined),
          targetWidth: flags.width,
          targetHeight: flags.height,
          outputDirectory: flags.output,
          filePrefix: flags.prefix,
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Fluxo criado e conectado: ${data.title} (${data.nodeId}).`);
        return 0;
      }
      if (action === 'update' && nodeId) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const transparentBackground = flags.opaque ? false : flags.transparent ? true : undefined;
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}`, {
          title: flags.title,
          prompt: flags.prompt,
          count: flags.count,
          transparentBackground,
          outputPreset: flags.preset ?? (flags.width || flags.height ? 'custom' : undefined),
          targetWidth: flags.width,
          targetHeight: flags.height,
          outputDirectory: flags.output,
          filePrefix: flags.prefix,
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Fluxo atualizado: ${data.title} (${data.nodeId}).`);
        return 0;
      }
      if (action === 'connect' && nodeId && target) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/connections`, {
          targetNodeId: target, order: flags.order, from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Node conectado ao fluxo: ${target}.`);
        return 0;
      }
      if (action === 'disconnect' && nodeId && target) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'DELETE', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/connections`, {
          targetNodeId: target, from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.disconnected ? `Node desconectado do fluxo: ${target}.` : 'A conexao nao existia.');
        return 0;
      }
      if (action === 'reference' && nodeId && target) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/references`, {
          path: target, title: flags.title, order: flags.order, from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Referencia adicionada: ${data.reference.path} (${data.reference.nodeId}).`);
        return 0;
      }
      if (action === 'run' && nodeId) {
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}`, {
          prompt: flags.prompt,
          count: flags.count,
          transparentBackground: flags.transparent === undefined ? undefined : Boolean(flags.transparent),
          outputPreset: flags.preset ?? (flags.width || flags.height ? 'custom' : undefined),
          targetWidth: flags.width,
          targetHeight: flags.height,
          outputDirectory: flags.output,
          filePrefix: flags.prefix,
          from: selfAgent,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Run ${data.runId} preparado para image_gen.imagegen. Destinos: ${data.outputPaths.join(', ')}`);
        return 0;
      }
      if (action === 'complete' && nodeId) {
        const [runId, ...outputPaths] = rest.slice(2);
        if (!runId || !outputPaths.length) throw new Error('Uso: orkestrai image complete <nodeId> <runId> <outputPath...>');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/complete`, { runId, outputPaths, from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Fluxo concluido: ${data.outputPaths.length} imagem(ns) materializada(s).`);
        return 0;
      }
      if (action === 'validate' && nodeId) {
        const runId = rest[2];
        const outputPath = rest[3];
        if (!runId || !outputPath) throw new Error('Uso: orkestrai image validate <nodeId> <runId> <outputPath>');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/validate`, { runId, outputPath, from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else if (data.valid) out(`Output validado: ${data.path}.`);
        else out(`Output invalido (${data.errorCode}): ${data.repair ?? data.path}`);
        return data.valid ? 0 : 2;
      }
      if (action === 'fail' && nodeId) {
        const runId = rest[2];
        if (!runId) throw new Error('Uso: orkestrai image fail <nodeId> <runId> [--error image_gen_tool_failed]');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/fail`, { runId, errorCode: flags.error ?? 'image_gen_tool_failed', from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Falha registrada no run ${data.run.id}.`);
        return 0;
      }
      if (action === 'cancel' && nodeId) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'DELETE', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}`, { from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(data.cancelled ? `Execucao ${data.runId} cancelada.` : 'Nenhuma execucao ativa.');
        return 0;
      }
      if (action === 'delete' && nodeId) {
        if (!selfAgent) throw new Error('Identidade do agente desconhecida (ORKESTRAI_NODE_ID ausente).');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/image-workflows/${encodeURIComponent(nodeId)}/remove`, { from: selfAgent });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Fluxo removido: ${data.nodeId}.`);
        return 0;
      }
      throw new Error('Uso: orkestrai image <list|read|create|update|connect|disconnect|reference|run|validate|complete|fail|cancel|delete> ...');
    }
    case 'design': {
      const [action, nodeId, ...values] = rest;
      if (action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/designs');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          for (const design of data) out(`- ${design.title} [rev ${design.revision}, ${design.elements} elementos] (${design.nodeId})`);
          if (!data.length) out('(nenhum documento de design)');
        }
        return 0;
      }
      if (action === 'read' && nodeId) {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`);
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'audit' && nodeId) {
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}/quality`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Auditados ${data.auditedElements} elementos: ${data.counts.error} erros, ${data.counts.warning} alertas, ${data.counts.info} informativos.`);
        return 0;
      }
      if (action === 'template' && nodeId && values[0]) {
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error('Uso: orkestrai design template <nodeId> <product|marketing|mobile|design-system> --revision <n>');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}/quality`, {
          templateId: values[0], baseRevision, from: flags.from, taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Template aplicado; design atualizado para a revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'page' && nodeId && values[0]) {
        const pageAction = values[0];
        const baseRevision = Number(flags.revision);
        const pageId = flags.page;
        if (!Number.isInteger(baseRevision) || baseRevision < 0 || !['create', 'update', 'duplicate', 'reorder', 'activate', 'delete'].includes(pageAction)) {
          throw new Error('Uso: orkestrai design page <nodeId> <create|update|duplicate|reorder|activate|delete> --revision <n> [--page <pageId>]');
        }
        if (pageAction !== 'create' && !pageId) throw new Error(`A acao ${pageAction} exige --page <pageId>.`);
        const resolvedPageId = pageId ?? crypto.randomUUID();
        let operation;
        if (pageAction === 'create') operation = { kind: 'create-page', page: { id: resolvedPageId, name: flags.name ?? 'Page', width: Number(flags.width ?? 1440), height: Number(flags.height ?? 1024), background: flags.background ?? '#f5f5f3', ...(flags.order === undefined ? {} : { order: Number(flags.order) }) } };
        else if (pageAction === 'update') operation = { kind: 'update-page', pageId: resolvedPageId, changes: Object.fromEntries([['name', flags.name], ['width', flags.width === undefined ? undefined : Number(flags.width)], ['height', flags.height === undefined ? undefined : Number(flags.height)], ['background', flags.background]].filter(([, value]) => value !== undefined)) };
        else if (pageAction === 'duplicate') operation = { kind: 'duplicate-page', pageId: resolvedPageId, duplicateId: crypto.randomUUID(), ...(flags.name ? { name: flags.name } : {}) };
        else if (pageAction === 'reorder') operation = { kind: 'reorder-page', pageId: resolvedPageId, order: Number(flags.order) };
        else if (pageAction === 'activate') operation = { kind: 'set-active-page', pageId: resolvedPageId };
        else operation = { kind: 'delete-page', pageId: resolvedPageId };
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [operation],
          summary: flags.summary ?? `${pageAction} design page`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Pagina atualizada; design na revisao ${data.revision}.`);
        return 0;
      }
      if ((action === 'prototype-flow' || action === 'prototype-interaction') && nodeId && values[0]) {
        const prototypeOperation = values[0];
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0 || !['create', 'update', 'delete'].includes(prototypeOperation)) {
          throw new Error(`Uso: orkestrai design ${action} <nodeId> <create|update|delete> <json> --revision <n>`);
        }
        const payload = JSON.parse(values.slice(1).join(' ') || '{}');
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('O payload do prototipo deve ser um objeto JSON.');
        const allowed = action === 'prototype-flow'
          ? new Set(['flowId', 'name', 'description', 'startFrameId', 'order'])
          : new Set(['interactionId', 'sourceElementId', 'trigger', 'action', 'transition', 'order']);
        const invalid = Object.keys(payload).filter((key) => !allowed.has(key));
        if (invalid.length) throw new Error(`Propriedades invalidas para ${action}: ${invalid.join(', ')}.`);
        let operation;
        if (action === 'prototype-flow') {
          const flowId = payload.flowId ?? crypto.randomUUID();
          if (prototypeOperation === 'create') {
            if (!payload.name || !payload.startFrameId) throw new Error('Criar fluxo exige name e startFrameId.');
            operation = { kind: 'add-prototype-flow', flow: { id: flowId, name: payload.name, description: payload.description ?? '', startFrameId: payload.startFrameId, order: payload.order ?? 0 } };
          } else if (prototypeOperation === 'update') {
            if (!payload.flowId) throw new Error('Atualizar fluxo exige flowId.');
            const { flowId: ignored, ...changes } = payload;
            if (!Object.keys(changes).length) throw new Error('Atualizar fluxo exige ao menos uma alteracao.');
            operation = { kind: 'update-prototype-flow', flowId, changes };
          } else {
            if (!payload.flowId) throw new Error('Excluir fluxo exige flowId.');
            operation = { kind: 'delete-prototype-flow', flowId };
          }
        } else {
          const interactionId = payload.interactionId ?? crypto.randomUUID();
          if (prototypeOperation === 'create') {
            if (!payload.sourceElementId || !payload.action) throw new Error('Criar interacao exige sourceElementId e action.');
            operation = { kind: 'add-prototype-interaction', interaction: {
              id: interactionId,
              sourceElementId: payload.sourceElementId,
              trigger: payload.trigger ?? { type: 'click', delayMs: 0 },
              action: payload.action,
              transition: payload.transition ?? { type: 'dissolve', direction: 'left', durationMs: 300, easing: { type: 'preset', value: 'ease-out' } },
              order: payload.order ?? 0,
            } };
          } else if (prototypeOperation === 'update') {
            if (!payload.interactionId) throw new Error('Atualizar interacao exige interactionId.');
            const { interactionId: ignored, sourceElementId: ignoredSource, ...changes } = payload;
            if (!Object.keys(changes).length) throw new Error('Atualizar interacao exige ao menos uma alteracao.');
            operation = { kind: 'update-prototype-interaction', interactionId, changes };
          } else {
            if (!payload.interactionId) throw new Error('Excluir interacao exige interactionId.');
            operation = { kind: 'delete-prototype-interaction', interactionId };
          }
        }
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [operation],
          summary: flags.summary ?? `${prototypeOperation} ${action}`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Prototipo atualizado; design na revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'arrange' && nodeId && values[0] && values[1]) {
        const mode = values[0];
        const elementIds = values[1].split(',').map((value) => value.trim()).filter(Boolean);
        const baseRevision = Number(flags.revision);
        const modes = ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom', 'distribute-x', 'distribute-y', 'tidy'];
        if (!Number.isInteger(baseRevision) || baseRevision < 0 || !flags.page || !modes.includes(mode) || elementIds.length < 2) {
          throw new Error('Uso: orkestrai design arrange <nodeId> <mode> <elementIds-csv> --page <pageId> --revision <n> [--spacing <n>]');
        }
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [{ kind: 'arrange-elements', pageId: flags.page, elementIds, mode, spacing: Number(flags.spacing ?? 16) }],
          summary: flags.summary ?? `${mode} ${elementIds.length} design elements`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Layers organizadas; design na revisao ${data.revision}.`);
        return 0;
      }
      if ((action === 'layout' || action === 'typography') && nodeId && values[0] && values[1]) {
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error(`Uso: orkestrai design ${action} <nodeId> <elementId> <changes-json> --revision <n>`);
        const changes = JSON.parse(values.slice(1).join(' '));
        if (!changes || typeof changes !== 'object' || Array.isArray(changes) || !Object.keys(changes).length) throw new Error('changes-json deve ser um objeto nao vazio.');
        const allowed = action === 'layout' ? DESIGN_LAYOUT_FIELDS : DESIGN_TYPOGRAPHY_FIELDS;
        const invalid = Object.keys(changes).filter((key) => !allowed.has(key));
        if (invalid.length) throw new Error(`Propriedades invalidas para ${action}: ${invalid.join(', ')}.`);
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [{ kind: 'update', elementId: values[0], changes }],
          summary: flags.summary ?? `Update ${action} ${values[0]}`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`${action === 'layout' ? 'Layout' : 'Tipografia'} atualizado; design na revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'layout-apply' && nodeId && values[0]) {
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error('Uso: orkestrai design layout-apply <nodeId> <frameId> --revision <n>');
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [{ kind: 'apply-auto-layout', frameId: values[0] }],
          summary: flags.summary ?? `Apply auto layout ${values[0]}`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Auto layout aplicado; design na revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'vector' && nodeId && values[0] && values[1]) {
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error('Uso: orkestrai design vector <nodeId> <elementId> <geometry-json> --revision <n>');
        const geometry = JSON.parse(values.slice(1).join(' '));
        const changes = Object.fromEntries(['pathPoints', 'pathSubpaths', 'pathClosed', 'fillRule']
          .filter((key) => geometry[key] !== undefined)
          .map((key) => [key, geometry[key]]));
        if (!Object.keys(changes).length) throw new Error('geometry-json deve conter pathPoints, pathSubpaths, pathClosed ou fillRule.');
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: [{ kind: 'update', elementId: values[0], changes }],
          summary: flags.summary ?? `Edit vector ${values[0]}`,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Vetor atualizado; design na revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'apply' && nodeId) {
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0 || !values.length) {
          throw new Error('Uso: orkestrai design apply <nodeId> <operations-json> --revision <n> [--summary <texto>]');
        }
        const operations = JSON.parse(values.join(' '));
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}`, {
          baseRevision,
          operations: Array.isArray(operations) ? operations : [operations],
          summary: flags.summary ?? 'Agent design update',
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Design atualizado para a revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'import-code' && nodeId && values[0]) {
        const baseRevision = Number(flags.revision);
        const format = String(flags.format ?? 'html');
        if (!Number.isInteger(baseRevision) || baseRevision < 0 || !flags.name) {
          throw new Error('Uso: orkestrai design import-code <nodeId> <arquivo> --format html|svelte|react|vue --name <nome> --revision <n> [--css <arquivo>]');
        }
        const markup = readFileSync(resolve(cwd, values[0]), 'utf8');
        const css = flags.css ? readFileSync(resolve(cwd, String(flags.css)), 'utf8') : '';
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}/delivery/import`, {
          baseRevision,
          format,
          name: flags.name,
          markup,
          css,
          x: flags.x === undefined ? 80 : Number(flags.x),
          y: flags.y === undefined ? 80 : Number(flags.y),
          parentId: flags.parent ?? null,
          summary: flags.summary,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Codigo importado: ${data.elements.length} elementos, revisao ${data.revision}.`);
        return 0;
      }
      if (action === 'generate' && nodeId && values.length) {
        const framework = String(flags.framework ?? 'svelar');
        const outputPath = String(flags.output ?? '');
        const componentName = String(flags.name ?? '');
        const elementIds = JSON.parse(values.join(' '));
        if (!Array.isArray(elementIds) || !outputPath || !componentName) {
          throw new Error('Uso: orkestrai design generate <nodeId> <elementIds-json> --framework <id> --output <path> --name <nome> [--write --revision <n>]');
        }
        const preview = await bridge(config, 'POST', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}/delivery/preview`, {
          framework,
          elementIds,
          outputPath,
          componentName,
        });
        if (!flags.write) {
          if (flags.json) out(JSON.stringify(preview, null, 2));
          else out(preview.content);
          return 0;
        }
        const baseRevision = Number(flags.revision);
        if (!Number.isInteger(baseRevision) || baseRevision < 0) throw new Error('--write exige --revision <n>.');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/designs/${encodeURIComponent(nodeId)}/delivery/apply`, {
          baseRevision,
          framework,
          elementIds,
          outputPath,
          componentName,
          expectedExistingHash: preview.existingHash,
          summary: flags.summary,
          from: flags.from,
          taskId: flags.task,
        });
        if (flags.json) out(JSON.stringify(data, null, 2));
        else out(`Codigo ${data.status === 'unchanged' ? 'validado' : 'escrito'} em ${data.path}; design na revisao ${data.revision}.`);
        return 0;
      }
      throw new Error('Uso: orkestrai design <list|read|audit|template|apply|import-code|generate> ...');
    }
    case 'agent-profile': {
      const [target] = rest;
      if (!flags.from || !flags.task || (!flags.profile && !flags['default-profile']) || (flags.profile && flags['default-profile'])) {
        throw new Error('Usage: orkestrai agent-profile [agent] --profile <name-or-id>|--default-profile --task <id>');
      }
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/agent-profile', {
        from: flags.from, agent: target, profile: flags['default-profile'] ? null : flags.profile, taskId: flags.task,
      });
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'recruit': {
      const [title] = rest;
      if (!title || !flags.from) throw new Error('Uso: orkestrai recruit <titulo> --from <maestro> [--provider id] [--profile nome] [--model id] [--effort medium] [--role papel] [--replace agente] [--floor id]');
      if (flags.profile && !flags.provider) throw new Error('--profile exige --provider para identificar a CLI da conta.');
      if (flags['default-profile'] && !flags.provider) throw new Error('--default-profile exige --provider para identificar a CLI da conta.');
      if (flags.profile && flags['default-profile']) throw new Error('Use --profile ou --default-profile, nao ambos.');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/recruit', {
        title,
        from: flags.from,
        provider: flags.provider,
        profile: flags.profile,
        defaultProfile: flags['default-profile'] === true || undefined,
        model: flags.model,
        effort: flags.effort,
        role: flags.role,
        replace: flags.replace,
        floorId: flags.floor,
      });
      if (flags.json) out(JSON.stringify(data, null, 2));
      else out(`Recruta "${data.title}" ${data.replaced ? 'substituido' : 'criado'}: ${data.nodeId}`);
      return 0;
    }
    case 'dismiss': {
      const [target] = rest;
      if (!target || !flags.from) throw new Error('Uso: orkestrai dismiss <agente> --from <maestro>');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/dismiss', { target, from: flags.from });
      out(`Agente "${data.dismissed}" dispensado.`);
      return 0;
    }
    case 'connect': {
      const [fromNode, toNode] = rest;
      if (!fromNode || !toNode || !flags.from) throw new Error('Uso: orkestrai connect <de> <para> --from <maestro>');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/connect', { from: flags.from, source: fromNode, to: toNode });
      out(`Conectados: ${data.from} -> ${data.to}`);
      return 0;
    }
    case 'portal': {
      const [nodeId, action, ...values] = rest;
      if (nodeId === 'create') {
        const url = action;
        if (!url) throw new Error('Uso: orkestrai portal create <url> [--title <titulo>] [--connect <agente|all>] [--force-new]');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/portal/create', {
          url,
          title: flags.title,
          connect: flags.connect,
          from: flags.from,
          forceNew: flags['force-new'] === true,
        });
        out(`Portal ${data.reused ? 'reutilizado' : 'criado'}: "${data.title}" (${data.nodeId}) — conectado a ${data.connectedTo}`);
        return 0;
      }
      if (!nodeId || !action) throw new Error('Uso: orkestrai portal <nodeId|nome> <navigate|tabs|snapshot|click|type|select|upload|download|wait|extract|screenshot> [...]');
      let args = {};
      if (action === 'navigate') args = { url: values.join(' ') };
      else if (action === 'eval') args = { js: values.join(' ') };
      else if (action === 'tabs') args = { operation: values[0] ?? 'list', ...(values[1] ? (values[0] === 'new' ? { url: values.slice(1).join(' ') } : { tabId: values[1] }) : {}) };
      else if (action === 'snapshot') args = { interactiveOnly: flags.all !== true };
      else if (action === 'click') args = { ref: values[0], button: flags.button ?? 'left' };
      else if (action === 'type') args = { ref: values[0], text: values.slice(1).join(' '), clear: flags.clear !== 'false', submit: flags.submit === true };
      else if (action === 'select') args = { ref: values[0], values: values.slice(1) };
      else if (action === 'upload') args = { ref: values[0], paths: values.slice(1) };
      else if (action === 'download') args = { ref: values[0], ...(flags.filename ? { filename: flags.filename } : {}) };
      else if (action === 'wait') args = { ...(values[0] ? { ref: values[0] } : {}), ...(flags.text ? { text: flags.text } : {}), ...(flags.url ? { urlIncludes: flags.url } : {}), ...(flags.delay ? { delayMs: Number(flags.delay) } : {}) };
      else if (action === 'extract') args = { kind: values[0] ?? 'text', ...(values[1] ? { ref: values[1] } : {}), ...(flags.attribute ? { attribute: flags.attribute } : {}) };
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/portal', { nodeId, action, args, from: flags.from, taskId: flags.task });
      if (flags.json) out(JSON.stringify(data, null, 2));
      else if (action === 'screenshot') out(String(portalScreenshotMessage(data)));
      else out(typeof data.result === 'string' ? data.result : JSON.stringify(data.result ?? data, null, 2));
      return 0;
    }
    case 'notify': {
      const message = rest.join(' ');
      if (!message) throw new Error('Uso: orkestrai notify <mensagem>');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/notify', { message, kind: flags.kind, title: flags.title, from: flags.from });
      out(data.notified ? 'Notificacao enviada.' : 'Evento informativo registrado sem notificacao do sistema.');
      return 0;
    }
    case 'post': {
      const message = rest.join(' ');
      if (!message || !flags.from) throw new Error('Uso: orkestrai post <mensagem> [--channel owner|team] [--reply-to <id da mensagem do Telegram/Slack>]');
      const channel = flags.channel === 'team' ? 'team' : 'owner';
      const replyTo = typeof flags['reply-to'] === 'string' ? flags['reply-to'] : undefined;
      await bridge(config, 'POST', '/api/agent-room/bridge/channel', { message, channel, from: flags.from, ...(replyTo ? { replyTo } : {}) });
      out(replyTo ? 'Resposta postada na conversa e enviada ao chat externo.' : channel === 'team' ? 'Postado no canal #equipe.' : 'Postado na conversa com o dono.');
      return 0;
    }
    case 'ask-owner': {
      const question = rest.join(' ');
      if (!question || !flags.from) throw new Error('Uso: orkestrai ask-owner <pergunta> [--options "Sim|Não"] [--task <id>]');
      const options = typeof flags.options === 'string' ? flags.options.split('|').map((option) => option.trim()).filter(Boolean) : undefined;
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/ask-owner', { question, options, taskId: flags.task, from: flags.from });
      out(data.routedTo === 'leader'
        ? `Pergunta enviada ao lider ${data.leader ?? ''} (${data.questionId}); ele decide ou leva ao dono. A resposta chega na sua caixa de entrada; continue o que nao depende dela.`
        : `Pergunta enviada ao dono (${data.questionId}). A resposta chega na sua caixa de entrada; continue o que não depende dela.`);
      return 0;
    }
    case 'close-question': {
      const [questionId, ...answerParts] = rest;
      const answer = answerParts.join(' ');
      if (!questionId || !answer || !flags.from) throw new Error('Uso: orkestrai close-question <perguntaId> <resposta ou motivo>');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/close-question', { questionId, answer, from: flags.from });
      out(data.delivered ? 'Pergunta respondida; a resposta segue para quem perguntou e o dono a vê na Conversa.' : 'Pergunta fechada; o dono vê o motivo na Conversa.');
      return 0;
    }
    case 'escalate-question': {
      const [questionId, ...noteParts] = rest;
      const note = noteParts.join(' ');
      if (!questionId || !note || !flags.from) throw new Error('Uso: orkestrai escalate-question <perguntaId> <por que so o dono decide>');
      await bridge(config, 'POST', '/api/agent-room/bridge/escalate-question', { questionId, note, from: flags.from });
      out('Pergunta levada ao dono (Precisa de voce). Siga com o que nao depende dela.');
      return 0;
    }
    case 'status': {
      const [state, ...actionParts] = rest;
      if (!state || (!flags.from && !flags.task)) throw new Error('Uso: orkestrai status <estado> [acao] [--task <id>]');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/activity', {
        ...(flags.from ? { from: flags.from } : {}),
        state,
        action: actionParts.join(' ') || undefined,
        taskId: flags.task,
      });
      if (flags.json) out(JSON.stringify(data, null, 2));
      else out(`Estado registrado: ${data.state}.`);
      return 0;
    }
    case 'task': {
      const [action, ...values] = rest;
      if (action === 'list') {
        const query = new URLSearchParams();
        for (const key of ['status', 'assignee', 'limit', 'cursor']) if (flags[key] !== undefined) query.set(key, String(flags[key]));
        const result = await bridge(config, 'GET', `/api/agent-room/bridge/tasks${query.size ? `?${query}` : ''}`, undefined, { includeMeta: true });
        const data = result.items ?? result;
        if (flags.json) {
          out(JSON.stringify(result, null, 2));
        } else {
          for (const task of data) {
            const who = task.assigneeTitle ? ` → ${task.assigneeTitle}` : '';
            out(`- [${task.status}] ${task.title}${who} (${task.id})`);
            if (task.noteTitle) out(`    nota: ${task.noteTitle} (${task.noteId})`);
            for (const image of task.images ?? []) {
              out(`    imagem: ${image}`);
            }
          }
          if (!data.length) out('(quadro vazio)');
          if (result.nextCursor) out(`Next page: orkestrai task list --cursor ${result.nextCursor}${flags.status ? ` --status ${flags.status}` : ''}${flags.assignee ? ` --assignee ${flags.assignee}` : ''}`);
        }
        return 0;
      }
      if (action === 'read') {
        const taskId = values[0];
        if (!taskId) throw new Error('Usage: orkestrai task read <taskId>');
        out(JSON.stringify(await bridge(config, 'GET', `/api/agent-room/bridge/tasks/${encodeURIComponent(taskId)}`), null, 2));
        return 0;
      }
      if (action === 'dependencies') {
        if (!values[0]) throw new Error('Usage: orkestrai task dependencies <taskId> --ids <id,id> (empty clears)');
        if (flags.ids === undefined) return out(JSON.stringify(await bridge(config, 'GET', `/api/agent-room/bridge/tasks/${encodeURIComponent(values[0])}`), null, 2));
        out(JSON.stringify(await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${encodeURIComponent(values[0])}`, { dependencies: String(flags.ids).split(',').map(id => id.trim()).filter(Boolean) }), null, 2));
        return 0;
      }
      if (action === 'add') {
        const title = values.join(' ');
        if (!title) throw new Error('Uso: orkestrai task add <titulo> [--description <md>] [--assign <agente>] [--note <nota>] [--from <agente>]');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/tasks', {
          title,
          description: flags.description,
          dependencies: flags.depends === undefined ? undefined : String(flags.depends).split(',').map(id => id.trim()).filter(Boolean),
          assignee: flags.assign,
          leaderWork: flags['leader-work'],
          note: flags.note,
          from: flags.from,
          status: flags.column,
        });
        out(`Tarefa criada: [${data.status}] ${data.title} (${data.id})`);
        return 0;
      }
      if (action === 'columns') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/task-columns');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else for (const column of data) out(`- ${column.name ?? column.key} [${column.key}]`);
        return 0;
      }
      if (action === 'move') {
        const [taskId, ...columnParts] = values;
        const status = columnParts.join(' ');
        if (!taskId || !status) throw new Error('Uso: orkestrai task move <taskId> <coluna>');
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${taskId}`, { status });
        out(`Tarefa movida para [${data.status}].`);
        return 0;
      }
      if (action === 'done') {
        const taskId = values[0];
        if (!taskId) throw new Error('Uso: orkestrai task done <taskId>');
        const data = await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${taskId}`, { status: 'done', from: flags.from });
        if (data.status !== 'done') {
          out(`Completion requested; task remains [${data.status}] until both reviewers approve the same revision. Keep independent work moving.`);
          if (data.completionReview) out(JSON.stringify({ completionReview: data.completionReview }, null, 2));
          return 0;
        }
        const handoff = data.completionHandoff;
        if (handoff?.status === 'queued') out(`Tarefa marcada como concluida. Lider ${handoff.leaderTitle} avisado.`);
        else if (handoff?.status === 'leader_offline') out(`Tarefa marcada como concluida. Lider ${handoff.leaderTitle} esta offline; o quadro registra a conclusao.`);
        else out('Tarefa marcada como concluida.');
        if (data.learning) out(JSON.stringify({ learning: data.learning }, null, 2));
        return 0;
      }
      if (action === 'assign') {
        const [taskId, assignee] = values;
        if (!taskId || !assignee) throw new Error('Uso: orkestrai task assign <taskId> <agente>');
        await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${taskId}`, { assignee, leaderWork: flags['leader-work'] });
        out('Tarefa atribuida.');
        return 0;
      }
      if (action === 'link') {
        const [taskId, ...noteParts] = values;
        const note = noteParts.join(' ');
        if (!taskId || !note) throw new Error('Uso: orkestrai task link <taskId> <nota (id ou titulo)>');
        await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${taskId}`, { note });
        out('Nota vinculada a tarefa.');
        return 0;
      }
      if (action === 'unlink') {
        const taskId = values[0];
        if (!taskId) throw new Error('Uso: orkestrai task unlink <taskId>');
        await bridge(config, 'PATCH', `/api/agent-room/bridge/tasks/${taskId}`, { note: '' });
        out('Nota desvinculada da tarefa.');
        return 0;
      }
      if (action === 'archive') {
        const taskId = values[0];
        if (!taskId) throw new Error('Uso: orkestrai task archive <taskId>');
        await bridge(config, 'POST', `/api/agent-room/bridge/tasks/${taskId}/archive`, {});
        out('Tarefa arquivada (sai do quadro, fica no historico).');
        return 0;
      }
      if (action === 'archive-done') {
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/tasks/archive-done', {});
        out(`Arquivadas ${data.archived} tarefa(s) concluida(s).`);
        return 0;
      }
      if (action === 'history') {
        const query = new URLSearchParams();
        for (const key of ['assignee', 'limit', 'cursor']) if (flags[key] !== undefined) query.set(key, String(flags[key]));
        const result = await bridge(config, 'GET', `/api/agent-room/bridge/tasks/history${query.size ? `?${query}` : ''}`, undefined, { includeMeta: true });
        const data = result.items ?? result;
        if (flags.json) {
          out(JSON.stringify(result, null, 2));
        } else {
          for (const task of data) {
            const who = task.assigneeTitle ? ` → ${task.assigneeTitle}` : '';
            const when = String(task.updatedAt ?? '').slice(0, 16).replace('T', ' ');
            out(`- [${task.status}${task.archivedAt ? '/arquivada' : ''}] ${task.title}${who} (${when})`);
            if (task.noteTitle) out(`    nota: ${task.noteTitle} (${task.noteId})`);
          }
          if (!data.length) out('(historico vazio)');
          if (result.nextCursor) out(`Next history page: --cursor ${result.nextCursor}`);
        }
        return 0;
      }
      throw new Error('Uso: orkestrai task <list|columns|add|move|done|assign|link|unlink|archive|archive-done|history> ...');
    }
    case 'floor': {
      const [action, ...values] = rest;
      const floorFlags = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (flags));
      if (action === 'audit') {
        out(JSON.stringify(await bridge(config, 'GET', '/api/agent-room/bridge/floors/audit'), null, 2));
        return 0;
      }
      if (action === 'cleanup') {
        if (typeof floorFlags.file !== 'string' || typeof floorFlags.task !== 'string') throw new Error('Uso: orkestrai floor cleanup --file <selected-audit-entries.json> --task <taskId>');
        const entries = JSON.parse(readFileSync(resolve(cwd, floorFlags.file), 'utf8'));
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/floors/cleanup', {
          entries, taskId: floorFlags.task, from: floorFlags.from || env.ORKESTRAI_NODE_ID || env.ORKESTRAI_AGENT_TITLE,
        });
        out(JSON.stringify(data, null, 2));
        return Array.isArray(data) && data.every((item) => item?.removed === true) ? 0 : 1;
      }
      if (action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/floors');
        if (flags.json) {
          out(JSON.stringify(data, null, 2));
        } else {
          for (const floor of data) out(`- ${floor.name} [${floor.branch}] ${floor.status} (${floor.id})`);
          if (!data.length) out('(nenhum andar)');
        }
        return 0;
      }
      if (action === 'create') {
        const name = values.join(' ');
        if (!name) throw new Error('Uso: orkestrai floor create <nome> [--branch <b>] [--existing] [--clone]');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/floors', {
          name,
          branch: flags.branch,
          existingBranch: Boolean(flags.existing),
          cloneLayout: Boolean(flags.clone),
        });
        out(`Andar criado: ${data.name} [${data.branch}] (${data.id})`);
        return 0;
      }
      if (action === 'preview') {
        const floorId = values[0];
        if (!floorId) throw new Error('Uso: orkestrai floor preview <floorId> [--target <branch>]');
        const query = flags.target ? `?target=${encodeURIComponent(flags.target)}` : '';
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/floors/${floorId}/preview${query}`);
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`Aterrissagem ${data.from} → ${data.to}${data.targetDirty ? ' (checkout sujo!)' : ''}`);
          if (data.stat) out(data.stat);
          out(data.conflicts.length ? `Conflitos potenciais: ${data.conflicts.join(', ')}` : 'Sem conflitos potenciais.');
        }
        return 0;
      }
      if (action === 'land') {
        const floorId = values[0];
        if (!floorId) throw new Error('Uso: orkestrai floor land <floorId> [--target <branch>] [--message "<commit subject>"]');
        const data = await bridge(config, 'POST', `/api/agent-room/bridge/floors/${floorId}/land`, {
          targetBranch: flags.target, ...(typeof flags.message === 'string' ? { message: flags.message } : {}),
        });
        out(`Aterrissado: ${data.branch} → ${data.into}${data.commit ? ` (commit ${String(data.commit).slice(0, 10)})` : ''}`);
        if (data.commitError) out(`Arquivos integrados, mas o commit falhou: ${data.commitError}`);
        if (data.cleanup === 'pending' && data.cleanupReason) out(`Andar mantido: ${data.cleanupReason}`);
        return 0;
      }
      if (action === 'remove') {
        const floorId = values[0];
        if (!floorId || typeof floorFlags.task !== 'string' || typeof floorFlags.revision !== 'string') throw new Error('Uso: orkestrai floor remove <floorId> --task <taskId> --revision <floor_audit revision> [--delete-branch]');
        const query = new URLSearchParams({ taskId: floorFlags.task, revision: floorFlags.revision,
          from: String(floorFlags.from || env.ORKESTRAI_NODE_ID || env.ORKESTRAI_AGENT_TITLE || ''), deleteBranch: String(Boolean(floorFlags['delete-branch'])) });
        const result = await bridge(config, 'DELETE', `/api/agent-room/bridge/floors/${encodeURIComponent(floorId)}?${query}`);
        out('Andar removido.');
        if (result.warning) out(result.warning);
        return 0;
      }
      throw new Error('Uso: orkestrai floor <list|audit|cleanup|create|preview|land|remove> ...');
    }
    case 'device': {
      const [action, ...values] = rest;
      if (action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/devices');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          for (const device of data.devices ?? []) {
            out(`- ${device.name} [${device.platform}/${device.state}] ${device.runtime ?? ''} (${device.id})`);
          }
          if (!data.devices?.length) out('(nenhum dispositivo disponivel)');
          if (data.session) out(`Ativo: ${data.session.deviceName} [${data.session.status}]`);
        }
        return 0;
      }
      let body;
      if (action === 'attach') {
        if (!values[0]) throw new Error('Uso: orkestrai device attach <deviceId> [--platform ios|android]');
        body = { command: 'start', platform: flags.platform ?? 'ios', deviceId: values[0] };
      } else if (action === 'stop') body = { command: 'stop' };
      else if (action === 'tap') {
        if (values.length < 2) throw new Error('Uso: orkestrai device tap <x> <y> (coordenadas 0..1)');
        body = { command: 'tap', x: Number(values[0]), y: Number(values[1]) };
      } else if (action === 'swipe') {
        if (values.length < 4) throw new Error('Uso: orkestrai device swipe <x1> <y1> <x2> <y2> [--duration ms]');
        body = { command: 'swipe', fromX: Number(values[0]), fromY: Number(values[1]), toX: Number(values[2]), toY: Number(values[3]), durationMs: Number(flags.duration ?? 300) };
      } else if (action === 'pinch') {
        if (values.length < 4) throw new Error('Uso: orkestrai device pinch <centerX> <centerY> <startDistance> <endDistance> [--duration ms]');
        body = { command: 'pinch', centerX: Number(values[0]), centerY: Number(values[1]), startDistance: Number(values[2]), endDistance: Number(values[3]), durationMs: Number(flags.duration ?? 300) };
      } else if (action === 'type') {
        const text = values.join(' ');
        if (!text) throw new Error('Uso: orkestrai device type <texto>');
        body = { command: 'type', text };
      } else if (action === 'button') body = { command: 'button', button: values[0] ?? 'home' };
      else if (action === 'rotate') {
        if (!values[0]) throw new Error('Uso: orkestrai device rotate <portrait|portrait_upside_down|landscape_left|landscape_right>');
        body = { command: 'rotate', orientation: values[0] };
      } else if (action === 'install') {
        if (!values[0]) throw new Error('Uso: orkestrai device install <path>');
        body = { command: 'install', path: values.join(' ') };
      } else if (action === 'launch') {
        if (!values[0]) throw new Error('Uso: orkestrai device launch <bundleId|package/activity>');
        body = { command: 'launch', bundleId: values[0] };
      } else if (action === 'permissions') {
        const [permissionAction, permission, bundleId] = values;
        if (!permissionAction) throw new Error('Uso: orkestrai device permissions <list|grant|revoke|reset> [permission] [bundleId]');
        body = { command: 'permissions', action: permissionAction, permission, bundleId, value: flags.value };
      } else if (action === 'logs') body = { command: 'logs', minutes: Number(flags.minutes ?? 2) };
      else if (action === 'tree') body = { command: 'tree' };
      else if (action === 'screenshot') body = { command: 'screenshot' };
      else throw new Error('Uso: orkestrai device <list|attach|tap|swipe|pinch|type|button|rotate|install|launch|permissions|logs|tree|screenshot|stop> ...');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/devices', body);
      if (flags.json || data.result) out(JSON.stringify(data.result ?? data.snapshot, null, 2));
      else out(data.snapshot?.session ? `Dispositivo ativo: ${data.snapshot.session.deviceName}` : 'Dispositivo parado.');
      return 0;
    }
    case 'artifact': {
      const [action,...values] = rest;
      if (!selfAgent || !flags.task || !flags.idempotency) throw new Error('Artifacts require an active agent, --task and --idempotency.');
      if (!['speech','report','inspect','transcribe'].includes(action)) throw new Error('Usage: orkestrai artifact speech|report|inspect|transcribe <json> --task <id> --idempotency <key>');
      const serialized = values.join(' ');
      if (serialized.length > 320000) throw new Error('Artifact input exceeds the limit.');
      const input = { ...JSON.parse(serialized || '{}'), command: `artifact_${action}` };
      out(JSON.stringify(await bridge(config,'POST','/api/agent-room/bridge/computers',{ from:selfAgent,taskId:flags.task,idempotencyKey:flags.idempotency,input }),null,2)); return 0;
    }
    case 'automation': {
      const [action, ...values] = rest;
      if (!selfAgent || !flags.idempotency) throw new Error('Automation requires an active agent and --idempotency. Non-bot agents also require --task.');
      if (!['list', 'history', 'save', 'enabled', 'cancel'].includes(action)) throw new Error('Usage: orkestrai automation list|history|save|enabled|cancel <json> [--task <id>] [--source-message <id>] --idempotency <key>');
      const serialized = values.join(' ');
      if (serialized.length > 25000) throw new Error('Automation input exceeds the limit.');
      const input = { ...JSON.parse(serialized || '{}'), command: action };
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/automations', { from: selfAgent, taskId: flags.task, sourceMessageId: flags['source-message'], idempotencyKey: flags.idempotency, input });
      out(JSON.stringify(data, null, 2)); return 0;
    }
    case 'computer': {
      const [action, ...values] = rest;
      if (action === 'inspect' || action === 'list') {
        const data = await bridge(config, 'GET', '/api/agent-room/bridge/computers');
        if (flags.json) out(JSON.stringify(data, null, 2));
        else {
          out(`Computer: ${data.snapshot.platform} [${data.snapshot.available ? 'ready' : data.snapshot.reason}]`);
          for (const window of data.snapshot.windows ?? []) out(`- ${window.appName}: ${window.title} (${window.id})${window.focused ? ' [focused]' : ''}`);
        }
        return 0;
      }
      if (!selfAgent) throw new Error('computer exige identidade de um terminal Orkestrai ativo.');
      const taskId = flags.task;
      const idempotencyKey = flags.idempotency;
      if (!taskId || !idempotencyKey) throw new Error('Acoes de Computer exigem --task <id> e --idempotency <key>.');
      let input;
      if (action === 'prepare') input = { command: 'prepare' };
      else if (action === 'capabilities') input = { command: 'capabilities' };
      else if (action === 'open-conversation') {
        if (!flags.target || !flags.grant) throw new Error('Usage: orkestrai computer open-conversation --target <windowId> --grant <id> --task <id> --idempotency <key>');
        input = { command: 'open_conversation', targetId: flags.target, grantId: flags.grant };
      }
      else if (action === 'read') {
        if (!flags.target) throw new Error('Usage: orkestrai computer read --target <windowId> --task <id> --idempotency <key>');
        input = { command: 'read', targetId: flags.target };
      } else if (action === 'reply') {
        if (!flags.target || !flags.grant || !flags['in-reply-to'] || !values.length) throw new Error('Usage: orkestrai computer reply <text> --target <windowId> --grant <id> --in-reply-to <digest> --task <id> --idempotency <key>');
        input = { command: 'reply', grantId: flags.grant, targetId: flags.target, inReplyToDigest: flags['in-reply-to'], ...(flags.batch ? { batchId: flags.batch } : {}), text: values.join(' ') };
      } else if (action === 'media-send' || action === 'media-receive' || action === 'inbox-acknowledge') {
        const serialized = values.join(' ');
        if (serialized.length > 16000) throw new Error('Media command exceeds the input limit.');
        input = { ...JSON.parse(serialized || '{}'), command: action.replace('-', '_') };
      } else if (action === 'send') {
        const serialized = values.join(' ');
        if (serialized.length > 16000) throw new Error('Conversation command exceeds the input limit.');
        input = { ...JSON.parse(serialized || '{}'), command: 'send' };
      } else if (action === 'memory-search' || action === 'memory-save') {
        const serialized = values.join(' ');
        if (serialized.length > 10000) throw new Error('Memory command exceeds the input limit.');
        input = { ...JSON.parse(serialized || '{}'), command: action.replace('-', '_') };
      } else if (action === 'interact') {
        const serialized = values.join(' ');
        if (serialized.length > 250000) throw new Error('Computer command exceeds the input limit.');
        input = { ...JSON.parse(serialized), command: 'interact' };
      }
      else if (action === 'batch' || action === 'watch') {
        const serialized = values.join(' ');
        if (serialized.length > 250000) throw new Error('Computer command exceeds the input limit.');
        input = { command: action, [action === 'batch' ? 'steps' : 'watch']: JSON.parse(serialized) };
      }
      else if (action === 'launch') {
        if (!values[0]) throw new Error('Usage: orkestrai computer launch <applicationId> --task <id> --idempotency <key>');
        input = { command: 'launch', applicationId: values[0] };
      } else if (action === 'focus') {
        if (!values[0]) throw new Error('Uso: orkestrai computer focus <windowId> --task <id> --idempotency <key>');
        input = { command: 'focus', windowId: values[0] };
      } else if (action === 'click') {
        if (values.length < 2 || !flags.target) throw new Error('Uso: orkestrai computer click <x:0..1> <y:0..1> --target <windowId>');
        input = { command: 'click', x: Number(values[0]), y: Number(values[1]), space: 'window', targetId: flags.target, button: flags.button ?? 'left', count: Number(flags.count ?? 1) };
      } else if (action === 'type') {
        const text = values.join(' ');
        if (!text || !flags.target) throw new Error('Uso: orkestrai computer type <texto> --target <windowId>');
        input = { command: 'type', text, targetId: flags.target };
      } else if (action === 'secret') {
        if (!values[0] || !flags.target) throw new Error('Uso: orkestrai computer secret <secretRef> --target <windowId>');
        input = { command: 'type_secret', secretRef: values[0], targetId: flags.target };
      } else if (action === 'shortcut') {
        if (!values.length || !flags.target) throw new Error('Uso: orkestrai computer shortcut <key...> --target <windowId>');
        input = { command: 'shortcut', keys: values, targetId: flags.target };
      } else if (action === 'screenshot') {
        if (!flags.target) throw new Error('Uso: orkestrai computer screenshot --target <windowId>');
        input = { command: 'screenshot', target: 'window', targetId: flags.target, retention: flags.retention ?? 'evidence' };
      } else if (action === 'wait') {
        const condition = values.shift();
        const value = values.join(' ');
        if (!condition || !value) throw new Error('Uso: orkestrai computer wait <exists|focused> <texto>');
        input = { command: 'wait', condition: condition === 'focused' ? 'window_focused' : 'window_exists', value, timeoutMs: Number(flags.timeout ?? 10000), pollMs: Number(flags.poll ?? 300) };
      } else throw new Error('Usage: orkestrai computer <prepare|inspect|capabilities|read|interact|batch|watch|reply|send|media-send|media-receive|launch|focus|click|type|secret|shortcut|screenshot|wait> ...');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/computers', { from: selfAgent, taskId, idempotencyKey, ...('risk' in flags && flags.risk ? { risk: flags.risk } : {}), input });
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'attention': {
      if (rest[0] !== 'read-all') throw new Error('Usage: orkestrai attention read-all');
      const data = await bridge(config, 'POST', '/api/agent-room/bridge/attention/read-all', {});
      out(JSON.stringify(data, null, 2));
      return 0;
    }
    case 'fs': {
      const [action, ...values] = rest;
      if (action === 'open-folder' || action === 'reveal') {
        const path = values.join(' ');
        if (!path) throw new Error('Usage: orkestrai fs open-folder <workspace-relative-path|@alias/path>');
        const data = await bridge(config, 'POST', '/api/agent-room/bridge/fs/open-folder', { path, ...(action === 'reveal' ? { select: true } : {}) });
        out(JSON.stringify(data, null, 2));
        return 0;
      }
      if (action === 'read') {
        const path = values.join(' ');
        if (!path) throw new Error('Uso: orkestrai fs read <path>');
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/fs/read?path=${encodeURIComponent(path)}`);
        out(data.content ?? '');
        return 0;
      }
      if (action === 'write') {
        const path = values[0];
        const content = values.slice(1).join(' ');
        if (!path || !content) throw new Error('Uso: orkestrai fs write <path> <conteudo>');
        await bridge(config, 'POST', '/api/agent-room/bridge/fs/write', { path, content });
        out(`Escrito: ${path}`);
        return 0;
      }
      if (action === 'search') {
        const query = values.join(' ');
        if (!query) throw new Error('Uso: orkestrai fs search <termo> [--content]');
        const byContent = flags.content ? '&content=1' : '';
        const data = await bridge(config, 'GET', `/api/agent-room/bridge/fs/search?q=${encodeURIComponent(query)}${byContent}`);
        const hits = Array.isArray(data) ? data : (data.results ?? []);
        for (const hit of hits) out(`${hit.path}${hit.line ? `:${hit.line}` : ''}${hit.preview ? `  ${hit.preview}` : ''}`);
        if (!hits.length) out('(nada encontrado)');
        return 0;
      }
      throw new Error('Usage: orkestrai fs <read|write|search|open-folder|reveal> ...');
    }
    case 'say': {
      const text = rest.join(' ');
      if (!text) throw new Error('Uso: orkestrai say "<texto>"');
      await bridge(config, 'POST', '/api/agent-room/bridge/say', { text });
      out('Falado no desktop.');
      return 0;
    }
    case 'run': {
      const taskId = rest[0];
      if (!taskId) throw new Error('Uso: orkestrai run <taskId>');
      await bridge(config, 'POST', `/api/agent-room/bridge/tasks/${taskId}/dispatch`, {});
      out('Tarefa re-despachada para o responsavel.');
      return 0;
    }
    case 'notes':
    case 'portals': {
      const query = selfAgent ? `?agentNodeId=${encodeURIComponent(selfAgent)}` : '';
      const data = command === 'notes'
        ? await bridge(config, 'GET', `/api/agent-room/bridge/notes${query}`)
        : await bridge(config, 'GET', `/api/agent-room/bridge/agents${query}`);
      const items = command === 'notes'
        ? (Array.isArray(data) ? data : (data.notes ?? []))
        : (data.portals ?? []);
      for (const item of items) {
        const connection = command === 'portals' && item.connected !== null && item.connected !== undefined
          ? (item.connected ? ' [conectado]' : ' [disponivel no workspace]')
          : '';
        out(`- ${item.title} (${item.id ?? item.nodeId})${item.url ? ` ${item.url}` : ''}${connection}`);
      }
      if (!items.length) out(command === 'notes' ? '(sem notas)' : '(sem portais)');
      return 0;
    }
    case 'clip': {
      // Le a area de transferencia LOCAL (onde o agente roda), sem bridge.
      const attempts =
        process.platform === 'darwin'
          ? [['pbpaste', []]]
          : process.platform === 'win32'
            ? [['powershell', ['-command', 'Get-Clipboard']]]
            : [['xclip', ['-selection', 'clipboard', '-o']], ['xsel', ['--clipboard', '--output']]];
      for (const [bin, args] of attempts) {
        try {
          const text = execFileSync(bin, args, { encoding: 'utf8', timeout: 5_000 }).trim();
          out(text || '(area de transferencia vazia)');
          return 0;
        } catch {
          // proxima tentativa
        }
      }
      throw new Error('Nao consegui ler a area de transferencia (sem pbpaste/xclip/xsel/powershell).');
    }
    default:
      out(USAGE);
      return 1;
  }
}
