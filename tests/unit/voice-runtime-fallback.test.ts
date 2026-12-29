import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const { probe } = vi.hoisted(() => ({ probe: vi.fn() }));
vi.mock('node:child_process', async importOriginal => ({ ...await importOriginal<typeof import('node:child_process')>(), execFileSync: probe }));
let root: string;
const original = Object.getOwnPropertyDescriptor(process.versions, 'electron');
beforeEach(async () => {
  vi.resetModules(); probe.mockReset();
  root = await mkdtemp(join(tmpdir(), 'voice-runtime-fallback-'));
  vi.stubEnv('ORKESTRAI_DATA_DIR', root); vi.stubEnv('HOME', root); vi.stubEnv('USERPROFILE', root);
  Object.defineProperty(process.versions, 'electron', { value: '42.11.18', configurable: true });
  const { PARAKEET, SUPERTONIC } = await import('$lib/modules/agent-room/infrastructure/voice/voice-models.mjs');
  for (const def of [PARAKEET, SUPERTONIC]) {
    const target = join(root, 'voice/models', def.dir); await mkdir(target, { recursive: true });
    await writeFile(join(target, '.complete'), 'existing-model');
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
});
afterEach(async () => {
  if (original) Object.defineProperty(process.versions, 'electron', original);
  else delete (process.versions as Record<string, unknown>).electron;
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); await rm(root, { recursive: true, force: true });
});
it('keeps voice usable through a validated real system Node when runtime download is unavailable', async () => {
  probe.mockReturnValue(Buffer.from('24.12.0'));
  const voice = await import('$lib/modules/agent-room/infrastructure/voice/EmbeddedVoice.js');
  expect(voice.embeddedModelsReady()).toBe(false);
  await voice.ensureEmbeddedModels();
  expect(voice.embeddedDownloadStatus()).toMatchObject({ ready: true, error: null });
  expect(probe).toHaveBeenCalled();
  expect(probe.mock.calls[0][1][1]).toContain('!process.versions.electron');
});
it('does not claim ready when neither a bundled nor a compatible real Node is available', async () => {
  probe.mockReturnValue(Buffer.from(''));
  const voice = await import('$lib/modules/agent-room/infrastructure/voice/EmbeddedVoice.js');
  await expect(voice.ensureEmbeddedModels()).rejects.toThrow('503');
  expect(voice.embeddedDownloadStatus()).toMatchObject({ ready: false, downloading: false, error: expect.stringContaining('503') });
});
