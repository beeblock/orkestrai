// Native cold setup: the same downloader/extractor and inference worker shipped in the app.
import assert from 'node:assert/strict';
import { fork, execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { installVoiceArchive } from '../src/lib/modules/agent-room/infrastructure/voice/voice-install.mjs';
import { PARAKEET, SUPERTONIC } from '../src/lib/modules/agent-room/infrastructure/voice/voice-models.mjs';
import { voiceNodeArchive } from '../src/lib/modules/agent-room/infrastructure/voice/voice-runtime-models.mjs';

const root = await mkdtemp(join(tmpdir(), 'Orkestrai voz usuário com espaços-'));
let child;
try {
  // Empty PATH proves no tar, bzip2, Git, Python or separately installed Node is used.
  process.env.PATH = join(root, 'no-system-tools');
  const started = Date.now();
  for (const model of [PARAKEET, SUPERTONIC]) {
    let last = -1;
    await installVoiceArchive(model, root, { onProgress: percent => {
      const step = Math.floor(percent / 20);
      if (step !== last) { last = step; console.log(`${model.id}: ${percent}%`); }
    }, onExtracting: () => console.log(`Extracting ${model.id} without external tools`) });
  }
  const runtime = voiceNodeArchive(process.platform, process.arch);
  await installVoiceArchive(runtime, join(root, 'runtime'));
  const node = join(root, 'runtime', runtime.bin);
  assert.match((await promisify(execFile)(node, ['--version'])).stdout, /^v24\.12\.0/);
  const sample = await readFile(join(root, PARAKEET.dir, 'test_wavs/en.wav'));
  const data = sample.indexOf('data') + 8;
  const rate = sample.readUInt32LE(24);
  const frames = Math.floor((sample.length - data) / 2);
  const samples = new Float32Array(Math.floor(frames * 16000 / rate));
  for (let i = 0; i < samples.length; i++) samples[i] = sample.readInt16LE(data + Math.floor(i * rate / 16000) * 2) / 32768;
  child = fork(resolve('src/lib/modules/agent-room/infrastructure/voice/voice-worker.mjs'), [], {
    execPath: node, execArgv: [], serialization: 'advanced',
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: root, TMP: root, HOME: root, USERPROFILE: root, VOICE_PARAKEET_DIR: join(root, PARAKEET.dir), VOICE_SUPERTONIC_DIR: join(root, SUPERTONIC.dir) },
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  const request = (id, kind, payload) => new Promise((resolvePromise, reject) => {
    const timer = setTimeout(() => done(new Error(`${kind} exceeded 3 minutes`)), 180000);
    const message = result => { if (result.id === id) done(result.ok ? null : new Error(result.error), result); };
    const exit = code => done(new Error(`Voice child exited (${code})`));
    function done(error, result) {
      clearTimeout(timer); child.off('message', message); child.off('exit', exit);
      if (error) reject(error); else resolvePromise(result);
    }
    child.on('message', message); child.once('exit', exit); child.send({ id, kind, payload });
  });
  const transcription = await request(1, 'transcribe', { samples: Buffer.from(samples.buffer) });
  assert.ok(transcription.text.length > 20, 'Real freshly extracted model must transcribe speech');
  console.log(`ASR: ${transcription.text}`);
  const speech = await request(2, 'speak', { text: 'Olá. A voz está funcionando.', sid: 0, language: 'pt', speed: 1 });
  assert.equal(speech.sampleRate, 44100);
  assert.ok(speech.pcm16.length > 10000, 'TTS must produce audio from fresh models');
  console.log(`Cold voice setup + real ASR/TTS passed on ${process.platform}/${process.arch} in ${Math.round((Date.now()-started)/1000)}s`);
} finally {
  if (child) { const exited = new Promise(done => child.once('exit', done)); child.kill(); await exited; }
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
