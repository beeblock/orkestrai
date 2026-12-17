import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { publicCodexRuntimeVerified, publicCodexToolNames, publicCodexToolsAllowed, verifyInstalledCodex } from '$lib/modules/agent-room/application/adapters/public-codex-verification.js';
import { codexMinor } from '$lib/modules/agent-room/application/adapters/public-bot-worker.js';
import type { StructuredAgentOptions } from '$lib/modules/agent-room/application/adapters/structured-types.js';

const options = (runtime: StructuredAgentOptions['runtime'] = { kind: 'native' }): StructuredAgentOptions => ({ cwd: '/w', hostCwd: '/w', workspaceRoot: '/w', runtime,
  instructions: '', personalBot: true, launchArgs: [], bridgeMcp: { command: 'x', args: [] }, env: { PATH: process.env.PATH ?? '' },
  session: () => null, saveSession: async () => {} });

describe('public Codex runtime verification', () => {
  it('rejects malformed version output without running anything', async () => {
    expect(await publicCodexRuntimeVerified('codex 0.180.0; rm -rf /', options())).toBe(false);
    expect(await publicCodexRuntimeVerified('', options())).toBe(false);
  });

  it('reads the Codex minor release that decides whether scoped tools need pre-approval', () => {
    expect(codexMinor('codex-cli 0.178.0\n')).toBe(178);
    expect(codexMinor('codex-cli 0.172.3')).toBe(172);
    expect(codexMinor('codex 1.0.0')).toBe(0);
  });

  it('keeps WSL runtimes on the shipped list until the probe runs inside a distribution', async () => {
    expect(await publicCodexRuntimeVerified('codex-cli 0.172.3', options({ kind: 'wsl', distribution: 'Ubuntu' }))).toBe(true);
    expect(await publicCodexRuntimeVerified('codex-cli 0.999.0', options({ kind: 'wsl', distribution: 'Ubuntu' }))).toBe(false);
  });

  it('allows only the scoped proxy, the user-input prompt in any namespace, resource reads and opted-in web search', () => {
    const scoped = 'mcp__p_0123456789ab__read_attachment';
    expect(publicCodexToolsAllowed([scoped, 'request_user_input', 'list_mcp_resources'], false)).toBe(true);
    expect(publicCodexToolsAllowed([scoped, 'message_user__request_user_input'], false)).toBe(true);
    expect(publicCodexToolsAllowed([scoped, 'web_search'], true)).toBe(true);
    expect(publicCodexToolsAllowed([scoped, 'web_search'], false)).toBe(false);
    expect(publicCodexToolsAllowed([scoped], true)).toBe(false);
    expect(publicCodexToolsAllowed([scoped, 'exec_command'], false)).toBe(false);
    expect(publicCodexToolsAllowed([scoped, 'apply_patch'], false)).toBe(false);
    expect(publicCodexToolsAllowed([scoped, 'mcp__evil__run'], false)).toBe(false);
    expect(publicCodexToolsAllowed(['request_user_input'], false)).toBe(false);
  });

  it('flattens namespaced tools the way the model sees them', () => {
    expect(publicCodexToolNames({ tools: [{ type: 'namespace', name: 'message_user', tools: [{ name: 'request_user_input' }] }, { type: 'function', name: 'read_mcp_resource' }, { type: 'web_search' }] }))
      .toEqual(['message_user__request_user_input', 'read_mcp_resource', 'web_search']);
  });

  // Runs the installed CLI against a local fake model; no owner file or paid endpoint is used.
  it.skipIf(!process.env.PUBLIC_BOT_NATIVE_CONTRACT)('verifies the installed Codex by itself, whatever its version, once per version', async () => {
    expect(await verifyInstalledCodex(options())).toBe(true);
    const version = execFileSync('codex', ['--version'], { encoding: 'utf8' });
    const started = Date.now();
    expect(await publicCodexRuntimeVerified(version, options())).toBe(true);
    const first = Date.now() - started;
    const again = Date.now();
    expect(await publicCodexRuntimeVerified(version, options())).toBe(true);
    expect(Date.now() - again).toBeLessThan(Math.max(50, first / 4));
  }, 120_000);
});
