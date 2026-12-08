# Orkestrai 0.59.0 review and release

Reviewed app `feat/bot-memory` through cc19a960 and site `feat/remote-bot-memory` through ad07210. The owner's uncommitted masterclass draft is excluded.

## Findings and corrections

1. In-flight consolidation could restore a forgotten customer or write after learning was disabled. Recheck subject, pending IDs and current settings in the final transaction. Keep opt-out tombstones through retention cleanup.
2. Concurrent settings edits carried stale values and could re-enable learning. Local/remote commands now merge only present fields against the current configuration in one transaction. Explicit saves serialize with forgetting.
3. Owner recall could disappear behind a global recent-customer limit. Read the owner separately; filter customer subjects and vector IDs in the query before limits.
4. Temporary embedding failures and changes during an indexing pass could clear the dirty signal. Preserve generation/error state, and use bounded keyset pages so old rows are eventually indexed without full-corpus polling.
5. A soft timeout left unlimited worker requests queued. Admit one inference, use bounded hashed query caching, a 512 MB JS heap, a hard deadline, cooldown, scoped child callbacks and keyword fallback. Do not inherit Core loaders or unrelated environment secrets.
6. Download stream errors (including ENOSPC) escaped error handling. Use a backpressure-aware pipeline, checked temporary files, bounded cancellation and serialized removal/download lifecycle.
7. Revocation during a remote read was not rechecked before transmission. Revalidate share/device/scope immediately before encrypting the result.
8. Short payment-card patterns were not rejected. Cover valid 13/14-digit card numbers while preserving Brazilian phone numbers. This is a best-effort filter, not a guarantee that arbitrary secrets can always be recognized.
9. Idle memory views did not update after external changes. Add data-free, per-workspace/per-bot invalidations and remote version tokens; suspend hidden native memory subscriptions. Key remote editors by bot and reject obsolete contact reads.
10. Remote list truncation was not reported for the initial 200-row cap; sensitive display names could block the projection. Flag both row/byte truncation and sanitize display text.

## Verification

Focused reproductions failed before the fixes and pass afterward. Real multilingual-e5-small int8 inference passed under Node and Electron's Node mode on this Mac. Release jobs now verify real inference using packaged ONNX/worker files on Windows x64, Linux x64, macOS Intel and Apple Silicon. Final suite, production build, browser and publication evidence is recorded below as completed.

## Dependency review

The 2026-12-08 npm audit still identifies the two remote-function SvelteKit advisories. Remote functions remain explicitly disabled and source scanning rejects remote modules; SvelteKit stays pinned to 2.70.4. Existing exact-hash Picomatch and ambiguous-path guards remain unchanged, with no prerender entries or overrides. The 0.59.0 exception is independently bounded through 2026-12-11; earlier windows are unchanged. These are verified exclusions/guards, not a claim of upstream remediation. Unknown moderate/high findings still block publication.

## Limits

Memory consolidation uses the bot's own provider quota and only a running structured session; failed/unavailable calls are deferred. Meaning search is optional (135 MB verified download); slow or busy inference falls back to keyword recall. Remote memory views are bounded and advertise truncation. No owner conversations, provider configuration or running agents are modified by test provisioning.

## Local verification results

- Full suite (2 workers): 3,896 passed, 44 skipped; one release-recovery parity test exposed the missing recovery gate, which was corrected in both workflows.
- Final affected regression/integrity pass: 113/113 passed, including the recovery parity test and memory lifecycle/scope cases.
- Production build and postbuild native-host bundles passed.
- Production-browser Bots and memory tests: 11/11 passed, including live CRUD in two isolated tabs and the three translated workflow editors.
- Real-model feature test passed; Electron Node-mode smoke passed with 384 finite normalized dimensions and cross-language recall.
- Release-specific dependency audit: zero blocking findings; two unchanged framework exclusions described above.
- Public publication remains gated by successful exact-source main CI and every signed/native package verification.

## Final worker initialization check

A worker replying `ok:false` retained a rejected model-loading promise, so subsequent inference never recovered and the UI could remain ready. The parent now terminates that failed worker, publishes `failed`, applies the same 30-second cooldown and creates a fresh worker on retry. The new regression failed against 18524cd5 and passed after this correction. The successful real-model path is unchanged. The final source must receive a new exact-commit main CI gate before tagging.

## Responsive tab regression caught by full browser CI

The added Memory tab pushed Settings beyond the main pane at the minimum supported width. `bot-profile-layout` failed consistently in all three locales, including its retries, on source 6f7a7c99. Fix the actual layout rather than relaxing its bounds assertions: compact containers use equal grid tracks, no intrinsic minimum width or horizontal padding on each tab, and omit the nonessential visual count at that width. Accessible tab names and DOM order are preserved. Extend the existing responsive/draft test to open Memory at the smallest width before returning to Channels.

The refreshed production build passed, followed by all 48 Bots browser tests across 15 spec files (1 worker), including the original responsive regression in pt-BR/en/es and light/dark themes. Documentation, tour and artifact integrity tests passed afterward.

### Layout review: keep critical controls in stable chrome

| Severity | Location | Before | After | Why |
| --- | --- | --- | --- | --- |
| HIGH, fixed | src/routes/bots/+page.svelte | Settings extended beyond the pane at 320 px after adding the eighth tab. | Compact container grid keeps every tab inside the pane; labels remain accessible and source order is unchanged. | Plan for growth and clipping: every section remains reachable. |

Verified at 320, 375, 960, 1100 and 1440 px, both themes and all three supported LTR languages. Not verified: actual browser 200% zoom and an RTL mirror. Those are not claims of this verification.

Layout verdict for the exercised layouts: Approve.
