# Bots UX: independent review and local preview — 2026-11-28

## Branch and scope

- Reviewed Claude commit **637a55e9**, branch **feat/bots-ux**, based on **1126e7b8** from feat/bot-canvas-notifications.
- Review code commit: **4c3e98f6** (`fix(bots): preserve settings drafts across live updates`), appended without rewriting Claude's commit.
- Worktree: `/private/tmp/orkestrai-bots-ux-20261128`. Continue here/on this branch; do not resume the older branch or the owner's unrelated checkout.
- Keep the six-tab UX, existing business rules, APIs, native transports and permissions. This review adds UI concurrency/recovery fixes and regressions. No public release or push is part of the local-preview request.

## Findings and corrections

### 1. P1 — a stale safety draft could restore revoked phone control

`BotSafetyEditor` initialized its form once, but submitted the current reactive `bot.safetyRevision`. After another editor revoked owner phone control, a still-open dirty form borrowed that fresh revision while submitting its stale `ownerMessages: true`. The backend correctly accepted the matching revision, undoing the revocation.

**Reproduction:** open Settings, edit reference information without saving, revoke phone control through another editor, wait for the live bot refresh, then save the first draft. The original build returned success and restored the stale permission. The new regression expects the conflict and preserved draft.

**Fix:** the revision belongs to the normalized draft snapshot. Pristine policy forms may adopt newer saved rules; dirty forms keep their original revision and receive the existing conflict response. Discard reloads the current policy/revision rather than restoring an obsolete snapshot. The backend compare-and-swap contract is unchanged.

### 2. P2 — mounted profile/model forms could show obsolete execution settings

Because tab panels intentionally stay mounted, a Settings form opened before a workflow save continued to show the terminal mode even after that workflow moved the bot to native execution. Clean safety forms also failed to display a remote revocation.

**Fix:** inline bot editors rebase untouched fields from current bot summaries, preserving edited fields and pending provider/account selections. Draft safety revisions remain separate as above. Workflow-required native execution now appears in an already-open Settings tab. Existing partial-update behavior is preserved; workflow-only saves do not restore background model choices.

### 3. P2 — editing during a pending save could lose later input

Inline forms remained editable while an asynchronous save was pending, although Superforms writes its submitted snapshot back after `onUpdate`. A later edit could be replaced by that older submitted snapshot.

**Fix:** bot and safety forms become inert only for the pending save, retaining their original flex/grid/scroll layout and exposing aria-busy. The submitted draft remains stable, controls re-enable afterwards, and unrelated tabs remain usable. Regression cases exercise a delayed request for both forms.

### 4. P2 — saving a newly selected workflow jumped to the first workflow

The server replaces temporary browser workflow IDs with UUID v7 values. The selection remembered only the temporary ID and fell back to index zero after Save. Editing the second new workflow therefore returned to the first.

**Fix:** retain the intended selected position as the fallback when a temporary ID becomes permanent. Existing stable IDs still take precedence. The existing three-locale multiple-workflow test now asserts that the second workflow remains selected after Save.

### 5. P2 — failed routine queries appeared as an empty list

An HTTP error on the first routines fetch returned early, then cleared Loading and showed the empty state. That could tell the owner no routine existed while Core was unavailable.

**Fix:** surface a localized loading error with Retry, retain the last confirmed list, and show an empty state only after a successful empty response. A browser regression covers HTTP 500 followed by successful retry against a real stored disabled routine.

### 6. P2 — a delayed save could discard another editor's draft

The page remounted the safety editor whenever any previous save finished. In addition, bot editors reused Superforms IDs across mounts: its page-level action-result subscription matched a late old result to the newly opened form. Switching bots while a request was pending let the old request destroy the new bot's unsaved draft; switching away and back had the same risk. Removing the re-key alone did not fix this: both delayed-policy regressions still failed against that intermediate production build (43 passed / 2 failed).

**Fix:** every profile/workflow/safety editor gets a unique per-mount Superforms identity. Safety editors also adopt their own server-confirmed policy and revision after Save; refreshing the bot list no longer remounts the current editor. Four regressions delay profile/safety saves, switch bots, edit a newer draft, then release the old response; both a different bot and a newly opened instance of the original bot must retain that draft.

## Chromium layout guard

Do not wrap the forms in a new fieldset layout ancestor. Intermediate review builds exposed Chromium container-query sizing and short-dialog footer regressions after adding that wrapper. The diagnostic measured the workflow section at **0 × 0 px**. Final source keeps the original DOM/layout and uses the native `inert` state on the existing form during Save. This blocks editing without another layout box. The rename test also waits for the exact update command, so a concurrent owner-contact lookup cannot masquerade as the mutation response. Temporary diagnostic styles/logging were removed.

## Verification

