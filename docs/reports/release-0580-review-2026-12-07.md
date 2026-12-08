# Orkestrai 0.58.0 release review

## Scope

Review all 11 unpublished app commits on `feat/bot-colleague-consult`, ending at
45f0a9bc, and site commit 613d34b on `feat/remote-bots`. Preserve the owner's
uncommitted masterclass document. The owner authorized publishing both app and
site as 0.58.0.

Trace public colleague/external-bot consultations, owner decisions, approved-only
chats, new bot avatars, creation/settings/navigation, remote snapshots, command
scope enforcement and the companion Bots interface. Check that public workers
receive only public context and that remote projections exclude private rules,
account credentials, filesystem paths and in-app customer simulations.

## Findings fixed before publication

- Access-mode changes did not participate in binding identity. Switching a chat
  to approved-only now invalidates queued/in-flight public turns while preserving
  the identity of existing ordinary customer bindings.
- A delayed WhatsApp notification wrote a stale copy of the request and could
  overwrite the owner's decision. Merge its notification ID into the current
  request inside the SQLite transaction.
- Sender approval released only five messages, selected from the latest 60 chat
  entries. Read held messages with bounded keyset pages and release every matching
  sender message; regression coverage crosses the 100-message page boundary.
- Remote meetings and task assignment could indirectly address a personal bot
  without `bots.use`. Apply the same bot scope to these commands, including updates
  to existing bot-assigned tasks, using a single optional task read.
- Scope the generic remote Canvas, agent activity, meetings and legacy conversations
  as well as the dedicated Bots projection, so an administrator without bot access
  does not receive bot metadata through another workspace screen.
- Approved work now revalidates the original policy/binding before enqueue and
  carries the workflow identity so the inbox's existing dispatch-time relevance
  check also rejects a subsequently revoked route.

## Dependency review

Upgrade cross-spawn 7.1.2, DOMPurify 3.5.1, ws 8.23.1, unzipper 0.12.5,
minimatch 11.0.11, glob 14.0.8 and tar 8.1.5. Remove the obsolete glob 7 tree.
The complete source-hash patch contract retains CommonJS minimatch compatibility
and glob callback consumers used by Electron's archive builder and legacy file
utilities; ESM matching remains upstream. The glob package's minified CommonJS
entry delegates to its reviewed non-minified entry so the compatibility export
actually reaches installed consumers. Independently round-trip an Electron ASAR,
an Excel workbook and a TAR archive; also exercise Promise/callback/sync glob.

Keep the framework on its reviewed 2.x version instead of migrating framework
majors during this feature release. Remote functions stay disabled. Reject
protocol-relative action paths before route handling, as recommended by the
upstream form-action advisory. Disable prerender entries and refuse route-level
prerender overrides in the deterministic review gate, excluding the untrusted
cache-control prerender scenario. The exact request-path helper is SHA-256 pinned.
These checks are application mitigations, not upstream fixes or a claim that npm
reports zero vulnerabilities. The new review window applies only to 0.58.0,
December 7–10 UTC; no older authorization is extended and unrelated advisories
remain blocking.

Primary advisory references:
- https://github.com/advisories/GHSA-pfhg-q3qv-9q6r
- https://github.com/advisories/GHSA-27mw-82g8-phjj
- https://github.com/advisories/GHSA-ghv9-86vm-4v8m
- https://github.com/advisories/GHSA-qm7q-q8h9-jg8q
- https://github.com/advisories/GHSA-37g9-w4hg-h9qr

## Verification and limitations

Initial focused suite: 81 passed. Baseline full suite: 3,815 passed; four added
reproductions failed on the original implementation and were corrected. Final
verification is recorded below before tagging. App/site changelogs are synchronized
in Portuguese, English and Spanish.

No live customer messages, paid inference, phone pairing or installed owner data
are used by release tests. Real Windows/phone behavior remains hardware QA; passing
unit/browser/packaged gates is not evidence that every phone or external bot was
exercised. Public bot runtime provider versions remain explicitly allowlisted.

Site verification: 56 unit tests and the production build passed; 14 browser
checks passed using system Chrome against the development-only Remote fixtures,
with an isolated migrated SQLite database and isolated home directories. Those
fixtures deliberately return 404 in production. No production test route was
enabled. The site is merged at 39b14de; deployment run 47955563291.

Final focused verification: 99/99 tests passed, including the real ASAR/Excel/TAR
compatibility checks, paged release of 105 held messages, owner-decision races,
revocation at inbox dispatch, remote metadata and indirect command scopes. The
full intermediate run had 3,825 passing tests and two failures: the former
minimatch truncation assertion (now requires the patched RangeError) and a scope
assertion loaded before the final projection edit. Both are included in the
fresh passing focused run. Exact-main CI must pass the entire unchanged tree
before tagging. Native Windows CI additionally runs the new bot and archive checks.

## Production build memory finding

The local build compiled Vite successfully but reached the 12 GiB heap limit
when the adapter rebundled the server while Vite still retained about 11 GiB
of compiler graph. GC recovered almost none of that live graph. Keep the
unchanged official adapter and official Builder methods, but run adaptation
only after the compiler process exits, in a fresh 6 GiB Node process. The
bounded handoff contains only build paths and adapter versions, with a per-run
nonce, exact upstream version checks and an API allowlist. No environment or
credentials are serialized. Stale or failed compilation cannot start stage 2.
The existing emitted Vite output was adapted successfully in the fresh process;
Computer host postbuild also passed. Unit coverage checks independent process
IDs, compiler termination, error propagation, path confinement and stale handoffs.
Exact-main CI exercises a completely fresh end-to-end build on the final source.

## Native dependency installation finding

CI 47960237836 failed during dependency installation: node-gyp 12.4.0 passed
the removed writable-stream API to TAR 8.1.5. The reviewed node-gyp patch instead
consumes the checksum pipeline's async input with the current extractor API.
Keep TAR 8; the latest TAR 7 still has blocking advisories. Clean installs now
run `npm run install:dependencies`: inert lockfile installation, exact-hash
patching, then native rebuild. CI and package wrappers use the same sequence.
Tests run the actual node-gyp installer against loopback headers and checksums,
including Windows library downloads, and prove failed stages prevent rebuilding.
The first UI pass passed 33 scenarios; two old assertions now follow the
documented optional-channel onboarding (chat first, three required steps).

The broader local browser pass covered all 47 Bot scenarios: 45 passed on the
first pass and two preset assertions expected personality fields to be expanded
by default. Updated those tests to open and verify the new disclosure; all three
preset tests then passed. The complete native-bot creation/group/report scenario
also passed after explicitly choosing Chat in the new welcome dialog. Screenshots
were inspected with fixture data only. Site deployment 47960326915 passed at
6a7068c with the synchronized final release notes.
