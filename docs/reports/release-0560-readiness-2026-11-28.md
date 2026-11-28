# Orkestrai 0.56.0 release readiness

The owner approved release after testing the installed 0.56.0-beta.5. This compatible feature release includes the reviewed Bots UX and masterclass features, Canvas notifications, knowledge files, service requests, usage, customer simulator, human takeover, business hours and their regression fixes. Main contains all local development histories. Owner edits to the training plan remain uncommitted and excluded from release preparation.

## Verified local candidate

See `bots-masterclass-codex-review-2026-11-28.md`: 395 focused tests, 68 production-browser checks, four migrations on a real database copy preserving 86 tables and 373,201 rows, an ad-hoc arm64 installation preserving every prior owner record and bot context, and five knowledge formats uploaded/indexed/searched through the installed Core. Windows ZIP inspection passed; phone pairing and actual Windows desktop interaction remain hardware follow-ups. Native Windows CI now also runs bot knowledge (including PDF/DOCX), import/export, service desk, usage, simulator, takeover, hours and CLI contracts.

## Fresh dependency review, November 28

A new npm audit reports eight affected packages: seven low and one high by package severity. The only moderate-or-higher advisory identities remain the two SvelteKit remote-function findings:

- https://github.com/sveltejs/kit/security/advisories/GHSA-3r8g-jcqq-3p5j
- https://github.com/sveltejs/kit/security/advisories/GHSA-6cf5-gc4q-fm3x

Both official advisories require enabled experimental remote functions and use of the affected APIs. The current source explicitly sets remoteFunctions=false and contains no .remote modules. New knowledge upload and bot commands are ordinary routes/services and do not enable that feature. Registry verification still shows 2.70.4 as the latest 2.x; the official fix is in 3.1.1 and latest major is 3.4.1. A framework major migration remains separate from this release.

The exact existing Picomatch source archive, lockfile integrity and parser SHA-256 are unchanged; bounded amplification regressions remain mandatory. There are no new ignored advisory IDs or severity classes. Only 0.56.0 receives its own review window, November 28 through December 1, 2026 UTC. Older releases retain their original expiry. Tests reject early/late use, prereleases and future patches, enabled remote functions, unexpected modules and modified dependency source. This is renewed maintainer review of the same application mitigations, not an assertion that npm audit is clean or that the dependencies are fixed upstream.

## Publication gates

Require release integrity tests, full local regression suite and production build; all three app/site catalogs synchronized; exact main-push CI including native Windows tests and four browser shards; then deterministic preflight, signed/notarized macOS Intel/ARM, native ARM voice/startup, Windows installed-upgrade smoke, Linux smoke and all 15 public assets/manifests. Keep publication draft until validation succeeds. Local ad-hoc QA does not prove Apple microphone consent or every customer machine.

Local validation: 59 release integrity tests passed; the fresh guarded audit reports zero blocking and two guarded advisories. The full suite passed **3,728 tests, 42 skipped**, 434 passing files, zero failures, two workers / 20-second test budget. Website tests passed **42/42**. Both final production builds passed. Nine final-production browser checks passed (getting started, live group drafts, Settings navigation, knowledge upload/search, import/export and Conversation availability). The earlier full 68-check browser pass remains valid for unchanged runtime behavior; exact main-push CI and signed installer validation remain publication gates. Site commit a528c69 deployed successfully; all three public changelog pages returned HTTP 200 and showed 0.56.0.

## First CI failure and build-only remediation

Run 46188428200 passed the general tests, all Windows native checks (including
63 new Bots tests), both real Codex ConPTY smoke versions and the secret/relay
gates. Client and SSR compilation completed in 7m07s; adapter preparation hit
a JavaScript heap limit around 10.7 GiB. A large core dump then delayed failure
reporting by another four minutes. No tag or public release was created.

The remediation retains the official adapter, disables its optional redundant
HTTP precompression for desktop loopback assets, and explicitly collects dead
compiler graphs before adapter bundling. GC is exposed only in the build
command, never the installed app. CI disables build core dumps. Validation
first tried an 8 GiB heap cap, which proved insufficient during client
compilation before reaching the adapter. Validation therefore retains the
existing 12 GiB build budget, records collection at the adapter boundary and
requires fresh startup/browser gates. It does not raise that budget or change
bot runtime rules.

The corrected local production build completed in **351.97 seconds** with the
original 12 GiB heap budget. Boundary collection measured 11,048 to 10,807 MiB
of V8 heap; peak resident size reported by time was 8,693,776,384 bytes. This
is local evidence, not proof of the failed Linux runner's exact peak. Seventy
focused build/security/catalog/artifact tests passed, then the real production
startup smoke verified all 427 UI scripts, three locales, migrations, graph and
PTY reconnection. Nine production browser checks passed again. The first 8 GiB
pilot failed in Vite before the adapter and is not reported as successful.
A fresh exact-commit CI remains mandatory before tagging.