- Original production build: **six reproductions failed** across two runs, at the expected policy, stale-mode, pending-input and selection assertions (`reproductions.log`, `extra-reproductions.log`). Fixtures use isolated temporary workspaces and no real external accounts.
- Focused workflow/docs/tour/preset checks: **55 passed**, including 31 backend workflow cases. After documentation edits, all **24** catalog/preset checks passed again.
- Final production build (including adapter-node and native Computer/messages bundles): passed. All five changed Svelte components also compile without component warnings.
- Final production-browser suite: **47 passed / 0 failed**, one worker, no retries, including ten new concurrency/recovery cases and existing Bots/Conversation coverage in all three UI languages (`browser-final-checked.log`). The final four delayed-save cases pass with per-mount form IDs.
- Exploratory check with agent-browser against a separate isolated production server: saved the support workflow, confirmed native execution, retained an instructions draft across Settings → Channels → Settings and discarded it. Inspected desktop light-theme screenshots and narrow dark-theme fixture evidence. Browser console and error lists were empty. No live provider turn or external message was sent.
- Claude's reported full-suite result remains 3,656 passed / 42 skipped / three unrelated timing failures. It has not been relabeled as a new clean full-suite result by this review.
- No Windows hardware or real WhatsApp QR/audio round trip is claimed. Those remain required before teaching the Windows-specific setup on 2026-11-30. Browser transport fixtures do not prove an actual phone connection.
- Never publish the `before/` screenshots in `/private/tmp/orkestrai-bots-ux-20261128-qa.noindex`: they contain the owner's real conversation text. This review uses only mocked after-screens and its own isolated fixtures.

## Disk and local handoff

**Installed and verified:** **0.56.0-beta.4**, ARM64, `/Applications/Orkestrai.app`. Packaged through `scripts/package-macos.sh --arm64 --dir -c.extraMetadata.version=0.56.0-beta.4`, with certificate-signing variables cleared, automatic identity discovery disabled and ad-hoc signing. No push, public tag or release was made.

- Awaited package completion, deep/strict signature verification and microphone/automation entitlement checks on the main app and four helpers. These checks do not prove actual hardware consent or release microphone behavior.
- Compared **3,373 build/Electron/CLI payload files** against the tested source, before and after replacement. Matching SHA-256 manifest: `3d7f700e989b13872655356c9752a1cfa733c7b960e6e64896dc77318c3179c2`.
- Gracefully closed the installed app and waited for its Core/helpers/bridge processes to exit. Used `scripts/install-local-macos.mjs` and awaited its complete copy, startup health check and rollback ZIP verification.
- Read-only fingerprints of the owner's Superapp bot configuration and saved provider-conversation identities were identical before replacement, afterwards and after cleanup. Only hashes were recorded; no credentials or conversation text were exported.
- Kept the latest verified app rollback ZIP outside Applications and the separate existing profile-switch data rollback. Removed the unpacked package, `.svelte-kit`, isolated test runtimes/results and temporary model-free QA caches, retaining reports, logs and synthetic screenshots. Cleanup removed **1.545 GiB**, in addition to **0.73 GiB** of npm download cache removed earlier (approximately **2.27 GiB** total). Available disk space at handoff: approximately **20 GiB**.
- To let Claude continue promptly, retained this active worktree's dependencies (about 2.4 GB). Restored `better-sqlite3` and `node-pty` to the Node.js 24.12.0 ABI after Electron packaging; an in-memory SQLite query and an isolated real PTY smoke both passed. No dependency reinstall is required to resume development here. Generated `.svelte-kit` state will be recreated by the normal sync/build commands.

Read-only allocation snapshot: Codex sessions approximately 14 GB, its `thread_history_1.sqlite` 3.45 GiB, all Codex data approximately 19 GB; Orkestrai user data approximately 6.8 GB (including a 2.04 GiB code graph, its latest 1.88 GiB backup, the 0.70 GiB main database and its latest backup); Superapp project approximately 33 GB. These histories, project files and current recovery backups were preserved. The OS also reported about 9 GiB of swap usage during compilation; this is a memory-pressure metric, not a measured attribution of historical disk growth.

## Handoff for Claude

Continue **feat/bots-ux** in the worktree above, including **4c3e98f6** and this final documentation update. For concurrent work, create another branch/worktree from that reviewed commit; do not alter a worktree while it is packaging. Keep draft-bound policy revisions, per-field live rebasing, pending-save input protection, unique per-mount Superforms IDs, local adoption of saved policies without page-level re-keying, workflow selection through UUID replacement and the routine error/retry state. Extend `tests/e2e/bot-settings-concurrency.spec.ts` when changing these flows. The selected-workflow assertion is also in `tests/e2e/bots.spec.ts` in all three locale cases. No API/schema/permission relaxation was needed. The original owner checkout remains on its unrelated branch; it was not switched or modified.
