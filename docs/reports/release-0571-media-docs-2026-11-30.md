# Orkestrai 0.57.1: native bot files and documentation

## Confirmed failures

The reported bot used native Codex image generation rather than the Canvas
image workflow. Its provider transcript recorded a completed image generation,
but the final reply linked to a PNG under CODEX_HOME/generated_images/<thread>/
with a file URL. The existing normalizer handled workspace absolute paths only.
No attachment was approved, so the outbox accepted plain Markdown as text.
The previous coverage missed the provider-owned generation cache.

How to use failed independently: the production renderer logged Svelte
`each_key_duplicate`. Changelog entries share publication dates, and some also
share titles. The documentation page now renders that static list without
using either nonunique value as its key. Production browser coverage opens the
real top menu and reloads the route in all three interface languages.

## File delivery and review boundaries

- Decode supported workspace file URLs lexically, including Windows drives and
  WSL UNC paths. Files still pass the existing confinement and hash checks.
- The registered Codex adapter imports only image files in this bot's tracked
  provider conversations. Resolve the selected profile and native/WSL root;
  reject another thread, symlink, nonimage content or files over 10 MiB.
- Validate all source candidates before writing immutable content-addressed
  copies through AssistantArtifactService. Recheck workspace, bot, account and
  conversation before access. No credentials or provider transcript contents
  are copied or exposed.
- Keep public customer workers outside this import path. Owner WhatsApp commands
  still need the existing exact-message proof; in-app owner chats retain their
  private authority. Approval, pauses, revocations and exact-recipient checks
  remain in force before native image/document transmission.
- Fail explicitly if local links remain. Quarantine unavailable saved results
  without repeating the model or reporting an operational failure as a security
  incident. Never count a dead local link as successful external file delivery.
- Tests check the exact image/PDF bytes handed to the mocked WhatsApp transport,
  selected-account isolation, repeat imports, legacy repair, symlinks, private
  customer rejection and the durable result/outbox failure state. These tests
  do not send messages to the owner's phone or regenerate paid images.

## Release infrastructure and dependency review

Run the existing signed native ARM voice/startup check on macos-26 rather than
macos-15. The prior release proved macos-26 executes this unchanged contract;
macos-15 failed runner acquisition twice without executing a step. Keep all
four builds, native checks and publication gates.

Re-read both official SvelteKit advisories on November 30:
https://github.com/sveltejs/kit/security/advisories/GHSA-3r8g-jcqq-3p5j
https://github.com/sveltejs/kit/security/advisories/GHSA-6cf5-gc4q-fm3x
Both require experimental remote functions. They remain explicitly disabled;
no remote modules exist. Verify the unchanged exact SvelteKit version and
Picomatch archive/integrity/parser hash. Only 0.57.1 receives its own November
30–December 3 review window. No older expiry is changed or new advisory allowed.
A guarded audit is an application mitigation, not a claim of no vulnerabilities.

## Verification and handoff

Focused initial validation: 98 tests passed. Final suite, production browser,
local ad-hoc installation, owner-data comparison and public release evidence
are recorded below as each finishes. The owner's uncommitted masterclass
training document is excluded and preserved.

- Full local regression suite: **3,772 passed, 42 intentionally skipped, zero failures**, with two workers and a 20-second per-test limit (548.76 s).
- Guarded audit: zero blocking advisories, the same two individually reviewed remote-function advisories.
- Add the native bot-file and file-URL regressions to the existing isolated Windows bot gate.
- Production build and Computer host completed successfully. Two adapter type
  declarations were corrected with independently verified identical emitted
  JavaScript; the tested production runtime is unchanged by those annotations.
- The full type checker is not globally clean (1,849 diagnostics in existing
  project files). The new adapter and changed runtime files have no diagnostics;
  six unchanged audit-script diagnostics remain. This is not a claim that the
  repository-wide type check passed.

- Production-browser verification: **16/16 passed**, including top-menu documentation navigation/reload in pt-BR, English and Spanish, legacy file repair, bot history, groups, workflows, public review and quota controls. Desktop-platform bridge stubs cover menu behavior; they are not physical Windows/Linux desktop QA.
