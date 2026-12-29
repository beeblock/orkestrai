import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows.js');
const { UUID } = require('builder-util-runtime');
// The namespace pinned by electron-builder's NsisTarget (same application mutex).
const ELECTRON_BUILDER_NS_UUID = UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3');

export async function packageWindowsLauncher(context) {
  if (context.electronPlatformName !== 'win32') return;
  const root = context.packager.projectDir;
  const out = join(root, 'release');
  await mkdir(out, { recursive: true });
  const guid = context.packager.config.nsis?.guid || UUID.v5(context.packager.appInfo.id, ELECTRON_BUILDER_NS_UUID);
  const lines = [];
  for (const [locale, language] of [['en', 'LANG_ENGLISH'], ['pt-BR', 'LANG_PORTUGUESEBR'], ['es', 'LANG_SPANISH']]) {
    const messages = JSON.parse(await readFile(join(root, 'messages', `${locale}.json`), 'utf8'));
    for (const [id, key] of [['update_wait','update.windows_installing'],['update_repair','update.windows_repair']]) {
      const escaped = messages[key].replaceAll('$', '$$').replaceAll('"', '$\\"').replaceAll('\n', '$\\r$\\n');
      lines.push(`LangString ${id} \${${language}} "${escaped}"`);
    }
  }
  const messagesPath = join(out, 'launcher-messages.nsh');
  await writeFile(messagesPath, lines.join('\n') + '\n');
  const compiler = await getMakeNsisPath(context.packager.config.toolsets?.nsis);
  const args = [`-DLAUNCHER_OUTPUT=${join(out, 'OrkestraiLauncher.exe')}`, `-DLAUNCHER_MESSAGES=${messagesPath}`, `-DINSTALL_MUTEX=${guid}`, join(root, 'electron/installer/launcher.nsi')];
  await promisify(execFile)(compiler.path, args, { env: { ...process.env, ...compiler.env }, timeout: 120_000 });
}
