import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const versions = { kit: '2.70.4', adapter: '5.5.8' };
const handoffPath = cwd => join(cwd, '.svelte-kit/desktop-adapter.json');
const token = value => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

function checked(data, buildId) {
  const keys = new Set(['version', 'buildId', 'outDir', 'kit', 'adapter', 'base', 'paths']);
  if (!token(buildId) || data?.version !== 1 || data.buildId !== buildId || data.outDir !== '.svelte-kit'
    || Object.keys(data).some(key => !keys.has(key))
    || data.kit !== versions.kit || data.adapter !== versions.adapter
    || typeof data.base !== 'string' || data.base.length > 200
    || (data.base !== '' && (!data.base.startsWith('/') || data.base.startsWith('//') || /[\\?#\x00-\x1f]/.test(data.base) || data.base.split('/').includes('..')))
    || !Array.isArray(data.paths) || data.paths.length > 1000 || data.paths.some(path => typeof path !== 'string' || path.length > 2000)) {
    throw new Error('Invalid or stale desktop build handoff');
  }
  return data;
}

/** Only the filesystem inputs the locked official Node adapter needs; never the Vite graph or environment. */
export function saveDesktopBuildHandoff(builder, { cwd = process.cwd(), buildId = process.env.ORKESTRAI_BUILD_ID } = {}) {
  const outDir = relative(cwd, resolve(builder.getBuildDirectory(''))).replaceAll('\\', '/').replace(/\/$/, '');
  const data = checked({ version: 1, buildId, outDir, ...versions,
    base: builder.config.kit.paths.base, paths: [...builder.prerendered.paths] }, buildId);
  const file = handoffPath(cwd);
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${buildId}.tmp`;
  writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  renameSync(temporary, file);
  return file;
}

export function loadDesktopBuildHandoff({ cwd = process.cwd(), buildId = process.env.ORKESTRAI_BUILD_ID } = {}) {
  const file = handoffPath(cwd);
  const info = lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Desktop build handoff must be a regular file');
  if (info.size > 128 * 1024) throw new Error('Desktop build handoff is too large');
  return checked(JSON.parse(readFileSync(file, 'utf8')), buildId);
}

/** Run the unchanged official adapter with the official Builder in a fresh Node process. */
export async function finishDesktopBuild(options = {}) {
  const cwd = options.cwd ?? process.cwd();
  if (resolve(cwd) !== process.cwd()) throw new Error('Desktop adapter must run in its build directory');
  const data = loadDesktopBuildHandoff({ ...options, cwd });
  const kitRoot = dirname(require.resolve('@sveltejs/kit/package.json'));
  const adapterRoot = dirname(require.resolve('@sveltejs/adapter-node/package.json'));
  for (const [root, expected] of [[kitRoot, data.kit], [adapterRoot, data.adapter]]) {
    if (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version !== expected) throw new Error('Desktop adapter handoff needs a fresh upstream compatibility review');
  }
  const { create_builder } = await import(pathToFileURL(join(kitRoot, 'src/core/adapt/builder.js')).href);
  const { default: adapter } = await import('@sveltejs/adapter-node');
  const log = Object.assign(message => console.log(message), { minor: message => console.log(`[adapter-node] ${message}`) });
  // The Node adapter consumes Vite's emitted manifest, not route/build compiler metadata.
  // Disallow any new metadata-dependent API until it has its own reviewed handoff.
  const builder = create_builder({ config: { kit: { outDir: resolve(cwd, data.outDir), paths: { base: data.base } } },
    build_data: {}, server_metadata: { routes: new Map() }, route_data: [], prerendered: { paths: data.paths },
    prerender_map: new Map(), log, vite_config: {}, remotes: [], explicit_env_config: null });
  const allowed = new Set(['log', 'rimraf', 'mkdirp', 'copy', 'config', 'prerendered', 'getBuildDirectory', 'getServerDirectory',
    'writeClient', 'writePrerendered', 'hasServerInstrumentationFile', 'instrument']);
  await adapter({ precompress: false }).adapt(new Proxy(builder, { get(target, key) {
    if (!allowed.has(key)) throw new Error(`Unreviewed desktop adapter Builder API: ${String(key)}`);
    return target[key];
  } }));
  loadDesktopBuildHandoff({ ...options, cwd });
  unlinkSync(handoffPath(cwd));
}
