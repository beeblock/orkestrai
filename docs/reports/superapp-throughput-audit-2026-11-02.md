# Super App orchestration throughput audit — 2026-11-02

## Scope and method

Owner-requested, read-only investigation of workspace `super app`
(`01a15041-eb8e-753b-b5ec-17d721bdd89c`), repository
`/Users/rzeradev/projects/superapp`, approximately 12:21–12:30 UTC.

Sources: live local owner GET endpoints; workspace-authenticated read-only bridge
GET requests; short SQLite read-only diagnostic queries; first-parent Git history;
bounded 8 MiB tails of nine exact, currently associated Codex transcripts.
No credentials, raw transcripts or message bodies are included in this report.
No agents were messaged, restarted, dismissed, paused or reassigned. No task,
provider setting, project source or installed application was changed.

The seven-day database window starts at 2026-10-26 12:00 UTC. The Git window uses
`--since=2026-10-26`; these boundaries are not identical. Samples were taken while
the team continued working, so counts can change between requests.

## Findings

### 1. The task tool returns the entire unarchived board, including completed work

A real `GET /api/agent-room/bridge/tasks` returned **3,410,086 bytes**:

| State | Cards |
| --- | ---: |
| done | 1,195 |
| doing | 98 |
| todo | 38 |
| Total | 1,331 |

There were no archived cards. Descriptions on the owner task endpoint alone
contained about 2.22 million characters. `TaskBoardService.list` filters only
`archived_at`; `BridgeController.taskList` returns that same collection. MCP
`task_list` has no status, assignee, cursor or detail-level parameters and its
response handler serializes the returned data as formatted JSON.

This is a concrete context-amplification defect: a routine board consultation can
return all 1,195 finished cards and their descriptions. Provider/tool truncation
may reduce what the model ultimately sees; the wire size is not a measurement of
billable model input. It can also hide useful open cards behind historical data.

Required correction: a bounded agent-facing summary of open work, per-assignee
and status filters, cursor pagination, explicit individual-card detail and an
explicit paginated history operation. Keep UI history intact. Implement CLI/MCP
parity and test the actual serialized response with this board size. Manual
archiving alone would relieve this workspace but would not fix the default.

### 2. The board contains work assigned to agents that no longer exist

Of 98 `doing` cards, **54 reference node IDs absent from `agent_canvas_nodes`**.
A left join confirms these are missing nodes, not merely inactive live terminals.
The assignee field is non-null, so a null-assignee check misses them.

**76 doing cards have not been updated since before October 30 at 12:00 UTC**.
Age alone does not prove inactivity: agents can work without updating the card.
However, missing assignees are independently verified. Examples include KAF-03,
ATD-RL-04, VPS-MINIAPPS-01 and UX-PERF-04, created October 21–25.

Live agent assignments are also overloaded: Dev beeHub API has 16 doing cards,
Dev Mapas SC nine, and several other agents multiple doing cards. A board with
98 simultaneous doing cards does not represent 98 executable parallel tasks.

Required correction: reconcile missing assignees visibly and durably; recover
their open work to a dispatchable state with the leader responsible. Never mark
the work done merely because its agent was removed. Prevent future dismissal
from leaving unreconciled assignments. Separate queued, blocked and actually
executing work; enforce a small, explicit per-agent work-in-progress limit.

### 3. Delivery latency is material, but not every delay is a dispatcher defect

The direct read-only database aggregate found **16,154 envelopes**, containing
about **20.8 million message characters**, in the seven-day window. Envelopes
include automated notices, task briefs, owner copies, replies and asks; they are
not 16,154 independent owner requests or necessarily 16,154 model turns.

Among 15,587 envelopes with usable delivery timestamps:

| Measurement | Seconds |
| --- | ---: |
| Delivery median | 8.1 |
| Delivery p95 | 345.9 |
| Ask reply median | 50.8 |
| Ask reply p95 | 729.6 |

There were 2,403 delivered envelopes with delivery delay above 120 seconds.
Owner envelopes specifically: n=149, median 7.9 s, p95 300.0 s.
These latencies include legitimate waiting for busy agents. They do not isolate
time blocked by the dispatcher from time occupied in a provider turn.

Important observability defect: `OrchestrationStatsService` uses
`ControlCenterRepository.inboxStats`, which returns the **oldest 5,000** matching
envelopes, silently capped. The bridge seven-day response therefore reported
5,000 instead of the measured 16,154. It also reported zero queued while the
full-window database query found five queued at its later capture. Different
capture times also matter; the cap independently prevents complete coverage.

Required correction: keep delivery writers independent from transcript and
receipt waits; retain exact confirmation and no-retyping guarantees. Publish
uncapped aggregate metrics or explicit sampling/coverage information, and
separate busy-agent waiting from idle-agent dispatch delay.

### 4. Supervision and coordination consume substantial context

