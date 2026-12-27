import { expect, it, vi } from 'vitest';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import * as files from '$lib/modules/agent-room/infrastructure/transcript/TranscriptFiles.js';
import { publicTranscriptUpdates } from '$lib/modules/agent-room/infrastructure/transcript/AgentTranscript.js';

it('keeps bounded cached excerpts without retaining their full conversation strings', async () => {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'orkestrai-cache-memory-')));
  const root = join(home, '.claude', 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'));
  await mkdir(root, { recursive: true });
  let longReply = false;
  const reads = vi.spyOn(files, 'transcriptTail').mockImplementation(async () => JSON.stringify({
    type: 'assistant', timestamp: new Date().toISOString(), message: {
      stop_reason: 'end_turn', content: [{ type: 'text', text: longReply ? 'x'.repeat(400_000) : 'Warm up' }],
    },
  }));
  const providedGc = (globalThis as { gc?: () => void }).gc;
  if (!providedGc) setFlagsFromString('--expose_gc');
  const collect = providedGc ?? runInNewContext('gc') as () => void;
  try {
    await writeFile(join(root, 'warm.jsonl'), 'fixture');
    await publicTranscriptUpdates('claude', home, 'warm', 0, { homeDir: home });
    reads.mockClear(); collect(); collect();
    const before = process.memoryUsage().heapUsed;
    longReply = true;
    for (let index = 0; index < 200; index++) {
      const id = `memory-${index}`;
      await writeFile(join(root, `${id}.jsonl`), 'fixture');
      const result = await publicTranscriptUpdates('claude', home, id, 0, { homeDir: home });
      expect(result?.messages[0]?.text.length).toBe(8000);
    }
    // A spy's resolved promises otherwise retain the original mocked file data.
    reads.mockClear(); collect(); collect();
    const retained = process.memoryUsage().heapUsed - before;
    console.log(JSON.stringify({ cachedExcerpts: 200, retainedBytes: retained }));
    // Excerpts use about 3.2 MB; allow headroom for maps, promises and the runner.
    expect(retained).toBeLessThan(32 * 1024 * 1024);
    expect((await publicTranscriptUpdates('claude', home, 'memory-0', 0, { homeDir: home }))?.messages[0]?.text.length).toBe(8000);
    expect(reads).not.toHaveBeenCalled();
  } finally {
    reads.mockRestore();
    if (!providedGc) setFlagsFromString('--no_expose_gc');
    await rm(home, { recursive: true, force: true });
  }
}, 20_000);

async function conversation(text: string) {
  const home = await realpath(await mkdtemp(join(tmpdir(), 'orkestrai-cache-copy-')));
  const root = join(home, '.claude', 'projects', home.replace(/[^a-zA-Z0-9]/g, '-'));
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'copy.jsonl'), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(),
    message: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } }));
  return { home, read: () => publicTranscriptUpdates('claude', home, 'copy', 0, { homeDir: home }) };
}

it('preserves Unicode and an incomplete UTF-16 pair at the existing excerpt boundary', async () => {
  const text = 'Olá 👩🏽‍💻 café '.padEnd(7999, 'x') + '😃';
  const fixture = await conversation(text);
  try {
    expect((await fixture.read())?.messages[0]?.text).toBe(text.slice(0, 8000));
    expect((await fixture.read())?.messages[0]?.text).toBe(text.slice(0, 8000));
  } finally { await rm(fixture.home, { recursive: true, force: true }); }
});

it('retries an unchanged conversation after a cache-value copy fails', async () => {
  const fixture = await conversation('A public answer');
  const reads = vi.spyOn(files, 'transcriptTail');
  const copy = vi.spyOn(globalThis, 'structuredClone').mockImplementationOnce(() => { throw new Error('Synthetic cache copy failure'); });
  try {
    await expect(fixture.read()).rejects.toThrow('Synthetic cache copy failure');
    expect((await fixture.read())?.messages[0]?.text).toBe('A public answer');
    expect(reads).toHaveBeenCalledTimes(2);
  } finally {
    reads.mockRestore(); copy.mockRestore();
    await rm(fixture.home, { recursive: true, force: true });
  }
});
