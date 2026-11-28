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

- Production build on consolidated main: passed, including Computer host and desktop-message bundles.
- Final browser suite: **68/68 passed**, one worker, retries disabled; Bots, Conversation, terminal progress and Canvas lifecycle/source controls. The first broad pass was 67/68 because this review's isolation wrapper disabled runtime-port discovery; correcting the wrapper made the unchanged terminal-progress test pass, followed by the clean full run. No application patch was needed for that harness error.
- Manual synthetic UI check: support example saved, Settings and section navigation inspected, no JavaScript errors. The browser used only a disposable workspace; no external customer message or paid model turn was sent.
- All 91 local branch histories are reachable from main. The 90 non-main local refs and extra worktrees were removed after verification. Claude must continue from `/Users/rzeradev/projects/beeblock/pantheon` on `main`; the temporary feature worktree no longer exists. Retired worktree database files were preserved privately rather than discarded.
- macOS **0.56.0-beta.5** installed successfully at `/Applications/Orkestrai.app`, ARM64, ad-hoc only. Strict deep signature and microphone/automation entitlements verified on the app and all four helpers. **3,589 packaged files** match the tested build/source by SHA-256, including migrations and knowledge workers.
- Installed Core health passed. The existing bot configuration and provider-conversation fingerprints are identical before and after installation. All prior **1,350 nodes, 4,783 messages, one channel binding and 19 workspaces** remain present. The four database migrations were applied on normal startup; no manual repair of owner data was needed.
- The installer completed its verified copy and compact rollback ZIP; no previous `.app` is left in Applications. Only the latest verified app rollback is retained outside Applications. Source dependencies were restored to Node 24 and SQLite plus PTY smoke checks pass, so Claude can continue without reinstalling dependencies.
- The installed DOCX extractor was exercised with its bundled `fflate` against a synthetic document and returned its expected accented text.
- Follow-up five-format verification used the **installed Electron/Core** in a disposable, fully isolated home/database: uploaded PDF, TXT, MD, CSV and DOCX through the HTTP endpoint, waited for all five files to become ready, then searched each for its unique fact. All five returned the expected text and source locator (PDF page, Markdown section, CSV rows, DOCX paragraphs, TXT lines). No real model turn or external message was sent; the temporary Core, database and files were removed. Evidence: `installed-knowledge-formats.json` in the private review directory.
- Windows x64 portable ZIP built from the same production payload using a clean Linux/amd64 staging area, npm 11.6.2 and the official electron-builder image. Container limited to two CPUs / 4 GiB. Archive integrity, version, **3,589 source/build files**, bundled `fflate 0.8.3`, three x64 PE native/runtime binaries and SQLite Electron ABI 146 verified. No workspace database or credential file is included.
- Portable archive: `/Users/rzeradev/Downloads/Orkestrai-0.56.0-beta.5-windows-x64-portable.zip` (**432.9 MiB**). Close the running app, extract the entire archive on Windows, open that Orkestrai.exe and confirm version 0.56.0-beta.5. SHA-256: `5b2e76bc10d5cd24d4070c46ff823469f319d310f259177029733288abccb5d9`. A checksum sidecar is beside it. This is a test preview, not a public installer or release.
- **Native Windows hardware QA remains pending:** create/import a bot, pair WhatsApp QR and add a conversation, upload a PDF, open Test as customer, send a phone audio message. Browser/contract checks do not establish these hardware results.
- Removed macOS/Windows unpacked intermediates, the Windows staging area, the builder Docker image, unused builder cache, temporary test runtimes, the private migration-rehearsal database and owned download caches. Existing Docker containers/volumes, current app models, owner files and saved conversations were preserved. Source dependencies remain ready for Claude.
- Final measured free space: **20.62 GiB / 22.15 GB**. Retained final Windows ZIP, latest verified app rollback, existing data rollback and private review evidence. No push, tag or release was performed.
