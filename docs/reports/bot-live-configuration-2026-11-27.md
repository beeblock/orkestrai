# Live personal-bot configuration — 2026-11-27

## Contract

A saved native-bot instruction, identity/tone, factual reference, model or reasoning choice applies to the next turn of the existing conversation. An active turn finishes with its immutable snapshot. Display-only edits never restart execution. Idle terminal/transport/account transitions use the existing process-stop/profile-continuity protocol, protect unsent owner input and restart automatically. Unsupported account-history transfers retain their previous refusal rather than losing context.

The last explicitly edited private instruction or public personality determines the conversational voice in authenticated owner turns; editing facts, a name or a model never changes that precedence. Public customer workers never load private owner configuration.

## Causes and fixes

- A live process was mistaken for active work: the old bot editor required sleep even for an idle native session. Refresh native configuration per turn and restart idle structural changes from either editor.
- The driver cached model/effort. Reload both with instructions, retaining the same native conversation callbacks and IDs.
- Codex null overrides inherit resumed-thread settings. Resolve explicit defaults from the actual provider configuration/catalog without editing its files.
- Claude can replay a snapshotted system prompt on resume. Use a custom prompt with `snapshot: false`; session-only SDK controls apply current model/effort before releasing the prompt. See the installed SDK `Options.systemPrompt` and `Query.applyFlagSettings` contracts and [official configuration docs](https://code.claude.com/docs/en/agent-sdk/configuration).
- Startup/session/runtime writes could restore stale configuration. Merge bookkeeping transactionally into current data. Partial update contracts preserve unrelated edits.
- Account changes validate every saved Claude bot conversation before stopping/copying. Existing credential/path protections remain; native thread IDs from different providers are stored separately.
- Block automatic delivery during a controlled account/configuration transition. An unsubmitted message remains retryable rather than racing shutdown.
- Expose instructions, personality and execution controls directly from editing, preserve drafts, and explain genuinely busy transitions in all three languages.

## Evidence before the subsequent workflow change

- 146 focused tests passed, including persistence, repeated edits/default resets, startup concurrency, profile/transport transitions, runtime, public isolation and documentation parity.
- Full initial suite: 3,643 passed, 41 conditional skips; one documentation parity error was corrected and the catalog checks passed subsequently. Session/runtime refinements after that run require the final combined validation.
- Actual installed Codex and Claude CLIs against isolated localhost inference passed the configuration contract, including resuming a legacy snapshotted Claude conversation. No paid endpoint or owner account is used by that test.
- A separate opt-in real Codex test resumed one conversation through Jarvis → Galinha Pintadinha → Cacto. All three identities were returned correctly and the owner provider config bytes were unchanged.
- The three edited Svelte components compiled. Full svelte-check has a pre-existing broad diagnostic baseline; its first 4 GiB run exhausted the heap. The 8 GiB run completed; this is not reported as a clean project type check.
- Production build, browser interactions, final combined suite, packaging and local handoff are recorded after the workflow changes. Nothing in this report claims a public release or a live WhatsApp end-to-end test.

Private QA logs: `/private/tmp/orkestrai-bot-settings-20261127.noindex`.

Final combined verification: 3,659 general tests passed, 49 post-review workflow/docs/tour checks passed, 18 production-browser checks passed and the final editor guard passed 4/4 additional focused browser cases. The final production build and native hosts passed. See `bot-contextual-workflows-2026-11-27.md` for scope and handoff evidence.

Local handoff completed: ad-hoc ARM64 `0.56.0-beta.3` installed and Core healthy; existing bot settings/conversation identities preserved. Cleanup recovered 5.23 GiB and left 22.94 GiB free. The final handoff record is in the contextual-workflows report.
