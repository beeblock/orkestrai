import { expect, it } from 'vitest';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { trimPackageSourceMaps } from '../../scripts/trim-package-source-maps.mjs';
it('removes only packaged source maps and never follows links or removes runtime TypeScript and licenses', async () => {
  const root = await mkdtemp(join(tmpdir(), 'package-maps-'));
  try {
    const staging = join(root, 'package'); const external = join(root, 'external');
    await mkdir(staging); await mkdir(external);
    for (const file of ['runtime.js', 'runtime.js.map', 'runtime.d.ts', 'runtime.ts', 'LICENSE']) await writeFile(join(staging, file), file);
    await writeFile(join(external, 'user.map'), 'preserved');
    await symlink(external, join(staging, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(await trimPackageSourceMaps(staging)).toBe(1);
    expect(await readFile(join(external, 'user.map'), 'utf8')).toBe('preserved');
    for (const file of ['runtime.js', 'runtime.d.ts', 'runtime.ts', 'LICENSE']) expect(await readFile(join(staging, file), 'utf8')).toBe(file);
  } finally { await rm(root, { recursive: true, force: true }); }
});
