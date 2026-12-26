# Orkestrai 0.60.0 integration review

## Sources and scope

- Integrate all ten commits of `fix/bot-delivery-reliability`, `285d82bd` through `3e66423a`, on top of published 0.59.1.
- Merge local `security/svelar-authorization` at `360695d7`; its unpublished 0.59.2 notes are folded into 0.60.0, not published as a separate patch.
- Merge website PR #1 (`7b9a0ac2`) and synchronize the December 26 release notes in all three website catalogs before tagging the app.
- Preserve the owner's uncommitted masterclass draft outside every commit. Fingerprint verification is kept outside the repository.

The branch audit covered local and fetched remote branches in both repositories. The older `feat/shared-whatsapp-connections` branch represents the implementation already incorporated as `98ab3bfd`: the connection service, binding service and shared-account regression file match that published implementation. It does not need to be replayed. Other feature branches are already ancestors of main. The two grouped Dependabot PRs remain separate maintenance work: they also change native Computer and WhatsApp runtimes, not just the targeted security fixes, and are not represented as validated updates in this release.

## Authorization review

Team mutations now authorize the session actor against the exact target team in the shared action. Invitation cancellation resolves the invitation through teams that actor manages. Non-managers do not receive pending invitations or management controls. The admin page independently checks the role before querying, even when its layout load is concurrent. API key revocation verifies ownership before calling the key store.

The review additionally makes denied API-key form submissions return HTTP 403 instead of HTTP 500, with a regression proving the other user's key remains valid. Team and key-denial messages use translated catalogs in both applications. No live accounts, team roles or keys are changed by validation.

## Attachment evidence review

Two new regressions reproduced an output-review discrepancy: a reply without a file link was described as carrying an attachment, and a reply linking one file was described as carrying every available workflow file. The reviewer now uses the same explicit, approved links as delivery, reports no attachments when links are omitted, and leaves unapproved paths visible to rejection. The public reply and artifact authorization checks are unchanged.

## Dependency remediation

The fresh audit identified newly published findings beyond the two existing, disabled SvelteKit remote-function features. Update Axios, MySQL, Parse5, CSS-What, DomUtils, Protocol Buffers, Semver and Vite to fixed releases, retaining the existing major versions where available.

Two explicit compatibility adapters are necessary:

- BullMQ 5.81.5 retains its queue API while both CommonJS and ESM repeat strategies call the fixed cron-parser 5 API. Four exact source files and both images of each patch are hash-verified before installation.
- DomUtils 4.1.2 restores only the removed `isTag` re-export used by existing Cheerio/CSSselect consumers. The compatibility test initially reproduced `adapter.isTag is not a function`; restoring that predicate leaves the fixed parsing and traversal implementations intact.

These adapters use the existing atomic patch mechanism. Unknown versions, changed source, symlinks and incomplete patch contracts still fail installation. Consumer tests exercise actual Cheerio selectors and Unicode text, Parse5 import/serialization, both queue repeat strategies with hourly schedules, timezone and start-date behavior, and the Protocol Buffers versions loaded by gRPC and WhatsApp.

Revalidate the existing exact-source framework/path/Picomatch guards for 0.60.0 only, December 26–29, 2026 UTC. Earlier review windows are unchanged. The audit reports zero blocking findings and two guarded remote-function findings; this is not a claim that those upstream advisories are fixed. Every other moderate-or-higher finding still blocks publication.

## Verification

- Initial bot-delivery branch checks: 222 focused tests passed, one opt-in native check skipped.
- Combined authorization, dependency compatibility, patch integrity, release and documentation checks: 92 passed.
- Attachment evidence: the original case passed and both new regressions failed against the previous code. After correction, all 111 focused runtime, fallback, workflow, safety, external-delivery and catalog tests passed.
- Website: 83 tests passed and production build passed.
- The first local full run was interrupted without a complete verdict when the attachment-evidence discrepancy was found; it is not claimed as passed. Final-source full-suite and browser CI, local runtime checks, production build and packaged release gates remain required before publication.

Validation uses isolated homes, SQLite fixtures and a dedicated Redis instance. Runtime probes use local fake inference, not paid endpoints or owner credentials. The desktop app and its live WhatsApp sessions are not restarted or replaced by this release request.
