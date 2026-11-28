import { afterEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ adapt: vi.fn(), options: vi.fn() }));
vi.mock('@sveltejs/adapter-node', () => ({ default: (options: unknown) => {
  calls.options(options);
  return { name: '@sveltejs/adapter-node', supports: { read: () => true }, adapt: calls.adapt };
} }));
import desktopNodeAdapter from '../../scripts/desktop-node-adapter.mjs';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); calls.adapt.mockReset(); calls.options.mockClear(); });

describe('desktop production adapter', () => {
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
