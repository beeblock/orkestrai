// Pure-JS extraction runs outside the Core event loop. No shell or OS archive tools.
import { parentPort, workerData } from 'node:worker_threads';
import { createReadStream } from 'node:fs';
import { readFile, mkdir, writeFile, chmod } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createGunzip } from 'node:zlib';
import unbzip2 from '@balena/unbzip2-stream';
import { extract } from 'tar';
import { unzipSync } from 'fflate';

const { archive, staging, directory, format, onlyFile } = workerData;
function validate(path, type = 'File') {
  const parts = path.replace(/\/$/, '').split('/');
  if (!path || /[\\:\x00-\x1f]/.test(path) || parts.some(p => !p || p === '.' || p === '..') ||
      parts[0] !== directory) {
    throw new Error(`Unsafe voice archive entry: ${path.slice(0, 160)}`);
  }
  if (onlyFile && path !== onlyFile) return false;
  if (!['File', 'OldFile', 'Directory'].includes(type)) throw new Error(`Unsafe voice archive entry type: ${type}`);
  return true;
}
try {
  if (format === 'zip') {
    // Runtime ZIP is bounded; extract only node.exe, never npm/corepack's files.
    const bytes = await readFile(archive);
    if (bytes.length > 128 * 1024 ** 2) throw new Error('Voice runtime archive exceeds size limit');
    const files = unzipSync(bytes, { filter: entry => {
      const selected = validate(entry.name, entry.name.endsWith('/') ? 'Directory' : 'File');
      if (selected && entry.originalSize > 160 * 1024 ** 2) throw new Error('Voice runtime exceeds size limit');
      return selected;
    } });
    for (const [name, data] of Object.entries(files)) {
      await mkdir(dirname(join(staging, name)), { recursive: true });
      await writeFile(join(staging, name), data, { flag: 'wx' });
    }
  } else {
    const source = createReadStream(archive);
    const unpacked = format === 'bz2' ? unbzip2() : createGunzip();
    source.on('error', error => unpacked.destroy(error));
    source.pipe(unpacked);
    let lastProgress = 0;
    source.on('data', () => {
      if (Date.now() - lastProgress > 1000) {
        lastProgress = Date.now();
        parentPort.postMessage({ progress: source.bytesRead });
      }
    });
    try {
      await extract({ cwd: staging, input: unpacked, strict: true, preserveOwner: false,
        filter: (path, entry) => validate(path, entry.type) });
    } catch (error) {
      source.destroy(); unpacked.destroy();
      throw error;
    }
  }
  if (onlyFile && format !== 'zip') await chmod(join(staging, onlyFile), 0o755);
  parentPort.postMessage({ ok: true });
} catch (error) {
  parentPort.postMessage({ error: error instanceof Error ? error.message : String(error) });
}
