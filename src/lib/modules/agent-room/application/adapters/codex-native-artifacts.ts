import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { extname, join, posix, relative, resolve, sep } from 'node:path';
import type { Workspace, TerminalNodePayload } from '../../domain/types.js';
import { botLocalArtifactReferences } from '../../domain/bot-artifacts.js';
import { terminalExecutionRuntime, resolveWslTrackingContext, wslHostPath } from '../../infrastructure/WslRuntime.js';
import { agentStorageRoots } from '../../infrastructure/transcript/AgentStorageRoots.js';
import { providerProfileService } from '../services/ProviderProfileService.js';
import { assistantArtifactService, artifactContentType } from '../services/AssistantArtifactService.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const MAX_BYTES = 10 * 1024 * 1024;
const unavailable = () => new Error('BOT_ATTACHMENT_OUTPUT_UNAVAILABLE');

async function readImage(root: string, parts: string[]): Promise<Buffer> {
  // An explicitly configured provider root may be a link. Nothing beneath it may be.
  const canonicalRoot = await realpath(root);
  let current = canonicalRoot;
  for (const part of parts) {
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (part !== parts.at(-1) && !info.isDirectory())) throw unavailable();
  }
  const handle = await open(current, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat(), actual = await lstat(current);
    if (!before.isFile() || before.size <= 0 || before.size > MAX_BYTES || actual.isSymbolicLink()
      || actual.dev !== before.dev || actual.ino !== before.ino || relative(current, await realpath(current)) !== '') throw unavailable();
    const bytes = Buffer.alloc(before.size);
    let at = 0;
    while (at < bytes.length) {
      const read = await handle.read(bytes, at, Math.min(64 * 1024, bytes.length - at), at);
      if (!read.bytesRead) break;
      at += read.bytesRead;
    }
    const after = await handle.stat();
    if (at !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw unavailable();
    return bytes;
  } finally { await handle.close(); }
}

/** Never import arbitrary model-named host files: only images in this bot's own tracked provider threads. */
export async function importCodexNativeArtifacts(body: string, context: { workspace: Workspace; nodeId: string; payload: TerminalNodePayload }): Promise<string> {
  const { workspace, nodeId, payload } = context;
  const references = botLocalArtifactReferences(body);
  if (!references.length) return body;
  const sessions = new Set([payload.agentSessionId, ...Object.values(payload.structuredConversations ?? {})]
    .filter((id): id is string => typeof id === 'string' && UUID.test(id)));
  if (!references.some(item => item.image && item.path.includes('/generated_images/') && [...sessions].some(id => item.path.includes(`/${id}/`)))) return body;
  const runtime = terminalExecutionRuntime(workspace, payload);
  const wsl = runtime.kind === 'wsl' ? await resolveWslTrackingContext({ runtime, hostCwd: workspace.workingDir, workspaceRoot: workspace.workingDir }) : null;
  const profile = payload.profileId ? await providerProfileService.resolveEnv(payload.profileId, 'codex', { runtimeHome: wsl?.linuxHomePath }) : {};
  const configured = profile.CODEX_HOME ?? payload.env?.CODEX_HOME ?? (runtime.kind === 'native' ? process.env.CODEX_HOME : undefined)
    ?? (wsl ? posix.join(wsl.linuxHomePath, '.codex') : join(homedir(), '.codex'));
  const root = agentStorageRoots({ CODEX_HOME: configured }, wsl?.linuxWorkingDir ?? workspace.workingDir,
    runtime.kind === 'wsl' ? path => wslHostPath(runtime.distribution, path) : null).codexHome!;
  const planned: Array<{ reference: ReturnType<typeof botLocalArtifactReferences>[number]; bytes: Buffer; sha256: string; sessionId: string; path: string }> = [];
  for (const reference of references) {
    const source = runtime.kind === 'wsl' && reference.path.startsWith('/') && !reference.path.startsWith('//')
      ? wslHostPath(runtime.distribution, reference.path) : reference.path;
    const parts = relative(resolve(root), resolve(source)).split(sep);
    if (!reference.image || parts.length !== 3 || parts[0] !== 'generated_images' || !sessions.has(parts[1])
      || !parts[2] || parts[2] === '..' || parts[2].length > 180) throw unavailable();
    const bytes = await readImage(root, parts);
    const extension = extname(parts[2]).toLowerCase();
    if (!artifactContentType(bytes, extension).startsWith('image/')) throw unavailable();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    planned.push({ reference, bytes, sha256, sessionId: parts[1], path: `.orkestrai/bot-artifacts/${nodeId}/${sha256}/image${extension}` });
  }
  const assertRelevant = async () => {
    const [fresh, currentWorkspace] = await Promise.all([workspaceRepository.getNode(nodeId), workspaceRepository.getWorkspace(workspace.id)]);
    const current = fresh?.payload as TerminalNodePayload;
    if (fresh?.workspaceId !== workspace.id || currentWorkspace?.workingDir !== workspace.workingDir || currentWorkspace.suspendedAt
      || current?.provider !== payload.provider || (current.profileId ?? null) !== (payload.profileId ?? null)
      || planned.some(item => current.agentSessionId !== item.sessionId && !Object.values(current.structuredConversations ?? {}).includes(item.sessionId))) throw unavailable();
  };
  const owner = { actorType: 'user' as const, assertRelevant };
  for (const item of planned) {
    try { await assistantArtifactService.read(workspace.id, item.path, item.sha256, owner); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      await assistantArtifactService.receive(workspace.id, item.path, owner, async () => item.bytes);
    }
    const original = item.reference.source;
    const replacement = original.replace(/\]\([\s\S]*$/, `](<${item.path}>)`);
    body = body.split(original).join(replacement);
  }
  return body;
}
