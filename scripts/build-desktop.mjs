import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { unlinkSync } from 'node:fs';
import { resolve } from 'node:path';

const env = { ...process.env, ORKESTRAI_DEFER_NODE_ADAPTER: '1', ORKESTRAI_BUILD_ID: randomBytes(16).toString('hex') };
try { unlinkSync(resolve('.svelte-kit/desktop-adapter.json')); } catch (error) { if (error.code !== 'ENOENT') throw error; }

async function run(args) {
  const child = spawn(process.execPath, args, { env, stdio: 'inherit' });
  const interrupt = signal => child.kill(signal);
  const sigint = () => interrupt('SIGINT'), sigterm = () => interrupt('SIGTERM');
  process.once('SIGINT', sigint); process.once('SIGTERM', sigterm);
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => resolve(code)); });
    if (code !== 0) throw new Error(`Desktop build stage failed (${code ?? 'signal'})`);
  } finally { process.off('SIGINT', sigint); process.off('SIGTERM', sigterm); }
}

try {
  await run(['--expose-gc', '--max-old-space-size=12288', 'node_modules/vite/bin/vite.js', 'build']);
  console.log('[build:adapter] Vite process exited; bundling the server in a fresh 6 GiB Node process.');
  await run(['--max-old-space-size=6144', 'scripts/build-desktop-server.mjs']);
} catch (error) { console.error(error.message); process.exitCode = 1; }
