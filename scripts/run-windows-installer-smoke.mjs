import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { smokePackagedVoice } from './smoke-packaged-voice-setup.mjs';

const execute = promisify(execFile);
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function assertIsolatedInstallerHost(env = process.env, platform = process.platform) {
  assert.equal(platform, 'win32', 'Installer smoke requires native Windows');
  assert.equal(env.GITHUB_ACTIONS, 'true', 'Installer smoke may only run on an isolated GitHub runner');
  assert.ok(env.RUNNER_TEMP && win32.isAbsolute(env.RUNNER_TEMP), 'An isolated runner temporary directory is required');
}

export function installerChildEnvironment(source = process.env) {
  const env = {};
  for (const name of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'PSModulePath',
    'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'HOME', 'TEMP', 'TMP', 'ProgramFiles', 'ProgramFiles(x86)']) {
    if (source[name] !== undefined) env[name] = source[name];
  }
  return env;
}

export async function assertNoExistingInstallation(powershell, registryRoots = [
  String.raw`HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall`,
  String.raw`HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall`,
  String.raw`HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall`,
]) {
  assert.ok(Array.isArray(registryRoots) && registryRoots.length > 0 && registryRoots.length <= 8
    && registryRoots.every(root => typeof root === 'string' && root.length <= 1024
      && /^HK(?:CU|LM):\\Software\\/i.test(root) && !/[\u0000-\u001f]/.test(root)), 'Unsupported registry root');
  const script = String.raw`$ErrorActionPreference='Stop';
    $roots=ConvertFrom-Json $env:ORKESTRAI_INSTALLER_QA_REGISTRY_ROOTS;
    foreach($root in $roots){
      if(Test-Path -LiteralPath $root -ErrorAction Stop){
        foreach($key in (Get-ChildItem -LiteralPath $root -ErrorAction Stop)){
          $entry=Get-ItemProperty -LiteralPath $key.PSPath -ErrorAction Stop;
          if($entry.DisplayName -like 'Orkestrai*'){throw 'Refusing to change an existing Orkestrai installation'}
        }
      }
    }
    exit 0`;
  await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...installerChildEnvironment(), ORKESTRAI_INSTALLER_QA_REGISTRY_ROOTS: JSON.stringify(registryRoots) },
    windowsHide: true, timeout: 30_000,
  });
}

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function run(command, args, env = installerChildEnvironment()) {
  const started = Date.now();
  const result = await execute(command, args, { env, windowsHide: true, timeout: 240_000, maxBuffer: 2 * 1024 * 1024 });
  console.log(`Completed ${command.split(/[\\/]/).pop()} in ${Math.round((Date.now() - started) / 1000)}s`);
  if (result.stdout.trim()) console.log(result.stdout.trim());
  return result;
}

