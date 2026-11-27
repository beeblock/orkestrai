# Contextual bot workflows — 2026-11-27

## Owner-facing behavior

A bot can save several named workflows and select one from the actual request or an explicit command. Each workflow has its own conditions, initial-response guidance, audience, fixed Canvas agents, work instructions and completion criteria. The editor includes an editable support example. A contextual initial reply mentions the issue actually understood from the message and relevant attachments, follows the saved voice and returns to the originating chat. WhatsApp replies quote the original message. Fixed literal acknowledgments remain available, including existing single-workflow configurations.

The native bot session loads the updated catalog and saved personality/model/effort on the next turn without losing its conversation. Only explicitly changed editor fields are submitted, so background model edits are preserved. Native-required workflows automatically select the native transport. The workflows button opens and scrolls directly to the workflow section; controls and Save remain accessible in short/narrow windows.

## Execution and contracts

- Shared schema validates the UI, service and CLI/MCP. Persisted workflow identities are server-assigned UUID v7. Existing IDs remain stable. `workflow_list` reads saved plans; `workflow_start` requires this bot's authenticated current native request. It does not require a separate setup card.
- Starting a modern workflow durably records intake but creates no task until its exact acknowledgment passes public output review where applicable and is saved for the original chat. Failed intake cannot create stage work.
- Stages use existing Kanban cards, acceptance and exact inbox reply receipts. Request text, quoted content, attachments and prior results remain task data, not permission to change the plan. The final result resumes the original owner/binding conversation rather than accumulating a native context per run.
- Public customers can activate only workflows explicitly enabled for connected chats. They cannot choose arbitrary agents, access the private owner session or obtain a generic shell. Current chat/sender/prefix rules, policy identity, pauses and configured gates are rechecked before pending effects. Cancellation/revocation also blocks publication after a delayed storage unlock.
- Public results pass the normal isolated output reviewer and file approval. Customer-facing files must be newly exported beneath a request-specific directory, defaulting to `generated/bot-workflows/<request-id>/` or `.orkestrai/reports/bot-workflows/<request-id>/`. Stage instructions supply the exact path. Traversal, symlink components, stale files, other-request paths and partial grants from mixed-invalid output are rejected; approved bytes carry SHA-256 identities.
- A public acknowledgment and final result retain their own immutable approval. Outbox ordering applies only to replies of the same workflow request. A failed acknowledgment does not stall unrelated requests or chats. Metadata lookups and pagination are bounded.

These are approved delegations to existing privileged Canvas agents, not a new operating-system sandbox. Model review reduces semantic injection risk; it does not prove a model is infallible.

## Evidence

- Combined general suite: **3,659 passed, 41 conditional skips**, zero failures (`verified-full.log`).
- Post-review workflow/schema/docs/tour checks: **49 passed**, including **31 workflow feature tests** with real SQLite and files (`review-focused.log`).
- Actual installed Codex and Claude CLIs against localhost inference passed the native configuration/isolation contracts. The public Codex contract passed for 0.171.x and 0.172.x; other unverified versions retain the existing fail-closed behavior.
- Actual Codex model, temporary evidence and fake local MCP: selected support rather than a sales-report workflow, read checkout error 402, and produced a short BeeHub acknowledgment. In the same conversation, changed instructions/greeting and new evidence 502 produced the new Galinha Pintadinha voice and the new error. Owner provider configuration bytes were unchanged (`intake-real.log`). No WhatsApp message was sent by this pilot.
- Feature tests exercise approved public intake, task dispatch only after acknowledgment, PDF delegation, acceptance, reviewed PDF delivery through a fake WhatsApp socket to the original group with quotation, ordering, cancellation, unsafe output rejection, legacy compatibility and original native-context reuse.
- Production-browser suite: **18/18 passed** (`browser-final.log`), including persistent live settings, fixed legacy plans, two-tab progress, saved multiple workflows, all three locales, actual light/dark theme tokens and 320 px/480 px layouts. The final candidate additionally passed **4/4** fixed/contextual editor regressions, including the disabled incompatible-terminal option in all three locales (`browser-candidate.log`). The final production build and native postbuild hosts passed (`build-candidate.log`).
- Exploratory agent-browser check on an isolated production server: opened the workflow shortcut, created the support example, edited greeting/name, saved and reopened the persisted plan. No browser errors. The manual screenshot is retained in the private QA directory; reproducible browser test output was cleaned after validation. The singular stage label and shortcut name were polished afterward.

Full svelte-check retains a broad existing diagnostic baseline and is not claimed clean. The production build and targeted UI checks are the compilation evidence. No actual Windows/WSL hardware session or live customer WhatsApp end-to-end run was performed. Existing owner data, drafts and real external chats were not used as test fixtures.

Private QA evidence: `/private/tmp/orkestrai-bot-settings-20261127.noindex`.

## Local handoff

Installed **0.56.0-beta.3**, ARM64, ad-hoc, through `scripts/install-local-macos.mjs`. Deep/strict signature and app/helper entitlements passed; the Core returned HTTP 200. All **3,297** build/CLI/main files matched the verified package. Fingerprints confirmed the owner bot settings and saved native conversation identities were unchanged. The compact rollback completed successfully outside Applications.

Removed only owned packaging intermediates, temporary dependencies, isolated test data and caches after the handoff. Cleanup recovered **5.23 GiB**, leaving **22.94 GiB available**; the installed app, source, build, logs and latest rollback were retained. After cleanup both Settings and Bots still returned HTTP 200. No public release, push, site deployment or live customer message was performed.
