import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { rejectAmbiguousRequestPath } from '$lib/http/request-path.js';

const require = createRequire(import.meta.url);
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

describe('0.58 security dependency compatibility', () => {
  it('refuses protocol-relative action paths and preserves ordinary routes', () => {
    expect(rejectAmbiguousRequestPath('//attacker.example/action')?.status).toBe(400);
    for (const path of ['/', '/bots', '/api/agent-room/settings', '/files/a%2Fb']) expect(rejectAmbiguousRequestPath(path)).toBeNull();
  });

  it('keeps callback and promise glob clients on the patched matcher', async () => {
    const root = await mkdtemp(join(tmpdir(), 'release-glob-')); roots.push(root);
    await writeFile(join(root, 'keep.txt'), 'keep'); await writeFile(join(root, 'skip.log'), 'skip');
    const glob = require('glob');
    expect(await glob('*.txt', { cwd: root })).toEqual(['keep.txt']);
    expect(await new Promise((resolve, reject) => glob('*', { cwd: root, ignore: 'skip.log' }, (error: Error | null, paths: string[]) => error ? reject(error) : resolve(paths)))).toEqual(['keep.txt']);
    expect(glob.sync('*.txt', { cwd: root })).toEqual(['keep.txt']);
  });

  it('lets the actual Electron archive packager create and read an archive', async () => {
    const root = await mkdtemp(join(tmpdir(), 'release-asar-')); roots.push(root);
    const input = join(root, 'source'); await mkdir(input);
    await writeFile(join(input, 'example.txt'), 'archive compatibility');
    const asar = require('@electron/asar');
    const target = join(root, 'fixture.asar');
    await asar.createPackage(input, target);
    expect(asar.extractFile(target, 'example.txt').toString()).toBe('archive compatibility');
  });

  it('round-trips an actual Excel workbook through the updated ZIP dependency', async () => {
    const Excel = require('exceljs');
    const original = new Excel.Workbook(); original.addWorksheet('Report').addRow(['Total', 123]);
    const buffer = await original.xlsx.writeBuffer();
    const restored = new Excel.Workbook(); await restored.xlsx.load(buffer);
    expect(restored.getWorksheet('Report').getRow(1).getCell(2).value).toBe(123);
  });

  it('round-trips a voice-runtime style archive through the updated tar API', async () => {
    const root = await mkdtemp(join(tmpdir(), 'release-tar-')); roots.push(root);
    const input = join(root, 'input'), output = join(root, 'output'); await mkdir(input); await mkdir(output);
    await writeFile(join(input, 'model.txt'), 'model fixture');
    const tar = require('tar'), file = join(root, 'fixture.tar.gz');
    await tar.c({ cwd: input, file, gzip: true }, ['model.txt']);
    await tar.x({ cwd: output, file });
    expect(await readFile(join(output, 'model.txt'), 'utf8')).toBe('model fixture');
  });
});
