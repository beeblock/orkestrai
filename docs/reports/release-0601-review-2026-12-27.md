# Orkestrai 0.60.1 release review

## Source and integration

Review `perf/idle-portals` from `180d58b1`, which still matches fetched `origin/main`:

- `fd15d47f`: cache unchanged conversation results during inbox sweeps.
- `f495b147`: index the supervisor's message and task-activity queries.
- `3d8af1ed`: rest unused, offscreen Portals and wake them for use.

Keep all three commits in the main history. The worktree shares dependencies through a `node_modules` symlink; no dependency installation or symlink change is part of this release. The owner's uncommitted masterclass draft is excluded and fingerprinted outside the repository.

## Review and corrections

The conversation cache still has a 16 MiB byte limit per cache, now with enough entries for a full team sweep. Completed-turn results include the exact transcript path, storage type, process start and file revision. Native and WSL tests confirm that unchanged files are reused and appended turns invalidate the result. No delivery receipt or message-routing contract changes.

An additional retained-memory regression test exposed a backing-string problem: 200 cached 8,000-character excerpts held approximately 80.3 MB because V8 substring values kept their complete 400,000-character source messages alive. The larger entry allowance would amplify this existing retention. Cache misses now clone the parsed data before retaining it, giving strings independent ownership; cache hits still reuse the same result without rereading or copying. Cache-value copy failures remove the entry so the next lookup can retry. All cached value types are plain parsed data.

The same isolated heap test measured approximately 1.2 MB after correction. Unicode, including an incomplete UTF-16 pair at the existing truncation boundary, remains unchanged. The test reads through the actual public-transcript cache with temporary file identities, releases mocked source promises before garbage collection, and checks that a retained entry remains a cache hit.

The three supervisor indexes match the sender-history, recipient/kind-history and node/task-history queries. Migration tests inspect the actual SQLite query plans and exercise rollback and repeated application. Constant DDL is a low-level exception because the installed schema builder does not apply `table.index()` to existing tables.

The Portal review reproduced three failures before correction:

1. Repeated geometry updates while offscreen restarted the 30-second timer indefinitely.
2. Hiding the owner window did not schedule rest.
3. Minimizing the owner window did not schedule rest.

Commit `7c54607a` preserves an already scheduled idle deadline, observes native owner-window visibility events, and cancels/restores timers correctly. Visibility listeners are removed with their parent binding. Active Portal actions wake the page before running; explicit pauses and background-control restrictions remain authoritative.

## Verification

- All three new reproductions fail against the reviewed branch and pass after correction.
- Performance, migration and Portal lifecycle tests: 59 passed.
- Additional transcript, inbox, mid-turn delivery, Portal permission and catalog tests: 164 passed.
- An isolated Electron probe waits through the real idle deadline with changing offscreen geometry. The page reports hidden visibility and background throttling, wakes for an agent snapshot, and produces an 800 by 600 screenshot without replacing its document.
- Profiles, data directories and homes for the native probe are temporary; the installed desktop app and its sessions are not replaced or restarted.
- Retained-memory, Unicode, cache-copy recovery, throughput and catalog checks after the memory correction: 43 passed.

The initial candidate's complete backend suite passed 3,954 tests. A Codex 0.167 Windows browser receipt check failed once; unchanged-source diagnostic runs passed for both the candidate and published 0.60.0 with Codex 0.166/0.167. This intermittent test result is recorded rather than presented as a delivery fix. Neither the initial CI result nor the diagnostic runs qualify the later memory correction for release; the final source must pass its own complete CI.

The native probe verifies lifecycle and document preservation, not a numeric CPU/memory reduction or an overnight run of the owner's heavy workspace. Exact-source full-suite CI, production build, browser shards and all packaged release gates remain required before publication.

## Release metadata and security

Prepare 0.60.1 dated December 27, 2026, with matching app and website entries in Portuguese, English and Spanish before tagging. Dependency versions are unchanged; package and lockfile edits only update the release version.

The fresh dependency audit reports zero blocking advisories and two existing guarded SvelteKit remote-function advisories. Revalidate the exact source/configuration guards for 0.60.1 from December 27 through December 29 UTC without extending any earlier release window or accepting new advisory IDs. These guards are mitigations, not upstream fixes.
