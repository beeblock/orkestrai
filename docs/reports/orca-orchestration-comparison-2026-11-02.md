# Orca and Orkestrai: orchestration control review

Date: 2026-11-02. This is a source review and an implementation proposal, not a comparative performance benchmark or a claim that the incidents are fixed.

## Scope and owner requirements

- Reference: [stablyai/orca](https://github.com/stablyai/orca), pinned at `c0cc0168d23a4658035ea61cb7871c0069ba4180`.
- Orkestrai implementation reviewed: local branch `fix/orchestration-delivery-efficiency`, `e6fe0668` (two commits after public 0.50.1). These fixes are installed on this Mac as unpublished 0.50.2; Windows has not been validated.
- Preserve the owner's role division: the leader coordinates, delegates, unblocks, integrates and validates. Specialists implement. Do not remove the leader assignment restriction.
- All agent capabilities remain available. Progressive documentation must never remove tools or replace explicit authorization rules.
- Orca source was checked out sparsely in a temporary directory. No dependencies were installed and no repository scripts, agents or paid requests were run.

## Findings

### 1. Separate a task from its execution attempt

Orca records a Task and a distinct Dispatch. For adoption of an existing terminal, `DISPATCH_CONTEXT_CLAIM_SQL` requires a ready task and refuses a second pending/dispatched context for the same handle or pane. The claim is a conditional database write, rather than a request that the model remember not to overlap work. Supervised fresh starts have their own pending-start lifecycle and custody checks; the adoption query alone is not proof of all launch paths.

Sources: [dispatch claim](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/db/dispatch-row-writer.ts#L7), [terminal custody](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/db/worker-terminal/worker-terminal-transfer.ts).

Orkestrai's `TaskBoardService.dispatch` enqueues a briefing identified by task and assignee. `AgentInboxService.prepareBatch` can combine up to eight queued envelopes. The board model does not contain a distinct execution-attempt record or dependency graph. Runtime concurrency limits routine executions, but is not a one-active-board-assignment claim. Consequently a busy specialist can accumulate several doing cards and receive multiple work packages together. This is a structural scheduling gap, not proof that every multi-card assignment is wrong.

Local references: `TaskBoardService.ts:1154`, `AgentInboxService.ts:107,742`, `AgentBoardTask.ts`, `AgentRuntimeService.ts:34`.

### 2. Express readiness and dependencies explicitly

Orca's task creation validates dependency membership in the same Run and computes pending versus ready from dependency completion. The current coordinator guide starts ready tasks on each wake. That moves dependency bookkeeping out of repeated leader prose.

Sources: [task storage](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/db/tasks/task-store.ts#L49), [current DAG guide](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/skill-guides/orchestration/references/coordinator-loop.md).

Important qualification: the current CLI explicitly retires `coordinator-start`/`coordinator-stop`, and `run-create` says a Run does not schedule workers. A legacy `Coordinator` class still exists in the source. It would be incorrect to cite that class as evidence that the current normal workflow automatically decomposes and schedules an entire project without its coordinator agent.

Sources: [retired command](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/cli/handlers/orchestration/dispatch-handlers.ts#L71), [Run contract](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/cli/specs/orchestration.ts#L7).

### 3. Wait without spending a model turn, then wake on an event

Orca's compact guide explicitly tells the coordinator to start independent workers and end its turn. A mailbox delivery layer pushes a pointer to unread mail. Structured sessions also retry parked mail on journal/working/idle transitions. This separates system autonomy from continuous model activity.

Sources: [coordinator turn contract](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/skill-guides/orchestration.md#L33), [mail notifications](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/mailbox-notification-coordinator.ts#L74), [structured retry edges](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/terminal-pane-mail-routing.ts#L167).

Orkestrai already has asynchronous durable inboxes and task-created/completion notifications; it does not lack all event-driven orchestration. However, the leader contract says to end only after verified delivery or a real blocker, while work may legitimately be running in specialists. This can encourage paid polling and conversational coordination. Correcting that wording is useful only together with verified wake/recovery behavior; changing prose alone would risk leaving the same silent stalls.

Local references: `leader-execution.ts:12`, `TaskBoardService.ts:809,912`, `AgentInboxService.ts:609`.

### 4. A stopped turn is not task completion

Orca reports a stopped worker whose Dispatch remains open, using a stable dispatch/stop identity. It distinguishes deliberate waits on mail, questions or child work, bounds the last-output excerpt and redacts capabilities. It does not silently mark the task complete. Terminal stop handling rechecks the active dispatch after awaited reads so an old event cannot affect newer work.

Sources: [stop report](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/worker-turn-stop-report.ts#L73), [terminal recheck](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/terminal-worker-turn-stops.ts#L50).

Orkestrai currently has PTY-exit recovery and idle-card reminders. The idle-card path waits ten minutes and is bounded to two nudges per task/session. That prevents unlimited token consumption, but is not an execution-attempt settlement/escalation contract. A proven turn stop with unresolved assigned work should become a compact actionable event for the coordinator; mere output silence must never be treated as a stop.

Local references: `AgentRuntimeService.ts:26-31,488`, `TaskBoardService.ts:1049`.

### 5. Compact instructions and evidence

Orca uses a small discovery skill and a compact version-matched main guide; advanced references are loaded conditionally. Workers receive their Task/Dispatch identity and explicit reporting obligations. Its guide asks the coordinator to reuse returned evidence and rerun checks for a gap or contradiction.

Sources: [discovery skill](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/skills/orchestration/SKILL.md), [task/evidence contract](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/skill-guides/orchestration.md#L84).

Orkestrai's local fixes already reduced an agent task-list response from 3,410,086 to 10,266 bytes and added exact task reads. That addresses one source of excessive context, not the whole coordination cost. The MCP schema inventory is large, but advertised schema size alone does not prove every provider loads all schemas into every request. Do not report hypothetical token savings as measured savings.

### 6. Database choice is not the demonstrated explanation

Orca also uses SQLite, including WAL and a five-second busy timeout. Its adapter currently uses `node:sqlite`. This comparison gives no reason to replace Orkestrai's database simply to reproduce Orca. In this Mac's focused measurements, task-list requests completed in 1–4 ms. That does not exclude separate long transactions, event-loop blocking, indexing contention or platform-specific filesystem delays.

Sources: [Orca database initialization](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/runtime/orchestration/db/orchestration-db.ts#L38), [SQLite adapter](https://github.com/stablyai/orca/blob/c0cc0168d23a4658035ea61cb7871c0069ba4180/src/main/sqlite/sync-database.ts).

## Recommended implementation sequence

These are proposals, not changes made by this review.

1. Instrument the complete delivery path with a correlation ID and durations: persisted, eligible, terminal submitted, exact transcript accepted, model working, result reported, integrated, functionally accepted. Separate busy-agent waiting from transport latency. Correlate WebSocket close/attach reasons without recording credentials or full private prompts.
2. Add durable assignment attempts and explicit ready/blocked/waiting/result states, preserving current tasks and conversations. Permit one implementation attempt per agent terminal, queue later assignments explicitly and start the next eligible assignment after settlement. Keep real questions/replies independent from this task queue.
3. Add idempotent stop-without-result events and event-driven leader wake, with exact task/session identity, restart recovery and no message redelivery to a live terminal. A blocked card must not block independent ready cards. A completely blocked or completed board stays quiet.
4. Adjust the leader turn contract to allow waiting after independent work is dispatched and no coordination action remains. Keep the leader implementation ban. Introduce dependency declarations through shared validation and the same UI/CLI/MCP command path, not separate stores.
5. Make skill discovery progressive while retaining every capability. Measure context and result quality before claiming token savings.

Required regression cases: simultaneous assignments; two independent tasks and one blocked task; completion during leader turn; stopped worker without report; real question wait; app restart between result persistence and notification; handoff to a new leader; native and WSL transcripts; all-blocked/done boards; dropped viewer socket without killing or duplicating the PTY; reconnection with unread messages. Keep expensive validation bounded on this owner's machine.

## Windows incident supplement from the owner

This section records a separate Windows machine, not observations from this Mac. The owner reports 3–5 minutes of spinner/queue time with an apparently idle leader, repeated `Reconnecting (1/6)` in the Canvas terminal and perceived 3–10 minute recovery periods. A previous report described 27 minutes in the queue. Exact spelling of the separate pasted/posted-content label is unconfirmed.

The exact `Reconnecting ({attempt}/6)...` string is Orkestrai's `term.reconnecting` in `TerminalNode.svelte`. It indicates the UI-to-Core terminal WebSocket. The heartbeat closes after 30 seconds without pong; reconnect backoff is 2, 4, ..., 12 seconds; attached/created resets the counter. Thus repeated successful attaches followed by disconnects can show 1/6 indefinitely. Those timer values do not explain multi-minute incidents by themselves.

Server socket close only detaches viewers, not the PTY. `sendPtyFrame` also deliberately terminates a slow viewer when buffered frames exceed 4 MiB. Investigate heartbeat scheduling, Core/renderer event-loop stalls, output backpressure, exact attach duration and transcript acceptance separately. Do not remove the memory bound or blindly resend uncertain prompts. Socket disconnection alone proves neither PTY death nor message loss. Automatic delivery also has separate bounded queue/acceptance waits; their existence does not identify which phase caused this incident.

The available `orkestrai (6).log` ends with Windows 0.50.0, so it cannot establish the current reported 0.50.1 incident. These new details were added to durable workspace memory with the owner's words and the source-code references. Full Windows investigation remains deferred while the Mac Super App is the primary focus.

## Live validation limits

The read-only Mac monitor from 14:22 to 16:27 UTC recorded seven newly reported done cards and 23 first-parent main commits. At the latter sample the board still had 37 doing and 89 todo cards. These counts are not evidence that all requested functionality was delivered or that spending became acceptable. Delivered-envelope median was about 24 seconds and p95 about 209 seconds, including busy-agent waiting; one envelope remained queued. They do not establish idle-recipient transport latency.

The SC demo's synthetic API journey completed, including pickup/destination and receipt checks. Subsequent native Portal inspection found a real narrow-viewport route/quote visibility defect. Its patch reached main; a separate incremental deployment operator was still being prepared/applied. Do not count a patch or an operator commit as visual acceptance on the served demo.

No Orca runtime benchmark was performed, no new Orkestrai code was changed by this comparison, no release was made, and the overall delivery problem is not declared resolved. The sparse source checkout is small; private dependency/build intermediates used for the earlier local fixes were removed. Disk remained around 16–17 GiB free during this review, with active project growth still monitored.

## Superseding Windows evidence: log 7 (2026-11-02)

The owner supplied `Downloads/orkestrai (7).log` and explicitly restored Windows to the urgent scope. This supersedes the earlier deferred status and the limitation of log 6. The log records Orkestrai 0.50.1 on win32 x64; dispatch diagnostics show event-loop delays up to 408693 ms and drains around 150 seconds. A ConPTY AttachConsole failure and Portal ECONNRESET entries are also present. These establish severe Core stalls, not their complete cause or a proven Core crash. No remote access to that Windows machine was available.

Local 0.51.0 source now uses asynchronous Claude/Codex discovery and rotation reads, asynchronous Windows taskkill/WSL conversion, continuous bounded viewer reconnects and bounded restoration of unfinished authorized agents. Durable task execution and dependency checks also apply to resumed cards. Leader implementation remains forbidden. A packaged native-PTY reconnect probe is included in all platform release jobs. None of this is a claim of Windows hardware validation before that job and the affected machine have been tested.
