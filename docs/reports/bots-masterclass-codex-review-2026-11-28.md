# Bots masterclass review and local preview — 2026-11-28

Scope: review Claude's `feat/bots-ux` through `aeab8f85`, preserve the owner's bots and conversations, correct findings, consolidate local work into main, and prepare local macOS arm64 and Windows x64 previews. No push, tag or public release is authorized by this delivery.

## Corrected findings

| Finding | Change and regression evidence |
| --- | --- |
| Service desk loses a final answer after 200 unrelated replies | Query the exact source identity and newest answer/failure, with bounded projections. A 205-unrelated-replies regression now finds the final answer. |
| A human takeover reply becomes a new incoming request | Exclude explicit owner human-reply records from incoming requests/detail; count them as outgoing in Usage. Both projections have regression coverage. |
| Clean group settings and Discard retain an obsolete revision | Refresh pristine drafts from live updates; Discard adopts the latest group; freeze a pending dialog form. Browser regression covers remote edits and a subsequent save. |
| The last Settings section loses its selected index item | Reuse the existing clamped-scroll selection helper, respect reduced motion, and retain selection across hidden tabs. Browser regression covers bottom sections and tab return. |
| Portable exports scan only selected text fields for secrets | Scan every string leaf of the strict portable document, including provider preferences. A fake-key preference is rejected. |
| A valid export can exceed the importer's 4 MB bound | Check the actual UTF-8 pretty-printed file length before returning it. Multibyte workflow regression and localized error in all three languages. |
| Resumed Codex totals may be guessed or overcounted after a reset | Report unknown without a verified pre-turn baseline; keep final totals for the next exact turn and invalidate a reset baseline. |
| Public answer/review tokens can be reported as a complete total when one call omits usage | Meter each model call and publish only a complete aggregate. Missing-answer, missing-review and complete-counter regressions. |
| Human takeover racing with a prepared workflow result marks it failed | Retain the unsent result in the durable queue until takeover is released; ordinary customer turns are cancelled without a spurious failure notice. |

Also corrected an existing business-hours test that assumed UUIDs created in one millisecond followed insertion order. It now asserts the exact original inbound message.

## Verification before final packaging

- Expanded focused backend/unit suite: **395 passed, 11 skipped** (36 files; optional suites remain skipped), two workers and a 20-second test timeout.
- Direct compilation of all 20 changed Svelte components: no warnings or errors.
- Four new migrations rehearsed against a read-only online backup of the actual installed database: four applied, second run applies none, SQLite quick_check is `ok`, and fingerprints of all **86 existing agent tables / 373,201 rows** are unchanged. The private database copy is outside the repository and is never packaged.
- The old unique Canvas source/settings test patch passes: **3/3 browser tests** against the previous production build. That patch isolates theme/locale per browser instead of mutating shared Settings.
- Every finding was reproduced before correction. The two UI reproductions failed against Claude's original production build as expected. Final production build, browser suite and installed-artifact verification are recorded below when complete.
- Claude reported 3,713 passing tests and three existing timeouts on the incoming commit. That report is not represented as a new full-suite run by this review.

Private evidence: `/private/tmp/orkestrai-masterclass-review-20261128.noindex/` (logs, migration fingerprints, synthetic QA artifacts). Do not publish owner screenshots or the private database copy.

## Local branch consolidation

The audit started with 91 local branches. Already-integrated ancestors retain their entire history. The parallel knowledge, transfer, service-desk and simulator branches were manually integrated by Claude into the reviewed feature branch; their content is retained there.

Historical review refs PR 14/15 contain dependency versions superseded by the current lockfile. PR 31/39 profile handling, PR 32 contrast, PR 33 review guidance, PR 34 folder discovery, PR 36 usage routing IDs, PR 37 updater handling, PR 38 Windows Sheet offsets, PR 40 theme menu scrolling and PR 41 destination selection were compared with their current implementations; replaying those older patches would downgrade the implementation. Their histories will be recorded without replacing current content. The contributor-stack patch is already patch-equivalent.

One genuinely missing test-only patch, `059ab992` (`test/isolated-source-button-settings-20261107`), was ported exactly and verified. No old branch is deleted until its content is accounted for and its commit is reachable from main. No remote refs are changed.

Owner modifications to AGENTS.md and four local Markdown documents are preserved in their own commit. No installer, database, owner conversation, generated build or provider credential is committed.

## Remaining hardware limits

A Windows portable package can be built and inspected on this Mac. Actual Windows execution, WhatsApp QR pairing and phone audio require a Windows computer/phone and are not claimed by browser or archive checks. Local macOS uses ad-hoc signing; it does not prove Developer ID microphone permissions. Existing bots, channels and conversations must be checked before and after installation.

## Final build, installation and cleanup

Pending completion of the authorized local delivery.
