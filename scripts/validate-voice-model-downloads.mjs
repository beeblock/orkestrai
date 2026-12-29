import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PARAKEET, SUPERTONIC } from '../src/lib/modules/agent-room/infrastructure/voice/voice-models.mjs';

/**
 * Check the small vendor metadata, without downloading model weights or changing
 * the reviewed pins. Runtime downloads independently hash the actual bytes.
 * @param {{ fetchFn?: typeof fetch, token?: string }} [options]
 */
export async function validateVoiceModelDownloads({ fetchFn = fetch, token } = {}) {
  const checked = [];
  for (const model of [PARAKEET, SUPERTONIC]) {
    const response = await fetchFn(`https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/assets/${model.assetId}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Voice model ${model.id}: vendor metadata returned HTTP ${response.status}; review the archive before publishing.`);
    const asset = await response.json();
    const name = new URL(model.url).pathname.split('/').at(-1);
    if (asset?.id !== model.assetId || asset?.name !== name || asset?.state !== 'uploaded'
      || asset?.browser_download_url !== model.url || asset?.size !== model.archiveBytes
      || asset?.digest !== `sha256:${model.sha256}`) {
      throw new Error(`Voice model ${model.id}: the published archive no longer matches its reviewed identity, size and SHA-256; review it before publishing.`);
    }
    checked.push({ id: model.id, bytes: model.archiveBytes, sha256: model.sha256 });
  }
  return checked;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const checked = await validateVoiceModelDownloads({ token: process.env.GH_TOKEN });
    console.log(`Verified reviewed vendor metadata for ${checked.length} voice model downloads.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Voice model metadata verification failed.');
    process.exitCode = 1;
  }
}
