import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import { createRequire } from 'node:module';
import { versionChangelogSection } from '../../scripts/release-notes.mjs';
import { disableMacAutomaticRollout } from '../../scripts/set-mac-update-policy.mjs';
import { validateReleaseArtifacts } from '../../scripts/validate-release-artifacts.mjs';

const require = createRequire(import.meta.url);
const { canInstallUpdatesAutomatically, isNewerVersion, macBundlePath } = require('../../electron/update-policy.cjs');

const VERSION = '1.2.3';
const requiredAssets = [
  `Orkestrai-${VERSION}-arm64.dmg`,
  `Orkestrai-${VERSION}-arm64.dmg.blockmap`,
  `Orkestrai-${VERSION}-arm64-mac.zip`,
  `Orkestrai-${VERSION}-arm64-mac.zip.blockmap`,
  `Orkestrai-${VERSION}.dmg`,
  `Orkestrai-${VERSION}.dmg.blockmap`,
  `Orkestrai-${VERSION}-mac.zip`,
  `Orkestrai-${VERSION}-mac.zip.blockmap`,
  `Orkestrai-Setup-${VERSION}.exe`,
  `Orkestrai-Setup-${VERSION}.exe.blockmap`,
  `Orkestrai-${VERSION}.AppImage`,
  `Orkestrai-${VERSION}.x86_64.rpm`,
];

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function checksum(file: string) {
  return createHash('sha512').update(readFileSync(file)).digest('base64');
}

function manifestEntry(directory: string, filename: string) {
  const file = path.join(directory, filename);
  return { url: filename, sha512: checksum(file), size: readFileSync(file).length };
}

function fixture() {
  const directory = mkdtempSync(path.join(tmpdir(), 'orkestrai-release-'));
  temporaryDirectories.push(directory);
  for (const filename of requiredAssets) writeFileSync(path.join(directory, filename), `fixture:${filename}`);

  writeFileSync(
    path.join(directory, 'latest-mac.yml'),
    stringify({
      version: VERSION,
      files: [
        manifestEntry(directory, `Orkestrai-${VERSION}-arm64-mac.zip`),
        manifestEntry(directory, `Orkestrai-${VERSION}-mac.zip`),
      ],
    }),
  );
  writeFileSync(
    path.join(directory, 'latest.yml'),
    stringify({ version: VERSION, files: [manifestEntry(directory, `Orkestrai-Setup-${VERSION}.exe`)] }),
  );
  writeFileSync(
    path.join(directory, 'latest-linux.yml'),
    stringify({
      version: VERSION,
      files: [
        manifestEntry(directory, `Orkestrai-${VERSION}.AppImage`),
        manifestEntry(directory, `Orkestrai-${VERSION}.x86_64.rpm`),
      ],
    }),
  );
  return directory;
}

