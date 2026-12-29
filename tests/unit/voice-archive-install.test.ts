import { afterEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { installVoiceArchive } from '../../src/lib/modules/agent-room/infrastructure/voice/voice-install.mjs';
import { zipSync, strToU8 } from 'fflate';

let directory: string;
afterEach(async () => { vi.unstubAllGlobals(); if (directory) await rm(directory, { recursive: true, force: true }); });
async function fixture(name: string, extra = {}) {
  directory = await mkdtemp(join(tmpdir(), 'voz usuário com espaços-'));
  const bytes = await readFile(resolve('tests/fixtures/voice', `${name}.tar.bz2`));
  const def = { id: 'test', dir: 'model', url: 'https://example.invalid/model',
    required: ['encoder.onnx', 'encoder.weights'], sha256: createHash('sha256').update(bytes).digest('hex'), ...extra };
  // The archive name matches the previous version so a valid download is reusable.
  await writeFile(join(directory, 'test.tar.bz2'), bytes);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Must reuse verified cached download'); }));
  return { def, bytes };
}
it('extracts bzip2 in a worker with no system tools and preserves external ONNX weights', async () => {
  const { def } = await fixture('good');
  const ticks = setInterval(() => {}, 5);
  try { await installVoiceArchive(def, directory); } finally { clearInterval(ticks); }
  expect(await readFile(join(directory, 'model/encoder.weights'), 'utf8')).toBe('weights');
  await access(join(directory, 'model/.complete'));
  expect(await readdir(directory)).toEqual(['model']);
  await installVoiceArchive(def, directory);
  expect(fetch).not.toHaveBeenCalled();
});
it.each(['traversal', 'link', 'missing'])('rejects %s and retains the archive for retry without publishing a partial model', async name => {
  const { def } = await fixture(name);
  await expect(installVoiceArchive(def, directory)).rejects.toThrow();
  expect(await readdir(directory)).toEqual(['test.tar.bz2']);
  await expect(access(join(directory, 'model/.complete'))).rejects.toThrow();
});
it('rejects a truncated bzip2 stream even with a matching download digest', async () => {
  const { def, bytes } = await fixture('good');
  const truncated = bytes.subarray(0, -12);
  await writeFile(join(directory, 'test.tar.bz2'), truncated);
  def.sha256 = createHash('sha256').update(truncated).digest('hex');
  await expect(installVoiceArchive(def, directory)).rejects.toThrow();
  expect(await readdir(directory)).toEqual(['test.tar.bz2']);
});
it('removes a corrupt cache and verifies replacement bytes', async () => {
  const { def, bytes } = await fixture('good');
  await writeFile(join(directory, 'test.tar.bz2'), 'corrupt');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(bytes)));
  await installVoiceArchive(def, directory);
  expect(fetch).toHaveBeenCalledTimes(1);
  await access(join(directory, 'model/.complete'));
});
it('extracts only node.exe from a runtime ZIP without external executables', async () => {
  directory = await mkdtemp(join(tmpdir(), 'voz-runtime-'));
  const bytes = zipSync({ 'runtime/node.exe': strToU8('native-runtime'), 'runtime/npm/a.js': strToU8('excluded') });
  await writeFile(join(directory, 'node.zip'), bytes);
  await installVoiceArchive({ id: 'node', dir: 'runtime', format: 'zip', onlyFile: 'runtime/node.exe',
    required: ['node.exe'], sha256: createHash('sha256').update(bytes).digest('hex') }, directory);
  expect((await readdir(join(directory, 'runtime'))).sort()).toEqual(['.complete', 'node.exe']);
});
it('skips official Node npm/corepack symlinks while extracting only the runtime binary', async () => {
  directory = await mkdtemp(join(tmpdir(), 'voz-node-'));
  const bytes = await readFile(resolve('tests/fixtures/voice/runtime.tar.gz'));
  await writeFile(join(directory, 'node.tar.gz'), bytes);
  await installVoiceArchive({ id: 'node', dir: 'runtime', format: 'gz', onlyFile: 'runtime/bin/node',
    required: ['bin/node'], sha256: createHash('sha256').update(bytes).digest('hex') }, directory);
  expect(await readdir(join(directory, 'runtime/bin'))).toEqual(['node']);
});

it('reclaims only its own incomplete extraction after a process crash before retrying', async () => {
  const { def } = await fixture('good');
  await mkdir(join(directory, '.test.extracting'));
  await writeFile(join(directory, '.test.extracting/abandoned-partial-model'), 'stale');
  await writeFile(join(directory, 'unrelated-user-file'), 'keep');
  await installVoiceArchive(def, directory);
  expect((await readdir(directory)).sort()).toEqual(['model', 'unrelated-user-file']);
  expect(await readFile(join(directory, 'unrelated-user-file'), 'utf8')).toBe('keep');
});