export async function verifyWindowsInstaller(installer, unpacked, previousInstaller) {
  assertIsolatedInstallerHost();
  const reference = resolve(unpacked);
  const packageJson = JSON.parse(await readFile(join(reference, 'resources/app/package.json'), 'utf8'));
  assert.equal(packageJson.name, 'orkestrai');
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  // Never uninstall an existing application. This test owns a new ephemeral
  // installation and its per-user registration on an otherwise fresh runner.
  await assertNoExistingInstallation(powershell);
  const root = await mkdtemp(join(process.env.RUNNER_TEMP, 'orkestrai-installer-'));
  const installed = join(root, 'App with spaces');
  const executable = join(installed, 'Orkestrai.exe');
  const launcher = join(root, '.orkestrai-launcher/OrkestraiLauncher.exe');
  const pending = join(root, '.orkestrai-launcher/pending');
  const ownerData = join(root, 'preserved-owner-data.txt');
  await writeFile(ownerData, 'owner-data-must-survive');
  const appRoot = join(installed, 'resources/app');
  const env = { ...installerChildEnvironment(), TMP: root, TEMP: root };
  // NSIS /D must be the last argument, just as in the pinned NsisUpdater.
  const install = async (file, updating) => run(resolve(file), [
    ...(updating ? ['--updated'] : []), '/S', '/currentuser', `/D=${installed}`,
  ], env);
  const verifyFiles = async () => {
    for (const file of ['Orkestrai.exe', 'resources/app/package.json', 'resources/app/electron/main.cjs',
      'resources/app/electron/update-policy.cjs', 'resources/app/electron/diagnostics.cjs',
      'resources/app/scripts/orkestrai-server.mjs', 'resources/orkestrai-cli-runtime/node.exe']) {
      assert.equal(await sha256(join(installed, file)), await sha256(join(reference, file)), `Installed file differs: ${file}`);
    }
    const shortcuts = await execute(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference='Stop'; $wsh=New-Object -ComObject WScript.Shell; $count=0; foreach($folder in @('DesktopDirectory','Programs')){ $link=Join-Path ([Environment]::GetFolderPath($folder)) 'Orkestrai.lnk'; if(Test-Path -LiteralPath $link){ $target=$wsh.CreateShortcut($link).TargetPath; if($target -ine $env:ORKESTRAI_INSTALLER_QA_EXECUTABLE){throw 'Shortcut points to a different executable'}; if(!(Test-Path -LiteralPath $target)){throw 'Shortcut target is missing'}; $count++ }}; if($count -lt 1){throw 'No installed shortcut found'}; Write-Output ('Verified {0} shortcut(s)' -f $count)"],
    { env: { ...env, ORKESTRAI_INSTALLER_QA_EXECUTABLE: launcher }, windowsHide: true, timeout: 30_000 });
    console.log(shortcuts.stdout.trim());
  };
  let busyApp;
  try {
    await install(previousInstaller ?? installer, false);
    assert.ok((await stat(executable)).size > 0, 'The initial NSIS installation did not create its executable');
    // Keep the installed Electron executable open while the updater starts.
    // This exercises NSIS file locks and process shutdown, with no owner data.
    busyApp = spawn(executable, ['-e', 'setInterval(() => {}, 1000)'], {
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true, stdio: 'ignore',
    });
    await new Promise(done => setTimeout(done, 1500));
    assert.equal(busyApp.exitCode, null, 'Installed Electron must still be running at upgrade start');
    const upgrading = install(installer, true);
    upgrading.catch(() => {});
    // Observe the real destructive replacement, then try reopening via its stable target.
    let observedGuard = false;
    for (let attempt = 0; attempt < 600; attempt++) {
      if (await stat(pending).catch(() => null)) {
        try { await run(launcher, ['--diagnose'], env); }
        catch (error) { if (error.code === 75) { observedGuard = true; break; } throw error; }
      }
      await new Promise(done => setTimeout(done, 100));
    }
    await upgrading;
    assert.ok(observedGuard, 'Reopening during actual NSIS replacement must report installing');
    assert.equal(await readFile(ownerData, 'utf8'), 'owner-data-must-survive');
    await run(launcher, ['--diagnose'], env);
    // An interrupted replacement must not launch an incomplete application.
    await writeFile(pending, 'simulated-interrupted-replacement');
    await assert.rejects(run(launcher, ['--diagnose'], env), error => error.code === 76);
    await rm(pending);
    await run(launcher, ['--diagnose'], env);
    await verifyFiles();
    // Execute the installed payload, not win-unpacked. The smoke runner
    // isolates all home/data paths and verifies migrations, UI assets and PTYs.
    for (let launch = 1; launch <= 2; launch += 1) {
      await run(process.execPath, [join(project, 'scripts/run-packaged-startup-smoke.mjs'), executable, appRoot]);
      await verifyFiles();
      console.log(`Installed Windows startup ${launch}/2 passed`);
    }
    await smokePackagedVoice(executable, appRoot);
    console.log(`NSIS install, upgrade, shortcuts and repeated startup passed: ${packageJson.version}`);
  } finally {
    if (busyApp && busyApp.exitCode === null) busyApp.kill();
    const uninstaller = join(installed, 'Uninstall Orkestrai.exe');
    try {
      if (await stat(uninstaller).catch(error => { if (error.code === 'ENOENT') return null; throw error; })) {
        const unrelatedLauncherFile = join(root, '.orkestrai-launcher/user-owned.txt');
        const launcherExists = await stat(dirname(launcher)).catch(() => null);
        if (launcherExists) await writeFile(unrelatedLauncherFile, 'keep-unrelated-file');
        const cleanup = join(root, 'cleanup.exe');
        await copyFile(uninstaller, cleanup);
        await run(cleanup, ['/S', '/KEEP_APP_DATA', '/currentuser', `_?=${installed}`], env);
        if (launcherExists) assert.equal(await readFile(unrelatedLauncherFile, 'utf8'), 'keep-unrelated-file');
      }
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [installer, unpacked, previousInstaller] = process.argv.slice(2);
  assert.ok(installer && unpacked, 'Usage: run-windows-installer-smoke.mjs <installer.exe> <win-unpacked> [previous-installer.exe]');
  await verifyWindowsInstaller(installer, unpacked, previousInstaller);
}
