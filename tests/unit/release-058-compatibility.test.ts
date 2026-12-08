import { afterEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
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

  it('keeps streamed Node header extraction compatible with the actual node-gyp dependency', async () => {
    const root = await mkdtemp(join(tmpdir(), 'release-node-gyp-tar-')); roots.push(root);
    const input = join(root, 'input'), output = join(root, 'output');
    await mkdir(join(input, 'node-fixture'), { recursive: true }); await mkdir(output);
    await writeFile(join(input, 'node-fixture', 'node.h'), 'native header fixture');
    const tar = require('tar');
    const file = join(root, 'headers.tar.gz');
    await tar.c({ cwd: input, file, gzip: true }, ['node-fixture/node.h']);
    const archive = await readFile(file), library = Buffer.from('native library fixture');
    const hash = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');
    const sums = `${hash(archive)}  node-v24.12.0-headers.tar.gz\n`
      + ['x64', 'arm64', 'ia32'].map(arch => `${hash(library)}  win-${arch}/node.lib`).join('\n');
    const server = createServer((request, response) => {
      const path = request.url ?? '';
      if (path.endsWith('-headers.tar.gz')) response.end(archive);
      else if (path.endsWith('/SHASUMS256.txt')) response.end(sums);
      else if (path.endsWith('/node.lib')) response.end(library);
      else { response.statusCode = 404; response.end(); }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address() as { port: number };
      await promisify(execFile)(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'install', '24.12.0',
        '--devdir', output, '--dist-url', `http://127.0.0.1:${address.port}`], { timeout: 15000, maxBuffer: 1024 * 1024 });
      expect(await readFile(join(output, '24.12.0', 'node.h'), 'utf8')).toBe('native header fixture');
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
  }, 20000);
});