A subsequent capture counted **653 leader-supervision** and **421 task-recovery**
envelopes in the window, with about 1.96 million content characters combined.
Supervision was still counting roughly 135 open cards, including the unreconciled
board. These notices are not proof of useful progress or of waste individually.
Their model-token cost cannot be inferred directly from character counts.

The current leader's bounded transcript sample covered 10:38–12:25 UTC. Recorded
tool calls included 28 replies, 24 inbox reads, 14 asks, 12 assignments, eight new
tasks, eight leadership-status reads, seven channel posts, seven floor previews,
six floor lands and six task completions. Counts describe observed tool calls,
not a complete time allocation; composite calls and sample boundaries matter.

Required correction: deduplicate coordination by task and revision, report only
meaningful changes, stop unchanged-board reminders from generating model work,
and dispatch self-contained acceptance packages. Missing agents and stale board
state must be reconciled before they drive supervision. Measure coordination
turns and tokens separately from implementation and validation.

### 5. Terminal count overstates useful parallelism

The live control snapshot contained 20 terminals but only **12 provider-backed
agents**; eight terminals were shells. Provider-agent states in the sample were
seven working, four idle and one blocked. Working is a reported lifecycle state,
not proof that useful product code is being produced.

The former Claude leader remains a live idle agent; the current Codex leader was
working during the capture. Thus this sample does not support saying that the
current leader was stopped throughout the investigation.

Actual last Codex turn contexts confirmed eight of nine current Codex sessions
using `xhigh`; the remaining session used `high`. This does not prove those
settings caused the delay, but there is no observed differentiated reasoning
budget for routine coordination versus difficult implementation/review work.

### 6. There is considerable activity, but completion is not yet measured reliably

At pinned HEAD `1dff64e6dfd7f2a411158b0c812b5e5fb36d9bc5`, first-parent Git history
contained 884 commits since October 26. Classifying changed paths identified
258 documentation-only commits, 91 containing only tests/documentation, 534
containing other files, and one merge/empty-path entry. Among a separate
recent-35 sample, 17 commits changed only documentation.

Tests and documentation can be required delivery work. Commit/card/message
counts do not prove either waste or functional acceptance. The evidence does
disprove a literal claim of zero development, while leaving the owner's concern
about insufficient usable outcomes entirely plausible.

Required correction: measure owner-visible accepted journeys and time from
assignment to integrated, tested completion. Track rework, dependency waiting,
integration waiting and coordination overhead against the same delivery ID.

## Token evidence and accounting limits

The latest cumulative counters in nine currently linked Codex sessions recorded
approximately **52.7 million non-cached input tokens** and **15.68 million output
tokens**, including **8.97 million reasoning tokens**. About 2.97 billion input
tokens were reported as cached. These are repeated inference input counters,
not that many distinct project tokens or a bill. Sessions began October 31 and
November 1; this is not a complete seven-day workspace/account statement.

Claude sessions, alternate-profile storage, older/rotated sessions and former
agents were not included. No invoice was accessed. The owner's US$700 figure is
owner-reported spending, not a provider charge established by this audit.

Another measurement defect exists in `TokenAnalyticsService.analytics`: when
`workspaceId` is supplied, it scopes the agent rows but computes `totals` and
`days` from all scanned contributions before that filter. It also scans only
default provider directories and matches only the session currently attached
to a node. Those numbers cannot establish complete workspace efficiency.

## Installed version and hardware observations

The installed Mac application is **0.50.0**. Version **0.50.1** is published but
was deliberately not installed in the preceding release task. Its dispatcher,
bounded transcript cache and startup-queue corrections therefore are not active
in this installed bundle. Installing them addresses that layer, not the board,
tool-payload and efficiency defects identified above.

The initial owner GET reads completed in approximately 6–157 ms. That sample
does not support blaming SQLite query execution for every multi-minute wait.
It also does not rule out contention at other times. A process sample showed
Orkestrai near one saturated CPU core and substantial macOS Spotlight work;
no CPU profile or causal attribution was obtained. No process was stopped.

## Proposed implementation and acceptance order

1. Bound task-tool responses and preserve explicit detail/history access. Verify
   the 1,331-card fixture, cursor correctness, all providers, CLI/MCP and UI parity.
2. Reconcile missing-assignee cards without deleting work; add regression tests
   for dismissal/restart/leadership transfer and independent executable cards.
3. Replace reminder-driven activity with durable task-progress transitions and
   deduplication. Preserve explicit owner pauses, gates and legitimate blockers.
4. Validate the published dispatcher/cache fix with idle and busy agents in a
   20–30-agent fixture. Report idle-send p50/p95, throughput and event-loop delay.
5. Correct workspace/profile/session token accounting and metric coverage. Do
   not infer dollar savings from cached tokens or omit historical sessions.
6. Compare a representative owner-approved functional package before/after:
   accepted outcomes, elapsed time, uncached input/output, coordination share,
   rework and integration delay. Do not declare success solely from unit tests,
   process activity, more cards or more commits.

No implementation, local installation or release was performed by this audit.
