import { afterEach, expect, it } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

it.each(['success', 'ci', 'patch'])('installs inert dependencies before patching and compiling (%s)', async failure => {
  const root = await mkdtemp(join(tmpdir(), 'native install with spaces ')); roots.push(root);
  await mkdir(join(root, 'scripts'));
  const npm = join(root, 'npm fixture.cjs');
  await writeFile(npm, `const fs=require('node:fs'); const stage=process.argv[2];
    if(stage==='ci'&&!process.argv.includes('--ignore-scripts'))throw Error('Native hooks ran before patches');
    if(stage==='rebuild'&&!fs.existsSync('patched'))throw Error('Native rebuild ran before patches');
    fs.appendFileSync('events',stage+'\\n'); if(process.env.FAIL_STAGE===stage)process.exit(7);`);
  await writeFile(join(root, 'scripts/apply-dependency-patches.mjs'), `import fs from 'node:fs';
    fs.appendFileSync('events','patch\\n'); if(process.env.FAIL_STAGE==='patch')process.exit(8);
    fs.writeFileSync('patched','verified');`);
  // Windows collapses environment names case-insensitively; remove inherited
  // NPM_EXECPATH before setting the fixture instead of passing duplicate keys.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !['npm_execpath', 'fail_stage'].includes(key.toLowerCase())));
  const run = promisify(execFile)(process.execPath, [resolve('scripts/install-dependencies.mjs')], {
    cwd: root, env: { ...env, npm_execpath: npm, FAIL_STAGE: failure }, timeout: 10000,
  });
  if (failure === 'success') await run; else await expect(run).rejects.toThrow('Dependency installation stage failed');
  expect(await readFile(join(root, 'events'), 'utf8')).toBe(failure === 'ci' ? 'ci\n' : failure === 'patch' ? 'ci\npatch\n' : 'ci\npatch\nrebuild\n');
});
