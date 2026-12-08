import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

// Apply the exact reviewed native-builder compatibility patches BEFORE any
// dependency install lifecycle can compile a native addon. npm's root
// postinstall runs too late for node-pty's own install hook.
const npm = process.env.npm_execpath;
if (!npm || !existsSync(npm)) throw new Error('Run this installer with npm run install:dependencies.');

async function run(args) {
  const child = spawn(process.execPath, args, { stdio: 'inherit' });
  const onInt = () => child.kill('SIGINT'), onTerm = () => child.kill('SIGTERM');
  process.once('SIGINT', onInt); process.once('SIGTERM', onTerm);
  try {
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    if (code !== 0) throw new Error(`Dependency installation stage failed (${code ?? 'signal'}).`);
  } finally { process.off('SIGINT', onInt); process.off('SIGTERM', onTerm); }
}

try {
  await run([npm, 'ci', '--ignore-scripts', '--no-audit', '--no-fund']);
  await run(['scripts/apply-dependency-patches.mjs']);
  await run([npm, 'rebuild', '--foreground-scripts']);
} catch (error) { console.error(error.message); process.exitCode = 1; }
