import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { floorService, withFloorGitSlot } from '$lib/modules/agent-room/application/services/FloorService.js';
import { floorOverviewService } from '$lib/modules/agent-room/application/services/FloorOverviewService.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.ts';
import { AgentFloor } from '$lib/modules/agent-room/domain/models/AgentFloor.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import * as diskGuard from '$lib/modules/agent-room/infrastructure/disk-guard.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { CreateCanvasNodeDto } from '$lib/modules/agent-room/application/dto/WorkspaceDtos.js';
import { canvasRectsOverlap } from '$lib/modules/agent-room/domain/canvas-placement.js';

const repos: string[] = [];

function makeRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'orkestrai-floor-'));
  repos.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'teste@orkestrai.local'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Teste'], { cwd: dir });
  writeFileSync(join(dir, 'app.ts'), 'const v = 1;\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-m', 'inicial'], { cwd: dir });
  return dir;
}

function git(cwd: string, args: string[]) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

describe('FloorService', () => {
  useSvelarTest({ refreshDatabase: true });
  // The host disk must not decide these tests; disk behavior is tested explicitly.
  beforeEach(() => {
    vi.spyOn(diskGuard, 'freeDiskBytes').mockResolvedValue(50 * 1024 ** 3);
    vi.spyOn(diskGuard, 'assertFreeDisk').mockResolvedValue();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of repos.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps a current coordinator checkout even while its terminal is not running', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'coordinator', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'leader' });
    const coordinator = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Coordinator', floorId: floor.id, payload: { provider: 'codex', maestro: true } });
    const [audit] = await floorService.audit(workspace.id);
    expect(audit.blockers).toContain('leadership_role');
    expect(audit.safeToRemove).toBe(false);
    await workspaceRepository.updateNode(coordinator.id, { payload: { provider: 'codex', maestro: false } });
    const [after] = await floorService.audit(workspace.id);
    expect(after.blockers).not.toContain('leadership_role');
  });

  it('cria andar com worktree e branch, lista e renomeia', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'Fix login' });
    expect(floor.branch).toBe('orkestrai/fix-login');
    expect(git(dir, ['worktree', 'list'])).toContain('fix-login');
    expect(git(floor.path, ['branch', '--show-current']).trim()).toBe('orkestrai/fix-login');

    expect(await floorService.list(workspace.id)).toHaveLength(1);

    const renamed = await floorService.rename(floor.id, 'Fix login 2');
    expect(renamed.name).toBe('Fix login 2');

    await floorService.remove(floor.id, true);
    expect(await floorService.list(workspace.id)).toHaveLength(0);
    expect(git(dir, ['branch', '--list', 'orkestrai/*'])).not.toContain('fix-login');
  });

  it('keeps a node created in a floor view on that floor and places floor agents clear of the ground floor', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    // Skip bridge provisioning: it would write provider configuration under the real home.
    vi.spyOn(workspaceService, 'get').mockResolvedValue(workspace as never);
    const floor = await floorService.create(workspace.id, { name: 'frente' });
    const leader = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Leader', x: 80, y: 80, width: 560, height: 360, payload: { provider: 'claude', maestro: true } });
    const create = (input: Record<string, unknown>) => workspaceService.createNode(CreateCanvasNodeDto.from(workspace.id, input as never));

    const note = await create({ type: 'note', title: 'Floor note', payload: { content: '' }, floorId: floor.id });
    expect(note.floorId).toBe(floor.id);
    const agent = await create({ type: 'terminal', title: 'Dev', payload: { provider: 'claude', command: '/bin/cat', args: [] }, floorId: floor.id });
    expect(agent.floorId).toBe(floor.id);
    expect(canvasRectsOverlap(agent, leader)).toBe(false);
    expect(canvasRectsOverlap(agent, note)).toBe(false);

    await expect(create({ type: 'note', title: 'Lost', floorId: '018f0000-0000-7000-8000-000000000001' })).rejects.toThrow('Andar não encontrado');
    expect((await workspaceRepository.listNodes(workspace.id)).map((node) => node.title)).not.toContain('Lost');
  });

  it('clona layout do terreo quando pedido', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'note', title: 'Nota terreo' });
    const terminal = await workspaceRepository.createNode({
      workspaceId: workspace.id,
      type: 'terminal',
      title: 'Agente terreo',
      payload: { provider: 'codex', sessionId: 'pty-ground', agentSessionId: 'conversation-ground' },
    });

    const floor = await floorService.create(workspace.id, { name: 'andar', cloneLayout: true });
    const floorNodes = await workspaceRepository.listNodes(workspace.id, floor.id);
    expect(floorNodes).toHaveLength(2);
    expect(floorNodes.every((node) => node.floorId === floor.id)).toBe(true);
    const terminalClone = floorNodes.find((node) => node.type === 'terminal')!;
    expect(terminalClone.payload).toMatchObject({ provider: 'codex', floorCloneOfNodeId: terminal.id, resumeRecovery: false });
    expect(terminalClone.payload).not.toHaveProperty('sessionId');
    expect(terminalClone.payload).not.toHaveProperty('agentSessionId');

    await floorService.remove(floor.id, true);
  });

  it('retira nos e edges do andar ao excluir sem apagar o historico', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const ground = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Lider' });
    const floor = await floorService.create(workspace.id, { name: 'temporario' });
    const worker = await workspaceRepository.createNode({
      workspaceId: workspace.id,
      floorId: floor.id,
      type: 'terminal',
      title: 'Worker temporario',
    });
    await workspaceRepository.createEdge({ workspaceId: workspace.id, sourceNodeId: ground.id, targetNodeId: worker.id });

    await floorService.remove(floor.id, true);

    expect((await workspaceRepository.listNodes(workspace.id)).map((node) => node.id)).toEqual([ground.id]);
    expect(await workspaceRepository.listEdges(workspace.id)).toEqual([]);
    expect((await workspaceRepository.listNodes(workspace.id, floor.id, true, true)).map((node) => node.id)).toEqual([worker.id]);
  });

  it('aterrissa mudancas do andar na branch principal', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'feature' });

    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'muda v']);

    const preview = await floorService.landingPreview(floor.id);
    expect(preview.to).toBe('main');
    expect(preview.stat).toContain('app.ts');

    const landed = await floorService.land(floor.id);
    expect(landed.merged).toBe(true);
    expect(git(dir, ['log', '-1', '--format=%s'])).toContain('Merge');
    expect((await import('node:fs')).readFileSync(join(dir, 'app.ts'), 'utf8')).toContain('v = 2');
  });

  it('refuses a landing that conflicts with local changes and changes nothing', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'feature' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'muda v']);

    writeFileSync(join(dir, 'app.ts'), 'const v = 99;\n');
    await expect(floorService.land(floor.id)).rejects.toThrow('Nenhum arquivo foi alterado');
    expect(readFileSync(join(dir, 'app.ts'), 'utf8')).toBe('const v = 99;\n');
    await expect(floorService.remove(floor.id, true)).rejects.toThrow('unmerged_commits_review_required');
    expect(existsSync(floor.path)).toBe(true);
  });

  it('removes a floor whose files reached main by copy and keeps its branch', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'ported' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    writeFileSync(join(floor.path, 'new.ts'), 'export const added = true;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'trabalho do andar']);
    // The leader ports the same files to main in its own commit; histories differ.
    writeFileSync(join(dir, 'app.ts'), 'const v = 2;\n');
    writeFileSync(join(dir, 'new.ts'), 'export const added = true;\n');
    writeFileSync(join(dir, 'other.ts'), 'export const later = 1;\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'porte conferido']);

    expect(await floorService.remove(floor.id, true)).toMatchObject({ removed: true, branchDeleted: false });
    expect(existsSync(floor.path)).toBe(false);
    expect(git(dir, ['branch', '--list', 'orkestrai/ported']).trim()).toContain('orkestrai/ported');
  });

  it('still removes a ported floor after main changed those files again', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'ported-then-evolved' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'trabalho do andar']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 2;\n');
    git(dir, ['commit', '-am', 'porte']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 3;\n');
    git(dir, ['commit', '-am', 'evolucao posterior']);

    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ integration: 'content_integrated', safeToRemove: true });
    expect((await floorService.cleanup(workspace.id, [{ floorId: floor.id, revision: audit.revision }]))[0]).toMatchObject({ removed: true });
  });

  it('archives a reviewed floor with commits main lacks only when it is clean, keeping the branch', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'adapted' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'trabalho do andar']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 2; // adaptado\n');
    git(dir, ['commit', '-am', 'porte adaptado']);

    writeFileSync(join(floor.path, 'rascunho.ts'), 'nao commitado\n');
    let [audit] = await floorService.audit(workspace.id);
    expect(audit.blockers).toEqual(expect.arrayContaining(['unmerged_commits_review_required', 'local_changes_or_untracked_or_ignored_files']));
    expect((await floorService.cleanup(workspace.id, [{ floorId: floor.id, revision: audit.revision, archive: true }]))[0]).toMatchObject({ removed: false });
    expect(existsSync(floor.path)).toBe(true);

    rmSync(join(floor.path, 'rascunho.ts'));
    [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ safeToRemove: false, blockers: ['unmerged_commits_review_required'] });
    expect((await floorService.cleanup(workspace.id, [{ floorId: floor.id, revision: audit.revision }]))[0]).toMatchObject({ removed: false });
    expect((await floorService.cleanup(workspace.id, [{ floorId: floor.id, revision: audit.revision, archive: true }]))[0]).toMatchObject({ removed: true });
    expect(existsSync(floor.path)).toBe(false);
    expect(git(dir, ['branch', '--list', 'orkestrai/adapted']).trim()).toContain('orkestrai/adapted');
    expect((await AgentFloor.find(floor.id))?.getAttribute('status')).toBe('archived');
  });

  it('clears a floor whose folder was deleted outside Orkestrai, keeping its branch and any assigned work', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const archived = await floorService.create(workspace.id, { name: 'unmerged' });
    writeFileSync(join(archived.path, 'app.ts'), 'const v = 2;\n');
    git(archived.path, ['commit', '-am', 'trabalho do andar']);
    const pruned = await floorService.create(workspace.id, { name: 'pruned' });
    const busy = await floorService.create(workspace.id, { name: 'busy' });
    const worker = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Worker', floorId: busy.id, payload: { provider: 'codex' } });
    await taskBoardService.create(workspace.id, { title: 'Em andamento', assigneeNodeId: worker.id, dispatch: false });
    // Deleted by hand: two still registered in Git, one Git no longer knows.
    for (const floor of [archived, busy]) rmSync(floor.path, { recursive: true, force: true });
    git(dir, ['worktree', 'remove', '--force', pruned.path]);

    const overview = await floorOverviewService.get(workspace.id);
    expect(overview.floors.map((item) => item.git.missing)).toEqual([true, true, true]);
    const audit = await floorService.audit(workspace.id);
    expect(audit.map(({ missing, safeToRemove, blockers }) => ({ missing, safeToRemove, blockers }))).toEqual([
      { missing: true, safeToRemove: true, blockers: [] },
      { missing: true, safeToRemove: true, blockers: [] },
      { missing: true, safeToRemove: false, blockers: ['pending_tasks'] },
    ]);

    expect((await floorService.cleanup(workspace.id, [{ floorId: archived.id, revision: audit[0].revision, archive: true }]))[0]).toMatchObject({ removed: true });
    expect(await floorService.remove(pruned.id)).toEqual({ removed: true });
    await expect(floorService.remove(busy.id)).rejects.toThrow('pending_tasks');
    expect((await AgentFloor.find(archived.id))?.getAttribute('status')).toBe('archived');
    expect((await AgentFloor.find(pruned.id))?.getAttribute('status')).toBe('deleted');
    expect((await floorService.list(workspace.id)).map((floor) => floor.id)).toEqual([busy.id]);
    expect(git(dir, ['worktree', 'list'])).not.toContain('unmerged');
    expect(git(dir, ['log', '-1', '--format=%s', 'orkestrai/unmerged']).trim()).toBe('trabalho do andar');
  });

  it('keeps a floor whose project folder is unreachable instead of treating it as deleted', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'offline' });
    const moved = `${dir}-unmounted`;
    repos.push(moved);
    execFileSync('mv', [dir, moved]);
    const [audit] = await floorService.audit(workspace.id).catch(() => [null]);
    expect(audit?.safeToRemove ?? false).toBe(false);
    await expect(floorService.remove(floor.id)).rejects.toThrow();
    expect((await AgentFloor.find(floor.id))?.getAttribute('status')).toBe('active');
  });

  it('keeps a floor that brings back content main had before the floor started', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'app.ts'), 'const v = 2;\n');
    git(dir, ['commit', '-am', 'v2 antes do andar']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'revert' });
    // The floor reverts app.ts to the first version, which main held before the fork.
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 1;\n');
    git(floor.path, ['commit', '-am', 'reverte v2']);
    writeFileSync(join(dir, 'other.ts'), 'export const later = 1;\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'trabalho na main']);

    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ safeToRemove: false, blockers: ['unmerged_commits_review_required'] });
    expect(audit.integration).not.toBe('content_integrated');
    await expect(floorService.remove(floor.id)).rejects.toThrow('unmerged_commits_review_required');
  });

  it('keeps a floor whose only change is a file mode main lacks', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'run.sh'), '#!/bin/sh\necho ok\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'script']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'chmod' });
    chmodSync(join(floor.path, 'run.sh'), 0o755);
    git(floor.path, ['commit', '-am', 'torna executavel']);
    // Main touches the same file's content but never makes it executable.
    writeFileSync(join(dir, 'run.sh'), '#!/bin/sh\necho ok\n# nota\n');
    git(dir, ['commit', '-am', 'nota']);
    writeFileSync(join(dir, 'run.sh'), '#!/bin/sh\necho ok\n');
    git(dir, ['commit', '-am', 'volta o conteudo']);

    const [audit] = await floorService.audit(workspace.id);
    expect(audit.integration).not.toBe('content_integrated');
    expect(audit.safeToRemove).toBe(false);

    // Once main also makes it executable, the floor's work is there.
    chmodSync(join(dir, 'run.sh'), 0o755);
    git(dir, ['commit', '-am', 'executavel na main']);
    const [after] = await floorService.audit(workspace.id);
    expect(after).toMatchObject({ integration: 'content_integrated', safeToRemove: true });
  });

  it('keeps a floor whose files differ from main', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'partial' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    writeFileSync(join(floor.path, 'new.ts'), 'export const added = true;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'trabalho do andar']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 2;\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'porte parcial']);

    await expect(floorService.remove(floor.id)).rejects.toThrow('unmerged_commits_review_required');
    expect(existsSync(floor.path)).toBe(true);
  });

  it('starts a floor from the owner working tree without touching the owner index', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    writeFileSync(join(dir, 'notes.md'), 'draft\n');
    const statusBefore = git(dir, ['status', '--porcelain']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'snapshot' });
    expect(floor).toMatchObject({ baseKind: 'snapshot', baseCommit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(readFileSync(join(floor.path, 'app.ts'), 'utf8')).toContain('const local = true;');
    expect(readFileSync(join(floor.path, 'notes.md'), 'utf8')).toBe('draft\n');
    expect(git(dir, ['status', '--porcelain'])).toBe(statusBefore);
    expect(git(dir, ['diff', '--cached', '--name-only'])).toBe('');
    expect(git(dir, ['log', '--oneline'])).not.toContain('snapshot');
  });

  it.each(['true', 'false'])('never copies tracked internal state or nested Floors from a clean HEAD into a new snapshot (autocrlf=%s)', async (autocrlf) => {
    const dir = makeRepo();
    git(dir, ['config', 'core.autocrlf', autocrlf]);
    for (const path of ['.orkestrai/floors/old/game/generated/art.png', 'game/.orkestrai/floors/nested/build/game.bin']) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), 'Existing owner artifact; do not delete.');
    }
    // A previously contaminated repository can track these despite ignore rules.
    git(dir, ['add', '--force', '.orkestrai', 'game']);
    git(dir, ['commit', '-m', 'existing tracked internal state']);
    const head = git(dir, ['rev-parse', 'HEAD']);
    const index = git(dir, ['ls-files', '--stage']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Internal state', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'safe' });

    expect(existsSync(join(floor.path, '.orkestrai'))).toBe(false);
    expect(existsSync(join(floor.path, 'game/.orkestrai'))).toBe(false);
    // Checkout follows Git's LF/CRLF policy; the canonical source must match.
    expect(git(floor.path, ['hash-object', '--path=app.ts', 'app.ts']).trim())
      .toBe(git(dir, ['rev-parse', `${head.trim()}:app.ts`]).trim());
    expect(git(dir, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(dir, ['ls-files', '--stage'])).toBe(index);
    expect(readFileSync(join(dir, '.orkestrai/floors/old/game/generated/art.png'), 'utf8')).toContain('Existing owner artifact');
  });

  it('excludes untracked internal data even if info/exclude only mentions Orkestrai in a comment', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, '.git/info/exclude'), '# .orkestrai is managed by the app\n');
    mkdirSync(join(dir, '.orkestrai/previous/game/.orkestrai/floors/nested'), { recursive: true });
    writeFileSync(join(dir, '.orkestrai/previous/game/.orkestrai/floors/nested/art.png'), 'approved artwork');
    mkdirSync(join(dir, 'generated'));
    writeFileSync(join(dir, 'generated/art.png'), 'authored generated artwork');
    writeFileSync(join(dir, 'draft.ts'), 'export const draft = true;');
    const workspace = await workspaceRepository.createWorkspace({ name: 'Untracked state', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'safe-untracked' });

    expect(existsSync(join(floor.path, '.orkestrai'))).toBe(false);
    expect(readFileSync(join(floor.path, 'generated/art.png'), 'utf8')).toBe('authored generated artwork');
    expect(readFileSync(join(floor.path, 'draft.ts'), 'utf8')).toContain('draft');
    expect(git(floor.path, ['ls-files'])).not.toContain('.orkestrai');
  });

  it('rejects an explicitly selected branch containing internal state before creating its worktree', async () => {
    const dir = makeRepo();
    mkdirSync(join(dir, '.orkestrai/floors/legacy'), { recursive: true });
    writeFileSync(join(dir, '.orkestrai/floors/legacy/build.bin'), 'old build');
    git(dir, ['add', '--force', '.orkestrai']);
    git(dir, ['commit', '-m', 'legacy contaminated branch']);
    git(dir, ['branch', 'legacy']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Legacy branch', workingDir: dir });

    await expect(floorService.create(workspace.id, { name: 'existing', branch: 'legacy', existingBranch: true }))
      .rejects.toThrow(/internal Orkestrai data/);
    expect(existsSync(join(dir, '.orkestrai/floors/existing'))).toBe(false);
    expect(await floorService.list(workspace.id)).toEqual([]);
    expect(git(dir, ['branch', '--list', 'legacy'])).toContain('legacy');
  });

  it('repairs exclusions through Git when the selected checkout has a .git file', async () => {
    const dir = makeRepo();
    const linked = mkdtempSync(join(tmpdir(), 'orkestrai-floor-linked-'));
    repos.push(linked);
    git(dir, ['worktree', 'add', '-b', 'linked', linked]);
    writeFileSync(join(dir, '.git/info/exclude'), '# .orkestrai only appears in a comment\n');
    mkdirSync(join(linked, '.orkestrai/generated'), { recursive: true });
    writeFileSync(join(linked, '.orkestrai/generated/art.png'), 'owner art');
    const workspace = await workspaceRepository.createWorkspace({ name: 'Linked checkout', workingDir: linked });

    const floor = await floorService.create(workspace.id, { name: 'from-linked' });

    expect(existsSync(join(floor.path, '.orkestrai'))).toBe(false);
    expect(readFileSync(join(dir, '.git/info/exclude'), 'utf8').split(/\r?\n/)).toContain('**/.orkestrai/*');
    expect(readFileSync(join(linked, '.orkestrai/generated/art.png'), 'utf8')).toBe('owner art');
  });

  it('reserves the total untracked snapshot before adding assets to Git', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'one.bin'), '123456');
    writeFileSync(join(dir, 'two.bin'), '123456');
    const workspace = await workspaceRepository.createWorkspace({ name: 'Snapshot budget', workingDir: dir });
    vi.mocked(diskGuard.assertFreeDisk).mockImplementation(async (_path, minimum) => {
      if (minimum > 3 * 1024 ** 3 + 8) throw new Error('Snapshot exceeds available space');
    });

    await expect(floorService.create(workspace.id, { name: 'too-large' })).rejects.toThrow('Snapshot exceeds available space');

    expect(git(dir, ['branch', '--list', 'orkestrai/too-large'])).toBe('');
    expect(git(dir, ['ls-files'])).toBe('app.ts\n');
    expect(readFileSync(join(dir, 'one.bin'), 'utf8')).toBe('123456');
    expect(await floorService.list(workspace.id)).toEqual([]);
  });

  it('preserves tracked roles, skills, designs and unknown authored state while omitting runtime copies and tokens', async () => {
    const dir = makeRepo();
    const authored = ['.orkestrai/roles/qa/role.json', '.orkestrai/roles/qa/AGENTS.md',
      '.orkestrai/skills/testing/SKILL.md', '.orkestrai/designs/layout.orkestrai-design.json',
      '.orkestrai/notes/decision.md', '.orkestrai/images/approved.png',
      '.orkestrai/bin/project-helper.sh',
      '.claude/skills/custom/SKILL.md', '.agents/skills/custom/SKILL.md'];
    for (const path of [...authored, '.orkestrai/workspace.json', '.orkestrai/bin/orkestrai', '.orkestrai/floors/old/build.bin']) {
      mkdirSync(join(dir, path, '..'), { recursive: true });
      writeFileSync(join(dir, path), path.endsWith('workspace.json') ? '{"token":"test-only-secret"}' : `Owner source: ${path}`);
    }
    git(dir, ['add', '--force', '.']); git(dir, ['commit', '-m', 'portable definitions and legacy runtime']);
    const index = git(dir, ['ls-files', '--stage']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Portable definitions', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'portable' });

    for (const path of authored) expect(readFileSync(join(floor.path, path), 'utf8')).toBe(`Owner source: ${path}`);
    for (const path of ['.orkestrai/workspace.json', '.orkestrai/bin/orkestrai', '.orkestrai/floors']) expect(existsSync(join(floor.path, path))).toBe(false);
    expect(git(dir, ['ls-files', '--stage'])).toBe(index);
    expect(readFileSync(join(dir, '.orkestrai/workspace.json'), 'utf8')).toContain('test-only-secret');
  });

  it('includes new portable definitions after migrating the exact old generated exclude block', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, '.git/info/exclude'), ['.orkestrai/', '.claude/skills/orkestrai/',
      '.cline/skills/orkestrai/', '.devin/skills/orkestrai/', '.agents/skills/orkestrai/', ''].join('\n'));
    for (const path of ['.orkestrai/roles/qa/role.json', '.orkestrai/skills/testing/SKILL.md', '.orkestrai/designs/source.json']) {
      mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), 'Portable source');
    }
    mkdirSync(join(dir, '.orkestrai/floors/old'), { recursive: true });
    writeFileSync(join(dir, '.orkestrai/floors/old/art.bin'), 'runtime copy');
    const workspace = await workspaceRepository.createWorkspace({ name: 'New definitions', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'new-definitions' });

    for (const path of ['.orkestrai/roles/qa/role.json', '.orkestrai/skills/testing/SKILL.md', '.orkestrai/designs/source.json']) {
      expect(readFileSync(join(floor.path, path), 'utf8')).toBe('Portable source');
    }
    expect(existsSync(join(floor.path, '.orkestrai/floors'))).toBe(false);
    expect(git(dir, ['ls-files'])).toBe('app.ts\n');
  });

  it('accepts an existing branch with portable definitions and no runtime state', async () => {
    const dir = makeRepo();
    mkdirSync(join(dir, '.orkestrai/roles/qa'), { recursive: true });
    writeFileSync(join(dir, '.orkestrai/roles/qa/role.json'), '{"name":"QA"}');
    git(dir, ['add', '--force', '.orkestrai']); git(dir, ['commit', '-m', 'portable role']);
    git(dir, ['branch', 'portable-role']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Existing portable role', workingDir: dir });

    const floor = await floorService.create(workspace.id, { name: 'existing-role', branch: 'portable-role', existingBranch: true });

    expect(readFileSync(join(floor.path, '.orkestrai/roles/qa/role.json'), 'utf8')).toBe('{"name":"QA"}');
  });

  it('excludes internal state across the whole repository when the workspace points at a subdirectory', async () => {
    const dir = makeRepo();
    const project = join(dir, 'game[1]');
    for (const path of ['.orkestrai/floors/old', 'game[1]/.orkestrai/floors/old', 'game[1]/ProjectSettings', 'game[1]/Library']) {
      mkdirSync(join(dir, path), { recursive: true });
    }
    writeFileSync(join(dir, '.orkestrai/floors/old/build.bin'), 'parent state');
    writeFileSync(join(project, '.orkestrai/floors/old/build.bin'), 'project state');
    writeFileSync(join(project, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.0f1');
    writeFileSync(join(project, 'Library/cache.bin'), 'project cache');
    git(dir, ['add', '--force', '.']);
    git(dir, ['commit', '-m', 'existing parent and project state']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Nested project', workingDir: project });
    const index = git(dir, ['ls-files', '--stage']);

    const floor = await floorService.create(workspace.id, { name: 'nested-source' });

    expect(git(floor.path, ['ls-files'])).not.toContain('.orkestrai');
    expect(git(floor.path, ['ls-files'])).not.toContain('Library/cache.bin');
    expect(readFileSync(join(dir, '.orkestrai/floors/old/build.bin'), 'utf8')).toBe('parent state');
    expect(git(dir, ['ls-files', '--stage'])).toBe(index);
  });

  it('counts modified tracked bytes relative to a nested workspace before staging a snapshot', async () => {
    const dir = makeRepo();
    const project = join(dir, 'game[1]');
    mkdirSync(project);
    writeFileSync(join(project, 'scene.txt'), 'old scene');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'nested source']);
    const replacement = 'new scene data'.repeat(128);
    writeFileSync(join(project, 'scene.txt'), replacement);
    const workspace = await workspaceRepository.createWorkspace({ name: 'Nested snapshot budget', workingDir: project });
    const ownerIndex = git(dir, ['ls-files', '--stage']);
    vi.mocked(diskGuard.assertFreeDisk).mockImplementation(async (_path, minimum) => {
      if (minimum >= diskGuard.DISK_LIMITS.floorCreate + Buffer.byteLength(replacement)) {
        throw new Error('Modified nested source exceeds snapshot space');
      }
    });

    await expect(floorService.create(workspace.id, { name: 'nested-budget' }))
      .rejects.toThrow('Modified nested source exceeds snapshot space');

    expect(existsSync(join(project, '.orkestrai/floors/nested-budget'))).toBe(false);
    expect(readFileSync(join(project, 'scene.txt'), 'utf8')).toBe(replacement);
    expect(git(dir, ['ls-files', '--stage'])).toBe(ownerIndex);
    expect(await floorService.list(workspace.id)).toEqual([]);
  });

  it('omits Unity caches from a new snapshot while preserving game source and approved generated art', async () => {
    const dir = makeRepo();
    for (const path of ['ProjectSettings', 'Assets', 'Library/PackageCache', 'Temp', 'generated']) mkdirSync(join(dir, path), { recursive: true });
    writeFileSync(join(dir, 'ProjectSettings/ProjectVersion.txt'), 'm_EditorVersion: 6000.0.0f1');
    writeFileSync(join(dir, 'Assets/Hero.cs'), 'class Hero {}');
    writeFileSync(join(dir, 'Library/PackageCache/cache.bin'), 'tracked derived cache');
    git(dir, ['add', 'ProjectSettings', 'Assets', 'Library']);
    git(dir, ['commit', '-m', 'existing Unity source and cache']);
    writeFileSync(join(dir, 'Temp/compile.bin'), 'untracked temporary cache');
    writeFileSync(join(dir, 'generated/approved.png'), 'approved art');
    const workspace = await workspaceRepository.createWorkspace({ name: 'Unity snapshot', workingDir: dir });
    const index = git(dir, ['ls-files', '--stage']);

    const floor = await floorService.create(workspace.id, { name: 'unity-source' });

    expect(existsSync(join(floor.path, 'Library'))).toBe(false);
    expect(existsSync(join(floor.path, 'Temp'))).toBe(false);
    expect(readFileSync(join(floor.path, 'Assets/Hero.cs'), 'utf8')).toBe('class Hero {}');
    expect(readFileSync(join(floor.path, 'generated/approved.png'), 'utf8')).toBe('approved art');
    expect(git(dir, ['ls-files', '--stage'])).toBe(index);
    expect(readFileSync(join(dir, 'Library/PackageCache/cache.bin'), 'utf8')).toBe('tracked derived cache');
  });

  it('checks tracked checkout size before Git starts materializing a large tree', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'Checkout budget', workingDir: dir });
    const subject = floorService as unknown as { git: (workspace: unknown, cwd: string, args: string[], env?: Record<string, string>) => Promise<string> };
    const original = subject.git.bind(subject);
    vi.spyOn(subject, 'git').mockImplementation(async (workspace, cwd, args, env) => {
      if (args.slice(0, 4).join(' ') === 'ls-tree -r -l -z') {
        return `100644 blob ${'a'.repeat(40)} ${6 * 1024 ** 3}\tgame/large-asset.bin\0`;
      }
      return original(workspace, cwd, args, env);
    });
    vi.mocked(diskGuard.assertFreeDisk).mockImplementation(async (_path, minimum) => {
      if (minimum > 4 * 1024 ** 3) throw new Error('Checkout exceeds available space');
    });

    await expect(floorService.create(workspace.id, { name: 'too-large-checkout' })).rejects.toThrow('Checkout exceeds available space');

    expect(existsSync(join(dir, '.orkestrai/floors/too-large-checkout'))).toBe(false);
    expect(git(dir, ['branch', '--list', 'orkestrai/too-large-checkout'])).toBe('');
    expect(await floorService.list(workspace.id)).toEqual([]);
  });

  it('removes an untouched snapshot floor and its branch like any merged floor', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'AGENTS.md'), 'provisioned\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'untouched' });
    expect(floor.baseKind).toBe('snapshot');
    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ merged: true, integration: 'unchanged', safeToRemove: true });
    await expect(floorService.remove(floor.id, true)).resolves.toMatchObject({ removed: true, branchDeleted: true });
    expect(git(dir, ['branch', '--list', floor.branch])).toBe('');
  });

  it('lands only the floor delta on a dirty main checkout as one commit and retires the floor', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'other.ts'), 'export const other = 1;\n');
    git(dir, ['add', 'other.ts']);
    git(dir, ['commit', '-m', 'other']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'delta' });
    writeFileSync(join(floor.path, 'feature.ts'), 'export const feature = 1;\n');
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 1;\nconst local = true;\nconst floor = true;\n');
    // The owner's own staged work in an unrelated file must not ride along.
    writeFileSync(join(dir, 'other.ts'), 'export const other = 2;\n');
    git(dir, ['add', 'other.ts']);
    const headBefore = git(dir, ['rev-parse', 'HEAD']).trim();
    const preview = await floorService.landingPreview(floor.id);
    expect(preview).toMatchObject({ mode: 'patch', conflicts: [], targetDirty: true, pendingInFloor: 2 });

    const result = await floorService.land(floor.id, undefined, { message: 'feat(profile): add company bio' });
    expect(result).toMatchObject({ merged: true, mode: 'patch', files: 2, committedPending: expect.any(String), commit: expect.any(String), cleanup: 'removed' });
    expect(readFileSync(join(dir, 'feature.ts'), 'utf8')).toBe('export const feature = 1;\n');
    expect(readFileSync(join(dir, 'app.ts'), 'utf8')).toBe('const v = 1;\nconst local = true;\nconst floor = true;\n');
    expect(git(dir, ['rev-parse', 'HEAD^']).trim()).toBe(headBefore);
    expect(git(dir, ['rev-parse', 'HEAD']).trim()).toBe(result.commit);
    expect(git(dir, ['log', '-1', '--format=%s']).trim()).toBe('feat(profile): add company bio');
    expect(git(dir, ['show', '--name-only', '--format=', 'HEAD']).trim().split('\n').sort()).toEqual(['app.ts', 'feature.ts']);
    expect(git(dir, ['status', '--porcelain']).trim()).toBe('M  other.ts');
    expect(existsSync(floor.path)).toBe(false);
    expect((await floorService.get(floor.id))?.status).toBe('landed');
  });

  it('retires an integrated floor that holds only build output, test reports and logs', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, '.gitignore'), 'test-results/\n*.log\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'ignore artifacts']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'artifacts' });
    mkdirSync(join(floor.path, 'test-results', 'run'), { recursive: true });
    writeFileSync(join(floor.path, 'test-results', 'run', 'trace.zip'), 'trace');
    writeFileSync(join(floor.path, 'e2e.log'), 'log');
    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ merged: true, safeToRemove: true, blockers: [] });
    expect(audit.changes.ignored).toBe(2);
    await expect(floorService.remove(floor.id)).resolves.toMatchObject({ removed: true });
    expect(existsSync(floor.path)).toBe(false);
  });

  it('refuses to land through a symbolic link that leaves the workspace', async () => {
    const dir = makeRepo();
    const outside = mkdtempSync(join(tmpdir(), 'orkestrai-outside-'));
    repos.push(outside);
    writeFileSync(join(outside, 'config.ts'), 'export const external = true;\n');
    mkdirSync(join(dir, 'shared'));
    writeFileSync(join(dir, 'shared', 'config.ts'), 'export const external = false;\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'shared']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'linked' });
    writeFileSync(join(floor.path, 'shared', 'config.ts'), 'export const external = "overwritten";\n');
    // The main checkout's folder now points outside the repository.
    rmSync(join(dir, 'shared'), { recursive: true });
    symlinkSync(outside, join(dir, 'shared'));
    await expect(floorService.land(floor.id)).rejects.toThrow('link simbólico');
    expect(readFileSync(join(outside, 'config.ts'), 'utf8')).toBe('export const external = true;\n');
    expect(existsSync(floor.path)).toBe(true);
  });

  it('keeps ignored files that are not reports or caches, even inside a build folder', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, '.gitignore'), 'build/\ntest-results/\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'ignore']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'build-env' });
    mkdirSync(join(floor.path, 'build'));
    writeFileSync(join(floor.path, 'build', '.env'), 'API_KEY=secret');
    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ merged: true, safeToRemove: false });
    await expect(floorService.remove(floor.id)).rejects.toThrow('local_changes');
    expect(readFileSync(join(floor.path, 'build', '.env'), 'utf8')).toBe('API_KEY=secret');
    // A secret-looking name inside a report folder is kept as well.
    rmSync(join(floor.path, 'build'), { recursive: true });
    mkdirSync(join(floor.path, 'test-results'));
    writeFileSync(join(floor.path, 'test-results', '.env'), 'TOKEN=secret');
    await expect(floorService.remove(floor.id)).rejects.toThrow('local_changes');
  });

  it('keeps the floor and retries the commit when a repository hook refuses it', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'hooked' });
    writeFileSync(join(floor.path, 'feature.ts'), 'export const feature = 1;\n');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'feature']);
    const hook = join(dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\necho "lint failed" >&2\nexit 1\n');
    chmodSync(hook, 0o755);
    const headBefore = git(dir, ['rev-parse', 'HEAD']).trim();

    const refused = await floorService.land(floor.id);
    expect(refused).toMatchObject({ merged: false, commit: null, cleanup: 'pending', cleanupReason: 'commit_failed' });
    expect(refused.commitError).toContain('lint failed');
    expect(git(dir, ['rev-parse', 'HEAD']).trim()).toBe(headBefore);
    expect(existsSync(floor.path)).toBe(true);
    const [audit] = await floorService.audit(workspace.id);
    expect(audit.safeToRemove).toBe(false);

    rmSync(hook);
    const retried = await floorService.land(floor.id);
    expect(retried).toMatchObject({ merged: true, commit: expect.any(String), cleanup: 'removed' });
    expect(git(dir, ['show', '--name-only', '--format=', 'HEAD']).trim()).toBe('feature.ts');
    expect(existsSync(floor.path)).toBe(false);
  });

  it.skipIf(process.platform === 'win32')('lands a mode-only change and records it in the commit', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'deploy.sh'), '#!/bin/sh\necho deploy\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'script']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'exec-bit' });
    chmodSync(join(floor.path, 'deploy.sh'), 0o755);
    const result = await floorService.land(floor.id);
    expect(result).toMatchObject({ merged: true, commit: expect.any(String), cleanup: 'removed' });
    expect(lstatSync(join(dir, 'deploy.sh')).mode & 0o111).not.toBe(0);
    expect(git(dir, ['ls-tree', 'HEAD', 'deploy.sh'])).toMatch(/^100755 /);
  });

  it('retries a refused landing that deletes a file', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'legacy.ts'), 'export const legacy = 1;\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'legacy']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'remove-legacy' });
    rmSync(join(floor.path, 'legacy.ts'));
    writeFileSync(join(floor.path, 'feature.ts'), 'export const feature = 1;\n');
    git(floor.path, ['add', '-A']);
    git(floor.path, ['commit', '-m', 'replace legacy']);
    const hook = join(dir, '.git', 'hooks', 'pre-commit');
    writeFileSync(hook, '#!/bin/sh\nexit 1\n');
    chmodSync(hook, 0o755);
    await expect(floorService.land(floor.id)).resolves.toMatchObject({ merged: false, cleanupReason: 'commit_failed' });
    rmSync(hook);
    const retried = await floorService.land(floor.id);
    expect(retried).toMatchObject({ merged: true, commit: expect.any(String), cleanup: 'removed' });
    expect(git(dir, ['show', '--name-status', '--format=', 'HEAD']).trim().split('\n').sort()).toEqual(['A\tfeature.ts', 'D\tlegacy.ts']);
    expect(git(dir, ['status', '--porcelain']).trim()).toBe('M app.ts');
  });

  it('treats landed paths literally, never committing an ignored private file a pattern would match', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, '.gitignore'), 'configa.env\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'ignore private config']);
    writeFileSync(join(dir, 'configa.env'), 'SECRET=do-not-commit\n');
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'bracket-path' });
    writeFileSync(join(floor.path, 'config[ab].env'), 'PUBLIC=1\n');
    git(floor.path, ['add', '--', ':(literal)config[ab].env']);
    git(floor.path, ['commit', '-m', 'bracket config']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 1;\nconst local = true;\n');
    const result = await floorService.land(floor.id);
    expect(result).toMatchObject({ merged: true, mode: 'patch', commit: expect.any(String) });
    expect(git(dir, ['show', '--name-only', '--format=', 'HEAD']).trim()).toBe('config[ab].env');
    expect(git(dir, ['ls-files', '--', ':(literal)configa.env']).trim()).toBe('');
  });

  it('keeps a floor where a process still runs, such as a preview server', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'preview' });
    const server = spawn('sleep', ['30'], { cwd: floor.path, stdio: 'ignore' });
    try {
      const [audit] = await floorService.audit(workspace.id);
      expect(audit.blockers).toContain('running_process');
      await expect(floorService.remove(floor.id)).rejects.toThrow('running_process');
      expect(existsSync(floor.path)).toBe(true);
    } finally {
      server.kill();
    }
  });

  it('retires integrated idle floors to make room before creating a new one', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const done = await floorService.create(workspace.id, { name: 'done-work' });
    vi.mocked(diskGuard.freeDiskBytes).mockResolvedValue(1024 ** 3);
    const next = await floorService.create(workspace.id, { name: 'next-work' });
    expect(existsSync(done.path)).toBe(false);
    expect((await floorService.get(done.id))?.status).toBe('landed');
    expect(existsSync(next.path)).toBe(true);
  });

  it('merges concurrent edits to different lines of the same file', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'app.ts'), 'const a = 1;\nconst b = 2;\nconst c = 3;\n');
    git(dir, ['commit', '-am', 'tres linhas']);
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'concurrent' });
    writeFileSync(join(floor.path, 'app.ts'), 'const a = 1;\nconst b = 2;\nconst c = 30;\n');
    writeFileSync(join(dir, 'app.ts'), 'const a = 10;\nconst b = 2;\nconst c = 3;\n');
    const result = await floorService.land(floor.id);
    expect(result).toMatchObject({ mode: 'patch', files: 1 });
    expect(readFileSync(join(dir, 'app.ts'), 'utf8')).toBe('const a = 10;\nconst b = 2;\nconst c = 30;\n');
  });

  it('shares installed dependencies through a link farm but keeps caches per floor', async () => {
    const dir = makeRepo();
    writeFileSync(join(dir, 'package.json'), '{"name":"app"}\n');
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'package']);
    mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    mkdirSync(join(dir, 'node_modules', '.vite'), { recursive: true });
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'deps' });
    expect(lstatSync(join(floor.path, 'node_modules', 'pkg')).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(floor.path, 'node_modules', 'pkg', 'index.js'), 'utf8')).toBe('module.exports = 1;\n');
    expect(existsSync(join(floor.path, 'node_modules', '.vite'))).toBe(false);
    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ merged: true, safeToRemove: true });
    await floorService.remove(floor.id);
    expect(existsSync(join(dir, 'node_modules', 'pkg', 'index.js'))).toBe(true);
  });

  it('commits a floor agent work when its task is finished', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'worker' });
    const agent = await workspaceRepository.createNode({ workspaceId: workspace.id, type: 'terminal', title: 'Worker', floorId: floor.id, payload: { command: '/bin/cat' } });
    const task = await taskBoardService.create(workspace.id, { title: 'Implement upload', assigneeNodeId: agent.id, dispatch: false });
    writeFileSync(join(floor.path, 'upload.ts'), 'export const upload = true;\n');
    const done = await taskBoardService.update(workspace.id, task.id, { status: 'done', notifyCompletion: false });
    expect(done.completionFloor).toMatchObject({ id: floor.id, commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
    expect(git(floor.path, ['log', '-1', '--format=%B'])).toContain(`Orkestrai-Task: ${task.id}`);
    expect(git(floor.path, ['status', '--porcelain'])).toBe('');
  });

  it('audits and cleans merged floors in one revision-bound batch, retaining branches', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const first = await floorService.create(workspace.id, { name: 'one' });
    const second = await floorService.create(workspace.id, { name: 'two' });
    const audit = await floorService.audit(workspace.id);
    expect(audit).toHaveLength(2);
    expect(audit.every((item) => item.safeToRemove && item.merged)).toBe(true);
    expect(await floorService.cleanup(workspace.id, audit)).toEqual([
      { floorId: first.id, removed: true }, { floorId: second.id, removed: true },
    ]);
    expect(existsSync(first.path)).toBe(false);
    expect(git(dir, ['branch', '--list'])).toContain(first.branch);
  });

  it.each(['tracked', 'untracked', 'ignored'])('preserves %s files even when HEAD is merged', async (kind) => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: kind });
    if (kind === 'ignored') writeFileSync(join(dir, '.git/info/exclude'), '.orkestrai/\nlocal-secret\n');
    writeFileSync(join(floor.path, kind === 'tracked' ? 'app.ts' : 'local-secret'), 'do not lose');
    const [audit] = await floorService.audit(workspace.id);
    expect(audit).toMatchObject({ merged: true, safeToRemove: false });
    await expect(floorService.remove(floor.id)).rejects.toThrow('local_changes');
    expect(existsSync(floor.path)).toBe(true);
    expect((await floorService.get(floor.id))?.status).toBe('active');
  });

  it.each(['--assume-unchanged', '--skip-worktree'])('preserves files hidden from Git status by %s', async (flag) => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'hidden-changes' });
    git(floor.path, ['update-index', flag, 'app.ts']);
    writeFileSync(join(floor.path, 'app.ts'), 'private local configuration');
    expect(git(floor.path, ['status', '--porcelain'])).toBe('');
    await expect(floorService.remove(floor.id)).rejects.toThrow('hidden_index_flags');
    expect(existsSync(join(floor.path, 'app.ts'))).toBe(true);
  });

  it('detects stale revisions and continues the batch without deleting the changed floor', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'changed' });
    const audit = await floorService.audit(workspace.id);
    writeFileSync(join(floor.path, 'new-file'), 'new work');
    expect(await floorService.cleanup(workspace.id, audit)).toEqual([
      expect.objectContaining({ floorId: floor.id, removed: false, error: expect.stringContaining('mudou') }),
    ]);
    expect(existsSync(floor.path)).toBe(true);
  });

  it('reports actual merge-tree conflicts instead of claiming a clean preview', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'conflict' });
    writeFileSync(join(floor.path, 'app.ts'), 'const v = 2;\n');
    git(floor.path, ['commit', '-am', 'floor change']);
    writeFileSync(join(dir, 'app.ts'), 'const v = 3;\n');
    git(dir, ['commit', '-am', 'root change']);
    expect((await floorService.landingPreview(floor.id)).conflicts).toEqual(['app.ts']);
    await expect(floorService.land(floor.id)).rejects.toThrow('app.ts');
    expect((await floorService.get(floor.id))?.status).toBe('active');
  });

  it('does not abort an integration that the user already started', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'pending-merge' });
    writeFileSync(join(floor.path, 'new-file'), 'feature');
    git(floor.path, ['add', '.']);
    git(floor.path, ['commit', '-m', 'feature']);
    git(dir, ['merge', '--no-ff', '--no-commit', floor.branch]);
    const pendingHead = git(dir, ['rev-parse', 'MERGE_HEAD']);
    await expect(floorService.land(floor.id)).rejects.toThrow('integracao em andamento');
    expect(git(dir, ['rev-parse', 'MERGE_HEAD'])).toBe(pendingHead);
  });

  it('does not archive floor nodes or hide Git removal failures', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'locked' });
    const node = await workspaceRepository.createNode({ workspaceId: workspace.id, floorId: floor.id, type: 'note', title: 'Keep' });
    git(dir, ['worktree', 'lock', floor.path]);
    await expect(floorService.remove(floor.id)).rejects.toThrow();
    expect((await floorService.get(floor.id))?.status).toBe('active');
    expect((await workspaceRepository.listNodes(workspace.id)).map((item) => item.id)).toContain(node.id);
  });

  it('keeps successfully merged but unremoved floors visible and permits a cleanup retry', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'retry' });
    git(dir, ['worktree', 'lock', floor.path]);
    await expect(floorService.land(floor.id)).resolves.toMatchObject({ merged: true, mode: 'merge', cleanup: 'pending' });
    expect(await floorService.list(workspace.id)).toHaveLength(1);
    git(dir, ['worktree', 'unlock', floor.path]);
    await floorService.cleanup(workspace.id, await floorService.audit(workspace.id));
    expect(await floorService.list(workspace.id)).toHaveLength(0);
  });

  it.each(['landed', 'deleted'])('recovers legacy %s records whose worktrees were never removed', async (status) => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'legacy', workingDir: makeRepo() });
    const floor = await floorService.create(workspace.id, { name: 'leftover' });
    await AgentFloor.query().where('id', floor.id).update({ status });
    const audit = await floorService.audit(workspace.id);
    expect(audit).toHaveLength(1);
    expect(audit[0].safeToRemove).toBe(true);
    expect(await floorService.cleanup(workspace.id, audit)).toEqual([{ floorId: floor.id, removed: true }]);
    expect(await floorService.list(workspace.id)).toHaveLength(0);
  });

  it('rejects mixed-workspace cleanup before touching any floor', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: makeRepo() });
    const other = await workspaceRepository.createWorkspace({ name: 'other', workingDir: makeRepo() });
    const floor = await floorService.create(workspace.id, { name: 'ours' });
    const foreign = await floorService.create(other.id, { name: 'theirs' });
    const audit = [...await floorService.audit(workspace.id), ...await floorService.audit(other.id)];
    await expect(floorService.cleanup(workspace.id, audit)).rejects.toThrow('neste workspace');
    expect(existsSync(floor.path)).toBe(true);
    expect(existsSync(foreign.path)).toBe(true);
    await expect(floorService.requireFloor(workspace.id, foreign.id)).rejects.toThrow();
  });

  it('preserves worktrees used by a live terminal even if no floor node references it', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: makeRepo() });
    const floor = await floorService.create(workspace.id, { name: 'busy' });
    vi.spyOn(ptySessionManager, 'list').mockReturnValue([{ cwd: floor.path, exited: false }] as never);
    await expect(floorService.remove(floor.id)).rejects.toThrow('live_terminal');
  });

  it('refuses a persisted path outside managed floors', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: makeRepo() });
    const floor = await floorService.create(workspace.id, { name: 'invalid' });
    await AgentFloor.query().where('id', floor.id).update({ path: workspace.workingDir });
    await expect(floorService.remove(floor.id)).rejects.toThrow('unavailable');
    expect(existsSync(floor.path)).toBe(true);
  });

  it('shares simultaneous audits and overview scans but does not reuse stale results', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: makeRepo() });
    const floor = await floorService.create(workspace.id, { name: 'shared' });
    const list = vi.spyOn(floorService, 'list');
    const [first, second] = await Promise.all([floorService.audit(workspace.id), floorService.audit(workspace.id)]);
    expect(first).toBe(second);
    expect(list).toHaveBeenCalledTimes(1);
    await Promise.all([floorOverviewService.get(workspace.id), floorOverviewService.get(workspace.id)]);
    expect(list).toHaveBeenCalledTimes(2);
    writeFileSync(join(floor.path, 'new-file'), 'changed');
    expect((await floorService.audit(workspace.id))[0].safeToRemove).toBe(false);
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('caps concurrent Floor Git work at four, releasing slots even after failures', async () => {
    let active = 0;
    let peak = 0;
    const releases: Array<() => void> = [];
    const work = Array.from({ length: 24 }, (_, index) => withFloorGitSlot(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise<void>((release) => releases.push(release));
      active--;
      if (index === 3) throw new Error('test failure');
    }).catch(() => undefined));
    for (let batch = 0; batch < 6; batch++) {
      await vi.waitFor(() => expect(releases).toHaveLength(4));
      for (const release of releases.splice(0)) release();
    }
    await Promise.all(work);
    expect(peak).toBe(4);
    expect(active).toBe(0);
    await expect(withFloorGitSlot(async () => 'ready')).resolves.toBe('ready');
  });

  it('audits 24 worktrees in a single native request', async () => {
    const workspace = await workspaceRepository.createWorkspace({ name: 'audit-benchmark', workingDir: makeRepo() });
    for (let index = 0; index < 24; index++) await floorService.create(workspace.id, { name: `batch-${index}` });
    const started = performance.now();
    const result = await floorService.audit(workspace.id);
    const elapsedMs = Math.round(performance.now() - started);
    expect(result).toHaveLength(24);
    expect(result.every((item) => item.safeToRemove)).toBe(true);
    console.info(`[floor-audit benchmark] 24 clean merged worktrees: ${elapsedMs} ms; one service call, maximum four Git processes.`);
  }, 30_000);

  it('hooks recebem variaveis ORKESTRAI_*', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'MeuProj', workingDir: dir });
    const floor = await floorService.create(workspace.id, { name: 'hooked' });

    const results = await floorService.runHooks(floor, workspace, [
      { command: 'echo "$ORKESTRAI_FLOOR_NAME|$ORKESTRAI_PROJECT_NAME|$ORKESTRAI_BRANCH_NAME"' },
    ]);
    expect(results[0].ok).toBe(true);
    expect(results[0].output).toBe('hooked|MeuProj|orkestrai/hooked');

    await floorService.remove(floor.id, true);
  });

  it('salva e recupera hooks do workspace', async () => {
    const dir = makeRepo();
    const workspace = await workspaceRepository.createWorkspace({ name: 'ws', workingDir: dir });
    await floorService.saveHooks(workspace.id, {
      setup: [{ command: 'npm install' }],
      autoRunSetup: true,
      teardown: [{ command: 'echo fim' }],
    });
    const hooks = await floorService.hooksFor(workspace.id);
    expect(hooks.setup).toHaveLength(1);
    expect(hooks.autoRunSetup).toBe(true);
    expect(hooks.teardown).toHaveLength(1);
  });
});
