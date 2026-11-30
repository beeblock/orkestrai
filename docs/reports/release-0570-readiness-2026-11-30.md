# Orkestrai 0.57.0 review and release

The owner requested review, a local ad-hoc build/install and publication of
`fix/public-bot-review-revision` (174210bb and 98ab3bfd). Main fast-forwarded to
both commits without rewriting them. The owner's modified masterclass training
document remains uncommitted and excluded from release preparation.

## Review scope

- Follow public answer generation, named output-review decisions, the single
  tool-free rewrite and second review through final approval. Unknown reviewer
  output still blocks; rejected drafts are not persisted or streamed to chats.
- Follow persistent public Codex state separately from owner authentication,
  ephemeral thread context, private bridge credentials and temporary workers.
- Check shared WhatsApp routing, account ownership, sender/prefix overlap,
  owner-command proofs, pause/relink and removal across workspaces. Private
  keys remain in the origin workspace's secure store. Only that workspace may
  pair, reconnect or remove the account.
- Check UI/bridge capability parity and Portuguese, English and Spanish docs,
  guided use case and tour. Add production-browser coverage for selecting a
  shared account without pairing and for paused/revoked state updates.

Initial independent validation passed 156 focused tests. Eight installed-CLI
contract checks passed with Codex 0.172.0 and Claude Code 2.1.325, using local
fake inference and isolated homes: private instructions, other MCP servers and
forced private-file tools never reached the public model. No paid inference or
owner credential files were used. Added regressions verify the public Codex
cold-start allowance without changing the owner timeout, ephemeral threads and
the persistent public state surviving disposable worker cleanup.

The native Windows gate additionally runs shared-account and public-review
tests. Its 10-minute total budget previously expired at the final check despite
passing earlier tests, requiring a repeat in the 0.56.0 CI. Its budget is now
15 minutes; no tests or security checks are removed.

## Additional review finding: stale shared-account status

Shared-account lookups returned the correct paused state, but the origin's
workspace event was discarded by a Bots page viewing a different workspace.
A connected account stopped polling, so pause/resume and origin-name changes
could remain invisible until reloading. Add a data-free botConnectionsChanged
event on account metadata and workspace lifecycle changes. Only Bots account
metadata is refreshed, with bursts coalesced; it never reloads or switches the
Canvas. Backend regression coverage checks pause/resume/rename and the absence
of account details in the event. Production-browser coverage drives actual
origin workspace endpoints and the real WebSocket without a page reload.

## Additional review finding: classified failures hid the review reason

The normal bot conversation selected its generic failure label before the
new named-review label when modelFailureKind was already safety. That is the
normal backend classification for BOT_PUBLIC_OUTPUT_BLOCKED, so the actual
category was hidden. A production-browser reproduction passed the assertion
for the generic notice and failed specifically at the missing role-rule
category. Centralize the notice formatting to include that category for a
current output-review failure. A later connection error or revoked grant must
not reuse a previous review reason; unknown reviewer text is never displayed.

## Fresh dependency review

The November 30 audit reports zero blocking findings and the same two guarded
SvelteKit remote-function advisories:

- https://github.com/sveltejs/kit/security/advisories/GHSA-3r8g-jcqq-3p5j
- https://github.com/sveltejs/kit/security/advisories/GHSA-6cf5-gc4q-fm3x

Both official advisories require experimental remote functions. They remain
explicitly disabled and no remote modules exist. The new bot operations use
ordinary routes/services. Registry verification still identifies 2.70.4 as the
latest 2.x and 3.4.1 as latest overall; the official fix is 3.1.1. A framework
major migration is separate from this compatible feature release.

The exact reviewed Picomatch archive, lock integrity and parser hash remain
unchanged. Only 0.57.0 receives a new review window, November 30 through
December 3, 2026 UTC; previous windows are unchanged. Boundary and exclusion
tests remain mandatory. No new advisory or severity is excluded. A guarded
audit is not an assertion of zero npm vulnerabilities or an upstream fix.

## Publication and local installation gates

Require the full regression suite, production build, relevant browser tests
and visual review of the new Channels controls. Local packaging uses arm64
ad-hoc signing, without Developer ID or Keychain access. Use the verified local
installer helper, preserve existing bots/conversations and retain one rollback
archive. Remove reproducible packaging intermediates after successful handoff.

Synchronize all three app/site catalogs before the tag. Then require exact
main-push CI, preflight, signed/notarized Intel and ARM installers, native ARM
voice/startup, Windows installed upgrade/startup, Linux startup and all 15
public artifacts/update feeds. Actual phone pairing is hardware QA; automated
or local ad-hoc tests do not prove every customer's OS permissions or phone.

## Local verification results

The complete local baseline suite passed **3,744 tests**, with 42 intentionally
skipped tests and zero failures. The two additional review fixes then passed
85 focused checks for metadata/lifecycle changes and 74 final focused checks
for review notices, public runtime, shared accounts, catalogs and artifacts.
The final production build passed, followed by **67/67** relevant Bots and
Conversation browser tests with retries disabled. The new review-notice test
failed at the expected missing category before the fix and passed afterwards,
including the later-connection-error case. Shared-account browser coverage
uses actual origin pause/resume/rename endpoints and the real WebSocket,
preserves route drafts, and does not pair a phone. Dark/light and narrow
account-panel screenshots were visually inspected.

Installed native-CLI contracts passed **8/8** with local fake inference,
including persistent public-state retention and private-context/tool exclusion.
The production startup smoke passed for 427 UI scripts, three locales, 166
migrations, verified backup, graph isolation and seven PTY viewer reattachments.
Website tests passed **42/42** and its production build passed. Exact-commit CI
must still rerun the entire suite and all platform/browser gates before tagging.
Local installation and official publication results remain separate gates.
