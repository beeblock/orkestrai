import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ adapt: vi.fn(), options: vi.fn() }));
const handoff = vi.hoisted(() => vi.fn());
vi.mock('../../scripts/desktop-build-handoff.mjs', () => ({ saveDesktopBuildHandoff: handoff }));
vi.mock('@sveltejs/adapter-node', () => ({ default: (options: unknown) => {
  calls.options(options);
  return { name: '@sveltejs/adapter-node', supports: { read: () => true }, adapt: calls.adapt };
} }));
import desktopNodeAdapter from '../../scripts/desktop-node-adapter.mjs';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); calls.adapt.mockReset(); calls.options.mockClear(); handoff.mockReset(); });

describe('desktop production adapter', () => {
  it('hands off production adaptation instead of retaining the live compiler graph', async () => {
    vi.stubEnv('ORKESTRAI_DEFER_NODE_ADAPTER', '1');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const builder = { marker: 'deferred' } as never;
    await desktopNodeAdapter().adapt(builder);
    expect(handoff).toHaveBeenCalledExactlyOnceWith(builder);
    expect(calls.adapt).not.toHaveBeenCalled();
  });
  it('releases compiler garbage before official server bundling and preserves the builder and errors', async () => {
    const order: string[] = [], builder = { marker: 'public-builder' } as never;
    vi.stubGlobal('gc', () => order.push('collect'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    calls.adapt.mockImplementation(async value => { expect(value).toBe(builder); order.push('adapt'); throw new Error('server-bundle-failed'); });
    const target = desktopNodeAdapter();
    expect(calls.options).toHaveBeenCalledWith({ precompress: false });
    expect(target.supports?.read?.({} as never)).toBe(true);
    await expect(target.adapt(builder)).rejects.toThrow('server-bundle-failed');
    expect(order).toEqual(['collect', 'adapt']);
  });

  it('uses the official adapter without requiring GC outside the production command', async () => {
    vi.stubGlobal('gc', undefined);
    calls.adapt.mockResolvedValue(undefined);
    const builder = { marker: 'sync-and-dev' } as never;
    await desktopNodeAdapter().adapt(builder);
    expect(calls.adapt).toHaveBeenCalledExactlyOnceWith(builder);
  });
});
