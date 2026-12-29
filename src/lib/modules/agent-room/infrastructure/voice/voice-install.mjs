import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, lstat, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Worker } from 'node:worker_threads';

export async function archiveDigest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
export async function downloadVoiceFile(url, destination, onProgress, sha256) {
  const temporary = `${destination}.part`;
  try {
    const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) });
    if (!response.ok || !response.body) throw new Error(`Voice download HTTP ${response.status}: ${url}`);
    const total = Number(response.headers.get('content-length') || 0);
    const hash = createHash('sha256');
    let received = 0;
    const meter = new Transform({ transform(chunk, encoding, callback) {
      hash.update(chunk); received += chunk.length;
      if (total > 0) onProgress?.(Math.min(100, Math.round(received / total * 100)));
      callback(null, chunk);
    } });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(temporary));
    if (sha256 && hash.digest('hex') !== sha256) throw new Error(`O download de ${url} falhou na verificacao de integridade.`);
    await rename(temporary, destination);
  } finally { await rm(temporary, { force: true }); }
}

export function extractVoiceArchive(options) {
  return new Promise((resolvePromise, reject) => {
    const worker = new Worker(join(process.cwd(), 'src/lib/modules/agent-room/infrastructure/voice/voice-archive-worker.mjs'), {
      workerData: options, execArgv: [],
    });
    let settled = false;
    // Progress resets the deadline: slow HDDs must not fail at a fixed 5 minutes.
    const timer = setTimeout(() => finish(new Error('Voice extraction stopped making progress for 10 minutes')), 10 * 60_000);
    async function finish(error) {
      if (settled) return;
      settled = true; clearTimeout(timer);
      await worker.terminate();
      if (error) reject(error); else resolvePromise();
    }
    worker.on('message', message => {
      if (message.progress !== undefined) timer.refresh();
      else if (message.ok) finish();
      else if (message.error) finish(new Error(message.error));
    });
    worker.on('error', finish);
    worker.on('exit', code => { if (!settled) finish(new Error(`Voice extractor exited before completion (${code})`)); });
  });
}

export async function installVoiceArchive(def, root, { onProgress, onExtracting } = {}) {
  root = resolve(root);
  await mkdir(root, { recursive: true });
  const target = join(root, def.dir);
  try { await access(join(target, '.complete')); return target; } catch { /* cold/failed setup */ }
  const archive = join(root, `${def.id}.${def.format === 'zip' ? 'zip' : def.format === 'gz' ? 'tar.gz' : 'tar.bz2'}`);
  let valid = false;
  try { valid = await archiveDigest(archive) === def.sha256; } catch { /* no cache */ }
  if (!valid) {
    await rm(archive, { force: true });
    onProgress?.(0);
    await downloadVoiceFile(def.url, archive, onProgress, def.sha256);
  }
  // A process crash cannot run finally. Reclaim this model's previous private
  // staging directory on retry instead of accumulating another gigabyte.
  const staging = join(root, `.${def.id}.extracting`);
  await rm(staging, { recursive: true, force: true });
  await mkdir(staging, { mode: 0o700 });
  try {
    onExtracting?.();
    await extractVoiceArchive({ archive, staging, directory: def.dir, format: def.format || 'bz2', onlyFile: def.onlyFile });
    for (const name of def.required) {
      const info = await lstat(join(staging, def.dir, name));
      if (!info.isFile() || info.size === 0) throw new Error(`Voice archive is missing a nonempty file: ${name}`);
    }
    await writeFile(join(staging, def.dir, '.complete'), new Date().toISOString(), { flag: 'wx' });
    // Old partial installs are replaced only once extraction and validation succeed.
    await rm(target, { recursive: true, force: true });
    await rename(join(staging, def.dir), target);
    await rm(archive, { force: true });
    return target;
  } finally { await rm(staging, { recursive: true, force: true }); }
}
