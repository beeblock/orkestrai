// Compile the pinned builder's real installer/uninstaller templates with a tiny
// non-runnable payload. Catches NSIS integration errors before a full app build.
import { createRequire } from 'node:module';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageWindowsLauncher } from './package-windows-launcher.mjs';
const require = createRequire(import.meta.url);
require('app-builder-lib');
const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget.js');
const { CancellationToken } = require('builder-util-runtime');
const { nsisTemplatesDir } = require('app-builder-lib/out/targets/nsis/nsisUtil.js');
const source = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'));
const staging = await mkdtemp(join(tmpdir(), 'Orkestrai NSIS template-'));
try {
  await mkdir(join(staging, 'messages')); await mkdir(join(staging, 'electron/installer'), { recursive: true });
  for (const locale of ['pt-BR', 'en', 'es']) await copyFile(join(source, `messages/${locale}.json`), join(staging, `messages/${locale}.json`));
  await copyFile(join(source, 'electron/installer/launcher.nsi'), join(staging, 'electron/installer/launcher.nsi'));
  const appInfo = { id: manifest.build.appId, productName: 'Orkestrai', productFilename: 'Orkestrai',
    version: manifest.version, updaterCacheDirName: 'orkestrai-updater' };
  let tempSeq = 0;
  const packager = { projectDir: staging, config: manifest.build, appInfo,
    platformSpecificBuildOptions: {}, resourceList: Promise.resolve([]), fileAssociations: [], debugLogger: { isEnabled: false },
    info: { metadata: {}, cancellationToken: new CancellationToken(), buildResourcesDir: join(source, 'build') },
    getTempFile: async name => join(staging, `${tempSeq++}-${name}`),
    getResource: async custom => custom ? (custom === manifest.build.nsis.include && process.argv[2] ? resolve(process.argv[2]) : resolve(source, custom)) : null,
    expandMacro: value => value.replace('${productName}', 'Orkestrai').replace('${version}', manifest.version),
  };
  await packageWindowsLauncher({ electronPlatformName: 'win32', packager });
  const out = join(staging, 'release');
  const target = new NsisTarget(packager, out, 'nsis', { refCount: 0 });
  const payload = join(out, 'syntax-only.7z'); await writeFile(payload, 'Syntax-only fixture; never execute this installer.');
  const definitions = {
    APP_ID: appInfo.id, APP_GUID: 'cb9efd25-e36b-560a-8a26-94a293852920', UNINSTALL_APP_KEY: 'syntax-only',
    PRODUCT_NAME: 'Orkestrai', PRODUCT_FILENAME: 'Orkestrai', APP_FILENAME: 'Orkestrai',
    APP_DESCRIPTION: 'Syntax-only fixture', VERSION: manifest.version, PROJECT_DIR: staging,
    BUILD_RESOURCES_DIR: join(source, 'build'), APP_PACKAGE_NAME: 'orkestrai',
    APP_64: payload, APP_64_NAME: 'syntax-only.7z', APP_64_HASH: '0'.repeat(128), APP_64_UNPACKED_SIZE: '1',
    UNINSTALLER_OUT_FILE: join(out, 'OrkestraiLauncher.exe'),
  };
  target.configureDefinesForAllTypeOfInstaller(definitions);
  await target.configureDefines(false, definitions);
  const header = await target.computeCommonInstallerScriptHeader();
  const template = await readFile(join(nsisTemplatesDir, 'installer.nsi'), 'utf8');
  for (const uninstaller of [false, true]) {
    const defines = { ...definitions, ...(uninstaller ? { BUILD_UNINSTALLER: null } : {}) };
    const script = header + await target.computeFinalScript(template, !uninstaller, new Map());
    await target.executeMakensis(defines, { OutFile: `"${join(out, uninstaller ? 'uninstaller-fixture.exe' : 'installer-fixture.exe')}"`, Unicode: 'true', SetCompressor: 'zlib' }, script, { skipSizeVerification: true });
  }
  console.log('Pinned NSIS installer, uninstaller and native launcher compile successfully.');
} finally { await rm(staging, { recursive: true, force: true }); }
