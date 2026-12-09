# Orkestrai 0.59.1 review

Reviewed `fix/whatsapp-group-names` at `33bdd65c`, based on the published 0.59.0. This is a compatible bug fix, prepared as 0.59.1. The owner's masterclass draft is excluded.

## Confirmed findings

1. The service called an optional Baileys-only `groupMetadata`, absent from the Zapo adapter used by new connections. Make the name lookup part of the shared transport contract, adapt Zapo's actual `group.queryGroupMetadata`, and translate its native `group` subject events. Existing Baileys connections retain their original transport.
2. An older lookup could overwrite a newer live rename. Apply a result only while the same connection/epoch is active and the directory still has the unresolved group identity.
3. A temporary lookup failure was never retried before reconnecting. Retry unresolved names on subsequent messages, with per-group coalescing, 30-second backoff and a 15-second response deadline. No name lookup is awaited by message delivery; request state is bounded by the existing 1,000-entry directory.
4. Stopping a link without changing its socket could still accept its pending name response. Explicitly reject stopped links, obsolete epochs and replaced sockets.

Four reproductions failed against the original branch for those reasons and passed after correction. Additional tests cover stalled requests, concurrent messages, late timeout results and malformed group identities. The Zapo transport test pairs against the installed library's local protocol server, queries a real group stanza and receives a rename notification; it also retains text, image, PDF, quoted reply and session restoration checks.

## Scope and verification

Only the displayed directory names change. No route is enabled, disabled, reassigned or broadened; account credentials, owner rules, contact permissions and message delivery use their existing paths. Both transports share the same directory and existing application/agent interfaces. No new user operation or setup is introduced.

Focused WhatsApp, routing, reconnection, shared-account, documentation, release-artifact and audit tests passed (112 tests before the final malformed-identity case). Public release remains gated by exact-source main CI and every packaged-platform validation. No live WhatsApp account or user group is used by these tests.

## Dependency review

The fresh npm audit reports the same two SvelteKit remote-function advisories and no new blocking finding. Revalidated the disabled remote-functions configuration, absence of remote modules and exact existing framework, path, prerender and Picomatch guards. The 0.59.1 review is limited to December 9–11, 2026 UTC; older windows and their expiry dates are unchanged. These are application exclusions, not upstream fixes or a claim that npm reports zero vulnerabilities.

## Verification results

- Initial full suite, 2 workers: 3,899 passed and 44 skipped; seven failures came from the test launcher's explicit global `CODEX_HOME`, which selects runtime-specific trackers instead of the singleton spies in those tests. Keep `HOME` isolated without forcing that optional profile override for these unit tests. E2E retains all required isolation variables.
- That run also exposed an unhandled rejection when a partial test Link omitted its epoch: `previous?.epoch === epoch` could compare two undefined values. Require the previous request object explicitly before reading it.
- Final affected verification, with the corrected launcher: all 99 tests across eight files passed with no unhandled errors, including every failed profile/reload/PTY case, third-party bot communication and the new name-lookup regressions. No assertions were relaxed and no application profile logic changed.
- Production build, official Node adapter and native-host postbuild bundles passed.
- Production-browser WhatsApp tests: 3/3 passed without retries, covering two bots in one group, reconnecting in place and sharing/revoking a connection across workspaces. Used installed Chrome in an isolated headless profile because the Playwright-managed browser was absent; no browser download or test assertion change was needed.
- Release dependency audit: zero blocking findings, two guarded framework findings described above. App and site 0.59.1 changelog entries match exactly in all three languages.
