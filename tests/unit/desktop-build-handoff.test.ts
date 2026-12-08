import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadDesktopBuildHandoff, saveDesktopBuildHandoff } from '../../scripts/desktop-build-handoff.mjs';

const roots: string[] = [];
const buildId = 'a'.repeat(32);
const script = fileURLToPath(new URL('../../scripts/build-desktop.mjs', import.meta.url));
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'orkestrai split build ')); roots.push(root);
  const builder = { getBuildDirectory: () => join(root, '.svelte-kit'), config: { kit: { paths: { base: '' } }, secret: 'never-copy-owner-context' }, prerendered: { paths: [] } };
  return { root, builder };
}

describe('desktop build process isolation', () => {
  it('persists only bounded build inputs and rejects stale handoffs', () => {
    const { root, builder } = fixture();
    const file = saveDesktopBuildHandoff(builder as never, { cwd: root, buildId });
    expect(readFileSync(file, 'utf8')).not.toContain('never-copy-owner-context');
    expect(loadDesktopBuildHandoff({ cwd: root, buildId })).toMatchObject({ outDir: '.svelte-kit', base: '', buildId });
    expect(() => loadDesktopBuildHandoff({ cwd: root, buildId: 'b'.repeat(32) })).toThrow('stale');
    writeFileSync(file, 'x'.repeat(128 * 1024 + 1));
    expect(() => loadDesktopBuildHandoff({ cwd: root, buildId })).toThrow('too large');
  });

  it('rejects a handoff outside the build output before writing', () => {
    const { root, builder } = fixture();
    builder.getBuildDirectory = () => join(root, '..');
    expect(() => saveDesktopBuildHandoff(builder as never, { cwd: root, buildId })).toThrow('Invalid');
  });

  it.each([false, true])('runs separate Node processes and stops after a failed compiler (failure: %s)', failure => {
    const { root } = fixture();
    mkdirSync(join(root, 'node_modules/vite/bin'), { recursive: true }); mkdirSync(join(root, 'scripts'));
    writeFileSync(join(root, 'node_modules/vite/bin/vite.js'), `const fs=require('node:fs'); fs.writeFileSync('phase.json',JSON.stringify({pid:process.pid,id:process.env.ORKESTRAI_BUILD_ID,deferred:process.env.ORKESTRAI_DEFER_NODE_ADAPTER})); process.exit(${failure ? 7 : 0});`);
    writeFileSync(join(root, 'scripts/build-desktop-server.mjs'), `import fs from 'node:fs'; const first=JSON.parse(fs.readFileSync('phase.json')); let compilerAlive=true; try{process.kill(first.pid,0)}catch{compilerAlive=false} fs.writeFileSync('adapter.json',JSON.stringify({pid:process.pid,id:process.env.ORKESTRAI_BUILD_ID,compilerAlive}));`);
    const result = spawnSync(process.execPath, [script], { cwd: root, encoding: 'utf8', timeout: 10_000 });
    expect(result.error).toBeUndefined(); expect(result.status).toBe(failure ? 1 : 0);
    const first = JSON.parse(readFileSync(join(root, 'phase.json'), 'utf8'));
    expect(first.deferred).toBe('1');
    if (failure) expect(() => readFileSync(join(root, 'adapter.json'))).toThrow();
    else {
      const second = JSON.parse(readFileSync(join(root, 'adapter.json'), 'utf8'));
      expect(second).toMatchObject({ id: first.id, compilerAlive: false });
      expect(second.pid).not.toBe(first.pid);
    }
  });
});
