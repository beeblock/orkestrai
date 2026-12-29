import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PARAKEET, SUPERTONIC } from '$lib/modules/agent-room/infrastructure/voice/voice-models.mjs';
import { ensureEmbeddedModels } from '$lib/modules/agent-room/infrastructure/voice/EmbeddedVoice.js';
import { validateVoiceModelDownloads } from '../../scripts/validate-voice-model-downloads.mjs';

// Independent vendor metadata captured on 2026-12-29. The ASR asset was
// replaced on December 25 while its public download URL stayed unchanged.
const vendor = [
  { id: 939750547, name: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2', state: 'uploaded', size: 488140948,
    digest: 'sha256:45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d',
    browser_download_url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2' },
  { id: 418881054, name: 'sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2', state: 'uploaded', size: 128774318,
    digest: 'sha256:82fa96f91c4ef8abaae3a14a3f4153facf88bed821d1f7331cec2700f432c427',
    browser_download_url: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/sherpa-onnx-supertonic-3-tts-int8-2026-05-11.tar.bz2' },
];

describe('reviewed voice model downloads', () => {
  it('accepts the actual December archives and requests their exact asset identities', async () => {
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(vendor[0]))
      .mockResolvedValueOnce(Response.json(vendor[1]));
    await expect(validateVoiceModelDownloads({ fetchFn })).resolves.toHaveLength(2);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      'https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/939750547',
      'https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/418881054',
    ]);
  });

  it.each(['id', 'name', 'state', 'size', 'digest', 'browser_download_url'])('rejects a changed %s without adopting it', async field => {
    const changed = { ...vendor[0], [field]: field === 'id' || field === 'size' ? 1 : 'unreviewed' };
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(Response.json(changed));
    const original = PARAKEET.sha256;
    await expect(validateVoiceModelDownloads({ fetchFn })).rejects.toThrow('no longer matches');
    expect(PARAKEET.sha256).toBe(original);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('also rejects a changed speech-synthesis archive', async () => {
    const fetchFn = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(vendor[0]))
      .mockResolvedValueOnce(Response.json({ ...vendor[1], digest: `sha256:${'0'.repeat(64)}` }));
    await expect(validateVoiceModelDownloads({ fetchFn })).rejects.toThrow(SUPERTONIC.id);
  });

  it.each([404, 403, 500])('fails closed when vendor metadata returns HTTP %s', async status => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
    await expect(validateVoiceModelDownloads({ fetchFn })).rejects.toThrow(`HTTP ${status}`);
  });
});

describe('existing voice download behavior', () => {
  let directory: string | undefined;
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it('keeps complete installed models and never redownloads them', async () => {
    directory = await mkdtemp(join(tmpdir(), 'voice-download-'));
    vi.stubEnv('ORKESTRAI_DATA_DIR', directory);
    for (const model of [PARAKEET, SUPERTONIC]) {
      const target = join(directory, 'voice', 'models', model.dir);
      await mkdir(target, { recursive: true });
      await writeFile(join(target, '.complete'), 'already-installed');
    }
    const fetchFn = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchFn);
    await ensureEmbeddedModels();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await readFile(join(directory, 'voice', 'models', PARAKEET.dir, '.complete'), 'utf8')).toBe('already-installed');
  });

  it('still rejects corrupt bytes and removes the partial archive', async () => {
    directory = await mkdtemp(join(tmpdir(), 'voice-download-'));
    vi.stubEnv('ORKESTRAI_DATA_DIR', directory);
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response('corrupt model')));
    await expect(ensureEmbeddedModels()).rejects.toThrow('integridade');
    const archive = join(directory, 'voice', 'models', `${PARAKEET.id}.tar.bz2`);
    expect(existsSync(archive)).toBe(false);
    expect(existsSync(`${archive}.part`)).toBe(false);
    expect(existsSync(join(directory, 'voice', 'models', PARAKEET.dir, '.complete'))).toBe(false);
  });
});
