import adapter from '@sveltejs/adapter-node';
import { saveDesktopBuildHandoff } from './desktop-build-handoff.mjs';

/** Keep the official Node adapter; desktop loopback assets need no gzip/Brotli copies. */
export default function desktopNodeAdapter() {
  const node = adapter({ precompress: false });
  return {
    ...node,
    /** @param {import('@sveltejs/kit').Builder} builder */
    async adapt(builder) {
      if (process.env.ORKESTRAI_DEFER_NODE_ADAPTER === '1') {
        saveDesktopBuildHandoff(builder);
        console.log('[build:adapter] Server bundling deferred until the Vite process exits.');
        return;
      }
      // Vite has finished emitting client/SSR output. Collect its dead compiler
      // graphs before Rollup reads that output again for the production server.
      if (typeof globalThis.gc === 'function') {
        const before = process.memoryUsage().heapUsed;
        globalThis.gc();
        console.log(`[build:adapter] heap ${Math.round(before / 1024 ** 2)} -> ${Math.round(process.memoryUsage().heapUsed / 1024 ** 2)} MiB`);
      }
      await node.adapt(builder);
    },
  };
}
