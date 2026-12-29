// Exercise the compiled Core API with an entirely fresh, isolated voice directory.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function smokePackagedVoice(runtime, appRoot) {
  appRoot = resolve(appRoot); runtime = resolve(runtime);
  const scratch = await mkdtemp(join(tmpdir(), 'Orkestrai voz instalada usuário-'));
  const home = join(scratch, 'home'); await mkdir(home); await mkdir(join(scratch, 'data'));
  const reservation = createServer();
  await new Promise(done => reservation.listen(0, '127.0.0.1', done));
  const port = reservation.address().port;
  await new Promise(done => reservation.close(done));
  const base = `http://127.0.0.1:${port}`;
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR,
    HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData/Roaming'),
    LOCALAPPDATA: join(home, 'AppData/Local'), XDG_CONFIG_HOME: join(home, '.config'), CODEX_HOME: join(home, '.codex'),
    TMP: scratch, TEMP: scratch, TMPDIR: scratch, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '',
    ORKESTRAI_DATA_DIR: scratch, DB_PATH: join(scratch, 'data/database.db'),
    ORKESTRAI_CORE_TOKEN: 'isolated-voice-qa', ORKESTRAI_SHIM_DIR: join(scratch, 'bin'),
    ORKESTRAI_RUNTIME_FILE: join(home, '.orkestrai/runtime.json'),
    APP_KEY: 'isolated-voice-qa-key', HOST: '127.0.0.1', PORT: String(port), ORIGIN: base,
  };
  const child = spawn(runtime, [join(appRoot, 'scripts/orkestrai-server.mjs')], {
    cwd: appRoot, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let output = ''; let spawnError;
  child.on('error', error => { spawnError = error; });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output = (output + chunk).slice(-16000); });
  const request = (path, options = {}) => fetch(`${base}/api/agent-room/voice/${path}`, {
    signal: AbortSignal.timeout(180000), ...options,
  });
  const started = Date.now();
  try {
    let ready = false;
    while (Date.now() - started < 90000) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode) throw new Error(`Packaged Core exited: ${output}`);
      try { const r = await request('models', { signal: AbortSignal.timeout(1000) }); if (r.ok) { await r.json(); ready = true; break; } } catch {}
      await new Promise(done => setTimeout(done, 100));
    }
    assert.ok(ready, `Packaged Core must become available: ${output}`);
    const initial = await request('models'); assert.equal((await initial.json()).data.ready, false);
    const start = await request('models', { method: 'POST', headers: { origin: base } });
    assert.equal(start.status, 202); await start.json();
    let installed = false;
    while (Date.now() - started < 15 * 60000) {
      const r = await request('models', { signal: AbortSignal.timeout(10000) });
      assert.ok(r.ok, `Voice status HTTP ${r.status}`);
      const { data } = await r.json();
      if (data.error) throw new Error(`Packaged voice setup: ${data.error}`);
      if (data.ready && !data.downloading) { installed = true; break; }
      await new Promise(done => setTimeout(done, 1000));
    }
    assert.ok(installed, 'Fresh packaged voice setup must finish');
    const { PARAKEET } = await import(pathToFileURL(join(appRoot, 'src/lib/modules/agent-room/infrastructure/voice/voice-models.mjs')).href);
    const sample = await readFile(join(scratch, 'voice/models', PARAKEET.dir, 'test_wavs/en.wav'));
    const form = new FormData(); form.append('file', new Blob([sample], { type: 'audio/wav' }), 'voice.wav');
    const transcriptResponse = await request('transcribe', { method: 'POST', headers: { origin: base }, body: form });
    const transcript = await transcriptResponse.json();
    assert.equal(transcriptResponse.ok, true, JSON.stringify(transcript));
    assert.ok(transcript.data.text.length > 20); console.log(`Packaged Core ASR: ${transcript.data.text}`);
    const speech = await request('speak', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Olá. A instalação da voz está funcionando.', voice: 'pt-BR-f1' }) });
    const audio = Buffer.from(await speech.arrayBuffer());
    assert.equal(speech.ok, true, audio.subarray(0, 300).toString());
    assert.equal(audio.toString('ascii', 0, 4), 'RIFF'); assert.ok(audio.length > 10000);
    console.log(`Installed compiled Core cold voice setup, ASR and Portuguese TTS passed in ${Math.round((Date.now()-started)/1000)}s`);
  } catch (error) { console.error(output); throw error; }
  finally {
    if (child.exitCode === null && !child.signalCode) {
      const exited = new Promise(done => child.once('exit', done)); child.kill(); await exited;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.ok(process.argv[2] && process.argv[3], 'Usage: smoke-packaged-voice-setup.mjs <runtime> <app-root>');
  await smokePackagedVoice(process.argv[2], process.argv[3]);
}