describe('release artifact validation', () => {
  it('blocks publication until every packaged voice runtime executes on its native CPU', () => {
    const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    const arm = workflow.jobs['verify-macos-arm64-voice'];
    expect(arm['runs-on']).toBe('macos-26');
    expect(arm.needs).toEqual(['validate', 'build-macos']);
    expect(arm.steps[0].with.ref).toBe('${{ needs.validate.outputs.source_sha }}');
    expect(arm.steps.find((step: { name?: string }) => step.name === 'Set up native ARM64 Node.js').with.architecture).toBe('arm64');
    const smoke = arm.steps.find((step: { name?: string }) => step.name === 'Execute voice from the signed ARM64 package').run;
    expect(smoke).toContain('process.arch !== "arm64"');
    expect(smoke).toContain('codesign --verify --deep --strict');
    expect(smoke).toContain('scripts/validate-voice-runtime.mjs');
    expect(smoke).toContain('tests/fixtures/zod-size-validation.mjs');
    expect(smoke).not.toContain('--structure-only');
    expect(workflow.jobs.publish.needs).toContain('verify-macos-arm64-voice');
    for (const name of ['build-linux', 'build-windows']) {
      expect(workflow.jobs[name].steps.find((step: { name?: string }) => step.name === 'Verify packaged native voice').run)
        .toMatch(/^node scripts\/validate-voice-runtime\.mjs release\//);
      expect(workflow.jobs[name].steps.find((step: { name?: string }) => step.name === 'Verify packaged native voice').run)
        .toContain('tests/fixtures/zod-size-validation.mjs');
    }
    const mac = workflow.jobs['build-macos'].steps.find((step: { name?: string }) => step.name === 'Verify macOS packages').run;
    expect(mac).toContain('scripts/validate-voice-runtime.mjs "$APP_DIR/Contents/Resources/app" darwin "$TARGET_ARCH" --structure-only');
    expect(mac).toContain('node scripts/validate-voice-runtime.mjs "$APP_DIR/Contents/Resources/app"');
    const afterPack = readFileSync('scripts/after-pack.mjs', 'utf8');
    expect(afterPack).toContain('await packageVoiceRuntime(context)');
  });

  it('uses a standard macOS runner with enough memory for the production build', () => {
    const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    expect(workflow.jobs['build-macos']['runs-on']).toBe('macos-26-intel');
    const packaging = workflow.jobs['build-macos'].steps.find((step: { name?: string }) => step.name === 'Package macOS installers');
    expect(packaging.run).toContain('scripts/package-macos.sh "--$TARGET_ARCH"');
    expect(packaging.env.ORKESTRAI_REQUIRE_MAC_SIGNING).toBe('true');
    expect(workflow.jobs['build-macos'].strategy).toMatchObject({ 'fail-fast': false, 'max-parallel': 2 });
    expect(workflow.jobs['build-macos'].strategy.matrix.arch).toBe('${{ fromJSON(needs.validate.outputs.macos_arches) }}');
    const upload = workflow.jobs['build-macos'].steps.find((step: { name?: string }) => step.name === 'Upload macOS artifacts');
    expect(upload.with.name).toBe('release-macos-${{ matrix.arch }}');
    expect(upload.with.path).toContain('latest-mac-${{ matrix.arch }}.yml');
    const validation = workflow.jobs.publish.steps.find((step: { name?: string }) => step.name === 'Validate installers and update manifests').run;
    expect(validation.indexOf('merge-macos-manifests')).toBeLessThan(validation.indexOf('validate-release-artifacts'));
  });

  it('limits the CloudKit transport workaround to hosted Intel Macs before mandatory signed packaging', () => {
    const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    const mac = workflow.jobs['build-macos'];
    const network = mac.steps.findIndex((step: { name?: string }) => step.name === 'Use TCP for Apple notarization ticket delivery');
    const packaging = mac.steps.findIndex((step: { name?: string }) => step.name === 'Package macOS installers');
    expect(mac['runs-on']).toBe('macos-26-intel');
    expect(network).toBeGreaterThanOrEqual(0);
    expect(network).toBeLessThan(packaging);
    expect(mac.steps[network].if).toBe("runner.os == 'macOS' && runner.arch == 'X64'");
    expect(mac.steps[network].run).toContain('block return out quick proto udp from any to any port 443');
    expect(mac.steps[network].run).toContain('sudo pfctl -E');
    expect(mac.steps[packaging].env.ORKESTRAI_REQUIRE_MAC_SIGNING).toBe('true');
    const verification = mac.steps.find((step: { name?: string }) => step.name === 'Verify macOS packages').run;
    expect(verification).toContain('spctl --assess');
    expect(verification).toContain('stapler validate');
    for (const name of ['build-linux', 'build-windows', 'verify-macos-arm64-voice']) {
      expect(JSON.stringify(workflow.jobs[name])).not.toContain('pfctl');
    }
  });

  it('skips individual signatures only for compressed client resources, preserving native signing gates', () => {
    const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    const mac = workflow.jobs['build-macos'];
    const packaging = mac.steps.find((step: { name?: string }) => step.name === 'Package macOS installers');
    const match = packaging.run.match(/'-c\.mac\.signIgnore=([^']+)'/);
    expect(match).not.toBeNull();
    const ignore = new RegExp(match![1]);
    for (const name of ['chunks/example.js.br', 'styles/example.css.gz']) {
      expect(ignore.test(`/tmp/Orkestrai.app/Contents/Resources/app/build/client/_app/${name}`)).toBe(true);
    }
    for (const name of [
      'Contents/MacOS/Orkestrai',
      'Contents/Frameworks/Electron Framework.framework/Electron Framework',
      'Contents/Resources/app/node_modules/example/native.node',
      'Contents/Resources/app/build/client/native.node',
      'Contents/Resources/app/build/client/native.dylib',
      'Contents/Resources/app/build/server/example.js.br',
      'Contents/Resources/app/build/client/example.js.br.node',
    ]) expect(ignore.test(`/tmp/Orkestrai.app/${name}`)).toBe(false);
    expect(packaging.run).not.toContain('timestamp=none');
    expect(packaging.run).not.toContain('hardenedRuntime=false');
    expect(packaging.run).not.toContain('notarize=false');
    expect(packaging.env.ORKESTRAI_REQUIRE_MAC_SIGNING).toBe('true');
    const verify = mac.steps.find((step: { name?: string }) => step.name === 'Verify macOS packages').run;
    expect(verify).toContain('codesign --verify --deep --strict');
    expect(verify).toContain('spctl --assess');
    expect(verify).toContain('stapler validate');
  });

  it.skipIf(process.platform !== 'darwin')('detects tampering with a compressed resource through the outer bundle seal', () => {
    const directory = mkdtempSync(path.join(tmpdir(), 'orkestrai-resource-seal-'));
    temporaryDirectories.push(directory);
    const app = path.join(directory, 'ResourceSeal.app');
    const contents = path.join(app, 'Contents');
    mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
    const assets = path.join(contents, 'Resources/app/build/client');
    mkdirSync(assets, { recursive: true });
    copyFileSync('/usr/bin/true', path.join(contents, 'MacOS/ResourceSeal'));
    writeFileSync(path.join(contents, 'Info.plist'), `<?xml version="1.0"?><plist version="1.0"><dict>
      <key>CFBundleExecutable</key><string>ResourceSeal</string>
      <key>CFBundleIdentifier</key><string>app.orkestrai.test.resource-seal</string>
      <key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
    const asset = path.join(assets, 'example.js.br');
    writeFileSync(asset, Buffer.from([0, 1, 2, 3]));
    // Test fixture only: ad-hoc signing never accesses a certificate or Keychain.
    const sign = spawnSync('/usr/bin/codesign', ['--force', '--sign', '-', '--timestamp=none', app], { encoding: 'utf8', timeout: 10_000 });
    expect(sign.status, sign.stderr).toBe(0);
    const verify = () => spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8', timeout: 10_000 });
    const intact = verify();
    expect(intact.status, intact.stderr).toBe(0);
    writeFileSync(asset, Buffer.from([0, 1, 2, 4]));
    expect(verify().status).not.toBe(0);
  });

  it('builds QA from an immutable tested SHA without enabling release publication', () => {
    const workflow = parse(readFileSync('.github/workflows/release.yml', 'utf8'));
    expect(workflow.on.workflow_dispatch.inputs.build_only).toMatchObject({ type: 'boolean', default: false });
    for (const name of ['build-macos', 'build-windows', 'build-linux', 'publish']) {
      expect(workflow.jobs[name].steps[0].with.ref).toBe('${{ needs.validate.outputs.source_sha }}');
    }
    for (const name of ['build-linux', 'publish']) {
      expect(workflow.jobs[name].if).toBe("github.event_name != 'workflow_dispatch' || !inputs.build_only");
    }
    expect(workflow.on.workflow_dispatch.inputs.windows_only).toMatchObject({ type: 'boolean', default: false });
    const enabled = (name: string, event: string, inputs: Record<string, boolean>) => {
      const condition = workflow.jobs[name].if;
      return condition === undefined || Boolean(new Function('github', 'inputs', `return (${condition})`)({ event_name: event }, inputs));
    };
    for (const name of ['build-macos', 'build-windows', 'build-linux', 'publish']) {
      expect(enabled(name, 'push', {}), `${name} runs in a real tagged release`).toBe(true);
      expect(enabled(name, 'workflow_dispatch', { build_only: true, windows_only: true }), `${name} Windows-only QA`).toBe(name === 'build-windows');
      expect(enabled(name, 'workflow_dispatch', { build_only: true, windows_only: false }), `${name} Mac-only QA`).toBe(name === 'build-macos');
    }
    const windows = workflow.jobs['build-windows'].steps;
    const installedCheck = windows.findIndex((step: { name?: string }) => step.name === 'Verify real NSIS upgrade and repeated installed startup');
    const upload = windows.findIndex((step: { name?: string }) => step.name === 'Upload Windows artifacts');
    expect(installedCheck).toBeGreaterThan(0);
    expect(installedCheck).toBeLessThan(upload);
    expect(windows[installedCheck].run).toContain('scripts/run-windows-installer-smoke.mjs');
    const ciCondition = workflow.jobs.validate.steps.find((step: { id?: string }) => step.id === 'ci').if;
    const ciRequired = new Function('github', 'inputs', `return (${ciCondition})`);
    expect(ciRequired({ event_name: 'push' }, {})).toBe(true);
    expect(ciRequired({ event_name: 'workflow_dispatch' }, { build_only: true, windows_only: false })).toBe(true);
    expect(ciRequired({ event_name: 'workflow_dispatch' }, { build_only: true, windows_only: true })).toBe(false);
    const script = workflow.jobs.validate.steps.find((step: { id?: string }) => step.id === 'release').run;
    const directory = mkdtempSync(path.join(tmpdir(), 'orkestrai-release-source-'));
    temporaryDirectories.push(directory);
    const output = path.join(directory, 'output.txt');
    const version = '1.2.3';
    writeFileSync(path.join(directory, 'package.json'), JSON.stringify({ version }));
    const git = (args: string[]) => spawnSync('git', args, { cwd: directory, encoding: 'utf8' });
    expect(git(['init', '-q']).status).toBe(0);
    expect(git(['add', 'package.json']).status).toBe(0);
    expect(git(['-c', 'user.name=Release test', '-c', 'user.email=release-test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'test: create immutable release fixture']).status).toBe(0);
    const invoke = (source: string, buildOnly: string, windowsOnly = 'false') => {
      writeFileSync(output, '');
      return spawnSync('bash', ['-c', script], {
        cwd: directory, encoding: 'utf8', timeout: 10_000,
        env: { ...process.env, RELEASE_TAG: source, BUILD_ONLY: buildOnly, WINDOWS_ONLY: windowsOnly, GITHUB_OUTPUT: output },
      });
    };
    expect(invoke('main', 'true').status).toBe(0);
    expect(readFileSync(output, 'utf8')).toContain(`version=${version}`);
    expect(readFileSync(output, 'utf8')).toMatch(/source_sha=[0-9a-f]{40}/);
    expect(invoke('main', 'false').status).toBe(1);
    expect(invoke('v0.0.0', 'false').status).toBe(1);
    expect(invoke(`v${version}`, 'false').status).toBe(0);
    expect(invoke('main', 'true', 'true').status).toBe(0);
    expect(invoke(`v${version}`, 'false', 'true').status).toBe(1);
  });

  it('declares the maintainer metadata required by native Linux packages', () => {
    const packageJson = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
    expect(packageJson.build?.linux?.maintainer).toMatch(/^[^<>]+ <[^<>\s]+@[^<>\s]+>$/);
    expect(packageJson.build?.rpm?.artifactName).toBe('${productName}-${version}.${arch}.${ext}');
    expect(packageJson.build?.rpm?.fpm).toEqual(['--rpm-rpmbuild-define', '_build_id_links none']);
    expect(readFileSync(path.resolve('.github/workflows/release.yml'), 'utf8')).toContain('Verify RPM does not claim shared build-id paths');
  });

  it('accepts complete cross-platform artifacts with valid manifests', () => {
    const files = validateReleaseArtifacts(fixture(), VERSION);
    expect(files).toContain('latest-mac.yml');
    expect(files).toHaveLength(requiredAssets.length + 3);
  });

  it('rejects a manifest checksum that does not match the installer', () => {
    const directory = fixture();
    writeFileSync(path.join(directory, `Orkestrai-${VERSION}.AppImage`), 'corrupted');
    expect(() => validateReleaseArtifacts(directory, VERSION)).toThrow(/invalid sha512/);
  });

  it('rejects a macOS manifest without an Intel update ZIP', () => {
    const directory = fixture();
    writeFileSync(
      path.join(directory, 'latest-mac.yml'),
      stringify({ version: VERSION, files: [manifestEntry(directory, `Orkestrai-${VERSION}-arm64-mac.zip`)] }),
    );
    expect(() => validateReleaseArtifacts(directory, VERSION)).toThrow(/Intel update ZIP/);
  });

  it('rejects a Linux manifest without the RPM installer', () => {
    const directory = fixture();
    writeFileSync(
      path.join(directory, 'latest-linux.yml'),
      stringify({ version: VERSION, files: [manifestEntry(directory, `Orkestrai-${VERSION}.AppImage`)] }),
    );
    expect(() => validateReleaseArtifacts(directory, VERSION)).toThrow(/RPM/);
  });
});

describe('release notes', () => {
  it('extracts the complete English section for the requested version', () => {
    const changelog = '# Changelog\n\n## 0.1.4 - 2026-08-08\n\n- Transition\n\n## 0.1.3 - 2026-08-07\n\n- Previous\n';
    expect(versionChangelogSection(changelog, '0.1.4')).toBe('## 0.1.4 - 2026-08-08\n\n- Transition');
  });
});

describe('packaged updater', () => {
  it('ships electron-updater as a production dependency', () => {
    const packageJson = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
    expect(packageJson.dependencies?.['electron-updater']).toBeTruthy();
    expect(packageJson.devDependencies?.['electron-updater']).toBeUndefined();
  });

  it('pins the complete WebADB runtime closure for packaged builds', () => {
    const packageJson = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
    for (const dependency of [
      '@yume-chan/async',
      '@yume-chan/event',
      '@yume-chan/no-data-view',
      '@yume-chan/struct',
    ]) {
      expect(packageJson.dependencies?.[dependency]).toBeTruthy();
    }
    expect(packageJson.build?.files).toContain('src/lib/modules/agent-room/infrastructure/codex-mcp-config.ts');
    expect(packageJson.build?.files).toContain('scripts/core-http-diagnostics.mjs');
    expect(packageJson.build?.files).toContain('src/lib/modules/agent-room/application/adapters/interactive-startup.ts');
  });

  it('ships a verified console Node runtime for the Windows and WSL bridge', () => {
    const packageJson = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
    const afterPack = readFileSync(path.resolve('scripts/after-pack.mjs'), 'utf8');
    const main = readFileSync(path.resolve('electron/main.cjs'), 'utf8');
    const shim = readFileSync(path.resolve('scripts/install-orkestrai-shim.mjs'), 'utf8');
    expect(packageJson.build?.afterPack).toBe('scripts/after-pack.mjs');
    expect(packageJson.devDependencies?.['@electron-internal/extract-zip']).toBeTruthy();
    expect(afterPack).toContain("const NODE_VERSION = 'v24.12.0'");
    expect(afterPack).toContain("const WINDOWS_NODE_SHA256 = '9c125f61ae947b52e779095830f9cac267846a043ef7192183c84016aaad2812'");
    expect(afterPack).toContain("join(context.appOutDir, 'resources', 'orkestrai-cli-runtime', 'node.exe')");
    expect(main).toContain("path.join(process.resourcesPath, 'orkestrai-cli-runtime', 'node.exe')");
    expect(shim).toContain('const launcherRuntime = configuredConsoleRuntime');
    expect(shim).toContain('ORKESTRAI_CLI_RUNTIME = launcherRuntime');
  });

  it('requires a real Windows Codex delivery before a production candidate can ship', () => {
    const ci = parse(readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8'));
    const native = ci.jobs['windows-codex-soak'];
    expect(native.if).toContain("github.event_name == 'push'");
    expect(native.if).toContain("github.event_name == 'pull_request'");
    expect(native.uses).toBe('./.github/workflows/windows-codex-soak.yml');
    expect(native.with.soak_seconds).toContain("|| '0'");
    expect(ci.jobs['production-bundle'].needs).toContain('windows-codex-soak');
    const runner = readFileSync(path.resolve('.github/workflows/windows-codex-soak.yml'), 'utf8');
    expect(runner).toContain("ORKESTRAI_REAL_CODEX_TEST: '1'");
    expect(runner).toContain('tests/feature/codex-tui-delivery.test.ts');
    expect(runner).toContain('Codex archive digest mismatch');
  });

  it('requires trusted signing for releases while preserving the local ad-hoc fallback', () => {
    const packageJson = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8'));
    const packageScript = readFileSync(path.resolve('scripts/package-macos.sh'), 'utf8');
    const signerPatch = readFileSync(path.resolve('patches/@electron+osx-sign+1.3.3.patch'), 'utf8');
    const nodePtyPatch = readFileSync(path.resolve('patches/node-pty+1.1.0.patch'), 'utf8');
    const workflow = readFileSync(path.resolve('.github/workflows/release.yml'), 'utf8');
    const ciWorkflow = readFileSync(path.resolve('.github/workflows/ci.yml'), 'utf8');
    const preflight = readFileSync(path.resolve('.agents/skills/orkestrai-release/scripts/preflight.sh'), 'utf8');
    expect(packageJson.build?.mac?.notarize).toBe(true);
    expect(packageScript).toContain('-c.mac.identity=-');
    expect(packageScript).toContain('-c.mac.hardenedRuntime=false');
    expect(packageScript).toContain('-c.mac.notarize=false');
    expect(packageScript).toContain('ORKESTRAI_REQUIRE_MAC_SIGNING');
    expect(packageScript).toContain('ORKESTRAI_MAC_OPEN_FILE_LIMIT');
    expect(packageScript).toContain('[[ -L "$ROOT_DIR/node_modules"');
    expect(packageScript).toContain('npm run install:dependencies');
    expect(packageScript).toContain('ORKESTRAI_MAC_STAGED=true');
    expect(packageScript).toContain('ORKESTRAI_MAC_OPEN_FILE_LIMIT:-unlimited');
    expect(packageScript).toContain('ulimit -n "$requested_open_file_limit"');
    expect(packageScript).toContain('macOS open-file limit: %s');
    expect(packageJson.scripts?.postinstall).toBe('node scripts/apply-dependency-patches.mjs && node scripts/ensure-node-pty-helper.mjs');
    expect(packageJson.devDependencies?.['diff']).toBe('9.0.0');
    expect(packageJson.devDependencies?.['patch-package']).toBeUndefined();
    expect(signerPatch).toContain('const binaryFileCheckLimit = 64;');
    expect(signerPatch).toContain('await acquireBinaryFileCheck();');
    expect(signerPatch).toContain('releaseBinaryFileCheck();');
    expect(nodePtyPatch).toContain('error.message.includes("AttachConsole failed")');
    expect(nodePtyPatch).toContain('consoleProcessList = [shellPid];');
    expect(workflow).toContain("ORKESTRAI_REQUIRE_MAC_SIGNING: 'true'");
    expect(workflow).toContain('scripts/package-macos.sh "--$TARGET_ARCH"');
    expect(workflow).toContain('codesign --verify --deep --strict');
    expect(workflow).toContain('Authority=Developer ID Application:');
    expect(workflow).toContain('TeamIdentifier=$APPLE_TEAM_ID');
    expect(workflow).toContain("flags=.*\\(runtime\\)");
    expect(workflow).toContain('spctl --assess --type execute');
    expect(workflow).toContain('xcrun stapler validate');
    expect(workflow).toContain('hdiutil verify');
    expect(workflow).toContain('unzip -tq');
    expect(workflow).toContain('Verify signed packaged startup with the reported legacy schema');
    expect(workflow).toContain("if: matrix.arch == 'x64'");
    expect(workflow).toContain('node scripts/run-packaged-startup-smoke.mjs release/mac/Orkestrai.app/Contents/MacOS/Orkestrai');
    const startupRunner = readFileSync(path.resolve('scripts/run-packaged-startup-smoke.mjs'), 'utf8');
    expect(startupRunner).toContain("'--conditions=import'");
    expect(startupRunner).toContain('tests/fixtures/packaged-startup-upgrade.mjs');
    expect(workflow).toContain('Verify packaged Windows startup and code graph');
    expect(workflow).toContain('Verify packaged Linux startup and code graph');
    expect(workflow).toContain('node scripts/validate-ripgrep-runtime.mjs');
    expect(workflow.indexOf('Verify signed packaged startup with the reported legacy schema')).toBeLessThan(workflow.indexOf('name: Upload macOS artifacts'));
    expect(workflow).toContain('Require successful CI for tagged commit');
    expect(workflow).toContain('actions/workflows/ci.yml/runs');
    expect(workflow).toContain('-f head_sha="$SHA"');
    expect(workflow).toContain('if [[ "$CONCLUSION" == "success" ]]');
    expect(ciWorkflow).toContain('npx playwright install --with-deps chromium');
    expect(ciWorkflow).toContain('npm run test:e2e');
    expect(ciWorkflow).toContain('name: Verify Windows desktop transport');
    expect(ciWorkflow).toContain('runs-on: windows-latest');
    expect(ciWorkflow).toContain('npm test -- --run tests/unit/computer-native-adapters.test.ts tests/unit/computer-native-runner.test.ts');
    expect(preflight).toContain('--commit "$SOURCE_SHA"');
    expect(preflight).toContain('[[ "$CI_CONCLUSION" == "success" ]]');
    for (const secret of [
      'MAC_CSC_LINK',
      'MAC_CSC_KEY_PASSWORD',
      'APPLE_ID',
      'APPLE_APP_SPECIFIC_PASSWORD',
      'APPLE_TEAM_ID',
    ]) {
      expect(preflight).toContain(secret);
    }
  });

  it('disables macOS rollout in manifests produced without Apple signing', () => {
    const directory = fixture();
    const manifestPath = path.join(directory, 'latest-mac.yml');
    disableMacAutomaticRollout(manifestPath);
    expect(readFileSync(manifestPath, 'utf8')).toContain('stagingPercentage: 0');
  });

  it('allows automatic replacement only for a trusted macOS bundle', () => {
    const execPath = '/Applications/Orkestrai.app/Contents/MacOS/Orkestrai';
    expect(macBundlePath(execPath)).toBe('/Applications/Orkestrai.app');
    expect(canInstallUpdatesAutomatically({ platform: 'win32', execPath, assess: () => ({ status: 1 }) })).toBe(true);
    expect(canInstallUpdatesAutomatically({ platform: 'darwin', execPath, assess: () => ({ status: 1 }) })).toBe(false);
    expect(canInstallUpdatesAutomatically({ platform: 'darwin', execPath, assess: () => ({ status: 0 }) })).toBe(true);
  });

  it('compares strict release versions for the manual macOS check', () => {
    expect(isNewerVersion('v0.1.3', '0.1.2')).toBe(true);
    expect(isNewerVersion('0.2.0', '0.1.9')).toBe(true);
    expect(isNewerVersion('0.1.3', '0.1.3')).toBe(false);
    expect(isNewerVersion('invalid', '0.1.3')).toBe(false);
  });
});
