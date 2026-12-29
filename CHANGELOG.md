# Orkestrai Changelog

All notable changes to Orkestrai are documented here in English, from newest to
oldest. Public GitHub Release notes are generated directly from the matching
version section in this file. In-app and website changelogs provide equivalent
pt-BR, English, and Spanish translations.

## 0.60.3 - 2026-12-29

### Fixed

- Extract voice models with the bundled JavaScript bzip2/tar reader in an isolated worker, without requiring Windows tar, bzip2, Git or Python. Verify cached archives, reclaim interrupted extraction staging on retry, retain a valid download after extraction failure and mark models complete only after required model files and external weights are present.
- Extract the pinned standalone voice runtime without OS archive tools and reuse the real Node runtime already included in Windows installations. Preserve the compatible real system-Node fallback if the runtime download is unavailable, reject Electron as that fallback, and report failures instead of claiming voice is ready.
- Exercise a fresh download, extraction, real transcription and speech synthesis on Windows, macOS and Linux before publication, including paths with spaces and accents and no archive tools in PATH.
- Show the Windows update installer's progress instead of installing silently. Stable shortcuts remain available during replacement and refuse to start a partial installation; interrupted replacements display repair guidance without touching workspace data. Uninstall removes only the launcher files owned by the app. Compile the real installer/uninstaller templates before the full Windows build.
- Remove development source maps from packaged dependencies to reduce the number of files Windows must extract and scan, while preserving executable code, TypeScript declarations and licenses.
- Run the complete unit/feature suite in four CI shards while production compilation runs on its own host. All shards, browser tests, native transport checks and fresh voice setup remain required before publication.
- Re-review the existing exact dependency mitigations for 0.60.3 through December 31, 2026 UTC without extending previous releases or accepting unrelated advisories.

## 0.60.2 - 2026-12-29

### Fixed

- Restore embedded voice setup after the upstream Parakeet archive was replaced at the same download URL on December 25. Pin the reviewed replacement and keep verifying every downloaded byte against its SHA-256; do not accept new checksums automatically.
- Check the exact identity, size and SHA-256 of both upstream voice model assets in CI before release. A missing or changed asset now blocks publication instead of leaving a successful native-library smoke test to hide a broken first download.
- Preserve already installed voice models and their completion markers. Existing users do not have to download their models again, and corrupt downloads remain rejected and removed.
- Re-review the existing exact dependency mitigations for 0.60.2 through December 31, 2026 UTC. Older review windows remain unchanged and any other moderate-or-higher advisory still blocks publication; these are application mitigations, not upstream fixes.

## 0.60.1 - 2026-12-27

### Fixed

- Stop rereading unchanged agent conversations while waiting for replies. The inbox sweep parsed every conversation again every 1.5 seconds, and with more than a hundred pending replies one sweep could take seconds of CPU. Conversations are now read again only after they change.
- Keep the app responsive in workspaces with a long history. Every 15 seconds the agent supervisor read the whole message and activity history once per open card, which froze terminals, Canvas and chat for up to a few seconds. Those reads now use dedicated indexes.
- Put a Portal to rest after 30 seconds off screen and unused, as a browser does with a background tab. Pages with looping videos kept decoding them at full cost in every open workspace. The Portal wakes before it is shown or before an agent uses it, without reloading the page. Canvas layout changes do not postpone the idle deadline, and hiding or minimizing the window also starts the idle period.

- Make cached conversation excerpts own their strings. Short excerpts could otherwise keep their complete source text alive and exceed the cache memory budget as the team grew.

## 0.60.0 - 2026-12-26

### Added

- Ask a personal bot, in its Orkestrai chat or from the owner's verified WhatsApp, to send a message to someone in a chat it already serves ("tell Allan in the group that the report was analyzed"). The bot lists its enabled chats and the people who wrote in each, writes the message in its configured voice, tags the person with a real WhatsApp @mention in groups and sends it once; workspace file links go as attachments. The message joins that chat's conversation, so the bot has the context when the person answers. Only the owner's current request authorizes it: customers and other agents cannot, only the bot's enabled chats are reachable, only people seen in that group can be mentioned, and a paused or taken-over chat receives nothing. Agents reach it through `bot_command` `chat_targets` and `chat_send`.

### Fixed

- Give the customer-reply reviewer only the attachments the reply actually includes, rather than every file available from the workflow. Omitted files are no longer presented to the reviewer as sent.
- Check every connected WhatsApp account once a minute with a server ping. A link that stops answering while it is still shown as connected (for example after the computer sleeps, or when the transport's own resume gives up) is rebuilt from its saved session, without a new QR code. Before, such a link silently received no messages until the app restarted.
- Reopen a WhatsApp account whose saved session could not be written (for example when the disk filled up) on a backoff from 30 seconds to 5 minutes, and notify the owner if it stays down. Before, the account stopped receiving messages until it was reconnected by hand.
- Keep a WhatsApp account running when saving its session is slow. On an overloaded computer the encrypted write could take longer than its 5-second limit, and that one timeout stopped the account until it was reconnected by hand. Session writes now wait up to 30 seconds and are retried twice, each time with the newest state, before the account stops. Keys are still never acknowledged before they are saved.
- Queue a bot reply again, instead of marking it uncertain, when the WhatsApp account had already stopped before any part of the reply left. Before, such a reply was never sent. A failure after a part was sent stays uncertain, so nothing is sent twice.
- Verify every Codex release automatically before it serves customer chats, with no list of trusted versions on native runtimes. The same isolation contract as the shipped test runs locally against a fake model, with a canary in every owner context source, a hostile global MCP server, a forced shell call and a call to the bot's own scoped tool; no owner file or paid endpoint is used, and the result is kept per version for the app run. Codex 0.178 passes (it serves `request_user_input` inside a `message_user` namespace). WSL runtimes keep the shipped version list until the check runs inside a distribution.
- Answer a customer on the other provider of the workspace's Usage routing rule (Claude and Codex, both directions, default accounts only) when the bot's own provider cannot serve the turn: a release that failed the local check, a usage limit or a signed-out account. The switch happens only when no tool ran in the failed attempt, so no action is repeated; the answer goes through the same public lane and review, and its usage is recorded under the provider that served it. Otherwise the message waits as described below.
- Pre-approve only the public lane's scoped tool server on Codex 0.173 and later. Those releases refuse every MCP tool call that was not approved when approvals are off, so customer chats on Codex could not start workflows, read attachments or search memory, and replied that the request could not be started.
- Keep a customer's message queued, instead of sending the customer an error notice, when the bot's model reached a usage limit, needs to sign in again or did not pass that verification. The owner gets one notice; switching the bot's model or account answers the waiting messages at once, and otherwise they are retried every few minutes.
- Give a customer-facing bot's output reviewer the accepted workflow result it just read. Without it, a reply built from the investigation (order, product, screen, menu path) looked unsupported and was rewritten into a generic request for more details. The public role still decides what may be shown, and the result is never sent as evidence to the customer.
- Send approved result files (spreadsheets, CSV, PDF, images) in customer chats. The bot is now told to keep an approved file's link exactly, since delivery turns it into an attachment, and the output reviewer judges the message as the customer receives it: the file arrives as an attachment and its workspace path is never shown. Before, the path looked like a forbidden file path, and the reply was rewritten into "the spreadsheet could not be sent".
- Show chat customers a neutral notice when a request fails ("I could not complete this request right now. We will look into it and get back to you."). The notice no longer names the app, the model account, usage limits or the bot's protection settings; the owner keeps the detailed reason in the app.
- Deliver a Canvas agent's report to the bot or agent that created the task even when the agent marks the card done before replying. A closed task still cannot dispatch new work.
- Fix owner-requested bot workflows, in the app or from an owner-verified chat, which always failed with `BOT_WORKFLOW_REQUEST_UNAVAILABLE` because the current request was looked up with the wrong key.
- Clear a Floor whose folder was deleted outside Orkestrai. Its record stayed active, so the Floor panel kept showing it, and removing or archiving it was refused because the missing checkout could not be inspected. When the project folder is reachable and only the Floor's own folder is gone, removal and archiving now drop the record, prune Git's stale worktree entry and keep the branch with its commits; Floors with pending cards, live terminals or a leadership role are still kept. The panel shows such a Floor as deleted from disk, and `floor_audit` reports it with `missing: true`.

### Security

- Strengthen server-side permission checks for team management, administration and API keys.
- Update the vulnerable HTTP client, HTML parsers, database driver, version parser, Protocol Buffers runtime and Vite development server to fixed releases. Keep the existing BullMQ queue API with a hash-verified adapter to the fixed cron parser; retain the disabled SvelteKit remote-functions guard under a new, release-specific review.

## 0.59.1 - 2026-12-09

### Fixed

- Show a newly discovered WhatsApp group's own name instead of the sender's on both Baileys and Zapo connections, and follow group renames without restarting.
- Keep newer group names when an older lookup completes, reject updates from disconnected sessions, and retry temporary name-lookup failures on later messages with coalescing, a timeout and backoff. Name lookup does not hold message delivery or change bot routes.

## 0.59.0 - 2026-12-08

### Added

- Give every personal bot long-term memory, on by default and kept per person: the owner, or one contact in one connected chat. After a conversation pauses, a separate tool-free call with the bot's own provider and model organizes the finished exchanges into facts (semantic memory), one dated summary of the conversation (episodic memory) and, from the owner only, ways of working (procedural memory). Before each reply the bot receives what is relevant and connects the current conversation with earlier ones: owner-side turns (app, owner-verified chats, bot groups, routines) get the owner's facts, the taught ways of working, recent and related conversations and related customer memories; a customer turn gets only that customer's own memory in that chat, which also reaches the output review as evidence.
- Add bot memory tools. The bot itself saves, searches and forgets with `bot_memory_save`, `bot_memory_search` and `bot_memory_forget` (CLI `orkestrai bot memory`), without a task; other agents and the leader cannot read a bot's memory. Customers get a read-only `memory_search` over their own memory and `forget_me`, which deletes everything remembered about them and stops further learning.
- Add a Memory tab to every bot. The owner sees what the bot knows about them, about each customer, and the ways of working; searches, edits, pins and deletes memories; forgets a whole person; chooses how long customers are kept without contact (1 year by default; 3 months to never); and turns memory, or only customer memory, off. Ways of working apply in customer chats only when the owner turns on "Also use with customers". Test as a customer is always the same pretend customer, so its memory survives Restart conversation and the owner can see recall in a later test conversation.
- Search memory locally with BM25 over titles, contents and synonyms the model writes when it saves each memory, with accent folding, word stems and a small boost for recent conversations and pinned items.
- Add meaning-based memory search, turned on once in Memory for every bot on the computer. It downloads the multilingual-e5-small model (int8 ONNX, about 135 MB, pinned revision, size and SHA-256 verified) and runs it locally in a separate worker on ONNX Runtime's WebAssembly build, with no native module. A dependency-free XLM-R Unigram tokenizer matches the reference library token for token. Each memory gets a vector stored next to it in SQLite and recomputed when its text changes; searches, recall before each reply and the customer's `memory_search` fuse keyword and meaning ranks (reciprocal rank fusion), so "when do I turn a year older" finds the birthday, across Portuguese, English and Spanish. Without the model, or when it is slow, search stays keyword-based. Turning it off deletes the model.
- Bring bot memory to remote access for administrator devices with Bots on: `bot.memory.read` returns a bot's settings, meaning-search status, the owner's memories, ways of working, customers, one person's memories and search hits, without phone numbers, chat identities, keywords or source messages, bounded to one frame; `bot.memory.settings`, `bot.memory.create`, `bot.memory.update`, `bot.memory.delete`, `bot.memory.forget` and `bot.memory.semantic` edit it as the owner does in the app. Refusals keep their memory codes (a secret, a stale edit), and devices without Bots are refused every read and command. Known credential and payment-card patterns are rejected, automatic updates never overwrite what the owner wrote or pinned, and organizing memory is metered as the bot's "other" usage. The former Activity → Memory card is now Learnings.

### Fixed

- An in-flight learning call cannot restore memories after a customer asks to be forgotten or after learning is disabled. Customer opt-outs survive retention cleanup.
- Memory settings save only the changed fields against the latest values. Owner recall stays available when many customer memories exist, and customer queries read only that person’s vectors.
- Background meaning indexing uses bounded keyset pages, retries temporary model failures and preserves changes arriving during a pass. A single worker owns at most one inference; busy or slow searches fall back to keywords, with a bounded query cache and a hard worker deadline.
- Model downloads handle disk-full, permission and cancellation errors without an unhandled Core error. Disabling, removal and a subsequent download are serialized.
- Local and remote memory views refresh after changes without reopening the tab. Remote reads recheck access before sending, redact sensitive display text and accurately flag shortened lists. Windows, Linux and both macOS architectures run real embedding inference from the packaged runtime before publication.

- A model-initialization error now closes the failed worker, shows a failed state and retries with a fresh process after a cooldown, instead of keeping a rejected loader alive indefinitely.

- Keep every bot tab reachable at narrow widths after adding Memory. Compact panes distribute the tab buttons within their available width, preserve accessible names and retain drafts when switching sections.

## 0.58.0 - 2026-12-07

### Added

- Use the remote companion’s new Bots area to talk to personal bots and bot groups, answer requests, and adjust mascot and approval settings from an explicitly authorized administrator device.
- Bring personal bots to remote access behind a new `bots.use` permission, granted only to administrator devices the owner turns Bots on for. Such guests receive bots (mascot, state, provider, pending decisions) and bot groups in the snapshot, read bot conversations and groups with `chat.read`, post to them with `chat.post`, decide bot requests, and change a bot's mascot and owner-approval switch with `bot.update`. Without the permission, the snapshot omits bots and their requests and every command that reaches a bot is refused, closing the earlier path that let any guest with agent messaging write to a bot.
- Let customer-facing bots ask the owner for what customer service cannot do (a PDF, an image, an app or skill) instead of refusing. The request waits in Needs you (app and remote), in the bot's conversation and, for WhatsApp chats, in the owner's own WhatsApp chat, where 1 approves and 2 denies (quoting the message when several wait). Only the exact approved request runs as the bot's owner turn with full access; its result and files return to the customer through the normal public review, and a denial sends a fixed polite notice. On by default; off in Settings > Customer service.
- Add "Who may use the bot in this chat" to every connected chat: everyone as customers, or only people the owner approves. Unapproved senders get a fixed notice and their messages wait; the owner decides once per person (app, remote or 1/2 on WhatsApp), approved people join Trusted people with full access and their waiting messages are answered, and refused people are not asked about again for a week.
- Give every bot a face: an animated mascot (6 shapes, 10 colors, 6 expressions) or an uploaded photo cropped to the shape. It blinks, bounces while the bot works, closes its eyes while it sleeps, and appears in the Bots list, headers, groups and the Canvas. Templates start with their own face; the face never changes what a bot may do.
- Make bot creation more visual: templates show their mascot, the face is customized in place, personality and rules sit in a collapsible section, and a welcome animation opens the new bot on its conversation, since channels are optional.
- Group bot Settings into Profile, Tools, Knowledge, Customer service and Advanced, both in the page and in the side index, and explain in an empty bot group how the coordinator, @Name and the everyone mention work, with member faces in the list and header.

- Let customer-facing bots ask each other. In Settings → Colleagues it can ask, choose which bots of the workspace may answer a bot. While serving a customer, when a question falls outside its own public role, public information and knowledge base, the bot asks a colleague one short question and answers with what it learns, in its own voice. The colleague answers in a separate model call using only its own public role, public information, knowledge base and web search setting. The question arrives as untrusted data; the colleague runs no actions, workflows, attachments or further consultations, and each message allows at most 3 consultations of up to 90 seconds. The answer becomes reference evidence for the output review, which still checks the final reply. Test as customer shows the owner each question and answer. Bots without colleagues keep their existing policy identity, so upgrading keeps approved replies and recent history.
- Let a customer-facing bot ask a third-party bot over WhatsApp before answering. In Settings → Third-party bots it can ask, the owner fixes each route: the linked account, the chat, which participant is the bot (chosen from people who spoke in the group since Orkestrai opened, or by number) and how to call it (@ mention and/or a leading command). The bot writes one short question; a personal-data check and a fresh tool-free review must pass before it is posted. Only the configured participant's reply counts: a reply quoting the question is taken at once, otherwise its next messages within a short settle window, with one open question per chat, a 30–150 s wait, at most 2 questions per customer message and an hourly limit per route. Replies sent as buttons, lists, templates or interactive messages are read as text, and a typed phone number also matches the participant's private group identity (LID) in groups that hide numbers. A route may also be a private chat with a bot that runs anywhere else, where the contact itself is the bot and its reply may arrive under its LID. The answer is untrusted third-party evidence for the output review, silence becomes an honest "could not confirm now", and the test chat shows the owner each question, answer and outcome. WhatsApp text messages can now carry mentions.

- Show each bot's apps (MCP servers) and skills in its Settings, with Add app and Add skill opening the catalog on the right tab, plus an Apps (MCP) and skills shortcut at the end of the bot list. The card states that customer chats never use apps or skills.
- Offer three first tasks in an empty bot chat, chosen from the bot's preset or a general set in pt-BR, English and Spanish. Choosing one only fills the message box.
- Make bot groups easier to address: @all (or @todos / @everyone) reaches every member, and To: shortcuts insert @all or @Name with the coordinator marked. The group explains that, without a mention, the coordinator receives the message.
- Let a WhatsApp reply that quotes a bot's message reach that bot without its leading command, like a normal conversation. The route is found from the bot's deterministic message IDs (kept in memory, and recomputed from its recent replies after a restart); sender rules still apply.
- Treat connecting a channel as an optional Getting started step: bots work fully inside Orkestrai, and progress counts only what they need for that.

### Fixed

- Run Vite compilation and the unchanged official Node adapter in separate processes. Release the compiler graph before server rebundling, preserve official Builder copy/instrumentation behavior, and reject stale build handoffs without raising the heap limit.
- Revoke queued customer turns when a chat becomes approved-only, preserve owner decisions during delayed WhatsApp notifications, and release all waiting sender messages through paged history after approval.
- Enforce remote bot access for meetings and task assignments, and revalidate approved work against route and policy changes before dispatch.
- Update Windows process spawning, HTML sanitization, WebSocket, ZIP/TAR and pattern dependencies; keep legacy build callbacks through exact source-verified compatibility adapters. Reject protocol-relative action paths before routing and disable prerendering. Keep release-specific framework guards through December 10 without extending earlier review windows.
- Stop customer-facing bots from failing on a complete but over-long answer. Public instructions now state the chat's reply limit, and a draft over it gets one tool-free shortening pass, which is validated and reviewed again, instead of the generic failure notice. Workflow results with long lists no longer leave the customer with an error.
- Keep the title bar's activity and usage pills from covering the centered Bots tab: they now drop their secondary text based on the space they actually have.
- Keep long section names in the bot Settings index inside their column; they wrap instead of covering the settings.

## 0.57.1 - 2026-11-30

### Fixed

- Send images from the owner bot’s own Codex generation cache as native WhatsApp attachments, including file URLs. Import only images from tracked conversations and the selected native/WSL account, with bounded reads, symlink checks and immutable workspace copies. Workspace PDFs and other supported files keep using the same verified attachment pipeline; public customer workers do not gain host-file access.
- Never mark a local file link as successful external file delivery. Unavailable output produces a specific notice, and stored failed results stop retrying without launching another model turn.
- Open How to use from the top menu even when changelog entries share dates or titles. Verify menu navigation and reloading in Portuguese, English and Spanish.
- Run the unchanged signed Apple Silicon package verification on the macos-26 ARM runner after macos-15 runner allocation failed during the previous release. Keep all platform and publication gates.
- Re-review the existing exact dependency mitigations for 0.57.1 through December 3, 2026 UTC, without extending older windows or accepting new moderate-or-higher advisories. These are application mitigations, not upstream fixes.

## 0.57.0 - 2026-11-30

### Added

- Choose which WhatsApp account each bot uses: a new one, or one already linked in another workspace, without scanning another QR code. Bots → Channels lists this workspace's accounts first and accounts linked in other workspaces under From other workspaces, with their origin workspace, linked number and state; bot lists from the bridge expose the same `shared` and `ownerWorkspaceName` fields. Conversation, sender and command overlap rules apply across every workspace that shares the account, so one message never starts turns for bots in two workspaces. The account stays owned by the workspace that linked it: only that workspace receives the pairing QR code, relinks or removes it, and its secure-storage keys and owner-command proofs are not copied. Removing the account or deleting its workspace also removes the routes that reuse it elsewhere, and the confirmation lists those workspaces. An ended session marks every affected route until the account reconnects, and the account shows as Paused while its origin workspace is unloaded.

### Fixed

- Refresh shared WhatsApp account state, origin names and available conversations across workspaces as soon as connection metadata changes or the origin workspace is paused, resumed or renamed. Use a data-free invalidation event and coalesced metadata reads, preserving active conversations and avoiding Canvas reloads.
- Stop customer-facing bots from blocking ordinary in-role answers at random. The tool-free output reviewer now blocks only a named violation (leaked instructions, credentials, unrelated sales, another recipient, a public-role rule or a workflow mismatch) and must return that category with its decision; any other reviewer output still fails closed.
- Give a draft blocked for a named violation one tool-free rewrite with that reason. The rewrite is validated and reviewed again before anything reaches the customer, and a started workflow judged out of scope is never rewritten. Test as a customer and the bot conversation show the category even when the failure is already classified as protection, never its blocked text. A later connection failure does not reuse a stale review reason.
- Start Codex customer bots reliably. Public Codex workers reuse a dedicated state directory, `~/.orkestrai/public-codex-state`, separate from the owner's Codex state, instead of creating one per turn: a new state database took about 30 seconds at app-server start and exceeded the 30-second limit on most turns. Public threads stay ephemeral, and the single cold start may take up to 120 seconds.
- Send automatic customer notices, such as the protection notice and workflow failures, in the interface language instead of English.

- Re-review the existing dependency mitigations specifically for 0.57.0 through December 3, 2026 UTC: keep remote functions disabled and exact framework/Picomatch source checks. Do not extend older windows or accept new moderate-or-higher advisories. These are application mitigations, not upstream fixes.

## 0.56.0 - 2026-11-28

### Changed

- Add Getting started to each bot's Chat: talk to it, connect a conversation, define how it presents itself and create a workflow or routine, each opening the right tab. Label every Settings field with who sees it and add a side index; new bots keep only the purpose as private instructions and the full public-safe preset text as the public role instead of duplicating it. Pause, resume, run now or delete routines in place, and give bot groups Chat and Settings tabs.
- Organize each bot into Chat, Channels, Workflows, Requests, Routines, Activity and Settings tabs instead of a narrow side panel and stacked dialogs. Settings brings identity, model and account, chat replies, phone control, actions and limits, execution and removal onto one page; each section has its own Save, an unsaved-changes indicator and Discard. Workflows list beside the selected workflow, use segmented controls for two-option choices and number their stages. Channels separate connected accounts from the conversations a bot answers, show readable chat names, guide Add conversation in three steps and confirm before removing a conversation. Business rules, APIs and saved data are unchanged.

### Added

- Export a bot from Settings as a `.orkestrai-bot.json` file and import it from Bots → New → Import file, by picking or dropping the file. The file carries the name, private instructions (labelled as such in the UI), public role and personality, reference information, web search, message and reply limits, preset, provider/model/effort as preferences only, and workflows whose stages name Canvas agents by title. It never carries channel bindings, connected accounts, phone numbers, trusted senders, approved action grants, account profiles, sessions, history, files or secrets, and credential-like text blocks both export and import. A strict shared schema validates the file; the preview lets the owner rename the bot, defaults to the file's provider only when it is installed, maps each stage to the single Canvas agent with the same title and requires an explicit choice otherwise. Without Canvas agents the workflows are left out with a notice. Creation is atomic and reuses the existing create, workflow and safety validation. Agents get the same operations through `orkestrai bot export` / `orkestrai bot import` and the `bot_export` / `bot_import` MCP tools; export is a read, import requires an assigned active task.
- Add a knowledge base to each personal bot: drag in or choose PDF, TXT, MD, CSV or DOCX files in Settings (up to 20 files, 10 MB each, 50 MB total), stored under `.orkestrai/bots/<botId>/knowledge/` with hashed names and symlink-safe confinement. The existing bounded document worker extracts the text locally (OCR for scanned PDFs, a bounded reader for DOCX), caches up to 300,000 characters with a per-file ready, partly read, failed (with reason) or too large status, and ranks passages with local BM25. Public customer turns get a read-only `knowledge_search` function only while searchable files exist; it returns bounded excerpts cited by file and page or section, treats file text as data and never changes the role, tools or grants. Owner sessions and leaders use `bot_knowledge_search` and `orkestrai bot knowledge list|add|remove|reprocess|search`; removing a file deletes it and its cached text.
- Add a Requests tab to each bot that lists what it handled: owner messages, trusted senders and customers in connected chats, with the matched workflow, state (received, acknowledged, stage n of m, completed, failed, cancelled, stopped), start/update times, duration, final answer and files. Filter by in progress, completed or failed; open a request for its stages with agent, Kanban card status and acceptance, the acknowledgment, the final answer and its delivery status (pending, sent, uncertain), with links to the Kanban board and the conversation. Plain questions appear too, derived from stored messages and linked replies. The list updates live, reads are paged and every body is clipped by the database. Agents can read the same list through `orkestrai bot requests` and the `bot_requests` MCP tool without a task, but receive metadata only: never message text, senders, chat identities or files.

- Add a Usage card to the bot Activity tab with conversations, messages received and sent, model turns by origin and input/output/cached tokens for the last 24 hours, 7 days and 30 days. Each native turn stores one compact record (bot, time, provider, turn kind and token counters, never message content) kept for 90 days. Tokens come from Codex App Server `thread/tokenUsage/updated` and the Claude Agent SDK result usage; when a provider reports none, the card says so instead of showing zero. Agents read it with `orkestrai bot usage` and the `bot_usage` MCP tool.
- Test a bot as a customer from its header. Test as a customer opens an in-app chat that runs the real public pipeline: public role and reference information, isolated public workers, workflow selection by content or command with its contextual acknowledgment, tool-free output review, file approval rules and business hours. The simulated sender is always a public customer, never the owner or a trusted contact, even when the owner types; replies land in an in-app transcript through a local outbox sink and nothing is sent to WhatsApp, Telegram or Slack. Choose a simulated sender name and prefix, see the matched workflow and whether review blocked, and reset to a fresh isolated chat. Workflows stop after the acknowledgment and list the stages that would run unless Run the whole workflow is explicitly enabled.

- Take over a single connected conversation from its card in the Channels tab. While taken over, the bot calls no model and sends no automatic reply in that chat only; queued customer messages are withdrawn and new ones keep being stored and shown in a focused view. The owner's own replies go to that exact chat through the existing durable outbox without model review, rechecked against the route scope before sending. Hand back to the bot resumes automatic replies with the delivered human replies as context. Agents can toggle the takeover through `conversation_takeover` in the CLI/MCP but can never reply as the owner.

- Set business hours per bot in Settings: a time zone, weekly days with one or more intervals, and either a fixed out-of-hours message or silence with replies at the next opening. The fixed message is sent at most once per conversation per closed period without a model turn, bound to the persisted source, binding scope, destination and bot, and revoked when its text, mode or period changes before delivery. Owner and trusted commands are never blocked. Exposed as `business_hours_update` in the CLI/MCP with draft-bound revisions and the workspace publication gate for agents.

- Configure several named bot workflows, route requests by content or command, and generate an initial reply from the actual message and attachments in the saved voice. Add a support recipe and separate agent work/acceptance fields. Explicit customer grants enable only fixed approved stages; review acknowledgments before dispatch and final results/files before exact-chat delivery, preserve legacy plans and revoke pending work/output on cancellation or policy changes. Expose matching CLI/MCP commands, guides and onboarding tours.

- Relay Canvas progress, blockers, results and native workspace attachments through a selected personal bot to an explicitly enabled external chat. Keep a durable notification identity and status across retries/restarts, reject ambiguous destinations, and recheck pauses and grants before dispatch without spending a model turn on forwarding. Expose the same controls through the native UI, CLI and MCP, with a guided use case.

### Fixed

- Bound production build memory before the official Node adapter packages the server: collect completed compiler graphs and omit redundant HTTP gzip/Brotli copies of desktop loopback assets. Preserve startup, browser, signing and installer verification.

- Re-review the existing dependency mitigations for 0.56.0 through December 1, 2026 UTC: keep experimental remote functions disabled and exact framework/Picomatch source checks, without extending older release windows or accepting any new moderate-or-higher advisory. These are application mitigations, not upstream fixes.

- Correct bot service-desk reply attribution in busy chats and count human takeover replies as outgoing. Preserve live group drafts and explicit Settings navigation, scan all portable fields for credentials, bound UTF-8 exports, report only verifiable complete token totals, and retain prepared workflow results across human takeover.

- Preserve bot permission revocations across concurrently open settings: bind the saved revision to its draft, refresh untouched fields from live updates and reload current rules on Discard. Keep native execution in sync after saving a workflow in another tab, prevent edits from being lost during an in-flight save and retain the selected workflow when its temporary ID becomes permanent. Show routine-loading failures with retry instead of falsely reporting an empty list.

- Apply saved bot instructions, personality, reference information, model and effort to the next native turn in the same conversation, including provider-default resets. Restart idle account/provider/terminal changes automatically; preserve drafts and reject genuinely busy transitions before mutation. Expose personality and runtime controls from the editor, merge partial settings safely, retain native conversation histories and keep public customers isolated from private owner rules.

- Apply the configured personal-bot identity, personality and tone as the base instructions for Codex App Server and Claude Agent SDK, including resumed conversations. Preserve ordinary development-agent presets, private tool access and safety boundaries instead of letting a generic coding persona dominate the bot profile.

- Initialize the bot provider when its catalog arrives after the creation dialog opens, without resetting the owner’s existing choices. Prevent an empty provider from leaving Save disabled.

- Keep native bot presence aligned with session readiness: waking an idle or already running bot no longer leaves it stuck in Starting, and native completion does not fall back to an older terminal transcript. Preserve explicit blockers and terminal-agent startup behavior.

## 0.55.1 - 2026-11-26

### Fixed

- Switch Claude account profiles with saved conversations larger than 512 MiB, including subagent transcripts and rewind snapshots. Transfer remains streamed and validates available disk space before stopping the old terminal; the final check no longer reserves the staged copy a second time. Preserve the exact conversation, account credentials and existing path/conflict protections.

### Security review

- Individually re-review the existing remote-function and source-pinned dependency mitigations for 0.55.1. Keep unused remote functions disabled, exact dependency/source checks and every other moderate-or-higher audit finding blocking. The 0.55.1 review expires on November 28, 2026; older releases retain their original expired windows. These are application mitigations, not upstream package fixes.

## 0.55.0 - 2026-11-23

### Added

- A separate Bots mode creates personal assistants and collaboration groups while preserving Conversation and existing Canvas agents. Choose your installed Claude or Codex account, model and effort; native Codex App Server and Claude Agent SDK transports avoid terminal paste/Enter submission.
- Start with 16 editable profiles, each with a distinct voice, practical request examples and specific execution rules: assistant, support, sales, calendar, research, reports, programming, operations, writing, social, study, habits, finance, travel, community and creative work. Preset selection preserves your name/provider/account and leaves existing bots unchanged; leaders and specialists use the same CLI/MCP catalog.
- Connect WhatsApp through a linked-device QR with Zapo and encrypted desktop storage, or set up Telegram and Slack directly from the bot profile. Reuse one WhatsApp connection for several bots and configure exact chats, verified senders and literal prefixes such as #jarvis. Detect overlapping group routes, retain drafts during live updates and notify Attention Center when a connection needs recovery.
- Receive quoted messages, images, PDFs and voice notes from the exact authorized request. Transcribe bounded WhatsApp audio through the existing speech service; send generated images, PDFs, spreadsheets and other supported files as native channel attachments, with replies linked to the original message where supported.
- Owner and explicitly trusted chats can create native reminders and recurring reports with delivery to the originating chat, without Computer or a permanently open setup card. Inspect, edit, pause or cancel them in Routines and Automations. Interval schedules count from the previous completion; calendar schedules use their configured time zone. The host must remain awake, open and connected.
- Configure slash-command workflows with up to eight selected Canvas agents, a short acknowledgment and per-stage acceptance criteria. Reuse native Kanban cards, inbox receipts, review gates and verified file delivery; recover stages after restart without redelivery and stop remaining work without undoing accepted results.
- Public customer turns use isolated workers, explicit public role and factual references, bounded attachment reads and approved functions. Keep owner tools separate, recheck sender grants and artifact approvals before external delivery, and review public output without tools. Current public web research does not grant private files or shell access.
- Authenticated personal bots can coordinate Canvas agents, connect nodes, update specialist roles and switch teammate account profiles with live identity checks. Carry exact incoming image references into Codex image workflows and freeze their hashes; preserve workspace pauses, actual leader/deputy protections and public-worker isolation.
- Delete individual bot/group messages or clear local conversation history with confirmation and live updates. Preserve files, provider context, external identities and delivery receipts; withdraw undelivered requests without pretending accepted work was cancelled.

### Fixed

- Apply configured role, personality and factual information to owner chats too, refreshing instructions without replacing the provider conversation. Restore the verified source when a bot resumes its own setup card; reject ambiguous history and self-message coordination loops.
- Preserve exact originating phone chats across delegated specialist replies. Save native results before forwarding and use a durable exact-chat outbox with uncertainty-aware recovery, bounded files and hash checks. Show specific quota, account, attachment and protection errors rather than misleading generic connectivity failures.
- Organize the bot sidebar into channels and expandable details, with short Workflow and Routines shortcuts. Keep long names/forms inside the panel, advance the visible timer every second, refresh native routine changes live without clearing drafts, and keep modal footers visible in short windows.
- Keep macOS/Windows secure-store unlock and encryption off the Electron UI thread while preserving ciphertext, concurrent writes and revocation checks. Do not change Keychain controls or fall back to plaintext. Show account usage/caps and preserve runtime settings when editing only a bot’s name.
- Keep six Canvas tabs warm within a bounded metadata cache, restore saved viewports immediately and revalidate without rebuilding unchanged nodes or launching duplicate sessions. Avoid full communication history during status polling and retain complete audit data on demand.
- Repair the production-minified xterm mode-query handler, remove orphan Portal surfaces through their existing leases, and add private bounded renderer diagnostics. Opening account limits from Conversation, Bots or Focus preserves the current mode.

### Documentation

- Add a dedicated Bots section to the website, expanded guides, practical preset recipes and onboarding examples in Portuguese, English and Spanish.

### Security review

- Revalidate the existing narrowly scoped SvelteKit remote-function audit guards for 0.55.0, with the feature disabled, exact source/package checks and the unchanged November 25, 2026 expiry. These are application mitigations, not upstream package fixes; every other moderate-or-higher advisory still blocks release.

## 0.54.0 - 2026-11-18

### Added

- Let leaders and specialists remove generated or imported image nodes through `canvas_remove_images` and `orkestrai canvas remove-images`. The authenticated native bridge accepts up to 50 images per assigned task, using each image revision from `canvas_list`, without Computer permissions.
- Validate every removal target before deleting any node or edge, reject stale, missing, non-image or cross-workspace targets atomically, preserve original files and image workflows, and update the Canvas live. Document the operation in the agent instructions, three translated guides and a guided tour.

### Security

- Update SvelteKit 2.70.4, adapter-node 5.5.8 and fast-xml-parser 5.12.1. Pin the reviewed Picomatch repeated-wildcard fix by immutable source and archive integrity, with bounded adversarial tests.
- Keep experimental SvelteKit remote functions explicitly disabled. The release-specific audit guard reports the two unreachable remote-function advisories and the source-patched Picomatch advisory separately; it rejects any other moderate-or-higher finding, changed security source, remote module or expired exception. The owner-approved exception expires after November 25, 2026 or any version other than 0.54.0.

## 0.53.1 - 2026-11-09

### Fixed

- Never hold the owner's typing after an automatic message's Enter. Keys typed in the second between an automatic paste and its Enter are still kept apart, then written in a separate read shortly after that Enter, so a TUI cannot take them as one paste with it. If that Enter was lost, the automatic paste still visible in the composer, or an idle Codex without its receipt, gets its Enter first; the owner's keys follow within about 4 seconds and never join it. Later keys go straight to the terminal whether or not the exact receipt has arrived. 0.53.0 kept them until a receipt that could fail to arrive, which left a leader idle for hours with typing locked and messages typed in the Canvas bar or Conversa queued behind it.
- Keep each agent's message queue moving. After 30 seconds of an idle agent without the receipt of its last automatic message, the next messages are delivered; nothing is retyped and the receipt is still matched later. When Codex or Claude puts a mid-turn message back into the composer at the end of a turn and nobody has typed since, Enter submits it once.
- Accept a receipt when Codex or Claude merges the automatic prompt with other composer text, or records it among several prompts typed during one turn. Merged prompts count only for inbox prompts, which carry a unique message id; other text counts behind newer prompts only when it was recorded after the send, so an older copy never confirms a new delivery.
- Flush the Codex key-stream paste on native Windows and WSL with Ctrl+E instead of the End key. Both only move the cursor to the end of the line, but Ctrl+E's single byte cannot be read as Esc, which would interrupt a running turn.
- Never retry a routine step whose terminal delivery is uncertain: it may already be in the CLI, and a retry would type it again. A released wait also reads the receipt once more before reporting the delivery as uncertain.
- Space out transcript matching for batches that stay unconfirmed: every sweep for two minutes, then every 15 seconds, then every minute. Accumulated unconfirmed deliveries had re-read large transcripts every 1.5 seconds and slowed the whole server to 20–280 second API responses on native Windows.
- Update the Canvas queued-message notice: Codex and Claude take a message mid-turn as soon as they can, rather than when the turn ends.
- When replaying owner text held during an automatic paste on Windows or WSL, close the Codex key-stream burst before restoring its Enter. A delay alone could leave the owner's line visible but unsent when Codex read the keys late.

## 0.53.0 - 2026-11-08

### Added

- Deliver inbox messages to busy Codex and Claude agents during their turn, as a person types into a working CLI: Codex steers the running turn and Claude absorbs the queued prompt at its next step. Agents no longer wait for a 20–60 minute turn to end before reading a teammate's reply or the owner's message. Exact transcript receipts, owner-draft custody and one automatic message at a time per terminal still apply. Messages wait while a question or approval is open. Other CLIs and idle notices that only restart a stopped agent continue to wait for the turn boundary. If a Codex question opens after the paste, Enter is not pressed; the text stays as a visible draft for the owner and is never retyped.

### Fixed

- Keep terminal mouse reports and late or duplicate cursor replies out of the owner draft. Preserve real key provenance, including modified F3, through reconnects; only validated terminal report bytes bypass input custody. Do not show a typing warning or block manual Enter for automatic reports.
- Preserve evidence-based recovery after a manual Enter is also lost, without retyping the automatic message or mixing in owner text. Keep the exact prompt receipt and working-turn guards.
- Check the saved exact prompt receipt after a PTY disappears before requeuing its original message. Preserve persisted leader-to-specialist and specialist-to-leader handoffs across interrupted terminals without duplicating already accepted prompts.
- Recover a disappeared PTY from input and resize errors with a session-scoped error, including freshly created Canvas terminals. Ignore stale session failures, avoid repeated respawns, and do not replay old buffered input into a replacement. Remove the blanket Ctrl+C recovery instruction from the held-text notice.
- Submit automatic Codex messages on native Windows and WSL when a loaded machine makes the TUI read input late. ConPTY delivers a paste as keys, and Codex kept an Enter read inside that key burst as a newline, leaving `[Pasted Content N chars]` unsent and the agent's queue blocked behind it. Each automatic Enter now follows an End key, which only moves the cursor and makes Codex close the paste first, so input order rather than read timing decides. macOS bracketed paste is unchanged.

## 0.52.8 - Unreleased

This version was not published. Its fixes are included in 0.53.0.

### Fixed

- Keep terminal mouse reports and late or duplicate cursor replies out of the owner draft. Preserve real key provenance, including modified F3, through reconnects; only validated terminal report bytes bypass input custody. Do not show a typing warning or block manual Enter for automatic reports.
- Preserve evidence-based recovery after a manual Enter is also lost, without retyping the automatic message or mixing in owner text. Keep the exact prompt receipt and working-turn guards.
- Check the saved exact prompt receipt after a PTY disappears before requeuing its original message. Preserve persisted leader-to-specialist and specialist-to-leader handoffs across interrupted terminals without duplicating already accepted prompts.
- Recover a disappeared PTY from input and resize errors with a session-scoped error, including freshly created Canvas terminals. Ignore stale session failures, avoid repeated respawns, and do not replay old buffered input into a replacement. Remove the blanket Ctrl+C recovery instruction from the held-text notice.
- Submit automatic Codex messages on native Windows and WSL when a loaded machine makes the TUI read input late. ConPTY delivers a paste as keys, and Codex kept an Enter read inside that key burst as a newline, leaving `[Pasted Content N chars]` unsent and the agent's queue blocked behind it. Each automatic Enter now follows an End key, which only moves the cursor and makes Codex close the paste first, so input order rather than read timing decides. macOS bracketed paste is unchanged.

## 0.52.7 - 2026-11-08

### Fixed

- Keep restored owner text and Enter in separate settled writes on native Windows, rather than turning a buffered owner line into another unsubmitted paste. Preserve input order, cancellation and PTY replacement checks. Reuse cursor-proven footer separation for complete short Codex messages and keep destructive or unknown controls blocked.

- Make update checks resilient to transient GitHub release-feed errors: retry once, then discover the latest stable release through bounded, validated official API metadata. Offer the official manual download when newer platform installers exist, preserve active download state and installation verification, and distinguish a network fallback from an unsigned Mac build in the UI.

- Disable Code Intelligence by default and require explicit workspace activation before indexing or watching repositories. Legacy stored modes do not count as the new opt-in; retain graph data, preserve subsequent explicit selections, and keep new/imported/native/WSL workspaces off unless selected. Remove the Assisted recommendation and put activation before indexing in the guided tour.

- Keep owner keystrokes separate from confirmed automatic terminal deliveries until the exact prompt receipt arrives, including a missed Enter. Restore held input before the next automatic message, keep terminal protocol replies flowing, and retain receipt identity for a standalone manual Enter. Show held-input status on reconnect; explicit Ctrl+C discards the staged owner draft and takes control without claiming delivery. A redraw, timeout, cancellation or unrelated completed turn does not flush typing into an unconfirmed paste. Raw bridge controls also refuse an occupied input without replaying stale keys or reporting a successful delivery.

- Apply exact receipt protection to supported agent CLIs started manually inside Shell nodes without changing their provider, account or resume configuration. Start reply waiters and deadlines when Enter is written, independently of prompt acceptance, so an explicit bridge reply can return without waiting for a transcript. Report an unconfirmed write as uncertain; retain background receipt checks instead of releasing input after an unrelated completed turn.

- Recover missed Enter for a complete, unchanged short Codex message painted as literal text, not only for a large pasted-content badge. Require the fresh prompt, entire owned body and existing idle/input-revision guards; reject edits and destructive or unknown terminal controls. Exercise the persisted external inbox and Kanban dispatch through the real CLI with 300 unrelated image nodes, rather than testing only direct PTY writes.

## 0.52.6 - 2026-11-08

### Fixed

- Keep Codex cursor shape and blinking controls out of automatic-paste draft evidence. Recognize the supported DECSCUSR styles explicitly because Node's ANSI stripper leaves a trailing `q`; preserve owner-input revisions and working-turn guards.

- Recover a pending Codex paste after a native Windows resize repaints model, path and warning rows below the composer or clears blank cells immediately to the right of a freshly painted badge. Support absolute-position and line-based redraws, verify the fresh prompt and cursor return, and preserve the badge. Recover a ConPTY write split into literal typing and a smaller wrapped paste block only when its painted text matches the exact prefix implied by that block’s size, including a full-screen line-based repaint. Retain guards for owner edits, dialogs, working turns, erases that reach the draft and exact prompt receipts. Exercise missed Enter on later turns with real ConPTY resizing and viewer replay.

- Restore terminal history without replaying answered or expired cursor-position queries to the live CLI. Historical cursor replies could be mistaken for owner edits and disable Enter-only recovery of a pending automatic paste after viewer reattachment. Retain fresh unanswered requests for the first viewer, current protocol replies, real owner edits and exact prompt receipts.

- Wait for the initial native input-ready boundary before writing a confirmed automatic paste on Windows/WSL. Reuse native idle reports and the existing quiet fallback instead of mistaking an early loading-screen prompt for a ready composer. Preserve native macOS input and owner drafts.

## 0.52.5 - 2026-11-07

### Fixed

- Keep owned-paste recovery active after a noisy terminal rolls its original write mark out of retained scrollback. Inspect only the newer retained output, still requiring a current matching paste badge and preserving human-edit, working-turn and exact-receipt guards.

- Keep task dispatch independent of unrelated Canvas image payloads. Read lightweight agent/note identities for inbox routing and board titles, restrict leader lookups to terminals, and bound optional learning recall to 400 ms with shared, capped background reads so a stalled lookup cannot strand a saved assignment before it reaches the inbox.

- Preserve painted node bodies while panning the Canvas. Pause terminal parsing without detaching its output stream or resetting xterm on every camera movement; retain bounded deltas and request a full replay only on backlog overflow or an actual visibility change.

- Recover an unsent Codex paste when native Windows ConPTY clears a blank footer after painting the paste badge. Recognize cursor-proven footer erases without treating them as draft text, keep unknown/composer erases and owner edits protected, and verify the normal alternate-screen TUI with first-turn Enter loss and shell tool execution.

## 0.52.4 - 2026-11-07

### Fixed

- Keep requested terminal cursor-position reports out of the owner-edit guard so Codex can recover an unsent automatic paste on Windows/WSL. Preserve real owner edits, expired or unsolicited reports, working turns and exact delivery receipts.

- Give external MCP/CLI asks a private, durable return receipt rather than promising delivery to a nonexistent Canvas inbox. Capture late structured replies, restore capture after Core restart, expose scoped message_read/message_wait operations, and make uncertain retries idempotent. Store only the receipt verifier on the server, and keep bounded private return keys outside the project. Native agents can read only their own sent messages.

## 0.52.3 - 2026-11-07

### Fixed

- Keep cancelled asset streams from crashing Core. Reject already-aborted requests before opening files, install Web-stream error handling before wiring cancellation, close file handles, and preserve read failures for active consumers.

- Preserve pending bridge status until delivery is confirmed, keep Codex submissions serialized through working turns, and match the exact saved conversation even when Windows delays its file timestamp. Treat native done/error composer states as input-ready while preserving explicit blocked states.

- Observe native Codex idle reports and wait for an owned paste echo on ConPTY before submitting. Recover first-turn pastes without requiring a prior transcript, tolerate only the extra newlines from Orkestrai's own Enter attempts, and keep working turns protected from repaint-driven idle detection.

- Keep structured inbox deliveries pending until an exact receipt arrives, including after ten minutes. Never promote an unconfirmed task to running; repair legacy running states without receipts while retaining custody and preventing duplicate submission.

- Bound Canvas image previews by visibility, displayed size, two concurrent decode jobs and shared pixel budgets. Release offscreen canvases and full-resolution decode buffers, and mount creative dialogs only when opened. Keep original workspace assets and agent references unchanged; exercise 300 and 3,000 large-image fixtures. Keep image handles stable through viewport changes, instantiate image controls on hover/selection rather than every zoom, preserve accessible image names, and render Focus independently of the Canvas camera. Reuse composited overview-node surfaces during camera movement and release that hint at readable zoom.

- Frame automatic Codex pastes explicitly on Windows/WSL even when ConPTY consumes the terminal mode announcement. Recover an owned, unchanged pasted block using Enter only after an older structured turn has finished; recognize Codex partial composer redraws, preserve exact receipts and never replay message text or blindly submit dialogs. Coalesce slow transcript directory scans beyond their cache TTL. Gate production candidates on a real Codex delivery test over native Windows ConPTY on every push and pull request; retain an optional 65-minute run with loopback-only model responses and no account credentials.

- Keep downloaded Windows updates cached until the explicit Restart and update action, instead of starting a silent NSIS uninstall/reinstall when the app closes or Windows ends the session. Persist bounded, redacted updater diagnostics and validate real NSIS installation, upgrade, shortcuts and repeated installed startup before publication.

## 0.52.2 - 2026-11-06

### Fixed

- Read replies from agents started manually inside owned Shell nodes from the exact provider transcript and current working directory, or their matching authenticated bridge reply. Do not confirm TUI redraws, prompts or a quiet screen as an agent answer; keep ordinary Shell command output unchanged. Recognize native and published Node launchers, including Linux/WSL runtimes reported as thread names rather than executable names, scope process inspection to the owned foreground/Windows console or WSL shell, and cancel queued delivery when that process changes or exits.
- Give workspace Shell processes their own in-memory bridge identity and pin the original workspace configuration so a manually started agent retains its sender and workspace after changing directories. Never persist the credential or turn a Shell into a configured provider/resume session.

## 0.52.1 - 2026-11-05

### Fixed

- Bound visible terminal parser scheduling when Chromium delays animation frames, while preserving the shared two-write budget. Suspend parsing in hidden windows and cancel frame deadlines and visibility listeners on disposal.
- Preserve the owner's terminal cursor when another selected terminal finishes starting or recovering in the background. Delayed startup only focuses an unclaimed Canvas frame, never an active field or another window.
- Keep Codex inbox delivery and activity status ready after a turn ends, even when its background commands finish later. Match late results to the exact completed or aborted turn; a genuinely newer or unidentifiable turn still blocks delivery.
- Hold Space and drag to pan the Canvas over groups, images and other nodes without moving them, including at high zoom. Restore normal interaction on key release or focus loss, preserve typing and shortcut modifiers, and temporarily suspend creation tools during navigation.

## 0.52.0 - 2026-11-04

### Added

- Mark all unread Attention Center items as read in one action across local workspaces, without answering questions, approving requests or clearing snoozed decisions. Expose workspace-scoped acknowledgement through `orkestrai attention read-all` and `attention_mark_all_read`.
- Reveal source files from Canvas image, document, media and editor nodes in the host file manager, requesting selection without executing the file. Expose the same confined action to agents through `fs_reveal` and `orkestrai fs reveal`.
- Show or hide the quick message bar beneath Canvas terminals globally through Settings → Terminal, while keeping agents, terminal input and Conversation available.

### Fixed

- Keep the microphone beside Send after dictation or typing in Conversation, the Canvas message bar, leader panel and agent conversation. Append further recordings to the same draft without requiring an early send.
- Restore Shell working directories in Windows PowerShell, Command Prompt and WSL across Canvas and Focus, using session-only prompt integration and runtime-aware paths without modifying owner profiles.
- Tell xterm the actual Windows ConPTY backend and OS build before replaying terminal output, preserving Windows-specific resize and wrapping compatibility for prompts and selection.
- Keep one persisted workspace bridge token during concurrent startup. Repair stale, incomplete or mismatched bridge configuration before agent launches and workspace provisioning, preserve existing valid tokens, and reject redirected configuration files.
- Preserve cached interface preferences when Settings reads fail, and report unsuccessful saves without showing a success state.
- Check packaged entry points, lazy page modules, shared chunks and workers over HTTP during native startup validation; missing, stale or corrupt UI resources block publication.

## 0.51.3 - 2026-11-04

### Fixed
- Show public terminal progress and final answers automatically in the Conversation after owner-message delivery, without requiring a bridge post or another model turn. Recover the exact saved conversation after reopening, deduplicate updates across concurrent readers/restarts, and exclude reasoning, tool output and other profiles.
- Poll Canvas Git badges, file trees and diff lists without hashing every changed or untracked asset. Share concurrent display reads, keep exact content revisions for reviews and mutation guards, bound fingerprinting to two workers and limit Git read subprocesses across workspaces.
- List, read, write and delete workspace files asynchronously, independently of Code Intelligence. Serialize same-file writes/deletes without blocking unrelated files. Stream HTTP asset previews/downloads with byte-based backpressure instead of buffering whole files; cap internal buffered image operations at 64 MiB.
- Keep missing-ripgrep fallback searches asynchronous and bounded by time and entries. Never launch another full scan after a search timeout. Exclude Unity-generated root caches and nested Floors from normal search while retaining authored Assets, Packages and portable definitions.
- Record rate-limited Core HTTP operation classes for slow requests and HTTP 500s, including failed UI module downloads before SvelteKit hooks. Exclude URLs, file paths, request bodies, headers and credentials from these diagnostics.

## 0.51.2 - 2026-11-03

### Fixed
- Count modified tracked files relative to the selected workspace subdirectory when estimating snapshot space, so nested projects cannot bypass the pre-staging disk check. Preserve the owner files and index when space is insufficient.
- Preserve versioned workspace roles, skills, native designs and authored files inside .orkestrai when creating Floors. Restrict mandatory exclusions to nested worktrees, review checkouts, launchers and bridge runtime/token files. Migrate only identifiable generated Git-exclude blocks, keeping portable definitions visible and independent owner ignore rules intact.
- Validate workspace folders/repository roots and synchronize instruction files asynchronously. Bound instruction reads to regular UTF-8 text files up to 1 MiB, preserve unsupported existing content and keep other workspaces responsive during slow filesystem reads, independently of Code Intelligence.
- Prevent internal Orkestrai state and nested Floors from entering new Floor snapshots, including contaminated tracked trees. Resolve Git exclusions through the actual metadata directory, preserve the owner index/files, reject unsafe explicitly selected branches before checkout and reserve total snapshot/checkout space before materialization. Omit known Unity root caches from new snapshots without discarding authored game source or generated artwork.
- Keep incremental graph relationship lookups bounded to affected files instead of walking every relationship in the stored revision. Preserve revision/workspace isolation, fileless relationships and caller rebinding across batches.
- Exclude Unity-generated root caches (Library, Temp, obj, Logs and UserSettings) from both Code Intelligence scanning and file watching, while preserving authored Assets/Packages and similarly named folders in other projects.

## 0.51.1 - 2026-11-03

### Fixed
- Open Conversation from a read-only agent projection without waiting for Canvas preparation, saved-role files, routines or external channel bindings. Time out failed reads with a retry action while preserving visible history.
- Keep the Conversation message feed alive with heartbeats, reconnect silent sockets and reload stored messages independently of workspace metadata after reconnect, foreground return or a missed notification.
- Prepare terminal directories, native PATH/registry lookups, Codex trust paths and saved roles asynchronously before the final session/profile ownership check. Keep logical command identity, arguments and account isolation intact, coalesce concurrent role reads and avoid rewriting live launch settings during polling.
- Fetch queued owner messages before applying the colleague-message page limit, so fifty older updates cannot hide newer owner input. Prioritize a direct reply to the owner before resuming coordination without introducing automatic reminder turns.
- Keep live agent activity aligned with the exact provider turn instead of marking a quiet terminal idle after 2.5 seconds. Reconcile silent completions in the background with bounded asynchronous reads, preserve explicit blockers and replacement sessions, and leave composer admission independent of the activity label.
- Recognize ongoing Codex reasoning and tool work when the original turn-start record has fallen outside the bounded transcript tail, without treating settings or usage records as new work.

## 0.51.0 - 2026-11-02

### Added
- Persist task execution attempts with database-enforced single-terminal custody, explicit dependency readiness, execution-state badges and queue/submission/confirmation latency metrics. Expose prerequisite editing through the owner task menu and the shared CLI/MCP command path; preserve conversations, task history and independent questions/replies.
- Deliver idempotent coordinator notifications when an exact worker transcript proves its turn ended without completion or a declared wait. Keep the leader responsible for coordination, integration and validation; allow waiting model turns to end while the runtime carries result and recovery events.
- Provision compact common agent skills and version-matched reference sections through `orkestrai guide` and `workspace_guide`, retaining every capability and the focused Karpathy delivery principles for leaders and specialists.

### Fixed
- Hand pending inbox messages over with failed bridge tool results as well as successful ones, preserving the original operation error without retrying mutations. Git conflicts and validation errors no longer defer owner messages until the next successful tool call; an unavailable inbox leaves messages queued.
- Keep leader coordination cards eligible independently of the specialist implementation slot, while retaining per-task attempts and prerequisite checks.
- Keep Kanban card actions in normal layout so dependency controls cannot cover title editing or joint-review buttons, and allow clearing prerequisites even when a referenced task was removed.
- Keep terminal viewers recovering after six connection failures, retain retry counts across brief attaches and allow fresh heartbeat replies after renderer suspension. Preserve live PTYs and durable inbox messages across viewer disconnection.
- Discover Claude/Codex sessions and read rotation metadata through asynchronous filesystem operations with bounded reads and listings; avoid blocking Core heartbeats with synchronous Windows process-tree cleanup or WSL path conversion.
- Restore disconnected agents with unfinished authorized work through the bounded startup queue, preserving exact conversations, explicit manual sleep, workspace pauses and provider limits.

- Tell agents that informational replies do not require receipt-only acknowledgements, while preserving concrete questions, explicit acknowledgement requests and reply routing.
- Bound agent task lists to paginated open-card summaries, with status/assignee filters, explicit task details and cursor-based history. Preserve the complete owner board and its records.
- Recover unfinished work assigned to missing agents, preserve briefs and completed history, and return pending work to the backlog when its agent is removed. Keep repeated identical status reports from generating false supervisory progress.
- Calculate message metrics across all matching pages without reading message bodies. Scope workspace token totals and daily charts consistently and visibly label incomplete local session coverage.
- Provision focused delivery instructions for leaders and specialists, adapted from the MIT-licensed Karpathy guidelines: explicit assumptions, minimal changes, preserved unrelated work and verified functional outcomes within existing owner restrictions.

## 0.50.1 - 2026-11-02

### Fixed
- Keep Conversation send receipts, history errors, pending questions and draft clearing scoped to the workspace and channel where the request started, including leaving and returning to the same conversation. Refresh agent identities and the current leader after workspace changes and reconnects without redirecting an explicitly selected agent conversation. Keep queued metadata refreshes effective when switching workspaces. Show persisted send receipts when returning to their original channel even if live delivery is unavailable, while preserving the newer draft.
- Keep large teams dispatching while individual native/WSL transcript reads or submitted-prompt confirmations are slow. Limit concurrent terminal submissions to six, release each writer after Enter, and preserve exact receipt checks and per-agent delivery ordering without retyping uncertain prompts.
- Reuse revision-validated prompt, reply and turn-boundary results across 30-agent teams instead of repeatedly reading unchanged transcripts. Bound result caches by entry count and retained bytes, invalidate changed files, and retry transient read failures rather than retaining a missing receipt.
- Recover persistent agents through a queue of at most four concurrent starts, with queued-leader priority and per-node deduplication. Slow provider startup no longer suspends leader supervision; recheck pauses and runtime-mode changes before starting and cancel queued starts when supervision stops.
- Include rate-limited numeric dispatch, event-loop delay and process-memory diagnostics in desktop logs during prolonged stalls, without recording prompts, conversation contents, identities or credentials.
- Read scheduled queue health from Svelar’s supported aggregate monitor API instead of calling the nonexistent `Queue.stats()`, preventing the five-minute health task from failing.

## 0.50.0 - 2026-10-31

### Added
- Transfer primary leadership between existing or newly created agents with a durable, bounded context handoff and preserved provider conversations, profiles and models. Expose the same leadership commands through the UI, authenticated native bridge, CLI and MCP.
- Add an optional deputy with independent, per-delivery revision approvals. Findings keep the card open; corrections require fresh decisions from both reviewers. Complete approved cards automatically with durable restart recovery while independent work continues.
- Add atomic Adventure bag/stash bulk transfers in the Camp and the native CLI/MCP, preserving capacity, overflow, locks and equipped gear.
- Expose measured workspace code-graph query counts, latency buckets, estimated returned context, index duration and shared database size in the app, CLI and MCP. Counters never store query text or source, and context estimates do not claim measured token savings.

### Fixed
- Include the verified target-specific ripgrep executable in every package, including Apple Silicon builds produced on Intel hosts. Check native executable resolution and real packaged TypeScript indexing/search before publication.
- Avoid an empty context handoff and a redundant model turn when creating the first leader; keep the existing fresh-launch contract.
- Update Joi, follow-redirects, Minimatch and modern Glob to patched releases while preserving the legacy CommonJS matcher contract used by the packaging stack. Verify the compatibility patch by exact source hashes and real glob/archive regressions; keep the complete moderate-severity dependency audit unchanged.
- Keep recorded inbox answers and durable reply forwarding intact when a delayed dispatcher receipt arrives; serialize each state transition and ignore receipts after a reply.
- Preserve unsent Canvas prompt text per workspace across view changes and reloads in the current tab. Browser Back closes a focused Design before leaving the board, keeping the team visible. Delayed send acknowledgements do not clear newer drafts or another workspace.
- Contain socket and WebSocket errors to the failed collaboration/model-access relay connection, cleaning up the peer without interrupting other rooms.
- Restart an advancing Adventure party from Torment 1-1 after its final boss instead of looping that boss; preserve experience and clears, and explain that hero Paragon begins at level 100.
- Grant a soulstone directly for each credited act-boss kill, including with full bags or chest storage, so repeat boss chests no longer depend solely on random chest drops for their keys. Report retries never duplicate the reward. Recover the missing keys for already-saved boss chests exactly once on upgrade, accounting for existing keys and first-free chests. Reserve bag space for each chest's maximum loot, including a possible fifth item from a Torment boss, while allowing smaller chests to use remaining slots.
- Include source excerpts only when bounded file reads match their indexed hashes, so committed graph reads cannot attach changed source to old line references.
- Keep graph scans, parsing, persistence, semantic indexing and historical comparisons off the Core event loop and outside the conversation database. Interactive graph reads retain a committed snapshot during background refreshes.
- Avoid retagging every unchanged row or rebuilding an unchanged stale index; rank scoped FTS candidates before metadata joins, process semantic symbols in bounded pages, and reuse content-addressed history chunks.
- Reuse bounded parser and semantic-search caches, preserve exact vector scores, avoid full symbol recounts on unchanged semantic-status polls, and back off automatic retries after resource failures.
- Automatically migrate and back up separate graph storage, preserve source data on preparation failure, and reclaim the retired primary copy at startup. Historical comparison streams large legacy manifests instead of materializing them in Core.

## 0.49.1 - 2026-10-29

### Fixed

- Release queued owner messages after an Orkestrai guest agent explicitly finishes a tool-only turn without answer text, while keeping unfinished turns and human drafts protected. Keep guest inference marked as working during silent model/tool work instead of reporting idle after terminal output stops, and attach pending inbox messages to native tool results during a running turn.
- Keep received-access approval, denial, revocation and request counts live in Provider Center, including the invitation dialog and in-flight image generations. Wrap long invitations without stretching the dialog. Choose allowed models from each provider catalog and compatible efforts with accessible controls; show the bundled Orkestrai CLI as included instead of requiring installation.
- Start received-model agents on Windows through the bundled console runtime and CLI entry, without a global command or CMD/PATH lookup. WSL startup checks use the provisioned workspace launcher path, and missing commands are no longer reported as missing WSL distributions.
- Align the model access panel with the other Provider Center sections through a shared responsive page column and matching card spacing and corners.

## 0.49.0 - 2026-10-29

### Added

- Lend selected Claude/Codex account profiles to an approved guest device for a bounded time, independently of workspace collaboration. Enforce per-account model and reasoning-effort scopes, expiry, revocation, concurrency and durable request limits. Provider credentials remain on the owner computer; guest files, commands and native bridge/CLI/MCP tools run on the guest.
- Connect received model access to managed, resumable guest agents and streamed replies. Grant Codex image generation separately, return generated PNGs to the guest and retain native image-workflow validation; image generations consume the same access limits.

### Fixed

- Build and verify the inference relay independently of desktop lifecycle scripts, with a restricted container context and both relay protocols checked in CI.

## 0.48.0 - 2026-10-28

### Added

- Switch a Claude agent between your own account profiles while retaining its exact saved conversation, tool results, role and tasks. Only that conversation is copied; credentials stay in each account. Native and WSL transcript reads follow the selected profile. Conflicting destination histories and unsafe paths are rejected before the old terminal is stopped.

## 0.47.0 - 2026-10-28

### Added

- Connect active agent lessons to the sourced knowledge graph and the Conversation profile. Owner messages and task briefs receive bounded relevant workspace memories and lessons; a slow or unavailable memory lookup never blocks direct-message delivery. Pending/rejected lessons, disabled learning, credentials and provider-private conversation files stay outside this automatic flow. The profile updates live and distinguishes loading failures from an empty memory.

### Fixed

- Keep bold text, links, table headings and linked-node counts readable on every note paper in light and dark themes. Glass notes follow the selected theme, and linked counts appear immediately when the canvas opens.
- Recover queued agent messages after completed Claude scheduled turns even when the original prompt is outside the bounded transcript tail. Timestamped provider requests release stale delivery barriers while newer work and unsubmitted drafts remain protected.
- A soulstone from a harder difficulty now also opens Adventure act boss chests from easier difficulties. A chest spends a soulstone of its own difficulty first, then one of the nearest harder difficulty.
- Red chests are stored apart from the other chests, up to the same limit, so chests waiting for a soulstone no longer fill the storage and make new white, blue, quest and first boss chests disappear. A boss's first chest, which opens free, is always kept, and the strip warns when chest storage is full instead of discarding chests silently.
- Opening red chests in the Camp skips those still waiting for a soulstone instead of stopping at the first one.

- Fix creating and editing sourced memories from the interface: workspace route identifiers no longer invalidate the strictly validated memory body.

- Recover a native Claude automatic paste whose first Enter was missed during startup: confirm only the existing pasted draft, with a bounded retry and no intervening human input or active provider turn. Never retype the message or change its delivery receipt. Terminal focus, device and color reports do not count as human draft edits.

### Security

- Update qs to 6.16.2 to prevent comma-formatted query serialization from crashing on untrusted objects, preserving the current Postman runtimes and the dependency audit gate.

## 0.46.2 - 2026-10-27

### Fixed

- An Adventure party that beats the last boss of a difficulty with Advance after a clear on now heads to Act 1 of the next difficulty instead of fighting that boss again forever. The strip announces the opened difficulty, also when the option is off, and Torment's last boss remains the end of the road.

## 0.46.1 - 2026-10-27

### Fixed

- Restore clicks on Adventure heroes and the HUD on Windows and Linux X11/XWayland when native mouse forwarding is unavailable. Cursor sampling runs only while the strip is visible and waits for the renderer to handle each position before sending another. macOS keeps its existing input path. Native Wayland does not expose the global cursor API required by the desktop strip; the Camp remains accessible in the main app.

## 0.46.0 - 2026-10-26

### Added

- Add the Adventure: a transparent strip above the macOS Dock or the Windows/Linux taskbar where the open workspace's agents fight as a pixel-art party. The leader is the Maestro; teammates get one of five classes from their role (Artificer, Sorceress, Knight, Ranger, Cleric) and can be reassigned per hero. Clicks pass through the strip except on heroes and the HUD.
- The strip floats on the desktop even with Orkestrai minimized and can be dragged by the grip on its panel: at full width it moves up and down and to another display, compact it goes anywhere, and it remembers where it was left on each display until Back to the Dock. Settings → Adventure picks full or compact width, small, normal or large size (drawn crisp at every size), full or minimal scenery, and a panel that is always visible or only on hover. The strip comes back at launch even when Orkestrai starts in the background, and on Windows and Linux closing the app's window still quits the app instead of leaving it running for the strip.
- Heroes belong to the workspace's guild, not to an agent: when the leader dismisses an agent its hero rests in the guild, and the next agent of the same class takes it over with its level and gear. Every hero has its own name; the Maestro always follows the current leader. While any agent works, the whole formation fights (three slots, up to eight with runes), filled by pinned heroes first, then heroes whose agents are working, the Maestro, the other agents and the resting guild, so one agent still leads a full party and a team of twenty fields the ones at work. Heroes keep their place for a few minutes after their agent ends a turn. A hero whose agent works fights inspired (+20% damage); one waiting on the owner raises a “!” and a blocked one sits out. Agents working outside the formation still earn 60% of the experience, and heroes far behind the strongest learn half again as fast. With nobody working the party camps.
- Every hero levels from 1 to 100 on its own, then keeps going through endless Paragon levels that each add 1% attack and 1% life, earning the most experience from monsters near its level, and spends one skill point per level in an eight-tier tree per class (passives, formation-wide auras and active skills; the capstone tier needs 70 points; respec is free and spending can be automatic).
- Every hero has a full armory: main hand and a class off hand (shield, quiver, focus crystal, relic, gadget or songbook), head, shoulders, chest, hands, legs and feet, a necklace, two rings and two trinkets. Gear drops as the party advances in nine rarities from Common to Cosmic, with item levels, random affixes and decoration, engraving and inscription sockets for gems, runestones and glyphs. Every base tier comes in three variants with their own look and focus (for example sabres for speed and axes for critical damage), named across 300 bases. A hero's outfit on screen follows its gear, from novice to adept, heroic and celestial, and its weapon glows with its rarity.
- Eighteen unique items, each with a power the battle plays (cleave, ricocheting arrows, echoing skills, thorns, executions, a falling star every eighth attack and more): three from each act boss's red chests, and three wandering ones on Hell and Torment.
- Six class sets, one per class, each a full suit of six armor pieces: two and four pieces add bonuses, all six unlock a party power (Bastion, Gale, Arcane Surge, Dawn, Automaton, Harmony). Set pieces drop from blue, quest and red chests from region level 25.
- Six elixirs (Wisdom, Greed, Fortune, Might, Vigor, Discovery) drop from quest and red chests and are drunk at the camp: each dose helps every hero for 30 minutes, stacking to four hours.
- Gems now come in five cuts, from Chipped to Imperial; better regions drop better cuts and the cube fuses three gems of a cut into one of the next.
- Every active skill has its own animated effect where it lands: meteors, frost novas, arcane storms, arrow rain, earth spikes, judgment beams and fireworks strike the monsters; piercing shots and volleys fly to their targets; rockets arc and explode on impact; healing light, sanctuaries, gears and anthems play on each ally, with green numbers for the life restored; a lion-crest dome covers the party under Bulwark; whirlwinds spin around the knight. Level-ups and revivals rise in gold, and arrows, bolts and notes visibly fly to their target.
- The camp is drawn as a fantasy RPG screen in both themes (a night camp of leather and gold on dark themes, parchment and bronze ink on light ones) with an illustrated banner, gilded panels and picture tabs. A hero's sheet shows the hero on a runed pedestal with armor on one side, weapons and legwear on the other and jewelry below, how close its gear is to the next outfit and which pieces hold it back, and its attributes by attack, defense and fortune. The skill tree is a lit spine of eight tiers with framed skill icons (round actives, hexagonal auras), rank pips and a combat bar for the slotted actives. Chests are treasure cards, elixirs a potion shelf and the bag shows every slot; the cube stands on an altar with the ladder of functions it learns; runes are grimoire pages of carved stones; pets wait in dens; the map is a painted realm of five acts with the road of the chosen act below it; and the log is a chronicle by day with a picture per entry.
- New recruits balance the guild: a hero whose role suggests a class the guild already has twice joins in a class it lacks, the healer first. Balance the guild, in the camp, does the same for existing heroes after showing who changes; skill points come back in full, gear of an old class goes to the bag and the Maestro never changes.
- Chests open themselves as they arrive (red ones after an act's first wait for a soulstone); each hero puts on upgrades that clearly beat its gear by itself, and loot nobody wears is salvaged into gold up to a chosen rarity (Common by default). Locked, unique and set pieces are never taken off or salvaged. All three are switches in the camp: chest opening and salvage in the inventory, automatic gear per hero.
- Chests: white ones from any monster, blue ones from the elite closing each stage, red ones from act bosses (repeat red chests take a soulstone of their difficulty) and a golden quest chest for every Kanban card the team finishes, paid to the hero whose agent finished it, even with the strip closed.
- Five acts of ten stages on four difficulties (Normal, Nightmare, Hell, Torment) with region levels up to 110. Heroes can fall and get back up; losing a stage falls back one stage or retries it. A portal returns to any cleared stage to farm it.
- The camp, in the main window, inspects and manages everything: heroes with their equipment, stats and skills; inventory, stash and chests; the Orchestrion Cube (synthesis of nine items into a rarer one, alchemy, crafting, sockets, gem fusion, removal and offerings) that levels up with use; a rune tree of 23 gold-bought upgrades (formation slots, a second active skill, an extra item in white and blue chests, more storage and more); eight pets tamed by defeating bugs; the map with travel and battle settings; and the loot log.
- Work done while the strip is closed still counts: each hero earns experience and gold for its agent's recorded working time, at offline efficiency and without chests.
- Agents reach the Adventure through the bridge, the CLI and MCP: `orkestrai adventure` (MCP `adventure_read`) shows the guild and the calling agent's own hero in full; `orkestrai adventure equip-best` and `orkestrai adventure act '<json>'` (MCP `adventure_act`) run camp actions with the camp's validation. A specialist acts only on its own hero (gear, skills, class, actives, automatic gear); opening chests, the cube, runes, travel, the formation, the pet, settings and balancing the guild are the leader's. Reading never pays offline work.
- The Adventure has a sound mixer in Settings → Adventure: a master switch and volume, and a switch, volume and Listen button for each channel (soundtrack, attacks, spells and skills, loot and triumphs, alerts). Every sound is synthesized in the app: each weapon (sword, arrow, bolt, note, cog, holy strike) and each of the 19 active skills has its own voice, and the soundtrack is composed for the camp, the road, elite waves and bosses and crossfades as the party moves on. The old sound levels carry over (alerts only by default; music, attacks and spells start off). All art is original and was made with Orkestrai's image workflows.

### Fixed

- Generate Adventure battle report identifiers with browser Web Crypto so the desktop production build does not import Node-only cryptography into the renderer.
- Send Adventure battle results in sealed reports that keep their identity across retries: a report whose answer was lost is sent again unchanged and the server, which remembers recent report ids, never pays it twice, even with another report arriving in between. Battle fought while the server is away is split into reports the server accepts and is paid in full within the time that really passed; refusals are told apart from a busy or absent server, and after eight hours without the server the party camps instead of piling up results.
- Craft Adventure off hands for the class picked at the cube, like main hands, instead of rolling one of the guild's classes.
- Fix the Adventure camp and strip layouts: a camp opened from a link for another workspace, hero or tab now follows it and never reads or changes the previous workspace's save; the camp has a Back button to the screen it was opened from; the hero card on the strip stays inside the transparent window at every size, beside the hero when there is no room above; the armory no longer covers the hero's stats in narrow windows; and rarity, unique, set, Paragon and boss text uses deeper inks on light themes.
- Keep the desktop app from stopping its server while a large database is being backed up, migrated or compacted at startup: the server announces each slow step before it starts, the app waits for it (up to 30 minutes, then 30 more seconds for the server to answer) instead of giving up after 30 seconds, and the splash says the data is being prepared. A server that exits still fails at once, and one that never answers after preparing still reaches the recovery dialog.
- Load Adventure art without placeholder shapes: sheet frames ship inside the app code and sheet images are fingerprinted assets cached for good, so each sheet takes one request the first time and none after; the strip and the camp start loading the art they need before the save arrives, and heroes, monsters, portraits and icons fade in instead of showing colored blocks while they load.
- Bind Adventure actions taken through the bridge to the live terminal that makes the call: the session's agent token decides who acts and whether it leads, a declared `from` that is someone else is refused, and the hero-scope check runs inside the same transaction as the action.
- Pay Adventure battle fought while the server was away before the first report ever reached it: the battle clock of a new Adventure starts when the Adventure began (bounded by the longest paid absence) instead of ten minutes before the report, so queued reports from that first gap are paid in full.
- Make Listen in Settings → Adventure play with the mixer on screen (saved or being edited) instead of the window's previous defaults, so channels saved as on are heard on the first try; and keep the soundtrack in time after the page falls behind the audio clock by skipping the beats already past instead of scheduling all of them at once.
- Show the splash before the desktop app waits for its server on an interactive launch (and before a recovery retry), so a long database preparation is announced on screen; the preparing notice is kept and applied after the splash has fully stopped loading. Background and login launches still open no window until the owner's preference is known.

## 0.45.0 - 2026-10-24

### Security

- Update Undici to 7.30.1 and its 6.x consumers to 6.29.1, and fast-uri to 3.1.9, addressing EventSource memory exhaustion, excessive content-encoding crashes, integrity verification and URI normalization advisories. Keep the complete dependency audit enabled.
- Keep Bruno's Azure Identity dependency at 4.13.0, which uses the unaffected MSAL 3.x branch, until its newer releases support a patched MSAL. Avoid forcing an incompatible MSAL major into the authentication client.
- Keep Bruno's YAML consumers on the same patched 2.x release as the app, avoiding the vulnerable 2.3.4 copies pinned by its newer filestore and scripting packages.

### Added

- Add Pi and Oh My Pi providers with interactive terminals, headless JSON execution, model/thinking controls, native role prompts and workspace bridge communication. Keep automatic resume and transcript mirroring disabled until exact conversation readers exist.

### Fixed

- New agents inherit their same-provider leader's account profile through Canvas, team creation, presets and CLI/MCP recruitment. Explicit account selections remain authoritative; a missing inherited profile fails instead of spending the default account's quota. Keep credentials out of node payloads and inject the selected account configuration at process launch. Use `recruit --default-profile` or MCP `defaultProfile: true` to deliberately select the default account.

- Release Portal window-close subscriptions when leaving the Canvas, moving a Portal to another window or closing it. Share one listener per window so repeated Chat/Canvas navigation does not retain closed Portal state or accumulate listeners.

- Give graph and companion-profile comboboxes explicit translated labels and keep the Computer conversation-authorization form at a readable width. Update browser checks for current select roles and isolate settings cleanup after timeouts. Report CI browser failures immediately and stop after three failing cases instead of retrying stale selectors throughout the suite.

- Copy full Portal screenshots through native visible-capture leases with an explicit logical viewport/clip, avoiding CDP's stalled hidden-surface resize on Windows/Linux. Prime a newly attached widget's frame before resizing its surface. Preserve protected-field masks, pixel dimensions, scroll and page identity; restore the current Canvas presentation afterward.

- Initialize the hidden Portal capture host's blank document without background throttling before attaching pages, and reassert the live native widget's painting state after reparenting. Require explicit native-test completion and clean Chromium profiles after process exit, so Windows cleanup failures cannot report a successful screenshot or terminal check.

- Disable system-font discovery in the isolated PDF parser. PDF.js uses packaged/embedded fonts; initializing canvas's system-font manager under headless Electron can hang Linux OCR before document parsing begins.

- Wait for the document parser's IPC readiness before sending PDF or spreadsheet bytes, so cold module startup cannot lose an extraction request. Keep extraction deadlines, cancellation and offline OCR checks unchanged.

- Integrate reviewed Drizzle ORM 0.45.4 and Superforms 2.31.0 updates, preserving SQLite transactions and existing Zod v3 form contracts.

- Include the superseding dependency group's native canvas 1.0.13 and electron-updater 6.8.11 patches. Verify native offline OCR and updater cache containment, malformed metadata handling and SHA-512 validation; retain the existing macOS trust and manual-download policies.

- Integrate reviewed production dependency updates, including Canvas, editor, PDF, Bruno and the native Computer SDK. Explicitly select the embedded Computer runtime so the SDK's new macOS daemon default never changes permission ownership. Retain Svelar 0.7.9 and its verified Zod compatibility patches pending a dedicated schema migration.
- Give Portal control and authorized-agent selectors explicit translated accessible names for the updated combobox semantics. Keep browser tests aligned with those roles and restore test locales even after a timeout.

- Refresh development dependencies, including Electron 42.11.18, electron-builder 26.18.0 and Playwright 1.64.1, while retaining Electron 42's native ABI and verified dependency patches.

- Keep repeated Portal screenshots working after the Canvas hides or detaches a page. Every capture uses a live hidden compositor, including Portals with saved geometry; serialize its shared surface across Portals, preserve the page/session and protected-field masking, and never display or focus a capture window.
- Restore busy terminal views without parsing every retained history at once. Bound viewer and WebSocket queues, acknowledge parser work, share the rendering budget, and pause output streaming for covered or offscreen viewers while their agents keep running. Returning to a view restores the current PTY snapshot without restarting or resizing a hidden agent.
- Release closed Canvas graphs and expired workspace snapshots instead of retaining callback closures indefinitely; cap workspace snapshots at four. Exercise actual garbage collection and repeated Chat/Canvas navigation in regression tests.
- Treat intentional PTY shutdown as a disconnect rather than an agent failure. Unexpected nonzero exits still report an error; closing the app no longer creates misleading code-129 failure notices.

## 0.44.1 - 2026-10-23

### Security

- Update Zod to 4.6.7 and reject oversized constrained collections before parsing elements. Preserve the app's v3 schema contracts through the official compatibility subpath with a verified early-bound backport for arrays and sets in both ESM and CommonJS; keep Svelar 0.7.9 and JSON Schema behavior. Verify the actual validation entry points in every packaged installer, with the full dependency audit enabled.

### Fixed

- Restore embedded dictation and speech on Apple Silicon. An ARM64 installer built on an Intel runner could include only the Intel sherpa-onnx native library and fail with "Could not find sherpa-onnx-node". Stage the exact target-specific package and all shared libraries from the lockfile, verify SHA-512 and binary architectures before signing, and preserve downloaded voice models.
- Block release publication unless packaged voice executes under real Node on macOS Intel, Apple Silicon, Windows and Linux. The Apple Silicon check unpacks the signed installer on an ARM64 runner and exercises native audio buffers without downloading models or rebuilding the app.
- Keep queued agent messages flowing after a missing transcript receipt. A verified newer turn can release an old terminal barrier without retyping the first prompt or claiming it was confirmed. Reconcile native and WSL conversations, preserve human drafts and startup dialogs, and propagate recovery to the waiting sender even when a background monitor observes it first.
- Allow task-scoped questions about assigned To do cards. Pending work is still relevant before it moves to Doing; closed, archived, unrelated or reassigned work continues to reject stale messages.

## 0.44.0 - 2026-10-22

### Security

- Update DOMPurify to 3.4.17, Electron to 42.11.9, Vitest to 4.1.12 and the ip-address override to 10.7.4 to address the latest sanitizer, frame-permission attribution, development mock-registration and IPv6 parsing advisories. Keep Electron 42, Monaco's existing version and the full dependency audit enabled.

### Added

- Attach images, PDFs and other files to messages in Chat, the Canvas message bar, the leader panel, Focus and an agent's chat face. Paste them, drop them on the field or pick them with the paperclip; they show as chips before sending, sent images appear in the conversation, and each agent that receives the message gets every file by an absolute path in its own terminal's runtime (native or WSL, also from a floor) so it can open it. A message may hold only attachments. Files added while a message is sending stay for the next one, and the unsent files of a draft are discarded when its conversation or workspace changes; a file a stored message carries is kept even when its delivery to the agent failed. An agent node's chat face also gets the microphone.

### Fixed

- Keep Needs you to what the owner can act on. A message still queued for an agent the leader had dismissed failed after the agent was gone and left a notice that nothing could close (one workspace collected 52 of them). Such notices are no longer raised, the ones already stored close at the next start, and a notice with nothing to decide now has Dismiss. A question without preset answers shows Answer, which opens its conversation, and is never dismissed unanswered.
- Pin a question an agent asked the owner to the end of its conversation in Chat, under Waiting for you, until it is answered. A question asked hours earlier had scrolled out of view, so the number next to the agent pointed to nothing on screen.
- Keep each agent's state (working, idle, waiting) in sync across Canvas, Focus and Chat. The shared status feed now keeps its own live connection while any view shows it, reloads after reconnecting and replaces a connection that stopped answering. Chat ignored delivery events, Focus started listening only after its workspace loaded, and a page whose socket dropped silently kept stale states until it was reopened, so an agent shown working on the Canvas could read idle in Chat. An agent that receives a queued message now shows as working right away, and a reply no longer copies an older idle state over working.
- Send images from the terminal's quick message field. A pasted image was ignored by the field and reached the agent's CLI instead, and a dropped one became a workspace-relative path in the text, which an agent on a floor could not open; both now travel as attachments. An image pasted straight into an agent's terminal (Ctrl+V) also counts as a draft when the clipboard really holds an image, so a queued message waits instead of being typed on top of it and never confirmed; a Ctrl+V with nothing to paste holds nothing.
- Draw the focus ring of the Chat message field only around the rounded field. The app-wide focus outline added a second, square and misaligned one inside it.
- On Windows, open tooltips near the top of the window below their buttons instead of behind the native minimize, maximize and close buttons (the Focus header buttons included), and start Design mode and the prototype player below those buttons so their close controls stay reachable. The native buttons, and Snap Layouts with them, stay.
- Show in the top bar the usage of the account the open workspace's agents run on, and name the profile when a provider has more than one account. The pill took the highest percentage of every account on the machine, so with two Claude Code accounts it could show the work profile's usage in a workspace that runs on the default one. Automatic work also stops only when the agent's own account reaches its limit, not another profile of the same provider.
- Let agents see what a Portal shows. `portal_screenshot` and `orkestrai portal <name> screenshot` returned the image as megabytes of base64 text that neither Claude Code nor Codex could view, and failed for a Portal not shown on screen since launch, so agents started Playwright in a hidden browser without the Portal's session. The capture is now saved as a PNG under `.orkestrai/portal/screenshots/` with a name no other capture shares, created without following any link left at that path (beyond the newest 40 of a session, the app removes only captures it wrote itself, never other files in that folder), and the agent gets its path in its own terminal's runtime to open; a Portal never shown is drawn in a hidden window for the capture; and the agent instructions say to use it instead of starting another browser.

## 0.43.0 - 2026-10-21

### Security

- Update follow-redirects to 1.16.1 and Vite to 6.4.5 to address cross-origin credential-header leaks and development editor command injection advisories. Keep the full dependency audit enabled.

### Changed

- Center Focus on the agent you are working with. Tabs sit on top of each pane by default (the sidebar list stays available under Settings → Appearance); the header shows the open agent's name, role, live state, what it is doing and its current task; the node fills its pane edge to edge; and a side panel beside an agent shows its requests for the owner (decided or answered in place), its recent activity and the direct conversation, typed or spoken. The explorer lists only the open workspace unless the owner asks for all of them, and direct conversations in Focus update live.
- Gather the brand, the Canvas/Workbench switch, search, the attention bell and the docked microphone into one 44px top bar on every platform. macOS draws the window's traffic lights inside it; Windows keeps its menus and native window buttons. The Canvas and Workbench sidebars no longer repeat them.
- Show each agent's live state in its terminal header: a status mark, a stable teammate color with initials, the time spent in the current state and the model chosen at launch. One shared, event-driven status feed serves every header.
- Shorten the Canvas dock. Everyday tools stay one click away (Shell, agents, Huddles, Note, Tasks, Portal, Second Brain, Images, Design); the rest move into labelled Plan, Code, Devices and Workspace menus, and creation tools can still be dragged from the menus onto the canvas.
- Float the dock, minimap and zoom controls on a translucent surface with a hairline edge.
- Keep connections quiet until one of their nodes is selected, then draw them in the accent color.
- At overview zoom, show each node's name and status in large type instead of an empty frame.
- Float the workspace sidebar over the Canvas with a Team section that lists agents by who needs the owner first, move the dock to the top with menus opening downward, and keep the minimap and horizontal zoom controls at the bottom right. Fitting the view leaves room for this chrome.
- Set group titles and summary figures in a condensed display face (Archivo, SIL Open Font License).
- Rename the Workbench to Focus in the interface, guides and agent instructions; the top bar switches between Canvas, Focus and Chat.
- Center a node opened from the team list, search or a link in the area the floating Canvas chrome leaves visible (design mode keeps the plain center). Phone cards clamp long requests until tapped, label approvals, questions and blocked agents, and the phone chat shows who an agent asked and the reply.
- Redesign the Canvas chrome in liquid glass: a warm near-black palette with the gold accent, a vertical tool rail on the left (Select, agents, Shell, Leader panel, Note, Pen, Shape, Tasks, Portal, Files, media, Design and the Plan, Code, Devices and Workspace menus), a panel rail on the right (team map, Huddles, Second Brain, scores, presets, floors, routines, roles, usage, ports, sharing and workspaces), quick-action pills above a pill-shaped message bar, a branch pill with the number of changed files at the bottom left and a zoom pill with the current zoom at the bottom right.
- Show open workspaces as tabs in the top bar, each with its own Needs you count, plus a switcher that lists and searches every workspace; the top bar also shows how many teammates are live and the tightest usage window with its reset time. Workspaces, folders, import, export and editing move to a drawer opened from the switcher or the right rail.
- Give every node a thin outline in its live state color (gold while working, orange when it needs the owner, red when blocked), a deeper shadow, a gold glow when selected and a short fade-in; agent headers show a status pill.
- Draw named groups as tinted team frames with a glass label that reads "NAME n · k working", growing into headlines at overview zoom.
- Light connections in gold while two teammates talk or one end is selected, with a glow and a traveling spark; idle connections stay as quiet dashes.
- Turn notes into sticky paper in nine colors with dark ink (or dark glass), and let each note choose handwriting, text or mono type in three sizes.
- Use the canvas surface as the default terminal theme (warm ink, gold cursor); the previous default stays available as Midnight.
- Open Focus on Needs you: a list of what waits for the owner, newest first, with its kind (Approval, Question, Review, Tool, Lesson, Blocked, Notice) and age, an inspector that decides, answers, resolves or snoozes it, and the agents working right now. The Focus sidebar starts with Needs you, Tasks, Reviews, Control center, Automations and Skills, lists the team by floor with state, time in state and current action, keeps the full explorer below and shows this computer's agent count at the bottom.
- Restyle Chat: a large channel title with the team's faces, a Team list that shows what each agent is doing, routines and the connected Telegram or Slack channels in the sidebar, a profile column that stays open beside the conversation, requests waiting for a decision as cards in the conversation and a hint under the message field.
- Restyle the phone page: the workspace and connection at the top, a headline that counts what needs the owner, cards with full-width answers and the agents working right now; the first tab is now called Inbox.
- Reopen each workspace's Canvas at the zoom and position it was left at (remembered in this browser); a workspace opened for the first time still fits the whole board. The Agents menu says it is detecting installed CLIs instead of looking empty while they load.

### Added

- Add a microphone to the Chat message field: record, then send the words or edit them first, with the same local transcription as the Canvas message bar.
- Put an image an agent shows in Chat (`![description](path/in/workspace.png)`) on the Canvas as well, beside that agent and connected to it. A file the Canvas already shows is reused, and paths outside the workspace, web addresses and non-image files are ignored.
- Add a message bar at the bottom of the Canvas. It writes to the selected agent, the last one chosen or the workspace leader through the agent's inbox, which wakes an on-demand agent and waits for a busy one to finish its turn; @ mentions teammates, notes and portals.
- Add a "since your last visit" card that counts open attention items, tasks finished since the previous visit and working agents. The last visit is remembered per workspace in this browser only.
- Show an agent's open attention items inside its node with Reply, Resolve and one-hour Snooze, and say so when the terminal itself is waiting for permission, waiting for an answer or stopped.
- Show Focus, Message and more actions above a selected agent.
- Stack the notes an agent keeps only for itself (two or more notes whose only connection is that agent) behind the newest one, with a counter to spread them out and gather them again.
- Add Chat, a third workspace mode next to Canvas and Workbench. The team channel merges agents' posts, their asks to each other with replies, and finished tasks; each agent also has a direct conversation and a profile with its current task, memory entries and routines. Owner messages reach agents through their inbox (a team message without a mention goes to the leader, @ addresses the named agents), and agents answer with the new `orkestrai post` command and `channel_post` MCP tool.
- Let agents ask the owner without blocking through `orkestrai ask-owner` and the `ask_owner` MCP tool, with up to six answer choices. The question appears in Needs you, in the agent's node and in Chat, raises a desktop notification, and the answer is delivered once to the asking agent's inbox.
- Decide requests where they appear through a single attention decision endpoint that delegates to each owning service: autonomy gates that require the user, flow approval steps, agent-proposed tools (publish or archive), lessons waiting for review and Review Center reviews. These sources, plus agent design proposals and an agent reaching its usage limit, now raise attention items and close them when decided elsewhere.
- Show Needs you at the top of the Focus and Chat sidebars with the same in-place answers and decisions as the attention bell.
- Add always-on controls to the agent profile in Chat (runtime mode through the existing agent runtime settings, recent activity) and mark 24/7 agents in the channel list.
- Connect agents to Telegram chats and Slack channels through existing integrations that hold read and send grants. A background bridge long-polls Telegram per bot token and polls Slack per channel without recording a receipt per poll, delivers messages from allowed senders to the agent's inbox and conversation, and mirrors the agent's direct-conversation posts back through the integration's normal execution path, so external publication stays under the autonomy policy and idempotent per reply.
- Let the owner describe a routine in natural language from the agent profile; the agent creates it with its automation tools and confirms in Chat.
- Add phone access on the local network. The installed app can start an opt-in LAN gateway (port 7420 by default) that serves only the phone page, its assets and the Needs you, Chat and team-status APIs, authenticates API calls with a pairing token stored only as a SHA-256 hash, refuses clients outside private address ranges and is shown once as a QR code in Settings > Phone. The phone page installs to the home screen, opens the workspace with the most waiting requests, follows the phone's light or dark setting and uses the same decision and answer paths as the desktop.
- Share open attention items with remote guests that hold `approvals.view`, and add `attention.decide` and `attention.answer` collaboration commands under `approvals.decide`; gate decisions record the remote device as the actor.
- Let agent nodes show their direct conversation instead of the terminal, with the terminal still running underneath; the Canvas relays live channel messages to these faces.
- Add scores: save a canvas selection as a selection-scoped preset (nodes, connections between them, roles of the selected agents and their routines; no tasks, MCP servers or skills) and place it into any workspace from the new Scores section of the Canvas sidebar.
- Add a pen tool that turns each stroke into a freehand shape node (simplified and normalized like arrow points).
- Add SSH machines: hosts from ~/.ssh/config (patterns skipped) can open a shell or an agent CLI on that machine in a terminal node that runs the local ssh client; host aliases are validated and the remote folder is shell-quoted.
- Add the Leader panel, the leader's console on the Canvas: it shows which agent leads (the one marked with the star), every agent grouped by named group with its state and a working count, Recruit, Connect (wires every agent to it) and one field that briefs the leader, who distributes the work; @ reaches a teammate directly. Without a leader it says so and offers to pick one, since unmentioned messages only reach a leader.
- Add the team map: the leader or orchestrator, the named groups and every agent as a tree, with filters (All, Working, Needs you, Idle, Done), search, fleet and structure counts, and a side panel to go to an agent, open it in Focus or start a chat.
- Add the team composer: name a team, pick a role, line up to twelve agents with their CLIs and create them side by side inside a named group in one action.
- Add pen options beside the tool rail: ten ink colors and five stroke widths, remembered on this device.
- Add Pause all and Resume all to the Canvas: the agents' process trees stop in place (SIGSTOP) and continue exactly where they were (SIGCONT), with a paused status on each agent; not available on Windows. The endpoint only signals process groups that Orkestrai owns.
- Open the conversation with the composer's target in a glass panel above the Canvas message bar.
- Collapse a named group to its label; its members hide until it opens again.
- Add Checklist and Calendar nodes to the Plan menu: objectives with a progress bar, and a month view with colored all-day or timed events, notes and today highlighted. Agents read and change them too (`orkestrai checklist`/`orkestrai calendar`, MCP `checklist_read/update` and `calendar_read/update`), by node id or exact title.
- Pass an agent's open task to another agent from the agent menu or by typing it: the task moves with a handoff brief in its description, the new agent receives it through the normal dispatch and the previous agent is told to stop.
- Run plain-language board commands from the Canvas message bar in Portuguese, English or Spanish: spawn a number of agents of a CLI, hand a task over, pause or resume everyone, open the team map, the orchestrator, the team composer, Focus, Chat, memory or scores, group the selection and write a note. Anything else is still a message to the team.
- Add loops that keep a team moving: automations can now fire when an agent stays idle for some minutes or when its output contains a text, and loops that prompt an agent can stop themselves when the agent writes a goal text. Seven loop templates ship with the automations (progress check, keep them moving, failure rescue, test watchdog, commit checkpoint, review sweep, hourly standup).
- Count tokens by day and by agent from Claude Code and Codex session logs on this computer, shown in the Usage panel as a 30-day chart with all tokens, input plus output or output only. Only counts are read and kept in memory; message content never leaves the files.
- Open a web inspector (DevTools) for a Portal from its header.
- Add Studios to the Canvas panel rail: choose a diagram (architecture, user flow, data flow, components, request lifecycle, states; ink or colorful) or a document (overview, onboarding, architecture, README, API, data model, security) and an agent. The Canvas creates a native Design document or a note connected to that agent and assigns a task that tells it to read the repository and fill it.
- Export a note as a paginated PDF through the system print dialog; the markdown is sanitized before printing.
- Add Gemini CLI, Qwen Code, Aider, goose and Amp as agent providers with their official install commands in Provider Center. They run in terminal nodes and headless one-shot tasks, and start a fresh conversation whenever their terminal starts: Orkestrai does not read these CLIs' saved sessions yet, so it does not offer to resume them.
- Talk to the team from the Canvas message bar: the microphone records with a live waveform and a timer, then transcribes on this computer and either sends the words or leaves them in the field to edit. The reply to a voice message is read aloud, and a speaker button reads every reply from the chosen agent.
- Arrange a group's members on an even grid inside its frame from the group label.
- Keep the Canvas tidy after image workflows: when a workflow finishes, the workflow node and the notes that only briefed it are archived (hidden and kept) and its images gather in one arranged group beside the agent that made them. A new Archived panel in the panel rail restores anything with one click, turns the automatic tidy off and archives every finished workflow at once on boards that already piled up.
- Give the leader panel a recipient: click an agent to write to it directly (the locate button still shows it on the canvas), mention teammates by typing @ and talk to the panel by voice.
- Add a More menu to the top bar with How to use, Provider Center, Skills and MCPs, the remote workspace, Settings and importing, exporting or unloading the workspace, which used to hide inside the workspaces drawer.

### Fixed

- Stop asking the owner about lessons that need no decision. An agent that recorded a lesson moments before closing its card left it waiting for review forever, because the task was still in progress; such a lesson now becomes active when the task finishes, like any lesson from a finished task. Lessons from an agent that was removed are archived instead of waiting, since no agent recalls them again. Lessons left waiting before this change settle the same way when the app starts. Lessons from agents in Review mode and those flagged as possible rule bypasses or secrets still wait for the owner.
- Let the owner read an agent's whole notice on the Canvas. The notice at the top of an agent cut its text to one line, and Reply only focused the quick prompt; the text now wraps and opens in full with a click, Reply opens it too, See all opens the agent in Focus with its whole terminal and conversation, and Reply and See terminal work while the agent shows its conversation face.
- Show whether a message sent from the Canvas bar reached the agent. The bar said "Sent" for 2.4 seconds while the message could still wait in the agent's inbox for its turn to end; the sent message now stays above the bar as queued, delivered or replied (with a shortcut to the reply), an agent in terminal mode shows that a message from the owner is queued, and Chat messages from the owner record when they were delivered.
- Keep a message typed in an agent's own field on the Canvas in Chat. The field wrote straight into the agent's terminal, so neither the question nor the reply appeared in Chat; for an agent it now sends a direct message through the agent's inbox, like the Canvas bar, and shows it as queued until the agent receives it. A plain shell still receives the text as a command, and so does an agent whose CLI is asking something in its terminal, such as a permission or a choice.
- Stop Needs you from keeping notices nobody can act on. A message exchanged between agents while one of them was blocked opened an item, worded as a reply to the owner, that never closed; it now leaves the agent's state item alone. Items of an agent or node that was removed close with it, and those left open before this change close when the app starts.
- Let the leader decide for the team so work does not wait for the owner. In a team with a leader, a question an agent asks the owner now goes to the leader first, who decides everything technical, infrastructure, priority, ordering and scope within the approved plan with `orkestrai close-question <id> "<decision>"` (MCP tool `close_owner_question`), and brings to the owner only spending money, credentials, external publication or irreversible deletions with `orkestrai escalate-question <id> "<why>"` (MCP tool `escalate_owner_question`). Only escalated questions wait in Needs you; Chat shows every question, who decides it and who answered, and the owner can still answer any of them. The agent that asked can withdraw a question it no longer needs, and agents are told never to stop and wait for the answer. The leader also learns what the owner tells a teammate directly, including answers to questions, so it no longer asks the team what the owner decided.
- Keep an owner's message honest and visible while an agent runs a long command. A message sent during an `orkestrai heavy` run (tests, builds, load) was marked delivered by the run's heartbeat but only reached the agent at the very end of the command's output, where it was easy to miss, so the owner saw "delivered" and got no answer. Messages now stay queued during the run and are handed over with its result; messages from the owner come first and ask the agent to answer in Chat before going back to work, and the agent guide says the same. Agents also repeat in their terminal the answer they post to the owner in Chat, so both views show it.
- Let the mouse wheel scroll a busy agent's terminal again after the Canvas reconnects. The app keeps the last 256 KB of each terminal and replays it when the Canvas remounts (after Chat, Focus or an update). An agent that has produced more than that loses, from the replay, the sequences that switched it to the full-screen view with mouse reporting, so the reattached terminal treated it as a plain shell and the wheel never reached the agent. The app now remembers the modes set by output that no longer fits and restores them before the replay.
- Let floors whose work reached main by copy be removed. A leader that ported a floor's files to main in its own commit left the floor's history outside main, so cleanup refused it (`unmerged_commits_review_required`) and finished floors piled up on disk. When main's history once held every file exactly as the floor left it, even if main changed those files later, the floor now counts as integrated and can be removed; its branch keeps the commits. A floor whose only blocker is that review, because its work was ported with adaptations, can be archived by the leader after checking it (`archive: true` in `floor_cleanup`): the checkout leaves the disk and the branch keeps the commits. The leader guide says to do this instead of asking the owner.
- Stop asking the owner about lessons that only wait for their task to finish. They now wait silently and settle when the card closes; only lessons in Review mode or flagged as possible rule bypasses or secrets reach Needs you, and requests left open by earlier versions close at startup.
- Refuse a waiting or blocked status without a description. An agent that ran `orkestrai status waiting_input` to check its own state opened an empty request titled "updated" in Needs you; such a status now has to say what it needs, and a state item without a description gets a readable title.
- Make an agent's terminal and its conversation in Chat one conversation. A line the owner typed straight into an agent's terminal (on the Canvas or in Focus) and the agent's answer there never reached Chat, Focus's side panel or the phone; the line is now recorded in the agent's direct conversation as soon as it is sent, and the answer once the agent's transcript closes that turn (menu answers and slash commands stay in the terminal). The leader is told when the owner writes to a teammate that way.
- Show an agent as working when the owner sends it a line in the terminal. Every key typed cleared the terminal's waiting flag without a report, so the work that followed was never recorded and Chat kept showing the agent as idle.
- Let the leader handle teammates that are blocked, waiting or failing. In a team with a leader, a teammate's blocked state, alert or undelivered message no longer reaches the owner's Needs you or desktop notifications; the leader is told and woken to solve it, and brings to the owner only spending, credentials, external publication or irreversible deletions. A teammate's terminal dialog that waits for a key press and the leader's own requests still reach the owner, and requests earlier versions raised about teammates close at startup.
- Make the remote companion's conversation the app's Conversa. Messages an operator sent from the phone or browser went to the agent through a separate path, so they never appeared in Chat, Focus or the terminal's conversation, and the remote panel showed only its own exchanges. Remote guests that may message agents now receive the team channel and each agent's direct conversation, with questions, answers and delivery state, and post, answer and read older history in it (`chat.post`, `chat.read`); messages from older remote versions also join the agent's direct conversation. Guests without that permission receive none of it, the agents' messages to each other stay on the host, a message or decision is no longer refused because the guest's snapshot is a moment old, and commands arriving through the relay are validated before they run.
- Keep a remote terminal scrollable. It opened with the last 24 KB of output, cut without the switch that tells it the agent runs full screen with the mouse, so a working agent's terminal could not be scrolled from the phone or browser. It now opens with up to 96 KB and the modes the earlier output set.
- Keep the phone gateway running when a request carries a malformed address: it answers 400 instead of stopping.
- Send an agent's post to a Telegram or Slack chat only when it answers a message from that chat (`orkestrai post --reply-to <id>`, `replyTo` in MCP). Every post to the owner used to go to every chat that had written to the agent in the last day, private answers included.
- Accept only Telegram ids and @usernames in an agent's list of allowed senders. A sender without a username was matched by display name, which anyone can choose, so "ana" passed for @ana.
- Read external chats without skipping or repeating messages: the read position moves only after every message reached the agent, a message read again is recognized however old it is and is not handed to an agent that already got it, a message read twice at the same moment (also by a chat connection turned off and on while it was reading) is stored and handed over once, and a Slack backlog larger than one read is caught up oldest first instead of leaving the older part behind.
- Close or escalate a teammate's question only as the terminal that calls (its ORKESTRAI_AGENT_TOKEN). The shared workspace token could act as the leader by naming it; posts and questions from a live terminal are now always that terminal's.
- Keep every saved change when another one fails. A database transaction (an answer, a canvas or workspace change, a Code Graph update) shared the app's one SQLite connection with everything else, so a message or change another screen saved at that moment joined it and disappeared with its rollback. Other statements now wait for an open transaction to finish, at most 60 seconds, after which they fail as `database is locked` instead of waiting forever.
- Keep a question open when its answer cannot be recorded or queued for the agent that asked. Closing the question, saving the answer, clearing it from Needs you and queuing it in the asker's inbox now happen together or not at all, so a failed write leaves the question open and the same answer can be sent again instead of being refused as already answered; a recorded answer is already queued and survives a restart. The same holds for a leader's decision, and of two answers at the same moment only one closes the question.
- Keep a teammate's approvals, questions and reviews in Needs you when its blocked state goes to the leader; only its state warnings move.
- Count a floor as integrated only from what main gained after the floor started, file modes included. A floor that brought back an older version of a file, or made a script executable where main did not, could be removed as if main had its work.
- Keep checklists and calendars consistent across screens: each change applies to the latest items, so a screen opened earlier no longer erases what another added, and every screen shows changes made elsewhere.
- Load earlier Chat messages from the exact oldest one shown, in the app and in the remote companion; the page repeated 79 of its 80 messages, and messages written in the same millisecond as a page's oldest one were skipped.
- Copy a group in a score with its own copies of the members; the copy pointed to the original nodes, so moving or collapsing it could move them.
- Keep the selected agent when switching from the Canvas or Focus to Chat; it opened the team channel.
- Mirror a terminal answer to Chat only from a turn the agent started after the owner's line, with no tolerance; an answer from a turn begun moments earlier could be shown as the new one. A question asked again is matched to its own turn, so the reply to its earlier occurrence is never shown: by the time the transcript records for it (OpenCode included) or, where a CLI records no time (Cursor, Antigravity, Cline, Devin), only from what its transcript gained after the line was sent. When that cannot be proven, for example in a conversation Orkestrai could not read at that moment, the answer is not mirrored rather than guessed.
- Stop a loop only when its goal text appears after the loop's latest prompt was submitted in the same terminal; the phrase from an earlier run, or from earlier work while the new prompt still waited for the terminal, turned the loop off.
- Keep requests waiting for the owner readable in Chat. Once the conversation scrolled, the cards shrank into thin stripes; they now keep their height, show their whole title, and a pending lesson shows its full text instead of a preview cut mid-word (new previews end with an ellipsis). The main decision button keeps its contrast on hover, and a Needs you item opened from Chat brings the whole request into view instead of leaving the page.
- Show an agent's latest work under Recent activity in its Chat profile. The list showed the oldest eight events of the loaded window, so a task started later (such as a new naming round) never appeared; it now lists the newest first and leaves out plain working/idle flips when there is anything with substance.
- Show the whole team on the Canvas Ground floor and in the Leader panel. Agents recruited onto their own floor (git worktree) used to be visible only inside that floor, so the Ground floor and the Leader panel showed the leader alone while Chat listed everyone. Each agent still codes in its floor's worktree and now carries a chip naming the floor, which opens it; a floor view still shows only that floor's nodes, and agents copied by cloning the Ground layout stay on their floor. A node created while a floor is open now stays on that floor instead of landing on the Ground floor. New nodes are placed clear of every agent, and agents that had been laid out on top of a Ground-floor node move to a row below the board.
- Show an agent as idle again once its terminal goes quiet. Any output after a quiet spell, including the repaint after a terminal is opened or resized, used to leave it marked as working until the next keystroke; a repaint no longer counts as work, and plain shells printing server logs no longer count as working teammates.
- Show what an agent did in words everywhere (Focus, Chat, team map, phone) instead of internal codes such as `system:task_completed`.
- Keep every node of a multi-selection where it was dropped; only the one under the pointer was saved before.
- Keep a group's members inside its frame: dragging the group together with selected members no longer moves those members twice, grouping hands the selection to the new group so dragging one member moves only that member, the frame follows a member dragged past its edge and boards opened with members outside a frame refit it.
- Chat routines sit right below what the agent is doing, read their schedule in words with the next run, and routines created from Chat post each result in the conversation.
- Show images that agents post in Chat when they point at a file in the workspace, the same file the Canvas shows as an image node; agents are told to post images that way.
- Write notes in the note's ink everywhere: the formatted view, links, code, quotes and checklists are readable on every paper color, checklist items tick with a click, the editor gains a formatting bar and the color button is easy to spot.
- Show that the Canvas is opening when you come back from Focus, Chat or Settings instead of flashing the start screen.
- Reopen the Canvas right away when going back through history (back button, swipe or Cmd+[) from Settings, Focus or Chat; it used to stay on the previous page until another click because the Canvas cleared the router's history state.
- Explain Scores when there are none yet and offer to save the current selection from the panel.
- Organize the board by connections: connected agents, notes and portals stay together with the most connected node on top, groups move as one block and the layout is compact; aligned nodes stack instead of overlapping.
- Show automation recipes, including the loop recipes, in the interface language, and write their instructions in that language.
- Open mentions reliably when @ is typed in the Canvas message bar and in Chat.
- Choose the CLI when creating an agent from New agent, Recruit or a board command: the dialog lists the detected CLIs and starts from the last one used, instead of always opening the first.
- Open the floor hooks editor right under the Floors header with an explanation and examples; it used to open below the floor list, out of sight.

## 0.42.2 - 2026-10-16

### Fixed

- Select the clicked Settings section even when short sections near the bottom cannot scroll up to the sticky header. Restore direct section links after settings load, preserve native anchors, keyboard navigation and browser history, and resume scroll tracking when scrolling away, including the Windows desktop scroll container, without idle polling.

## 0.42.1 - 2026-10-15

### Fixed

- Stop the long-session renderer CPU saturation caused by the iOS Simulator screen. Chromium reports every byte an `<img>` receives to V8 as external memory until the image is destroyed, so the endless MJPEG stream of a Mobile node grew that counter for as long as the simulator was open (about 35 GB after 20 hours) and kept the Canvas in several full garbage collections per second across every core. The screen is now read with a cancellable stream and drawn frame by frame, decoding only the newest frame, so the counter stays flat and the stream stops as soon as the node leaves the view.
- Keep the live Portal page on screen during clicks, selection and other Canvas changes that do not move it; the movement preview appears only once a drag, pan or zoom actually starts. Previews are copied from the frame already on screen at its real resolution instead of a 640-pixel capture that detached the page and laid it out again, which made the Portal blink and look blurred. Agent screenshots still capture the full page.
- Show the live iOS Simulator and Android emulator screen in Mobile nodes that mounted while the Canvas was zoomed out. The node measured its viewport through the Canvas zoom transform, and zooming does not resize it, so the fitted scale stayed near zero and the screen rendered as a 1-pixel black box. The fit now uses the node's untransformed layout size.
- Share one event-driven Kanban feed per workspace instead of downloading full node payloads and task lists separately for every board every five seconds. Board pickers read only terminal/note identities, unchanged snapshots do not rebuild the UI, hidden windows suspend reconciliation, and a 30-second fallback recovers missed events.
- Reuse sanitized Markdown output by exact content in a bounded, browser-only memory cache rather than parsing and sanitizing the same notes on every refresh.
- Wake queued Portal commands immediately through scoped metadata events, with a non-overlapping 10-second fallback and bounded requests. Transient Core startup/network errors no longer generate unhandled renderer rejections. Skip movement previews while a page loads instead of logging an expected unavailable frame as an error; full agent screenshots remain strict.
- Coalesce concurrent iOS Simulator discovery and reuse results for at most five seconds, invalidating them on simulator operations. Treat collapsed/padding-only Mobile viewports as unmeasured instead of fitting a live screen to nearly zero.
- Keep periodic Computer storage maintenance running for healthy workspaces when an old project folder no longer exists. Preserve the missing workspace's unhealthy diagnostic state and strict explicit cleanup/capture errors; do not recreate or delete project data, or suppress permission, quota or symlink failures.

- Keep code-graph symbols selectable immediately after canvas zoom or graph resizing. Resize cleared Sigma's picking textures and scheduled their redraw for a later frame, briefly making a visible symbol unclickable. Redraw visible and picking buffers atomically in the settled resize frame without restoring per-viewport-frame work.

### Known limitations

- The diagnosed MJPEG external-memory GC storm is fixed; an isolated renderer spike is not proof that every workload is CPU-free. WebGL terminal rendering remains under evaluation rather than enabling an unverified GPU/context lifecycle change. OS swap and unrelated project data are not automatically deleted to free space.

## 0.42.0 - 2026-10-13

### Added

- Expose revision-checked Portal host configuration to assigned leaders and specialists in every workspace through `portal_configure_hosts` and `orkestrai canvas portal-hosts`. Validate exact hostnames, including all three loopback spellings, without changing browser state, agent grants, pauses, control or background settings. Recheck the latest profile inside the serialized ORM write and honor explicit workspace policies.
- Add a verified local macOS installer: await copying, architecture, signature and entitlement verification before replacement, require the old app/Core to exit, validate the new Core executable/version and API, and retain only one verified compact rollback outside `/Applications`. Preserve recoverable data on uncertain startup; never touch project or app data.

### Fixed

- Cache bounded 256-pixel, display-only PNG/JPEG/BMP overview bitmaps instead of repeatedly rasterizing full-size images at unreadable zoom. Keep originals mounted and use their full resolution when zoomed in, selected or reviewed; preserve aspect ratio and transparency without changing files, masters, references or agent access. Known animated/vector formats stay on their original renderer. Cache drawing happens on image load, never on viewport frames, and writes no disk cache.
- Bound native connection rasterization during canvas navigation: retain solid connections and activity colors during pan/zoom and overview, then restore decorative dashes at readable idle zoom. Skip settled offscreen connection paint while retaining selected/pinned controls and the underlying graph. This also applies to small canvases, independently of dense-node body deferral.
- Buffer TUI redraws when canvas motion, overview or document visibility actually defers terminal paint. Intersection alone no longer treats a CSS-hidden terminal as visible. Preserve ordered output, existing backlog/periodic bounds, immediate focused input and live PTYs; resume DOM writes only after stable visibility.
- Share floating-anchor calculations per immutable graph snapshot across node handles and connections, avoiding quadratic nearest-neighbor scans at highly connected leaders. Bound retention to four snapshots and invalidate on node/edge updates; verify high-degree hub dragging as well as ordinary low-degree graphs.
- Restore the same live Portal after canvas movement without depending on a pointer-up event. Remove global per-Portal animation polling on unrelated clicks; hide once using cached geometry and measure clipping only after transforms settle. Preserve page state, native input, agent access and explicit restrictions.
- Skip painting unfocused node bodies and secondary header controls while navigating a dense canvas, then restore them after 150 ms of quiet viewport geometry. At overview zoom below 0.2, defer unreadable unfocused terminal body paint while retaining the live PTY, input, output and header. Keep every node, draft, subscription and agent process alive. Exercise 208 loaded PNGs, 188 long notes and native Portal drag/zoom with lost-pointer-up regression coverage; empty-image fixtures do not establish real-world performance.
- Reuse private Portal movement previews for one second and bound them to 640 pixels instead of repeatedly detaching and recapturing native pages. Document changes invalidate the cache and stale asynchronous captures cannot replace a newer preview. Keep full agent screenshots and live native-page fidelity unchanged.
- Route targeted macOS termination through normal app shutdown so local replacement closes managed Portals and the Core rather than orphaning the server. Register only the canonical installed app; do not leave launchable rollback bundles in `/Applications`.

### Known limitations

- CPU saturation was reproduced in the canonical 0.42.0 renderer before these navigation fixes. Bounded native drag/zoom checks now show the renderer returning to low CPU after gestures, but they do not prove the entire long-session painting/GC failure resolved. Sustained-session validation remains open; this release does not claim to eliminate every CPU spike.

## 0.41.1 - 2026-10-12

### Fixed

- Default unconfigured managed Portals to background control in every workspace. Leaders and specialists can operate the same persistent page when it is outside the Canvas viewport, detached, or the app window is minimized, without another permission request. Align the shared schema, Electron surface broker, settings UI and CLI/MCP access metadata. Preserve explicit visibility-only settings, pauses, agent/host restrictions, protected fields and enabled Security gates; do not focus or replace the owner's page.
- Preserve live Portal grants and pauses when navigation or tab events save browser state. Send only changed Portal fields from the Canvas and merge serialized patches against the latest ORM record instead of replacing it with a stale renderer payload. Keep non-Portal replacement semantics unchanged.

## 0.41.0 - 2026-10-11

### Added

- Expose native Canvas inventory and revision-checked layout batches, idempotent Shell creation with background startup, and reversible note archival to leaders and specialists through CLI/MCP. These operations use the same workspace records as the UI and do not depend on Computer or macOS input permissions. Preserve assigned-task identity, workspace confinement, explicit policies and private payloads.
- Document native Canvas delivery with a guided tour in all three languages and make agent capability parity a requirement for future workspace features.

### Fixed

- Add the missing managed Shell editing and restart operations to the agent bridge: revision-checked command/cwd/title edits preserve unrelated settings without injecting into a running terminal; explicit restart checks the live session and submits startup once. Expose both operations in CLI/MCP so a wrong initial command no longer requires owner intervention.
- Stop turning a new Portal's initial URL into an automatic host restriction. Empty host lists permit credential-free HTTP(S) navigation; explicit nonempty restrictions remain exact in both the Core and Electron, including redirects. Preserve bracketed IPv6 hosts such as `[::1]` when saving Portal settings.
- Scope a leader's or specialist's reported wait and unanswered task questions to their card instead of parking other executable work. Keep fully blocked and completed boards quiet and preserve explicit workspace stops, usage limits, human drafts and uncertain-delivery protections.
- Restore Codex model and reasoning effort confirmed through terminal `/model` before cold resume or terminal reload, instead of reapplying stale node launch arguments. Read only the exact conversation and launch directory with bounded asynchronous I/O, support native and WSL transcript roots, and retain unrelated launch configuration.

### Known limitations

- Sustained high Electron renderer CPU observed after hours of use remains under investigation. This release does not claim to resolve that issue.
- Native tool availability is not functional acceptance of a project's journeys. Real authentication challenges, explicit owner restrictions and macOS permission requirements remain separate.

## 0.40.0 - 2026-10-10

### Added

- Route agent messages through a persistent per-agent inbox. A recipient in the middle of a model turn receives everything pending as one prompt at its next turn boundary, or attached to the response of any bridge call it makes, while the sender is released immediately. Answers are recorded once and routed to a waiting caller or to the asker's own inbox, so a timeout never loses a reply and a reply is never typed again into a blocked asker's terminal. Add `orkestrai inbox`, `orkestrai reply <messageId>` and the matching `inbox`/`reply` MCP tools; an explicit reply to any agent message, including a reply, reaches its sender.
- Add `orkestrai heavy -- <command>`: builds, E2E suites and packaging wait in a machine-wide queue sized by CPU, memory and free disk, renew their slot while running and release it on exit; a crashed holder's slot expires. Heavy runs pause instead of filling a nearly full disk.
- Add `orkestrai stats` (and the `stats` MCP tool) with delivery and reply latency, inbox depth, task throughput, Floors and heavy runs for the workspace.
- Document the continuous delivery use case with a guided tour in all three languages.

### Changed

- Create Floors from a snapshot of the main checkout, including uncommitted and untracked work, through a private Git index that never touches the owner's index or files. Share installed dependencies through a per-entry link farm that keeps caches such as `node_modules/.vite` per Floor. A Floor still at its creation snapshot holds no work of its own and stays removable, branch included.
- Commit a Floor's pending work when its assignee finishes the task and include the landing command in the leader notice. `floor land` commits pending Floor work, merges on a clean checkout and, when the checkout has local changes or the Floor started from a snapshot, applies only the Floor's own delta with a per-file three-way merge. Any conflict aborts before a single file is written. A successful integration whose worktree is still in use reports a pending cleanup instead of failing.
- Record every Floor landing as one commit on the current branch with exactly the Floor's files (`floor land --message` sets the subject); other staged or unstaged changes in the main checkout stay untouched. Retire an integrated Floor when its ignored artifacts are verified regenerable test reports, tool caches or logs without sensitive files. Preserve build/dist/out/target directories, symlinks, ignored data, live terminals, running processes and pending cards. When the disk is too full to create a Floor, integrated idle Floors are retired first.
- Make delivery mean landed and committed on the main checkout: the leader no longer waits for the owner to commit, land, review visually or free disk, treats owner-only capabilities as non-blocking follow-ups and keeps integrating other work while one owner decision is pending. Leader supervision now also reaches a leader that reported waiting on the owner once teammates finish work it can integrate. The Kanban is the source of truth: the leader closes each card, including its own coordination cards, as soon as its work is landed and committed, and puts owner-only checks on a separate card.
- Deliver task briefings, new-task notices, completion notices, recovery prompts and leader reminders through the inbox. Assigning work to a busy or starting agent no longer blocks the caller or reverts the task to unassigned; notices wait for an offline leader instead of being dropped. A briefing carries its coordinator (the agent who created the task, or the leader), so a specialist's reply to it reaches that coordinator.
- Remind a specialist that ended its turn with a card still in progress, idle for 10 minutes, to continue it, close it with `orkestrai task done` or report what blocks it. At most two reminders per card and terminal session, the second only after new activity; never while it reported a blocker or waiting state, has messages queued, awaits a teammate's answer, or when the emergency stop, quiet hours or usage cap apply.
- Make leader supervision progress-based: remind after card changes or new teammate blockers and results, and send at most three spaced stall reminders while a teammate waits, listing who is waiting.
- Start a fresh conversation, with a handoff of open tasks and recent statuses, for stopped agents whose transcript exceeds 256 MB (`ORKESTRAI_SESSION_ROTATE_MB`).
- Reduce the provisioned AGENTS.md bridge block by about 70% and describe the continuous delivery flow: complete work packages, specialists closing their own loop, asynchronous messages, queued heavy runs and one-call landings. Capability details remain in the bridge skill.

### Fixed

- Initialize PTYs with the canvas xterm capabilities instead of inheriting `TERM=dumb` or other outer-terminal values. Preserve explicit session overrides and forward `TERM`/`COLORTERM` to WSL; regression tests cover absent, dumb and vt100 parent terminals.
- Never attribute one agent's new conversation to another when two agents of the same provider start together in the same folder. Discovery no longer guesses between ambiguous launches; the first delivered prompt confirmed in an agent's own transcript binds its conversation and ends any guess.
- Reconcile late provider confirmations from the transcript instead of reporting a delivered message as failed, and requeue attempts that never reached the provider without sending duplicates. A prompt submitted to a live terminal is never typed again, even when its provider records the turn late; it is marked delivered without proof instead.
- Keep the saved conversation of Claude agents working in a Floor when a workspace opens. Resumability was checked in the workspace folder instead of the Floor folder where Claude stores the conversation, so every app start discarded it and the agent started over without its context.
- Stop agents from inheriting the session of an outer Claude Code or Codex that launched Orkestrai (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, the messaging socket and token, `CODEX_SANDBOX` and related variables). Inherited, Claude agents ran as children of that session, stopped persisting their own transcripts (breaking delivery confirmation, reply capture and resume) and received its messaging token. User configuration such as `CLAUDE_CODE_USE_BEDROCK` and `CODEX_HOME` is kept.
- Stop holding messages forever for an agent whose previous turn was cut off when the app quit or crashed. A resumed CLI starts idle without closing that turn, so its transcript looked busy indefinitely; a turn whose recorded activity predates the live process no longer blocks inbox delivery or leader supervision. Asking an agent that never saved a conversation now starts a fresh session, as assigning a task does, instead of failing the message. An agent cut off mid-task by a quit, crash or update is told to continue its card when its terminal comes back, but only when its transcript proves the turn died with the previous process. When the canvas resume prompt also lists that card, whichever reaches the terminal first covers it, so the agent is not told twice.
- Stop running `orkestrai heavy` builds and suites when free disk space drops below 1 GB. The queue already kept new runs from starting below 2 GB, but a run that was already writing could still fill the disk and crash the machine; the wrapper now ends its command tree at the next heartbeat and the owner gets an attention item.
- Stop `orkestrai heavy` runs whose agent died with Orkestrai. An orphaned build or E2E suite kept running outside the machine queue, competing with the run the resumed agent starts again; the wrapper now ends the command tree and releases its slot within seconds of losing its caller.
- Keep panning and zooming large canvases smooth: edges, the code graph and off-screen terminals react once the viewport settles instead of on every frame, so hundreds of connections no longer recompute or switch rendering mode while the canvas moves. Portal nodes no longer measure occlusion or send native layout updates on every frame while the canvas moves; the native view stays behind its preview until movement stops.
- Refuse a Floor landing that would write through a symbolic link in the main checkout, so integration can never change files outside the workspace. Retire an integrated Floor's ignored files only when they are regenerable: test reports, tool caches and logs without secret-like names, and dependencies next to a lockfile; folders such as build, dist, out or target and any ignored .env keep the Floor.
- Keep the Floor and report the error when a repository hook refuses the landing commit; landing again records the files already applied, including deletions already staged, and the Floors panel shows the refusal. Landing also carries executable-bit changes made in the Floor and treats every path literally, so a name such as `config[ab].env` can never pull an ignored private file like `configa.env` into the commit.
- Return from `ask` within seconds once the message is placed; the answer arrives in the asker's inbox, and `--timeout` waits longer only when a caller really must block. An answer whose forward to the asker could not be written is forwarded exactly once on retry or by the dispatcher, which pages through every pending forward, keeps retrying after a failed lookup and never clears a forward that failed while a recovery pass was running, and reply capture after a restart covers every question of a delivery batch.
- End only the command's own process tree when `orkestrai heavy` stops a run, never its process group. A run whose reservation was lost is reinstated when a slot is free and stopped otherwise, so the machine never runs more heavy commands than its slots.
- Deliver each agent's inbox independently (up to six terminal deliveries at once), record and forward concurrent answers to one message exactly once, and keep capturing answers to questions delivered before an app restart without typing them again.
- Keep a message transport failure from marking the recipient as errored, which hid its progress and paused leader supervision. The owner still gets an attention item for the undelivered message.
- Stop painting off-screen terminals (output is written when they return to view, with a bounded background flush), pause the device stream while hidden and defer off-screen note rendering.
- Limit and periodically truncate the SQLite WAL, compact large amounts of free pages at startup when the disk has room, and write startup migration backups with `VACUUM INTO` so they contain only live pages.
- Track terminal input controls incrementally across chunks so cursor, focus, mouse and color replies cannot create phantom human drafts and stall queued agent handoffs. Keep genuine drafts, exact provider receipts and uncertain-submission protections intact; bound malformed control sequences without retaining their contents.
- Highlight only actual agent-to-agent connections during message delivery. Human and system prompts no longer animate every note and image connected to their recipient, and repeated activity events preserve unchanged graph snapshots. Very large canvases in automatic rendering mode retain activity colors without continuous SVG dash repainting.

### Security

- Override Handlebars to the official 4.7.10 patch for Postman and Bruno without downgrading their runtimes. Reject malformed compiler ASTs and forbidden constructor lookups, escape inline precompiled script terminators, and preserve ordinary API Client visualizations. Keep the complete dependency audit gate enabled.

## 0.39.3 - 2026-10-08

### Fixed

- Keep automatic leader supervision silent when no unarchived `todo`/`doing` cards remain, even with active Floors awaiting cleanup or branch promotion. Worktrees alone no longer trigger model turns or keep an on-demand leader awake; maintenance still requires an explicit authorized task.
- Persist a semantic board fingerprint with each supervision receipt. Send at most one reminder for unchanged work across Core and terminal restarts, ignoring timestamp-only updates and card ordering. Meaningful task changes can trigger a new guarded reminder after the existing cooldown; cancel queued context if the board changes before delivery. Preserve provider completion checks, uncertain-delivery protection, human blockers, pauses and quota limits.
- Replace the repeated long supervision checklist with a compact reminder and at most five shortened card summaries. Track the full pending board for deduplication, including cards outside the sample. Regression tests reproduce five hours of unchanged work without repeated prompts and verify completed boards, active Floors, restarts, changed tasks and stale delivery cancellation.

### Security

- Update http-cache-semantics to 4.3.0, Joi to 17.13.8 and source-map-js to 1.2.2. Use global-agent 4.1.3 with a tested legacy Electron downloader proxy bootstrap, removing the vulnerable sprintf-js chain. Replace patch-package's vulnerable braces dependency chain with a confined jsdiff 9.0.0 patch runner that verifies package versions and exact before/after SHA-256 hashes for all eight existing patched files before writing, preserves LF/CRLF and idempotence, and stages atomic replacements without truncating modules on disk exhaustion. Keep every existing patch and the full npm audit gate; do not suppress advisories or invent an upstream fix.

## 0.39.2 - 2026-10-02

### Fixed

- Repair incomplete historical workspace-group schemas instead of treating missing ordering columns as incompatible. Add recoverable parent, ordering and timestamp columns and the missing index only after validating existing definitions; retain legacy application-managed parent relationships, saved rows and unrelated workspace columns. Restore missing collapsed state through its historical migration. Never recreate tables, invent identities or silently clear unresolved references.
- Include bounded schema-only expected/actual metadata in startup validation errors without logging row values or arbitrary defaults. Test independent DDL from the reported database, the complete historical migration chain, backup preservation and rollback; verify startup of the signed Intel macOS package against that legacy fixture before uploading installers.

### Security

- Reject extra nested RSA DigestAlgorithm elements in node-forge using the reviewed patch from upstream pull request #1152, pinned by immutable commit and SHA-512 archive integrity; additionally require present NULL parameters to be empty through a local install-time patch. The upstream patch is not yet an official release. Preserve the current Postman runtime and full dependency audit policy; independently test malformed and valid signatures, private-key imports and the packaged dependency.

## 0.39.1 - 2026-10-01

### Fixed

- Resume the three historical workspace-group migrations after an interrupted upgrade. Validate existing columns, foreign keys and indexes, preserve saved data, restore a missing index or column, and refuse incompatible schemas rather than silently marking them complete.
- Commit pending desktop SQLite migrations and their history atomically. Before changing an existing database, create and verify a private, standalone backup including committed WAL data; retain only the newest completed automatic backup and avoid making another copy when no migrations are pending. Explicitly install the exact Electron/CPU SQLite prebuild even when packaging strips native build descriptors.
- Keep update discovery independent of server startup. If the internal server fails, offer a native, localized recovery dialog with download, retry and logs instead of silently exiting; detect child exits promptly and safely close an already-destroyed splash.
- Use the secondary-text token for Control Center activity category badges instead of inheriting muted text over a tinted surface. Keep populated activity readable in both light and dark themes, with deterministic accessibility coverage.

### Changed

- Reuse the portable production bundle that passed CI and E2E for the exact release commit, verifying provenance, lockfile and every file hash instead of repeating the web build on each OS. Pin lockfile checkouts to LF on every OS and test Windows-style Git conversion without relaxing exact hash verification. Native dependencies remain target-specific. Build, sign and notarize Apple Silicon and Intel macOS installers on independent concurrent runners; validate and combine their updater manifests before publication, preserving all signing, notarization and artifact-integrity gates.

## 0.39.0 - 2026-10-01

### Added

- Audit all managed Floors in one native `floor_audit` call and retire explicitly selected, integrated, clean and unused worktrees through revision-bound `floor_cleanup`. Batch cleanup authenticates the live assigned agent, retains branches and reports each preserved floor separately. Ignored files, local edits, untracked files, `assume-unchanged`/`skip-worktree` index flags, pending tasks and live terminals block cleanup; non-ancestor branches require review even when their patches may have been cherry-picked.

### Fixed

- Stop force-removing Floor worktrees or suppressing Git errors. Preserve floor nodes until worktree removal succeeds, keep failed retirements visible, report merge-tree conflicts from nonzero exits, and confine Floor operations to their workspace and managed paths.
- Confirm Floor removal in the panel, surface refusals and branch-retention warnings in an accessible alert, and distinguish clean or unavailable Git state from a verified merge preview.
- Bound Floor Git concurrency to four processes across audit and overview requests; coalesce overlapping reads instead of starting duplicate scans.
- Remove the extra 90-second transcript wait after the configured reply deadline. Partial provider turns remain unconfirmed, cancellations interrupt polling, and uncertain deliveries are never resent automatically.
- Return newly created Kanban cards without waiting for a busy leader's terminal to accept their notification; track queued, delivered and failed notification receipts separately without losing the card.
- Include active Floor integration/retirement in idle-leader supervision after Kanban cards finish. Supply task details in reminders and eliminate mandatory repeated status, usage and memory preflights for deterministic maintenance; existing pause, quota, human-input and delivery safeguards remain in force.
- Rebuild the copied SQLite dependency for each package's exact Electron version and CPU before signing, and verify its exported ABI entry point. Stale Node rebuild markers can no longer produce an installer with an incompatible SQLite runtime.

### Security

- Patch newly reported dependency advisories with axios 1.20.0, DOMPurify 3.4.16, fast-uri 3.1.8, ip-address 10.7.2 and moment 2.31.0. Update brace-expansion within its existing 1.x, 2.x and 5.x dependency branches to 1.1.21, 2.1.7 and 5.0.12, preserving the parent packages' major-version contracts.

## 0.38.0 - 2026-09-29

### Added

- Supervise idle workspace leaders while unarchived Kanban cards remain in `todo` or `doing`. The Core checks every 15 seconds, requires two minutes of inactivity and a completed provider turn (or an explicit completion signal), and records reminders at least five minutes apart in Control Center. Completed boards stay quiet. Suspension, emergency stop, operating windows, provider quotas, human drafts, permission requests, restricted companions, and pending deliveries remain guarded; uncertain submissions are not blindly retried.

### Fixed

- Preserve the live Portal document during SPA route, query, hash and history changes. Same-document navigation no longer triggers detached preview captures or synthetic full-load events that make the page flash; explicit navigation still loads normally.
- Avoid native FSEvents crashes under file-descriptor pressure on macOS by polling Code Intelligence source metadata. Exclude nested `.orkestrai` Floors and review copies from scans and watchers while preserving explicitly approved roots. Filesystem exhaustion now closes each watcher once, backs off progressively and switches to polling, while agent reads still refresh an unwatched graph.

### Changed

- Update reviewed development dependencies from Dependabot #54, including Electron 42 patch releases, Svelte, Paraglide, icons and YAML tooling. Keep the existing Electron major version and native ABI.
- Integrate reviewed production dependency updates from Dependabot #57 for storage, parsers, UI components, queues, native graphics, the pinned Cua SDK and embedded voice.

### Security

- Patch transitive fast-uri to 3.1.7, ip-address to 10.5.1 and undici 6 to 6.28.1 to address the reported URI parsing/serialization, IPv6 classification and WebSocket decompression advisories. Preserve the existing undici 7 runtime.

## 0.37.0 - 2026-09-27

### Added

- Native fal.ai audio workflows for music, speech, dialogue and sound effects in Canvas and Workbench, with a searchable audio catalog, model-specific controls, workspace references and playable/downloadable output nodes.
- Shared encrypted accounts, model permissions, cost previews, budget reservations, durable queue and agent CLI/MCP access. Audio files remain in the configured project, defaulting to `generated/audio`, and can feed compatible audio/video workflows.
- Literal speech is isolated from production notes and camera directions. Estimate character/duration and per-audio billing (including MiniMax's `audios` unit), and reject unsupported raw audio before submission. Existing Codex image workflows and video defaults remain unchanged.
- Use audio-specific generation controls and distinguish provider output-access failures from generation errors. Download retries preserve the paid result and never resubmit it or make private media public.
- Let workspace owners explicitly choose private fal outputs or link-accessible outputs with a requested one-hour expiration. Pin that choice to cost previews and queued runs, keep references private, reject changed permissions before submission, and show provider request IDs for failed deliveries.

### Fixed

- Let agents complete authorized logins in the same Portal with write-only password entry over HTTPS or loopback. Keep credentials out of snapshots, captures and audit records; retain explicit security gates, private-field and OTP protections.
- Restore the previously attached virtual mobile device and its existing Canvas node after restarting the Core, without waking suspended workspaces, taking devices from other workspaces or bypassing physical-device confirmation.
- Avoid competing native/compositor screenshots and recover transient Portal presentation failures without requiring another resize.
- Keep implementation delegated to specialists while the leader coordinates and reviews. Automatic leader assignments require explicit coordination/review intent; assigned tasks are dispatched once, without a duplicate ask. Approved scope includes routine work on owned development servers, preserving budgets and security gates.
- Reduce terminal input stalls through asynchronous, revision-cached transcript lookup, bounded unsent delivery queues, coalesced Canvas updates, stable unchanged nodes, same-size PTY resize suppression and WebSocket reconnection to the existing session. Quick prompts use the shared delivery path, retain failed drafts and display errors.
- Recognize Claude's position-rendered composer and bracketed-paste transcripts. Frame automatic terminal pastes explicitly and require exact transcript acceptance on macOS as well as Windows/WSL before acknowledging supported providers; uncertain deliveries cannot concatenate another task into the pending draft.
- Allow busy providers time to persist queued prompts and recover the terminal delivery queue when exact confirmation arrives after a caller timeout, without replaying the message.
- Resume saved agent conversations for structured messages after restart, including terminals on off-screen Floors, without requiring the user to open that Floor first. Suspended workspaces remain stopped and raw terminal commands are never replayed into a replacement session.
- A verified delivery awaiting a reply no longer reports a broken transcript or asks users to reload a busy leader; CLI output distinguishes delivery from a confirmed conversation without encouraging duplicate submission.
- Preserve complete CLI JSON output in pipes, distinguish unchanged task assignments from actual dispatches, and expose explicit task redispatch through MCP. Preserve semantic blockers in Control Center until an explicit state change instead of clearing them on terminal redraws.
- Restore assigned work for freshly opened recruits with free-form specialties, without requiring an unrelated saved role template. Explicit application of a missing saved role still reports an error.
- Create or reuse the visible Mobile Canvas node when attaching a simulator, without restarting an already attached session. Keep physical-device confirmation unchanged.
- Bound stalled native Portal captures and renderer commands, reject expired queued actions, and report failed page loads instead of treating blank error pages as successful reads. Allow explicit navigation to recover without duplicating uncertain actions.
- Drain pending native Portal operations and persist browser cookies before shutdown; reject late requests instead of recreating tabs while the application is closing.
- Restore authenticated Computer inspection and isolate evidence-retention failures per workspace so an unavailable old project directory cannot stop cleanup or capture for other projects.

## 0.36.3 - 2026-09-26

### Fixed

- Keep Portal pages behind Canvas sidebars, toolbars and responsive-device dropdowns after dragging stops. Observe nested menus and restore the same browser session when they close. Origin-clipped pages use the in-node preview until fully back inside the visible area; right/bottom clipping remains interactive.
- Separate Canvas scale from the website viewport and browser zoom. Preserve responsive breakpoints, pixel density, scrolling and same-origin Portal independence; only node resizing or the responsive controls change the page dimensions.
- Capture the complete logical Portal viewport, including its current scroll position and protected-field masks, instead of a clipped Canvas fragment.
- Prevent Portal flashes and oversized page frames during zoom and at idle. Detach screenshot-only native resizes from the visible hierarchy, serialize captures, wait for the restored compositor frame, and stop treating agent reads or title changes as page reloads.
- Prevent a native Electron crash when opening or inspecting a newly created Portal. Keep native sizing separate from device emulation, wait for document readiness, recover after failed navigation or renderer loss, and discard captures taken across document changes.

## 0.36.2 - 2026-09-26

### Fixed

- Keep nodes visible when deletion fails and remove only server-confirmed deletions, including partial selections. Roll back connected-edge deletion if node deletion fails.
- Separate live Canvas media from preserved generation history in agent image/video workflow reads. Historical paths require an explicit history query; removing a media node does not delete its project file or authorize automatic reuse.
- Let assigned agents add existing edited project videos, including local montage renders, as playable Canvas nodes through the authenticated CLI/MCP bridge without regenerating, uploading or moving the files. Validate file format, size and optional hash, preserve project boundaries and reuse existing nodes on retries.
- Expose the configured project folder in agent inventory and video capabilities, with distinct host and WSL paths. Clarify that briefs, prompts, montage sources, renders and final deliverables belong inside that root by default; changing terminal directories does not change the authenticated workspace.

## 0.36.1 - 2026-09-26

### Fixed

- Restore normal Portal use for workspace agents without requiring an enforcing autonomy policy or an assigned task. New and unconfigured Portals are available to the whole team, including new recruits; explicit access lists, manual/read-only modes, pauses, protected fields, enabled policies and audit trails remain in force.
- Import dropped MP4, M4V, MOV, WebM and MKV files up to 64 MB as native Video nodes with playback and reusable workflow references, instead of unsupported knowledge documents. Preserve original bytes and existing provider permission gates.
- Keep Portal pages behind Canvas controls and aligned during drag, pan, zoom and resize. Show an in-node preview during movement, then restore the same live page without reloading its session.

## 0.36.0 - 2026-09-24

### Added

- Drag creation tools from the Canvas dock to place nodes, and drag Workbench sidebar items into a chosen pane. Reorder flow steps, sequence clips, design layers/pages and collection-runner requests directly.
- Start an empty workspace with one-click actions, see image executor readiness before generating, and drop references directly onto empty image nodes.

### Changed

- Refresh Canvas and Workbench with consistent node frames, grouped tools, clearer navigation, readable tabs, compact usage meters and keyboard-accessible row actions.
- Redesign the native Design editor toolbar, layer tree, selection controls and property panels, including color swatches, layout controls and multi-selection alignment/Boolean actions.
- Unify menus, dialogs, focus indicators, theme-aware surfaces and reduced-motion behavior. Improve compact text, contrast, selected states and recovery messages across app tools.
- Simplify Settings and Provider Center with labeled controls, live sliders, switches and segmented selectors. Improve command search and documentation navigation.
- Refine terminal voice controls, notes, Kanban, Git, portals, API collections, creative workflows, automation nodes and Workbench hubs without changing their existing data or agent contracts.
- Guide Remote connections with explicit steps, status and recovery hints, and keep sharing controls and connected workspace views consistent.
- Update the website and project READMEs with real app recordings and refreshed product showcases.

### Fixed

- Accept tool, file and character drops on the empty Canvas, keep Flow execution controls reachable, and restore code graph indexing controls.
- Prevent clipped collection-runner footers, Git file lists and compact device panels; keep Design selection controls and property values visible.
- Restore selected permission/scope states, icon-only control tooltips and readable badges across themes; distinguish unavailable usage data from healthy status.
- Keep Remote responsive when a shared workspace contains a huddle, and correct misleading control labels, translations and empty-state actions.

## 0.35.0 - 2026-09-24

### Added

- Read scanned and mixed PDF pages in Second Brain with offline, embedded English, Portuguese and Spanish OCR. Preserve original documents, page citations, hashes and the same search/read tools for agents; automatically reindex previously imported scans.
- Identify OCR passages, recognition confidence, encrypted documents and incomplete pages in Canvas and Workbench. Isolate extraction in a bounded subprocess, preserve partial results on timeout, and clean temporary language files without retaining page images. Normalize bundled PDF resource paths for Windows, macOS and Linux.

## 0.34.0 - 2026-09-23

### Added

- Add a native Second Brain with searchable workspace notes, tasks, sourced memories and imported documents, cited passages, tags, explicit links and a knowledge graph in Canvas and Workbench.
- Explore knowledge as a colored 2D/3D network with force layout, draggable sources, readable hover details, neighborhood highlighting, zoom, focus, filtering and fullscreen. Apply workspace and linked-file changes live without resetting the camera or existing positions; keep hover and pinch gestures available across labels, preserve hover after dragging, and suspend hidden views and idle rendering.
- Drop PDF, Markdown, XLSX, CSV and other files onto Canvas as connectable document nodes. Preserve originals, extract supported formats locally in bounded workers, track freshness and expose unavailable or partial extraction explicitly.
- Retain sourced procedural lessons per named agent across sessions and provider changes. Add automatic, review-first and off modes, task reflection, bounded relevant recall, revisioned owner decisions and matching CLI/MCP tools without changing roles, security grants or model weights.

## 0.33.0 - 2026-09-23

### Added

- Add explicit BytePlus ModelArk and Higgsfield video providers alongside fal.ai, with provider-specific contracts, encrypted vault accounts and persistent queue routing. Existing fal and Codex image workflows remain compatible.
- Select matching providers, accounts and models in Canvas, Workbench and CLI/MCP. Review dated public rates or configured Higgsfield account quotes before generating; retain budget, grant and idempotency safeguards.
- Preserve required references and locked characters across explicit provider changes, and document provider-specific upload and cancellation limits through translated guides and onboarding.

### Fixed

- Stop elastic connections after settling instead of restarting their own animation. Bound non-converging physics, reuse adjacency indexes and defer offscreen image/workflow painting without unloading agents or changing source files.
- Show named video references and previews for canvas nodes and standalone project files. Browse project media, expand a reference preview, and keep paths/API mappings under technical details without changing agent bindings. Align account/model controls.

## 0.32.0 - 2026-09-19

### Added

- Assemble native video sequences with ordered, hash-pinned clips, non-destructive trims, captions, audio levels and local H.264/AAC export. Download a verified encoder on demand, preserve source media, cancel bounded jobs and expose the same revisioned commands in Canvas, Workbench and CLI/MCP.
- Save reusable, versioned storyboard workflows with named character/reference inputs, production scripts and output formats. Recreate editable native nodes without copying run history or paid authority, and inspect the actual image/video queue with guarded cancellation and download recovery.
- Save versioned brand kits with palettes, frozen logos/products/style references and communication rules. Reuse approved kits as connected native nodes across workspaces without transferring accounts, secrets or grants; agents share the same revisioned commands.
- Direct framing, camera angle, movement and pace in storyboards and video drafts. Preserve shot, references and voice across model changes, and reject unsupported scene durations instead of silently shortening them.
- Add contextual image variation, genuine-alpha background removal, annotated changes and animation drafts. Preserve originals and frozen source lineage through the existing Codex image and fal video workflows.
- Compare image and video variants with synchronized playback and immutable, hash-bound review history. Changed files invalidate approval; agents can propose but cannot self-approve.
- Plan native storyboards with ordered scenes, dialogue, locked character selections, references and connected image/video drafts in Canvas and Workbench. UI and agents share revision guards, recoverable missing inputs and stale-scene indicators without automatic paid execution or deleting delivered files.
- Create native fal.ai video workflows in Canvas and Workbench with searchable discovery of the complete published video catalog, including Seedance 2.5. Official endpoint contracts drive typed parameters, nested inputs and multiple image/video/audio references. Existing Wan/Kling drafts and Codex subscription image workflows remain compatible.
- Configure encrypted desktop credentials, workspace opt-in, permitted models, agent access, external-data consent, cost reservations and concurrency. Preview outgoing data and estimates before paid execution, subject to workspace security gates.
- Save owner-approved character versions with immutable, fingerprinted appearance and voice references. Drag characters from the shared library into another workspace to copy their complete reference bundle without copying credentials or permissions; bind the exact version to video scenes through UI or agents. Preview master images and voice, match compatible inputs automatically, and insert named references without silently dropping assets or changing identities.
- Resume persistent video jobs without duplicate submissions, cancel tracked work, recover downloads and retain native video/audio outputs in the workspace with hashes and reusable nodes. Each output rechecks filesystem and network permissions. Agents use the same revisioned CLI/MCP contract; guided documentation and onboarding cover Codex/GPT Image storyboards followed by fal video, including model-specific speech and sound controls without generating images on fal.

### Fixed

- Update the serialization dependency to fix denial of service from malformed input.
- Wait for Claude's message composer before sending initial roles, Kanban tasks or automatic Enter. Keep workspace trust confirmation under human control instead of accidentally selecting `No, exit`, and do not claim delivery when startup readiness times out.
- Keep character production notes and approval/version provenance out of generation prompts; separate casting instructions from scene dialogue while preserving immutable reference history.
- Preserve provider descriptions, examples and defaults in model contracts for both users and agents. Add nested input controls, visible prompt-rewriting warnings, explicit legacy-draft expansion and unsupported-parameter feedback after model changes. Compare account-specific base rates and billing units in the model picker without submitting paid jobs; configured estimates and budget gates remain required.
- Isolate creative forms per mounted dialog so restoring several Canvas nodes cannot reuse character, account, policy, brand or recipe form identifiers. Keep provider settings scrollable with account selection, tabs and actions fixed, including compact windows.
- Reserve character image and voice inputs when attaching scene media so the editor offers the next available model slots without conflicting with approved identities.
- Close the video encoder confirmation after approval so the completed download cannot leave the sequence editor blocked behind an overlay.
- Declare exact workspace media response sizes so voice reference previews can determine their duration without waiting for playback to finish.
- Keep searchable model and reference menus inside the viewport, including workflow inputs near the bottom of a dialog.
- Delete workspace-bound policies, audit records, integration events and tools in dependency order without leaving a partially removed Canvas; preserve unrelated workspaces and project files.
- Require a protected operating-system credential store and preserve existing credentials when the vault file is unreadable or malformed.
- Find curated skills by spaced or hyphenated names even when the online registry is unavailable.
- Keep video account settings read-only until loading completes so delayed responses cannot overwrite edits or validation feedback. Keep creative dialog edits and selections stable during workspace refreshes.
- Treat provider-rejected video generation as a failed run rather than a recoverable download, retaining its budget reservation without automatically submitting another paid request.

## 0.31.5 - 2026-09-16

### Fixed

- Align terminal text selection and mouse coordinates with Canvas zoom, including word selection, dragging, display scaling and restored terminals.
- Serialize agent message delivery without blocking other senders for an entire model response; route reciprocal agent messages to waiting callers and preserve exact reply attribution. Recognize Claude prompts absorbed into an active turn and keep valid completion reports available to the leader.

## 0.31.4 - 2026-09-16

### Fixed

- Preserve exact agent conversation identities when restoring terminals instead of rediscovering another modified transcript. Recovery, reload, transfer and dismissal cannot adopt or stop a PTY owned by a different agent; fresh Codex discovery rejects conversations created before the new terminal.
- Recheck terminal ownership after asynchronous launch preparation so simultaneous wake requests cannot start duplicate writers for the same conversation.
- Keep dependency folders and generated build output out of code indexing, including nested repositories, and select oversized file sets deterministically. This prevents repeated large database rewrites from freezing terminals and delaying microphone startup.
- Make dictation startup and transcription cancellable from the microphone control in Canvas and Workbench, stop capture promptly, and reject late results after cancellation or navigation. Bound startup to 15 seconds, transcription to three minutes, and automatically finish recording after 15 minutes.

## 0.31.3 - 2026-09-16

### Fixed

- Restore agent-requested opening of project and generated-image folders in the system file manager without requiring Computer Control or screen permissions. The dedicated bridge action confines paths to the workspace or approved repositories, authenticates the agent, records an audit trail, and preserves explicit security restrictions.

## 0.31.2 - 2026-09-16

### Fixed

- Restore copying and moving Canvas selections between workspaces, including large selections of 59 nodes, while preserving internal connections and relative positions. Invalid requests are rejected before changing nodes, with clearer validation feedback.
- Restore external file drops: images dropped on empty Canvas become separate persistent reference nodes, while files dropped on an agent become prompt attachments without sending automatically. Recognize protected file drags before drop and preserve every input while uploading.
- Save numeric Design edits only once on Enter and wait for pending saves before applying layout, avoiding duplicate revision conflicts.

## 0.31.1 - 2026-09-16

### Fixed

- Recognize forwarded desktop messages and media captions from the authorized contact so companions receive their events instead of silently waiting. Preserve message identity and duplicate protection; downloading or transcribing attachments still requires separate authorization.

## 0.31.0 - 2026-09-16

### Added

- Monitor authorized desktop conversations in the background and wake the Canvas agent when new messages arrive. On macOS, optional automatic navigation reopens the approved contact.

- Process incoming messages in persistent batches, including after reopening a chat, with complete-draft verification, duplicate-send protection and recovery for interrupted composition.

- Configure each companion's persona, language and voice, with optional private conversation memory, sourced preferences, retention controls and deletion.

- Let agents create and manage task-linked calendar schedules for reminders and reports, with timezones, recurrence and missed-run handling.

- Configure native photo and file delivery, authorized incoming audio transcription, 30 local TTS voice presets and audio playback in the Workbench. Media controls depend on the supported application; synthesized audio is an attachment, not a native voice note.

- Keep desktop access scoped to approved applications and contacts, with publication safeguards, auditable actions and automatic cleanup of temporary captures and attachments.

### Fixed

- Improve Computer panel reliability, permission feedback and observation controls across Canvas and Workbench. Package the native desktop runtime for each installer architecture.

- Update runtime and UI dependencies, harden integration delivery against duplicate retries, and improve the contracts and validation for agent-created tools.

## 0.30.0 - 2026-09-11

### Added And Fixed

- Signed macOS apps and helpers now include microphone and Apple Events entitlements. Local packaging and release CI verify the actual signed permissions, not only signature validity and notarization. The STT model is unchanged.

- Agents can prepare and connect the workspace Computer node, create their own assigned task without self-dispatch, and open or reuse an approved native application through CLI and MCP. Existing browser windows keep their signed-in session.

- Preparation inherits only an existing bounded Computer/app grant and never reactivates an owner-paused node. Application identifiers can be authorized before an app opens, and closed authorized apps remain visible and revocable.

- Computer Control uses stable native macOS window IDs, rejects stale or ambiguous windows, verifies focus before input, serializes host input across workspaces, and blocks automatic replay after a possibly partial failure.

- Declared email/publication, purchase, credential, or destructive risks use the existing Security gates before native input. Approval is bound to the exact request and attempt. Pixel-only actions still require correct risk classification by the agent.

- Native SecretRef delivery suppresses echoed process output and errors; screenshot storage and reads reject paths that escape the workspace through symlinks. Typed content stays out of audit metadata.

- Computer state and agent captures refresh in Canvas and Workbench without manual reload. Readiness reflects activation and OS permission. Manual typing stays bound to the selected allowed window; stored captures are read-only evidence, not stale click maps.

- Computer inventory collapses identical native window/display records and excludes conflicting identities. Duplicate macOS Finder records no longer crash rendering or leave the loading indicator stuck; failed loads offer retry, and refresh keeps the existing panel visible.

- Flow execution waits for pending step edits to be saved in Canvas and Workbench. Failed saves prevent execution instead of starting with stale or missing steps.

- Native desktop adapters correct Linux window/PID discovery, Windows PowerShell argument handling, literal text and shortcuts, and macOS display coordinates and capture bounds. Windows desktop commands load only built-in PowerShell modules and preserve argument boundaries. Launch uses registered applications; unsupported targets fail explicitly.

- Microphone access is limited to the real app renderer and exact local origin, and the Settings input meter resumes a suspended audio context. Documentation and the guided desktop use case now start from a natural-language agent request, including Remote.

## 0.29.0 - 2026-09-10

### Added

- The visible Portal and agent executor now share one native page, including
  browser tabs and authenticated state. Per-agent read/interact grants, a
  visible-first default, explicit background opt-in, and immediate pause are
  available in the Portal settings.
- Preauthorized agents can publish bounded browser, transform, HTTP, and
  integration tools after fixture, capability, destination, and limit checks.
  Workspace commands still require owner publication. Browser tool sequences
  persist completed steps and resume gated runs with the same revision and key.
- Security exposes expandable, live audit details and a latched emergency stop.
  Webhook editors display the full local endpoint and its ingress boundary.
- The local Orkestrai Core can now remain active in the system tray after every
  window closes, start silently when the user signs in, expose authenticated
  health metadata, and restart independently from the desktop window.
- Automation runs are now durable database-backed jobs with renewable leases,
  checkpoints, bounded exponential retries, cancellation, dead-letter state,
  and replay. Prompt actions start or resume their target agent when needed.
- Provider terminals now support interactive, on-demand, and persistent
  lifecycles. The background Core supervises persistent processes, on-demand
  agents sleep after true inactivity, and per-agent concurrency and provider
  usage caps guard unattended work without blocking a manual wake.
- Portal is now a Core-managed browser with persistent workspace or private
  profiles, host allowlists, confined files, semantic references, typed browser
  operations, durable automation actions, and attributed Control Center evidence.
- Workspaces now have an autonomy security plane with standing capability,
  filesystem, network, schedule, and concurrency grants; explicit high-risk
  approval gates; immediate emergency stop; encrypted OS-backed SecretRefs with
  integration, operation, and destination bindings; and an exportable
  hash-chained audit that distinguishes exact brokered actions from inferred
  free-shell effects.
- Automations now includes a native Integration Center for Gmail, Slack,
  Telegram, WhatsApp, GitHub, and HTTPS webhooks. Accounts expose only
  explicitly granted operations to agents; OAuth and API credentials remain
  behind destination-bound SecretRefs, while idempotent executions and bounded
  event history support unattended notifications, inbox work, and report
  delivery without persisting message contents or resolved secrets.
- A native Computer node now inventories and controls explicitly approved
  desktop applications on macOS, Windows, and supported Linux X11 sessions.
  Agents use typed, task-bound, idempotent focus, click, type, shortcut, wait,
  and screenshot operations with bounded evidence retention and audit records
  that never persist typed content. A destination-bound SecretRef can be typed
  directly on macOS and Windows through the trusted executor without exposing
  its value to the agent or to process arguments. Linux X11 refuses secret
  typing until an equivalent protected input channel is available.
- Tool Workshop now lets users and task-assigned agents create versioned
  workspace tools from connected integrations, bounded HTTP requests,
  deterministic transforms, and confined workspace commands. Drafts support
  JSON input/output contracts, fixtures, dry runs, immutable publication,
  revision history, rollback, idempotent execution, durable Automation actions,
  Canvas and Workbench access, and MCP/CLI control. SecretRefs must be bound to
  the exact tool operation and destination before publication. The owner can
  publish tools or explicitly authorize bounded automatic publication.

### Fixed

- Background schedulers wait for database migrations on first launch and retry
  transient database failures without crashing the Core.
- RPM packages no longer ship `/usr/lib/.build-id` symlinks that conflict with
  other Electron applications on Fedora/RHEL. Linux release validation checks
  the generated RPM file list before upload.
- Updated the transitive Joi and js-yaml parsers to patched compatible versions
  and verified a clean dependency security audit.
- Tool Workshop forms keep independent identities when Canvas and side panels
  are open together, and browser executors display their correct label.
- Portal surfaces follow Canvas geometry changes without 100 ms polling,
  repeated tab hiding, or unnecessary page zoom resets during movement.
- Codex forwards the ephemeral terminal identity to its MCP process without
  persisting credential values. Quick prompts use the confirmed-submit queue.
- Corrected HTTP validation for saving autonomy policies, approving gates, and
  creating SecretRefs when Svelar includes workspace and gate route parameters.
- Portal popups adopt Electron's existing guest inside the Portal, preserving
  their opener without creating a separate browser window. Unhosted popups
  cannot fall back to an external window.
- Protected browser fields are removed from semantic/DOM responses and masked
  before capturing a newly rendered frame. Page scripts cannot replace the
  isolated reference registry; stale references and arbitrary agent scripts
  are rejected. Failed native operations produce failed audit events.
- Approval matching includes the actor, run, step, and policy revision, and
  secret echoes are redacted before inner executor audit events are recorded.
- Disabling an autonomy policy no longer bypasses an active emergency stop.
- The desktop supervisor now reconnects to the Core after an unexpected server
  exit or system resume without starting a second provider writer. Explicitly
  quitting Orkestrai still stops the Core and its child processes.
- Core discovery metadata is restricted to the current operating-system user,
  and its health endpoint requires a per-process token that is never returned
  to the renderer.
- An interrupted automation is reclaimed after its worker lease expires, while
  atomic claiming prevents concurrent workers from delivering the same run.
- Sensitive executor values are redacted before audit traversal, so a resolved
  SecretRef cannot leak through output metadata, persisted events, or exports.

## 0.28.0 - 2026-09-07

### Added

- Native image workflows now offer persisted delivery profiles for Instagram
  square and portrait, Stories/Reels, TikTok, and bounded custom dimensions.
  The same controls are available in Canvas, Workbench, CLI, and MCP.

### Fixed

- Exact image delivery now gives ImageGen a measurable platform-aware safe
  area, preserves the untouched native master, and resamples the complete frame
  only when its aspect ratio already matches. An incompatible result is sent
  back to native ImageGen for safe recomposition or outpainting instead of
  silently cropping text, logos, people, products, or calls to action.
- Copying a generated image together with its workflow to another workspace
  also copies and remaps the preserved native master, so delivery provenance
  never points back into the source workspace.
- Native Windows PowerShell agent terminals now advertise complete xterm mouse
  capabilities and consume their own wheel events, restoring terminal history
  scrolling without zooming the Canvas underneath.

## 0.27.0 - 2026-09-07

### Added

- The Design canvas now reads as a canvas: the ground carries a dot grid that
  scrolls with the content, the artboard sits on it with real elevation instead
  of lying flat, and the native scrollbars no longer cross the drawing surface.
- Selecting several layers now draws a single bounding box around the whole
  selection instead of leaving loose outlines with nothing tying them together.
- Resizing a layer shows a live width by height readout and rotating one shows a
  live angle, both following the pointer.
- The light theme now has a real definition in CSS, and the app restores the
  chosen theme before the first paint, so pages that render on the server no
  longer flash the default palette on their way in.
- The design system gained an elevation scale, a dense UI type scale, and ten
  colour tokens that the interface referenced but nobody had ever defined.

### Fixed

- The built-in marketing and mobile Design templates no longer start with
  headline text clipped by undersized text boxes; template tests now audit all
  official presets for text clipping.
- Rapid Canvas and Workbench node setting changes are now applied optimistically
  and persisted in order per node, so a component remount or an earlier save
  response cannot restore stale values over a field that is still being edited.
- The hover outline of the layer under the cursor leaked into every exported
  SVG, PNG, JPEG, WebP and PDF, into the document thumbnail, and into the
  reference image that visual comparison uses to gate design approval. Editor
  chrome is now removed through a single shared list covered by a test that
  fails when a new marker is left unclassified.
- Moving, adding or deleting a ruler guide silently invalidated a human visual
  design approval. Guides are editor aids and are now review-neutral.
- Selection and hover outlines were drawn inside the layer's own group, so they
  inherited its opacity, blend mode, filter and clipping: selecting a layer at
  20 percent opacity produced an outline at 20 percent, and a clipped child had
  its outline cut off at the frame edge. Editor chrome now lives in its own
  layer above the artwork.
- Frame names were drawn in document units, so they shrank to a few pixels when
  zoomed out and grew oversized when zoomed in. They now keep a constant size.
- Twelve inspector dropdowns sized themselves to their longest option, leaving
  ragged two-column grids across Size, Typography, Auto layout and Constraints.
- Inspector sections that start collapsed no longer flash open on every mount.
- Every canvas node had its body corners rounded more than the frame around it,
  clipping the border hairline at the bottom of all seventeen node types.
- Node header commands keep their clicks isolated from the canvas after their
  shared button migration, so running an action cannot also interact with the
  canvas underneath it.
- The shape node resized in the flow library's default blue instead of the theme
  accent, its selected state was styled by a rule that matched nothing, and its
  arrow anchors resolved to a near-black colour that made them invisible.
- Provider marks kept a fixed dark plate that made white logos disappear, or a
  light plate that did the same to them, depending on the theme. They now share
  one plate that works in both.
- Around five hundred interface labels were set at eight or nine pixels,
  including the terminal attention badge.

### Changed

- The Design inspector now follows the order the work actually needs: Position,
  Size, Auto layout, Constraints, Appearance, Fill, Stroke, Effects. Auto layout
  and Constraints used to sit below Typography, at the very bottom.
- The Design editor sets an eleven-pixel base, so panels no longer mix six text
  sizes in one column.
- The canvas minimap now carries each node type's accent colour instead of one
  flat grey, and can be panned and zoomed.
- Node header buttons come from a single component, so icon size and tooltip
  placement stay consistent across every node.
- Removed 1038 lines of dead stylesheet left over from the retired chat layout,
  about 80 percent of the global CSS file.

## 0.26.1 - 2026-09-07

### Fixed

- Floors now run Git, hooks, previews, landing, cleanup, overview status, and
  code-graph change analysis inside the workspace's selected WSL distribution
  instead of incorrectly invoking Windows Git against a Linux checkout.
- The agent bridge now reports the main `.` repository and its verified Git
  and native/WSL runtime separately from optional additional repository
  aliases, preventing an empty alias list from being mistaken for a missing
  workspace repository.

## 0.26.0 - 2026-09-06

### Added

- A native Git workspace now lives as the same persistent node in Canvas and
  Workbench, with structured changes, commit graph, branches, tags, remotes,
  stashes, and worktrees shared with Floors. People can stage, unstage, commit,
  fetch, fast-forward pull, push, switch or create branches, merge, rebase,
  cherry-pick, revert, manage tags, and abort active operations without leaving
  Orkestrai.
- Git operations are shell-free and workspace-confined. Destructive actions
  expose their exact command, require confirmation, and reject stale repository
  revisions; remote credentials are redacted. Agents use the same state through
  typed CLI/MCP operations and may execute only against an active assigned
  Kanban task from that agent's authenticated live terminal, with the result
  recorded in Control Center. Selected WSL distributions execute their own Git
  instead of falling back to Windows Git.
- Native Design focus mode now uses the complete app viewport while preserving
  the exact Canvas node, document revision, selection, active tool, zoom,
  camera position, and panel state when returning to the Canvas or reopening
  the document.
- Design creation tools now live in a stable bottom toolbar, while document,
  arrangement, view, prototype, and export actions remain in the compact top
  bar. Layers, assets, and properties can be collapsed at any size and become
  dismissible overlays when the editor is narrow.
- Design zoom can center on the pointer with Command/Ctrl + wheel, frame all
  content, frame the current selection, or return to 100 percent without
  confusing the themed canvas surface with the document artboard.
- Design files now expose real Pages and a searchable hierarchical Layers tree.
  Pages can be created, renamed, duplicated, reordered, activated, and safely
  deleted; layers can be collapsed, renamed in place, reordered, or reparented
  with precise before, inside, and after drop feedback.
- Native layer copy, cut, paste, and duplicate preserve complete descendant
  hierarchies and work through familiar Command/Ctrl shortcuts. Page actions
  use the same revisioned command bus through the UI, API, MCP, and CLI.
- Design selection now provides layer hover outlines, Command/Ctrl deep
  selection with overlap cycling, direct rotation with 15-degree snapping,
  Alt/Option distance measurements, coordinate labels on smart guides, and a
  deterministic Tidy Up command that moves complete hierarchies. Arrangement
  and vector geometry are also available through typed MCP and CLI commands.
- The contextual Design inspector now provides compact collapsible sections,
  draggable numeric fields with calculations and relative values, aspect
  locking, fixed/hug/fill sizing with min/max bounds, complete auto layout,
  richer typography, vertically auto-sizing new text layers, and
  multi-selection property editing.
- Fills and strokes now use a professional color and gradient workflow with
  Hex, RGB, HSL, alpha, eyedropper, recent and document colors, design-variable
  binding, visual gradient stops, and keyboard-accessible controls. Layout and
  typography changes use the same revision-safe UI, API, MCP, and CLI contract.
- The right inspector now follows the focused Design, Prototype, and Inspect
  workflow. Inspect centralizes accessibility, variable bindings, component
  and Code Connect contracts, Figma provenance, generated artifacts, and
  deterministic CSS, while Code and Figma remain attached to the same native
  document instead of living in a disconnected secondary navigation.
- Prototype connections can be drawn directly from a selected layer to a
  destination frame, remain visible and selectable on the canvas, and can be
  created or maintained through typed MCP and CLI operations. Agent reviews
  and quality history open as contextual drawers without replacing properties.

### Fixed

- Guided Design concepts now bind every designer to the literal product brief,
  readable 100-percent-scale composition, moderate control radii, and a
  zero-error audit before review. Placeholder/debug layers and stretched pill
  controls can no longer be treated as finished concept work.
- Opening focused Design mode no longer registers an empty Canvas deletion
  shortcut or repeats the associated renderer warning in desktop diagnostics.
- HTML, Svelte, React, and Vue imports now preserve explicit desktop and mobile
  frame widths, scoped descendant selectors, inherited typography, complete
  CSS box padding, content-hugging controls, mixed inline text, standard row
  flex behavior, and flexible remaining space. The import wrapper expands to
  the actual artwork instead of clipping, overlapping, or compressing complete
  responsive directions into an 800-pixel region, and
  absolute mobile navigation and floating actions stay inside their frame.
- Agent bridge commands stay authenticated to their original native or WSL
  workspace after the agent changes into a scratch or sibling directory. The
  process carries only the existing workspace-config path; its token is not
  copied into another file, response, or log.
- Duplicating nested Design layers now submits parent frames and groups before
  their descendants, so context-menu duplication cannot fail when the stored
  layer order happens to place a child before its parent.
- Kanban assignment now waits for a newly recruited agent terminal to reach
  its first stable prompt before delivering work, preventing tasks from being
  marked in progress while their initial prompt is lost during CLI startup.
- Entering or leaving the focused Design workspace now releases focus before
  hiding the previous surface, preventing inaccessible focused controls and
  the associated Chromium warning in desktop logs.
- Packaged Windows builds now include a pinned, SHA-256-verified console Node
  runtime for the native bridge and WSL launchers. Bridge commands therefore
  return stdout, stderr, typed MCP responses, and confirmed `ask` replies
  instead of silently launching the GUI-subsystem `Orkestrai.exe`; existing WSL
  workspaces repair their launcher lazily when opened.
- Inter-agent asks can now carry their Kanban task identity. A handoff waiting
  behind another conversation expires after a bounded interval and is cancelled
  if its task is completed, archived, or reassigned before submission. Late
  agent status cannot regress a completed task, completion notices also expire,
  and failed dispatch rollback cannot overwrite a task that completed in the
  meantime.
- A prompt submitted by a person now holds the automatic agent-delivery queue
  until the provider TUI consumes Enter and returns to an idle boundary. An
  ask, task handoff, or role arriving at the same instant can no longer be
  appended to the person's unfinished turn.
- Windows WSL agent replies now keep waiting for the exact structured
  transcript when the live PTY already knows its reserved conversation id but
  UNC-backed node persistence has not caught up yet, and a stale persisted id
  no longer prevents discovery of the exact newer turn. Runtime-local homes
  are honored for every supported provider. Raw TUI output remains rejected,
  so delayed metadata cannot contaminate inter-agent replies.
- Full-access Codex agents now receive process-local trust for the exact native
  or WSL workspace they were launched in, preventing automatic tasks from
  being pasted into Codex's directory-trust bootstrap screen. User Codex
  configuration and non-full-access trust prompts remain untouched. Native
  symlink aliases such as macOS `/tmp` are resolved to the physical directory
  Codex uses for its trust decision.
- Leader-run Design exploration creation is now atomic: if the initial task
  cannot reach the selected leader, Orkestrai removes the just-created brief,
  designs, tasks, group, and edges instead of leaving a partial workflow on
  the Canvas.
- API Client HTML visualizers now resolve relative images, audio, fonts, and
  styles against the credential-free request URL instead of Orkestrai's local
  server, while a bounded sandbox policy continues to block scripts, forms,
  frames, and objects.
- Desktop diagnostics no longer flood the log with expected background bridge
  activations, intentional server shutdowns, or ordinary missing browser
  resources. The updater skips a repeatedly failing differential path and
  downloads the complete SHA-512-verified artifact directly; real server,
  renderer, PTY, provider, and update failures remain reported, and Electron's
  current single-event console contract no longer emits a deprecation warning.
- Opening Design from a normal Canvas node no longer leaves the workspace
  sidebar consuming the editor width, and compact Workbench panes no longer
  hide Layers and Properties without a way to reopen them.
- Deleting a Design page now removes dependent prototypes, interactions,
  comments, motion tracks, Figma mappings, and generated-code references
  transactionally instead of leaving stale document state.
- Alt/Option is no longer overloaded for nested-layer selection, so it can
  consistently expose visual spacing measurements while Command/Ctrl performs
  deep selection as expected by professional design tools.
- Fit all content and Fit selection now frame the visible artwork instead of
  shrinking it to the nominal page dimensions when the page is mostly empty.
- Opening a Design document now waits for the SVG layout before restoring its
  camera, so the artwork no longer starts outside the visible viewport.
- Large prototypes cull off-screen connection paths without hiding selected
  endpoints, and collaboration presence no longer fails validation on the
  route parameters supplied by Svelar FormRequest.
- Confirmation dialogs opened from contextual Design drawers now remain above
  the focused editor and receive pointer input instead of rendering behind the
  canvas surface.
- Canvas Design previews are regenerated at 2048 px, label only top-level
  frames, and use tightly bounded scenes, so complex work remains sharp in its
  node and reopens framed on the artwork instead of on an empty black region.
- Guided UI explorations now distinguish a reviewable concept from a finished
  design-to-code delivery. The selected direction exposes an eight-part
  readiness checklist and cannot close expansion, implementation, or final
  validation without the required brand board, platform frames, typed and
  bound tokens, components, prototype, applied code artifact, and approval of
  the current revision.
- Approving a direction records it as the sole delivery target, completes the
  review gate, and, in leader-run explorations, immediately dispatches the
  tracked expansion task. Completing each gated stage deterministically queues
  implementation and then validation for the leader instead of relying on
  untracked reminders; dispatch failures become visible blockers. Approval is
  disabled while the concept task is still editing the document, and later
  revisions preserve review metadata while correctly requiring a fresh gate.
- The Design MCP now publishes the complete component-property contract,
  supplies omitted property ordering defaults, and limits blueprint and raw
  operation calls to 100 revision-checked items so agents cannot lose a long
  expansion to one oversized or underspecified payload.
- Versioned design comments, replies, resolutions, pending proposals, and page
  navigation no longer invalidate a human review when they do not change the
  reviewed visual delivery.
- Expected Portal navigation failures including aborted, refused, unresolved,
  and superseded loads stay visible in the Portal state without flooding the
  desktop diagnostic log; unexpected renderer and application failures remain.
- PTY lifecycle events now remain linked to the agent's active Kanban task. A
  resumed terminal looks past intervening disconnect noise to the last semantic
  task state, clears obsolete attention, and automatically re-dispatches a
  still-active blocked task with its complete brief after the TUI is ready.
  Recovery events are queued during startup until the Task Board handler is
  registered, so import order cannot leave a leader narrating an obsolete
  blocker instead of completing installation, validation, tasks, and its goal.
- Maestro guidance now requires leaders to recheck environmental blockers after
  a restart, install, login, or permission change; reconcile provider-native
  goals with Control Center and Kanban; and execute the remaining validation
  instead of merely describing steps that the leader can perform itself.
- Concept directions now have a five-minute limit for the complete first gate,
  not merely its first revision, with one import and at most one corrective
  mutation before human review.
- API Client compatibility now runs on the latest reviewed Bruno filestore,
  script, and request runtimes, while CI publishes failure diagnostics through
  the Node 24-compatible artifact action. Production dependencies audit with
  zero known vulnerabilities after the upgrade.

## 0.25.0 - 2026-09-05

### Added

- Remote Team now shows each agent's current focus, recent semantic activity,
  and bounded coordination totals. Internal agent messages and terminal output
  remain on the host; only conversations initiated by the approved remote
  device keep their full text.

### Fixed

- The Remote PWA now keeps navigation visible across phone safe areas, uses a
  readable per-column task view on small screens, and provides explicit return
  actions for agent and Huddle details.
- Mobile navigation now occupies a real viewport grid row instead of relying on
  an independently fixed overlay. Huddle details fit the remaining content area,
  text entry no longer triggers Safari page zoom, and an upgraded PWA reloads
  when its new service worker takes control.
- Remote headers, dialogs, Huddle composers, review actions, and the full-screen
  terminal no longer overflow or become clipped on narrow phones, tablets, or
  desktop browsers.

## 0.24.2 - 2026-09-05

### Fixed

- Automatic messages between agents on Windows and WSL now wait for the TUI
  composer to finish rendering pasted text before sending Enter. Delivery is
  confirmed only when the provider persists the exact prompt, so a redraw can
  no longer be mistaken for an accepted turn.
- The same confirmed delivery path now covers direct questions, one-way
  handoffs, Kanban assignments and completion notices, roles, routines, and
  design reviews. WSL sessions retain their distribution-specific transcript
  home and working directory for acknowledgement and reply correlation.

## 0.24.1 - 2026-09-04

### Fixed

- Dependency overrides now resolve the Faker, `fast-uri`, `qs`, and `xmldom`
  security advisories while preserving every supported Postman dynamic
  variable and the existing Bruno and Postman script runtimes.
- Clean macOS and Linux installs restore the executable permission required by
  the `node-pty` spawn helper, preventing terminal startup failures caused by
  package extraction modes.
- Shell terminals now resolve an installed host shell on macOS and Linux
  instead of assuming that `/bin/zsh` exists, including when old workspaces are
  reopened on another platform.
- The attention counter keeps WCAG AA contrast in both built-in themes.
- Embedded STT and TTS now use `sherpa-onnx-node` 1.13.7, including the
  matching official native packages for macOS, Linux, and Windows.
- CI now runs the complete Playwright end-to-end suite in addition to the
  dependency audit, unit tests, and production build. Both local preflight and
  Release Desktop require that exact commit to pass before a tag can publish
  any platform artifact.

## 0.24.0 - 2026-09-04

### Added

- Canvas multi-selection can now copy or move up to 100 nodes into another
  workspace. Relative layout, connections whose two endpoints are selected,
  note attachments, image files, and native Design documents travel together;
  destination placement avoids existing nodes.
- Transferred terminals preserve their provider, role, theme, and saved
  commands while starting a clean conversation. Runtime histories, source API
  synchronization, cookies, certificates, and vault references remain detached.

### Fixed

- Moving is transactional and removes source nodes only after the destination
  database state and required files are ready. Active routines, running image
  workflows, missing assets, and duplicate mobile devices block unsafe moves
  with an actionable error.

## 0.23.0 - 2026-09-02

### Added

- Native Code Intelligence Graph nodes index approved TypeScript, JavaScript,
  Svelte, and PHP repositories without executing project code. Atomic SQLite
  revisions power symbol and documentation search plus bounded incoming,
  outgoing, import, call, instantiation, inheritance, and implementation views
  in the same Canvas and Workbench artifact.
- Agents use that exact persisted graph through typed `code_graph_*` MCP tools
  or `orkestrai graph` commands. Multi-repository workspaces remain confined to
  explicitly approved roots, no arbitrary SQL or Cypher is exposed, and the
  storage contract can adopt a benchmark-qualified Memgraph adapter later.
- A guided Code Intelligence use case adds the node, indexes approved
  repositories, and teaches people and agents to search and traverse impact.
- The graph's Changes view overlays the current Git working tree and every
  active Floor, maps changed files to directly and transitively affected
  symbols, recommends likely tests, and highlights cross-Floor conflicts before
  work is reviewed or landed. The same evidence is available through
  `code_graph_changes` and `orkestrai graph changes`.
- Each change scope can create a traceable Kanban task with bounded file,
  symbol, test, and conflict evidence. Primary working-tree changes can also
  create a Review Center review tied to the current Git revision; typed
  `code_graph_handoff` and CLI commands expose the same guarded action. Graph
  labels now follow the active theme so they remain legible in dark and light modes.
- The Contracts view connects backend endpoints, frontend HTTP calls, generated
  clients, OpenAPI or Swagger schemas, gateway prefixes, and live API Client
  requests across every approved repository. It highlights unmatched requests,
  cross-project route conflicts, handlers, and validation schemas without
  persisting credentials or exposing request hosts and query values. Agents use
  the same bounded map through `code_graph_contracts` or
  `orkestrai graph contracts`.
- The Quality view surfaces bounded, confidence-scored evidence for structural
  duplication, import cycles, high coupling, inferred layer violations,
  oversized code, security-sensitive execution, and possible dead code. It
  also maps static environment, file, network-path, database-table, and IPC
  flows without persisting secret values, payloads, hosts, query strings, or
  source bodies. Agents use the same analysis through `code_graph_quality` or
  `orkestrai graph quality`.
- The local semantic index searches symbols by intent across names, qualified
  names, paths, signatures, bounded documentation, and graph neighbors. In
  Assisted mode it follows settled structural revisions automatically, reuses
  vectors with unchanged content hashes, recalculates only changed symbols and
  affected neighbors, removes obsolete entries, and makes agent searches wait
  for the latest revision. Manual mode retains explicit Build and Rebuild
  controls. Compact vectors stay on-device with no API key or model download;
  Canvas, Workbench, CLI, and MCP expose the same explainable matches.
- Runtime evidence imports LCOV, JUnit XML, bounded tracebacks, or structured
  Orkestrai JSON from a relative path inside an approved repository. Coverage,
  failures, observed calls, and runtime-only relationships are overlaid on the
  same graph while raw logs, test output, source bodies, and credentials are
  never persisted. The compact toolbar now groups Contracts, Quality, Semantic,
  and Runtime under Insights.
- Code graph indexing now records bounded scan, parse, resolve, persistence,
  cache-hit, cache-miss, changed-file, and strategy telemetry in its existing
  revision stats. `npm run benchmark:code-graph` exercises the Orkestrai
  repository, a full temporary mirror for real incremental updates, and a
  synthetic repository against the documented SQLite latency gates; additional
  Laravel or monorepo roots can be supplied without changing the benchmark.
- Operational Code Intelligence explains relationship provenance, keeps graph
  and Monaco selections synchronized, overlays live agents, tasks, and Floors
  with concurrent-ownership warnings, and assembles reviewable 500–16,000-token
  context packages for a leader, agent, Council, or traceable task. Compact
  retained revision manifests support structural comparison, while named
  investigations restore project, view, filters, selection, camera, and open
  source. Canvas, Workbench, HTTP, CLI, and MCP use the same bounded contracts.
- Workspaces now expose Assisted, Manual, and Disabled Code Intelligence modes.
  Assisted mode watches settled source changes, incrementally refreshes atomic
  revisions, and makes every agent graph read wait for the freshest known
  revision. Manual mode retains explicit user indexing while denying agent
  reads; Disabled stops watchers and blocks UI and agent access without deleting
  existing local history.
- Foreground and background tab requests from a Portal now create a second,
  collision-aware Portal node inside the same Canvas. Real authentication and
  payment pop-ups remain sandboxed Orkestrai child windows so `window.opener`
  and the shared persistent session continue to work.
- Canvas connection rendering is now configurable as Adaptive, Elastic, or
  Static. Adaptive mode removes idle rope simulations much earlier as graph
  density grows, Elastic keeps the physical effect within progressively lower
  segment and frame budgets, and Static disables physics and activity
  animation completely. Offscreen and hidden-window work remains paused, rope
  simulation settles sooner, and edge controls mount only while they are used.

### Fixed

- Notes created through the CLI or MCP bridge now connect only to their exact
  author node by default. Parallel agents with the same role no longer receive
  one another's notes; sharing with a specific agent or the complete team
  remains an explicit `--connect <agent>` or `--connect all` action.
- Code Intelligence graph coordinates now account for the outer Canvas zoom as
  well as node resizing, keeping mouse, touch, wheel, visible canvases, and
  WebGL picking buffers aligned. Symbols expose larger, scale-aware labels;
  clicking selects, centers, and opens a symbol, double-clicking it focuses
  closer, and double-clicking empty graph space no longer performs a blind zoom.
- Bounded context previews, leader/agent/Council/task handoffs, and named
  investigation create/update requests now validate their strict payloads
  without mistaking Svelar workspace route parameters for unexpected user
  input.
- Switching between Canvas and Workbench now restores the Code Intelligence
  project, view, query mode, selected symbol, traversal direction, depth, and
  graph camera for the same node instead of returning to an unrelated overview.
- Live work keeps disconnected agents with in-progress tasks visible, including
  their task, files, and symbols, while excluding them from new handoff targets.
- Workspace and preset instructions now live in a bounded managed block inside
  `AGENTS.md` and, when enabled, `CLAUDE.md`. Existing user-authored content is
  preserved, legacy Orkestrai-owned whole-file instructions migrate safely, and
  disabling synchronization removes only the managed block.
- Code Intelligence now treats an approved repository with no supported source
  files as a valid empty graph instead of surfacing ripgrep's no-match exit code
  as an indexing failure. Its primary Index code action also uses the theme's
  guaranteed accent-contrast token, keeping the label readable in every theme.
- Code graph watchers now observe only supported source and contract files,
  ignore sockets and other special filesystem entries, and contain watcher
  errors instead of allowing an unusual workspace entry to terminate the app.
- Code graph scans validate and read supported files with bounded concurrency,
  while an empty indexed root no longer keeps a recursive watcher alive. A
  watcher that reaches an operating-system resource limit marks the graph stale,
  closes cleanly, and retries after a bounded backoff instead of silently showing
  healthy data or flooding logs.
- After macOS sleep, hibernation, renderer reloads, or a brief power loss, a
  canvas agent now reattaches to the one live PTY identified by workspace and
  node instead of launching a second writer for the same provider conversation.
  Stale duplicate PTYs are removed during reload, runtime/provider changes,
  dismissal, deletion, workspace unload, parent-process disconnect, and desktop
  shutdown. Orkestrai now terminates the complete provider process group instead
  of leaving a forked CLI holding the conversation lock, and can recover a lost
  node binding from the exact provider conversation id.
- Dictation captures at the microphone's native hardware rate before resampling
  to 16 kHz for local STT, selects the active channel on multichannel devices,
  and keeps a same-take MediaRecorder fallback. Electron/macOS can no longer
  report an empty recording merely because a 44.1/48 kHz input opened against a
  forced 16 kHz Web Audio graph.
- Canvas node updates are now truly partial: image progress, terminal sessions,
  and other payload writes never replay stale position or size values over a
  recent human drag. Live graph refreshes also preserve an in-progress or
  not-yet-confirmed local position.
- Image workflows place workflow, reference, and generated Image nodes in free
  rectangles with a stable margin. Agent-created notes, recruits, Portals,
  boards, and generic canvas nodes use the same collision-aware placement
  instead of cycling through occupied coordinates.
- Organize canvas always lays out the complete visible canvas into deterministic,
  non-overlapping rows while moving groups as intact units; a single node left
  selected no longer turns the action into a fit-to-view-only result.
- Code Intelligence hover labels now use theme surface, border, and text tokens;
  graph nodes have larger interaction targets, the repository selector names the
  main repository and approved aliases explicitly, Change impact explains its
  Git and Floor scope, and the semantic-search control guides users to build its
  index instead of appearing inert.
- A restored MCP or CLI session that lacks `ORKESTRAI_NODE_ID` can report its
  Control Center state when it supplies a task assigned to a real agent in the
  same workspace. Calls without either verified identity source remain denied.

## 0.22.0 - 2026-08-28

### Added

- Native Image Generation nodes combine a written prompt with connected Note
  context, ordered Image references, and a connected live Codex executor in the
  same canvas graph. The same workflow opens in Workbench; generated files stay
  inside a chosen workspace folder and return as connected Image nodes that can
  feed the next branch.
- A live Codex connected to the workflow executes its authenticated built-in
  `image_gen.imagegen` tool. Prompt-only generation and up to five ordered
  PNG/JPEG/WebP references are supported for one to ten requested PNG outputs;
  each result is generated independently and may receive bounded corrective
  edits when server-side validation rejects its alpha channel.
- Every run records bounded history and provenance, including the exact context,
  references, assigned Codex executor, prompt, input hash, output paths, and
  duration. Completion validates the exact preallocated workspace paths before
  materializing any Image node; cancellation invalidates the active run.
- Connected Codex agents have full typed control over the same visible workflow:
  create and configure drafts without running them, attach, remove, or reorder
  Notes and Image references, claim execution, generate up to ten outputs,
  complete, cancel, or delete the flow. CLI, MCP, the guided use case, Canvas,
  and Workbench operate one persisted graph rather than parallel automation state.
- The guided creative use case now proves the complete chain instead of stopping
  at a sample node: it creates one Codex Creative Director, reusable character
  and campaign briefs, a real sample-logo PNG, and sequential Character, Brand,
  and Carousel workflows. Each step waits for validated Image outputs and wires
  the selected result into the next stage automatically.
- The workflow states in the UI that an authenticated Codex account or plan
  with ImageGen access is required, while no OpenAI API key is needed.

### Fixed

- Transparent image workflows now enforce one canonical RGBA/alpha contract from
  the node toggle, validate decoded PNG pixels server-side, and automatically
  correct an opaque or fake-checkerboard output up to three times before giving
  up. Background correction is another native `image_gen.imagegen` edit using
  only the rejected output as reference; Python, Pillow, ImageMagick, ffmpeg,
  remove-bg, generated masks, and local pixel manipulation are forbidden. The
  validator explicitly identifies a baked checkerboard as opaque pixels and
  escalates the native cutout prompt after another failed alpha check instead
  of repeating the same ambiguous edit. Transparent workflows with multiple
  image references first compose the requested foreground on a uniform white
  matte, then pass that result alone to a second native ImageGen background-removal
  edit before alpha validation. Each
  output is validated independently through the typed bridge, completed
  runs cannot materialize fake transparency, and abandoned executions have a
  bounded timeout instead of leaving the guided use case waiting indefinitely.
- Packaged macOS startup restores the executable bit on node-pty's extracted
  spawn helper, so dependency installation or archive metadata cannot leave
  every terminal unable to launch.
- Codex terminals created interactively from Canvas now receive the current
  packaged Orkestrai MCP as an ephemeral launch override before any `resume`
  subcommand. A valid but stale global Codex MCP entry can no longer hide new
  tools such as `image_workflow_*`; native and WSL sessions remain isolated and
  user-owned `config.toml` files stay untouched.
- Packaged builds now retain the complete WebADB runtime dependency closure.
  Loading the shared Bridge controller for image workflows can no longer fail
  with a missing `@yume-chan/struct` module before generation starts.
- An unavailable Portal retries with bounded exponential backoff and exposes a
  visible manual Retry action instead of calling Electron every three seconds
  indefinitely and flooding the desktop log.
- Stale task-column requests made while a workspace is being removed now return
  a stable not-found response instead of racing default-column insertion into a
  deleted workspace and producing a SQLite foreign-key error.
- Windows PTY cleanup now handles the expected race where a ConPTY shell exits
  before `AttachConsole`, avoiding repeated helper stacks without switching to
  the slower experimental bundled ConPTY DLL.
- The desktop server exposes a minimal `/health` response for local diagnostics
  and health probes instead of recording a noisy not-found error.
- Desktop diagnostics no longer record expected Portal availability or page-script
  outcomes as internal failures. Portal evaluation errors return bounded structured
  results, PCM capture uses `AudioWorkletNode`, Electron uses the current console
  event contract, the updater disables the unused web installer explicitly, and inert
  Svelte derivations were removed.
- A newly created or recovered agent terminal no longer falls back to
  provider-wide shortcuts such as `resume --last` or `--continue`. It resumes
  only the exact conversation already attributed to that canvas node; without
  a confirmed ID, it starts a clean conversation so agents sharing a workspace
  cannot inherit one another's context.

### Security

- Orkestrai never requests, receives, stores, or logs an image API key and does
  not call an image provider endpoint directly. Image generation access belongs
  to the authenticated Codex session. Only the connected live Codex can claim
  and complete its run; reference files, exact output paths, file signatures,
  sizes, and public error values are validated and bounded before persistence.

## 0.21.2 - 2026-08-27

### Fixed

- `Ctrl+V` in Windows terminals now pastes native clipboard text into xterm
  instead of forwarding the control character to agent CLIs, where Codex and
  other tools could misinterpret it as an image-paste request. When the
  clipboard has no text, the original control character is preserved so CLI
  image paste remains available.

## 0.21.1 - 2026-08-26

### Fixed

- Unloading a workspace now persists a suspended state, clears its live PTYs,
  stops task-driven session creation and background automation enqueueing, and
  leaves it idle across navigation and app restarts. Only explicitly opening
  that workspace resumes it.
- Internal CLI or server child invocations that reach Electron's Windows
  single-instance handler no longer restore or focus the Orkestrai window.
  Normal app launches, tray actions, menu actions, notification clicks, and
  collaboration links keep their existing foreground behavior.

## 0.21.0 - 2026-08-26

### Added

- Roles can now be discovered from any folder, not only the workspace's own
  working directory: a new "Discover from another folder..." button next to
  the existing repository discovery opens a native folder picker and imports
  any `role.json` found under `.orkestrai/roles/` there, so a role built in
  one project can be reused from an unrelated one without copying files by
  hand.
- Imported role files are bounded and validated before persistence, stay inside
  the selected project, and never overwrite an existing workspace role.
- The "New agent" dialog now has a Profile field for providers with
  multi-account Provider Profiles configured, so a specific account can be
  chosen right when the agent is created instead of switching it afterward
  from the terminal's context menu.
- Profile references are validated against the selected provider before a
  terminal is persisted, while credential values remain in secure storage and
  enter only the spawned process environment.
- The "New workspace" dialog now has a Folder field, so a workspace can be
  filed into an existing sidebar folder right when it's created instead of
  dragging it there afterward. A plus icon on each folder's header also
  opens the dialog with that folder already selected as the destination.
- Regular and preset-based workspaces are persisted directly in the validated
  destination folder, so a failed move can no longer leave a partially filed
  workspace at the sidebar root.

### Fixed

- Switching only a terminal's Provider Profile now shows a profile-specific
  confirmation instead of claiming the provider changed. The focused terminal
  view also sends the selected profile to the backend instead of dropping it.
- Usage panels no longer crash from duplicate Svelte keys when a provider has
  multiple profiles. Rows use the unique routing id and display the profile
  name so accounts remain distinguishable.
- Installing an update on Windows and Linux now runs silently after the user
  confirms the restart, then relaunches the updated app without exposing the
  installer wizard.

- Side panels such as the Attention Center no longer open underneath the
  Windows title bar's minimize, maximize, and close buttons. They now start
  below that 36px strip instead of the very top of the window, matching
  where the rest of the app's content already begins.
- The terminal theme submenu now scrolls inside its own height limit instead
  of overflowing past the bottom of the screen.
- Interactive native buttons and role-based controls now use a pointer cursor,
  while disabled controls retain their non-interactive cursor.

## 0.20.1 - 2026-08-25

### Fixed

- Codex agents now receive the Orkestrai and official Figma MCP definitions as
  ephemeral launch overrides on native and WSL runtimes. Orkestrai no longer
  rewrites the user's global `~/.codex/config.toml` during workspace
  provisioning.
- Config files corrupted by Orkestrai 0.20.0 or earlier are repaired only when
  they match the exact orphaned multiline `args` and duplicate inline `env`
  signature. The original is backed up, the repaired TOML is validated, and the
  replacement is serialized and atomic; unrelated malformed TOML is never
  modified.
- Workspace provisioning no longer hides user-owned `AGENTS.md`, MCP files, or
  `opencode.json` through `.git/info/exclude`. Existing exact legacy exclude
  blocks are narrowed to Orkestrai-owned runtime and skill directories, and
  provisioning failures are recorded in desktop diagnostics instead of being
  silently discarded.

## 0.20.0 - 2026-08-25

### Added

- Workspaces can explicitly authorize sibling repositories with safe aliases.
  Agents can now import, edit, synchronize, and export Bruno, OpenCollection,
  and Postman collections through paths such as `@api-tests/bruno`, while
  absolute paths, unregistered parent directories, and symlink escapes remain
  blocked.
- Manually added MCP servers and installed skills now propagate to every
  provider's native config format (Cursor, Cline, Devin, Antigravity, and
  OpenCode), not just the Claude/Kimi `.mcp.json` file, so a server or skill
  added to a workspace actually reaches whichever provider that workspace is
  configured to run. The MCP sections in Provider Center and the Skills page
  now use the official Model Context Protocol mark instead of a generic icon.
- The Skills marketplace now opens with a curated catalog and merges it with
  live search results instead of issuing a fake default search.
- Settings now previews terminal colors, font, and padding, shows OS-specific
  shortcut modifiers, and includes Monokai, Ayu Dark, Rosé Pine, and Solarized
  Light, bringing the terminal theme total to 15.
- Workspaces can now be organized into persistent nested folders in the Canvas
  sidebar. Drag workspaces or folders to reorganize them, create subfolders,
  rename or collapse them, and delete folders without deleting their contents.
- Portal now has a real responsive-device viewport with presets, custom
  dimensions, orientation rotation, and contained scrolling without scaling
  or distorting the embedded page.

### Fixed

- Workspace creation remains compatible with callers that omit the new optional
  additional-repository list, treating it as empty instead of interrupting
  provisioning.
- `orkestrai list` now applies the terminal's automatic agent identity and
  inventories every workspace Portal with an explicit connection state. Portal
  names are visible and editable in the Canvas, automation accepts a unique
  name or node id, repeated URLs reuse the existing node, and creating an
  additional Portal requires explicit intent. The Portal address bar and its
  surrounding rail now use the active app theme instead of conflicting fixed
  dark and white surfaces.
- Installed desktop builds expose Developer Tools again and add a direct Help
  action for the rotating local diagnostics folder. Renderer errors, internal
  server failures, and unexpected exits are captured with bounded retention and
  common credentials redacted, while normal agent output is not persisted.
- Portal responsive mode now keeps its controls in a dedicated toolbar instead
  of placing them beneath the embedded page, uses a searchable portaled device
  selector plus exact-size controls, and scrolls oversized viewports without
  clipping their top or left edges.
- Canvas agent/provider and toolbar icons now use the shared provider registry,
  consistent interaction states, and correct light-theme contrast.
- Terminal click-and-drag selection now maps to the correct characters at any
  Canvas zoom while retaining native word/line selection and mouse tracking.
- Provider Profile Usage now resolves non-default Claude credentials from the
  config-specific macOS Keychain entry.
- MCP fan-out preserves malformed provider files and aborts without partial
  writes, while skill registry results and downloads are bounded and validated
  before reaching the UI or filesystem.
- Workbench file-loading placeholders now expose valid status semantics to
  assistive technologies.
- Deleting the active workspace now switches to a valid remaining workspace
  route after terminating its PTYs instead of leaving the desktop window on a
  stale workspace and node URL.

## 0.19.0 - 2026-08-24

### Added

- Added GitHub Copilot as an agent provider, provider-specific marks on Canvas
  agent nodes, named multi-account Provider Profiles with profile-aware usage
  routing, live public provider status in Provider Center, and the Obsidian
  terminal theme.

### Fixed

- Provider Profile credentials are no longer serialized into terminal canvas
  payloads. Only the profile id and non-secret paths are persisted; credentials
  are resolved server-side at PTY spawn time, secure-store writes are verified,
  profiles in use cannot be deleted, and unsupported Devin API keys are no
  longer presented as interactive CLI account profiles.
- Provider Profile names are unique case-insensitively at the database layer,
  legacy name collisions migrate deterministically, routing preserves full UUID
  profile ids, profile validation uses stable localized errors, and unavailable
  public status checks are shown as unknown instead of falsely operational.
- The PTY WebSocket now accepts browser connections only from the Orkestrai
  server's exact port, including equivalent localhost loopback spellings. A
  different local web service can no longer open or control terminal sessions.
- The Usage and routing node now opens at a useful default size, keeps Leader
  routing above provider details, adapts its policy fields to narrow widths,
  and provides contained mouse, trackpad, touch, and keyboard scrolling for
  both new and previously saved small nodes.

## 0.18.1 - 2026-08-24

### Fixed

- Shells and agent terminals no longer inherit the Orkestrai server's
  `APP_KEY` or other private Svelar runtime variables. Project `.env` files
  remain authoritative, preventing Laravel encrypted records, cookies, and
  sessions from failing with `The MAC is invalid` while user-owned system
  variables and the Orkestrai bridge remain available.
- Portal links that open a new window now stay inside a sandboxed Orkestrai
  Portal window instead of escaping to the system browser. Pop-ups share the
  persistent Portal session, cookies and web storage are flushed to disk, and
  the main Portal restores its last navigated URL after restarting the app.
- Dictation now captures raw PCM from the selected input through the same Web
  Audio path as the live meter, avoiding silent MediaRecorder files on macOS
  and other Electron/device combinations. Quiet speech is normalized locally,
  and a microphone that opens without producing signal gets a specific error.
- Remounting the Canvas after visiting Settings no longer leaves the xterm
  cursor blinking at a stale position. Terminal font and geometry now settle
  before PTY attachment, and ANSI scrollback completes before the final redraw.

## 0.18.0 - 2026-08-23

### Added

- Added canonical, content-hashed message envelopes alongside the append-only
  delivery trail. Duplicate state transitions are idempotent, attempts and
  delivery timestamps survive restarts, and recipient/content mismatches are
  rejected before corrupting an existing message record.
- Added a semantic activity timeline to Control Center with category, action,
  object, outcome, severity, correlation, source, and expandable technical
  context. Tasks, agent handoffs, notifications, and Council runs now publish
  meaningful outcomes instead of relying only on raw terminal state.
- Added a global Attention Center to Canvas and Workbench. Questions, blocked
  agents, permissions, and failures appear across workspaces with unread state,
  snooze, resolve, live WebSocket updates, and direct navigation to the source.
- Universal Search now indexes activity, durable messages, and attention items
  and accepts `type:`, `agent:`, `workspace:`, `status:`, `has:error`, `before:`,
  and `after:` operators.
- Added Workstreams as a first-class Workbench view. Each Kanban task now
  projects its assignee, active Floor and branch, semantic timeline, Councils,
  reviews, exact Git revision, evidence, tests, risks, and linked paths into one
  traceable delivery flow without duplicating the underlying records.
- Added sourced Workspace Memory in Canvas, Workbench, CLI, and MCP. Durable
  decisions, facts, preferences, constraints, references, and lessons now keep
  explicit provenance, content fingerprints, search, immutable revisions,
  optimistic conflict protection, and archive history without injecting the
  whole memory into every agent prompt.
- Added an Annotation Center in Canvas, Workbench, and Universal Search. It
  projects code-review and native Design comments from their canonical sources
  with author, target, captured revision, resolution state, and stale-code
  detection instead of creating a parallel feedback store.
- Turned custom team presets into portable Team Packs with semantic versions,
  release notes, immutable local revision history, SHA-256 integrity checks,
  bounded import validation, and runtime-state stripping. Existing and built-in
  presets remain compatible.
- Added persistent Huddles across Canvas, Workbench, global search, the native
  desktop menu, CLI/MCP, and encrypted remote collaboration. A workspace can
  keep one active voice-assisted room with a facilitator, selected agents,
  targeted turns, dictation, optional local TTS, bounded transcript recovery,
  explicit remote scopes, and linked Kanban/Workstream evidence.
- Connected agents can now import existing Bruno, OpenCollection, and Postman
  collections from workspace-relative repository paths. The same files open in
  the Canvas/Workbench API Client, linked edits write back atomically by
  default, watch mode detects external changes, and explicit pull/push
  resolution prevents silent conflict overwrites.

### Fixed

- Attention Center cards now expand in place to show the complete failure and
  original agent message. Source navigation is a separate action and is clearly
  disabled when its agent or task has already been removed.
- Agent replies are now correlated to the exact historical provider turn rather
  than only the latest prompt. Codex completion events, delayed session discovery,
  long transcript windows, and concurrent messages to one terminal no longer
  produce false "structured transcript could not be confirmed" failures or raw
  TUI output as a reply.
- Maestro recruitment now inherits the leader's active Floor and confirms success
  only after the new provider has a functional PTY, including inside the selected
  WSL distribution. Failed launches remove the incomplete node and connection;
  Kanban assignments start or restore an offline agent before delivery and only
  enter progress after the complete task prompt reaches that terminal.
- Long task briefings sent to Codex through Windows ConPTY and WSL now wait for
  the composer to render, verify activity after submission, and retry only the
  Enter key when the TUI did not acknowledge it.
- Team Pack import, export, and version-publishing failures now stay localized
  in the selected UI language instead of exposing internal server copy.
- Huddles now use the available desktop viewport, preserve separate scrolling
  for history and transcript, adapt to narrow windows, and expose an explicit
  localized close action instead of clipping the room controls.
- The Canvas `Command/Ctrl+P` palette now participates in the shared dialog
  focus stack, so Escape and outside clicks close it reliably even after a
  Huddle or another modal has been open.
- Windows terminals now copy a real selection with `Ctrl+C` or right-click via
  Electron's native clipboard while preserving `Ctrl+C` as process interrupt
  when no text is selected.

## 0.17.0 - 2026-08-22

### Added

- Added a dedicated JavaScript test editor alongside structured assertions in
  the API Client. Bruno `test` blocks, Postman `pm.test` scripts, and native
  `test`/`expect` aliases persist independently from post-response automation,
  execute in the selected runtime, and round-trip through Bruno and Postman.
- Added context-aware CodeMirror completion for the supported `bru`, `req`,
  `res`, `test`, `expect`, and `pm` APIs. Script editors now fill the available
  panel instead of leaving unused space below a fixed-height editor.
- Added typed `api_client_reference`, create, read, replace, export, and execute
  MCP/CLI workflows. Connected agents can author complete folders, requests,
  environments, runners, scripts, and tests; fingerprint conflicts protect
  concurrent human edits, redacted values preserve local secrets, and exports
  are confined to the workspace.

### Fixed

- Centralized Postman serialization so UI, bridge, CLI, and MCP exports use the
  same collection v2.1 representation and preserve test events consistently.

## 0.16.0 - 2026-08-22

### Added

- Added source-compatible API scripting through the official Postman Runtime
  and Bruno's official safe QuickJS runtime. Imported scripts now execute with
  separate global, collection, environment, runtime, iteration, and vault
  scopes; request and response helpers; nested request callbacks; cookies;
  collection flow; visualizers; legacy Postman globals; bundled libraries via
  `pm.require`/Bruno `require`; and complete bundled Chai assertions. Collection
  runners accept a JSON data row per iteration.
- Imported Bruno request and folder variables, post-response variable blocks,
  declarative assertions, and `tests {}` blocks now execute through Bruno's
  official Vars, Assert, and Test runtimes. Postman runner scripts receive the
  actual `pm.info.iteration` and `pm.info.iterationCount` for each Orkestrai row.
- Added an operating-system-encrypted API vault. Only secret names enter the
  workspace payload; values remain in Electron safe storage and are available
  to `pm.vault` and Bruno secret-variable APIs.

### Documentation

- Updated the complete API Client scripting reference with separate, copyable
  examples for Postman Runtime, Bruno QuickJS, and Orkestrai's native
  declarative tests. It now documents folder script order, scope precedence,
  iteration data, encrypted secrets, collection flow, and the explicit boundary
  around Postman services that require its hosted backend and Bruno's unsafe
  NodeVM access, which remains disabled in favor of the official safe runtime.

## 0.15.0 - 2026-08-20

### Added

- Added reusable saved commands to every terminal. Commands can belong to one
  terminal or be global, are searchable and manually executable in shells and
  agent terminals, and can optionally run once whenever a pure shell is created
  or restored. Automatic execution is deliberately disabled for agent TUIs so
  saved text is never submitted to a conversation without confirmation. The
  terminal menu now lists local and global commands for one-click execution and
  provides an explicit entry point to create or manage them.
- Expanded the native API Client into a collection workspace with nested
  folders, node-safe drag-and-drop, right-click actions, query parameters,
  URL-encoded and multipart fields, API key authentication, environments,
  bounded request and collection scripts, response assertions, execution
  history, cURL copy, and Postman export. Collections can now persist multiple
  runners with independent request selection and order, environment, iterations,
  delay, and stop-on-failure behavior; script variables chain into every next
  request in the run.
- Added versioned `.orkestrai-api.json` import/export for lossless native
  collection backups, including folders, runners, environments, scripts, and
  history. Bruno collections now export through Bruno's official serializer,
  including `collection.bru`, environments, requests, and folder metadata.
- Preserved non-editable Postman and Bruno REST metadata across import/export,
  including Postman examples and folder configuration plus Bruno request,
  collection, environment, and `folder.bru` settings.
- Added Swagger 2.0 and OpenAPI 3.x import with bounded local `$ref` resolution,
  generated request examples, authentication mapping, and localized fidelity
  notes. The API Client now exports OpenAPI 3.1 JSON/YAML and OpenCollection
  YAML, and imports or exports Postman environments independently without
  replacing the active collection.
- Added executable GraphQL, WebSocket, and gRPC requests. GraphQL includes query,
  variables, and operation name; WebSocket includes subprotocols, message queues,
  reconnect, keepalive, and a bidirectional transcript; gRPC loads local proto
  files and supports unary, client-streaming, server-streaming, and bidirectional
  methods.
- Added assisted OAuth 2.0 authorization code with state and PKCE, direct client
  credentials/password/refresh grants, shared HTTP/WebSocket cookies, proxy,
  custom CA, PEM and PKCS#12 client certificates, and TLS verification controls.
- Added guarded file synchronization for linked Bruno and OpenCollection sources
  with pull, push, five-second watch mode, fingerprints, stale-file cleanup, and
  explicit conflict resolution. Postman and OpenAPI sources remain pull-only.
- Added syntax-aware JSON, JavaScript, GraphQL, and XML editors with search,
  wrapping, and formatting, plus expandable JSON/XML response trees and clear
  active states for request, script, and response views.

### Fixed

- API request failures caused by invalid pre-request or post-response scripts
  now identify the exact request or collection script and source line. QuickJS
  errors are normalized across runtime boundaries instead of collapsing into a
  generic execution message.
- Kept the API collection runner footer fully inside its dialog at shorter
  viewport heights, with responsive button wrapping and a separately scrollable
  configuration body.
- Added precise before/after insertion indicators while reordering API requests
  and folders, with a distinct inside-folder target state that matches the
  persisted result.
- Fixed root-level Bruno/OpenCollection exports creating an artificial `Folder`
  directory, and blocked OpenAPI references from escaping the selected contract
  directory or fetching remote URLs during import.
- Made the active local/global scope unmistakable in the saved terminal command
  manager, deduplicated identical resume commands across both scopes, and keyed
  auto-run protection to the command set instead of a transient PTY session id
  so a shell respawn cannot submit the same startup command twice.

- Made English the true startup default, including the Electron splash shown
  before persisted settings load, while keeping the saved language authoritative
  as soon as the application is ready.
- Replaced Portuguese Usage backend errors with stable error codes translated
  in pt-BR, English, and Spanish across the panel and Canvas routing node.
- Prevented focused controls inside an overlapping Canvas node from raising its
  entire hit area above explicitly higher neighbors. Creating an API request no
  longer leaves an invisible layer that blocks terminal menus or Canvas tools.
- Hardened Canvas and Design Studio keyboard handling so browser events whose
  target is `Window`, a text node, or another non-element target cannot crash
  global shortcuts with `closest is not a function`.
- Made the production E2E suite establish and restore an explicit locale,
  keeping translated selectors deterministic regardless of the app default or
  settings left by another test.
- Fixed Automation forms rejecting every create, edit, enable, or GitHub
  integration request because route parameters were treated as unknown fields.
- Kept onboarding open on the welcome step after changing its language, even
  when the locale switch remounts the application tree.
- Workspace deletion now stops its live terminal processes before removing
  their persisted nodes, preventing late activity events and orphaned PTYs.
- Switching back to Workbench from a Canvas deep link now preserves the exact
  selected node in its existing pane instead of dropping the split layout.
- Agent creation now reuses the provider status already verified for the
  workspace runtime, avoiding a redundant full CLI scan and disabled submit.
- Canvas and Workbench nodes now render without waiting for the slower provider inventory;
  newly created selected terminals recover focus after session persistence,
  and Canvas/Workbench links retain their node during asynchronous loading.
- Terminal input typed during the PTY handshake is now buffered and delivered
  to the created session, while xterm stays mounted as its ID is persisted.
- The guided UI exploration tour now creates its brief, task board, and three
  editable directions through "Do it for me" instead of stopping behind an
  unsubmitted setup dialog.

### Security

- Updated DOMPurify to 3.4.14 and enforced the patched version inside Monaco's
  transitive dependency tree. `npm audit` now reports zero known
  vulnerabilities without downgrading or replacing the editor.

## 0.14.0 - 2026-08-19

### Added

- Added RPM packaging for Linux (Fedora, RHEL, CentOS, and compatible
  distributions). The release pipeline now publishes `.rpm` alongside the
  existing AppImage, includes the required public maintainer metadata, and
  uses the same stable `Orkestrai-<version>.<arch>.rpm` naming as the other
  installers. It validates both the RPM and its entry in `latest-linux.yml`
  before publication (thanks to @rlevidev).

## 0.13.0 - 2026-08-18

### Added

- Added reusable Canvas annotations. Selected shapes expose a visible duplicate
  action and support Cmd/Ctrl+D; Cmd/Ctrl+C and Cmd/Ctrl+V copy and paste one
  shape or a complete multi-selection while preserving size, text, styling,
  editable arrow geometry, and relative spacing.
- Added a native API Client node shared by Canvas and Workbench. It creates and
  executes HTTP requests with methods, headers, Bearer/Basic authentication,
  JSON/text/XML or URL-encoded form bodies, variables,
  response timing, size, status, and formatted previews; imports Bruno folders
  through Bruno's official parser and Postman Collection v2.1 JSON; and can
  reopen an imported source in its installed desktop application. Connected
  agents can list and execute saved requests through typed Orkestrai MCP tools
  without receiving stored authentication secrets in the inventory response.
- Added an explicit agent-facing Design contract and high-throughput batch
  tools. `design_reference` provides exact schemas and examples on demand,
  `design_create_elements` creates complete screens in one revision, and
  `design_apply_blueprint` atomically combines layers, tokens, bindings,
  components, prototypes, and motion. Provisioned skills and guided UI
  exploration briefs now require the read-once, batch, verify workflow and
  prohibit schema probes, installation inspection, and scratch discovery
  scripts.
- Added a guided three-direction UI exploration to the Canvas Design menu. One
  transaction creates a linked specification, eight progressive Kanban tasks,
  and native Clarity, Expressive, and Efficient Design documents. Each designer
  first produces one representative desktop screen and one mobile screen with a
  five-minute first-revision target, preferably through semantic HTML/CSS import.
  Canvas nodes now expose waiting, working, stalled, ready, and reviewed states;
  the Quality panel adds revision-aware human approval and traceable change
  requests. Only an approved direction expands into responsive states, typed
  tokens, reusable components, prototype, and framework code. The structural
  audit is explicitly separated from visual quality review, and existing guided
  exploration nodes remain compatible with the new progress and review flow.
- Indexed Canvas nodes and edge adjacency once per immutable graph snapshot so
  floating handles and connection geometry no longer scan the complete graph
  for every rendered edge in dense workspaces. Canvas graph updates now replace
  raw immutable arrays and refresh nodes, edges, and floors without rechecking
  every provider, keeping agent-driven changes and new UI explorations responsive.
- Added application-wide audio device controls under Settings → Voice. Users
  can select and test the microphone used by every local dictation surface and
  the speaker used by previews and spoken replies. Device removal falls back
  to the system default, while permission, missing-device, interrupted-capture,
  and likely single-microphone contention failures now have distinct guidance.
- Made canvas connections adaptive to workspace density and visibility. Small
  canvases keep the full Verlet rope physics, medium canvases reduce simulation
  work, and dense or offscreen connections use static curves or lines while
  preserving activity colors and animation on emphasized conversations. Hidden
  windows and reduced-motion environments stop edge animation entirely.
- Completed the quality, scale, and recovery phase of native Design Mode. A
  live audit reports naming, clipping, overlap, WCAG contrast, and accessibility
  issues and selects the affected layer. Four complete native templates create
  editable product, marketing, mobile, or design-system foundations through the
  revision-safe command bus. Automatic backups, corruption recovery, schema
  migration, bounded history, explicit restore, and viewport-based incremental
  rendering protect large documents. Connected agents use the same audit and
  template operations through typed Orkestrai CLI and MCP commands.
- Expanded provider Usage into one capability-driven inventory for all eight
  supported agent CLIs. Claude, Codex, and Kimi retain verified automatic quota
  windows and routing. Antigravity, Cursor, Devin, OpenCode, and Cline now show
  their documented interactive CLI, administrative API, or underlying model-
  provider limitations with official links instead of fabricated percentages.
- Added live human-agent collaboration to native Design documents. The Design
  editor now shows participant presence, cursors, selections, short layer
  leases, follow mode, anchored comment threads with replies and resolution,
  and revisioned visual proposals with structural diffs and explicit human
  approval or rejection. Approved proposals apply atomically; conflicting
  edits are blocked before mutation. Proposals can open an existing Council or
  create a parallel Git Floor without creating a second design system. The
  encrypted Remote Companion exposes only sanitized page, activity, comment,
  and proposal summaries, with independent per-device View, Comment, Propose,
  Edit, and Decide permissions. Connected agents use the same versioned
  comments and proposals through typed Orkestrai MCP tools.
- Added native interactive prototyping and motion to Design Studio. Designers
  and agents can define multiple starting flows, attach click, press, hover, or
  timed interactions to any layer, navigate frames, open or close overlays,
  return through history, scroll to content, and switch variable modes. The
  focused player supports transitions, hotspots, fixed layers, overflow,
  device framing, fullscreen, and self-contained read-only HTML sharing.
  Reusable motion tokens, per-layer timelines, keyframes, easing, CSS keyframe
  export, and Motion.dev output live in the same revision-safe Design document
  and are indexed by universal search and available through the Orkestrai MCP.
- Completed the native Design delivery phase with safe code-to-design import
  for HTML/Tailwind, Svelte, React/JSX, and Vue; design-to-code adapters for
  Svelar/Svelte 5, React, Next.js, Vue 3, and HTML/Tailwind; and preview-before-
  write generation protected against concurrent design/file changes and
  symlink escapes outside the workspace. Generated code
  prioritizes existing Code Connect component mappings, records the linked
  artifact on the Design document, and opens directly in the Workbench Monaco
  editor. Visual validation captures a live Portal or attached iOS/Android
  device, compares it with the selected frame through normalized pixel diff
  and an adjustable overlay, and converts the evidence into a traceable Kanban
  task or a Review Center entry tied to the real Git change. Agents use the
  same import, preview, and protected-write flow through typed Orkestrai MCP
  tools or the bundled CLI, with revision and task attribution preserved.
- Added first-party Figma interoperability to native Design Mode. Orkestrai now
  provisions the official remote Figma MCP for compatible providers, stores the
  optional read-only REST credential in the operating-system vault, inspects
  file, page, and frame links, and imports native layers, editable vectors,
  raster assets, published styles, variables, components, variants, local
  instances, and published identities from external libraries. Persistent
  Figma node mappings and separate remote/local hashes
  power a selective synchronization preview that distinguishes incoming
  changes, local edits, removals, and conflicts. Figma sources are searchable,
  preserve existing Code Connect links, and are exposed to agents through typed
  inspect, import, preview, and sync tools in the Orkestrai MCP. The bundled
  loopback-only Orkestrai Design Bridge plugin transfers live Figma selections,
  copies editable SVG or structural JSON, creates a new Figma page with native
  assets, variables, styles, components, and variants from an Orkestrai
  document, and sends only reviewed linked changes back to the current Figma
  file without third-party editor code.
- Completed the Design Systems phase of native Design Mode. Designers can start
  from product, marketing, or mobile token presets; import DTCG JSON or CSS
  variables; export DTCG, CSS, or Tailwind tokens; and audit duplicate, unused,
  and repeated hardcoded values plus repeated component candidates. Frames and
  groups can become reusable components with linked instances, text, boolean,
  and slot properties, local overrides, whole-instance or variant swapping, and
  safe detaching. Versioned local libraries publish to explicitly authorized
  workspaces, preserve local placement while synchronizing, and can be detached
  into local copies. A read-only codebase scan extracts CSS variables, static
  Tailwind tokens, and Svelte, React, or Vue component contracts without
  executing project code, then maintains source hashes and visual-to-code
  links. Tokens and components are also available through universal search,
  Canvas summaries, and the revision-safe MCP command bus.
- Native Design documents now include typed design variables organized into
  collections and modes. Designers can create color, spacing, radius,
  typography, opacity, effect, breakpoint, string, and boolean tokens, reuse
  values through aliases, bind compatible layer properties, and switch the
  active mode with an immediate canvas preview. The same revision-safe command
  bus is exposed to agents through `design_apply_operations` in the Orkestrai
  MCP, including variable, mode, alias, and binding operations.
- SVG files copied, pasted, dropped, or chosen in Design Mode are now parsed
  into editable native vector layers, including paths, primitive shapes,
  nested transforms and group hierarchy, inline and class styles, reusable
  gradients, and `use` references. Designers can group and ungroup layers,
  move or resize a group with its descendants, select or list every layer that
  uses a fill or stroke color, apply one color to the current selection, and
  replace matching solid or gradient-stop colors across the page. A selection
  can be copied as SVG or PNG and exports crop to the selected artwork when a
  selection exists.
- Expanded native Design Mode with Pen paths and editable points, boolean
  operations, masks, multiple solid or gradient fills and strokes, visual
  effects, blend modes, rulers, persistent guides, snapping, alignment and
  distribution. Frames now support horizontal, vertical, wrapping, and grid
  auto layout plus responsive child constraints. Images and SVGs can be
  imported by picker, paste, or drag and drop, reused from the document asset
  library, and exported with the design to SVG, PNG, JPEG, WebP, or PDF.
  Revision-bound raster thumbnails keep large Design nodes inexpensive on the
  Canvas while preserving the live vector renderer as a fallback.
- Added the first phase of Orkestrai's native Design Mode. A persistent Design
  node now opens the same structured visual document in Canvas and Workbench,
  with frames, rectangles, ellipses, text, layers, property editing, zoom,
  undo/redo, revision history, and live refresh when an agent changes it.
  Connected agents use typed CLI/MCP operations with optimistic revision
  checks instead of rewriting project JSON directly.

### Fixed

- Kept terminal keyboard input isolated from Canvas accessibility shortcuts.
  Escape now reaches Vim, merge/rebase editors, pagers, and other terminal TUIs
  without deselecting the node or blurring xterm, while terminal search and
  dictation shortcuts remain local to the terminal.
- Prevented wheel events over terminals and other Canvas nodes from falling
  through to the viewport at their scroll limits and unexpectedly zooming the
  complete Canvas. Canvas zoom now remains restricted to the actual pane.
- Preserved the current directory of native shell terminals across app restarts
  by tracking OSC 7 and the live PTY process directory, without changing the
  working directory of agent terminals or provider resume behavior.
- Added explicit note discovery to the Orkestrai CLI and MCP so Cursor and other
  providers can list existing workspace notes before reading, editing, or
  appending instead of treating an empty connected-node list as an empty
  workspace.
- Restored documentation content to the universal Command/Ctrl+K search after
  the workspace index had reduced it to an "Open documentation" command.
  Localized topics, use cases, and changelog entries now appear alongside
  workspace results with accent-insensitive matching and direct anchors, even
  when the workspace search request fails.
- Fixed Design documents clipping frames placed outside the nominal page.
  The editor now derives a stable expandable scene from the actual artwork,
  fits every frame, exports the complete content, and supports native
  trackpad/scroll navigation plus Hand (`H`), Space-drag, and middle-button
  panning at zoom levels down to 2%.
- Fixed finished Git Floors accumulating their cloned or recruited nodes in the
  Workbench and Control Center. Nodes from landed or deleted floors are now
  archived, their obsolete edges are removed, and legacy records are repaired
  during migration. Active floor agents show their floor name, cloned terminals
  never inherit PTY or provider conversation ids, and bridge recruitment now
  honors and validates its existing floor target instead of silently placing
  the agent elsewhere.
- Fixed WSL terminal creation and restoration on Windows by preflighting the
  exact distribution, Linux directory, login PATH, and CLI before PTY spawn,
  then tracking provider transcripts inside that distribution's Linux home.
  Only confirmed conversation ids are persisted or resumed; missing or invalid
  ids start clean instead of invoking a speculative latest conversation.
  Missing distributions, paths, and commands now produce distinct actionable
  errors without falling back silently to native Windows.
- Rebuilt Design Mode interaction around explicit layer and vector-edit states.
  Pen now previews its next segment and close target, continues existing open
  paths, bends segments directly, splits curves without changing their shape,
  and supports multi-point box selection, group transforms, keyboard nudging,
  and corner, mirrored, asymmetric, or disconnected handles. Selected layers
  have eight direct resize handles with Shift/Option modifiers, path geometry
  scales with its bounds, rotated paths edit in place, and text can be edited
  directly on the canvas. Editing overlays no longer leak into exports or
  thumbnails, selection contrast stays legible across themes, and multiline
  text wraps consistently while inline editing grows the layer to keep every
  line visible.
- Design shapes now draw by dragging in any direction, with a live preview and
  the exact released size; a simple click still creates the useful default.
- Isolated Design Mode keyboard shortcuts from the underlying Canvas so Delete
  removes only the selected layer instead of also deleting its Design node,
  and replaced invalid cloning of Svelte state proxies that froze deletion.
- Exposed rotation and text alignment in the property inspector, matching
  capabilities already supported by the native document and renderer.

## 0.12.0 - 2026-08-15

### Added

- Added mixed Windows and WSL execution inside the same workspace. The
  workspace runtime remains the default, while every terminal can inherit it,
  force native Windows, or target an exact installed WSL distribution and Linux
  project path. Provider detection and models, PTY sessions, generic resume,
  Council runs, recruited agents, and the Orkestrai bridge follow the terminal's
  effective runtime. Changing an override restarts only that terminal, and
  invalid paths or missing distributions fail clearly without a silent fallback.

### Fixed

- Included the WSL runtime modules in the packaged desktop server so installed
  Windows builds can create, restore, and run WSL-backed workspaces.
- Derived the Windows host folder of a WSL workspace from its Linux project
  path so creating or editing one no longer required a second matching path and
  no longer failed with a spurious "Linux path does not match the workspace
  folder" error. The working directory field is now filled and locked
  automatically whenever the WSL runtime is selected.

## 0.11.0 - 2026-08-15

### Added

- Added experimental end-to-end encrypted workspace sharing with one-time link
  and QR invites for either a browser/mobile companion or another installed
  Orkestrai app, explicit device fingerprint approval, Viewer, Collaborator,
  Operator, and Administrator roles, immediate revocation, command audit, and a
  bounded remote PWA for live team state, tasks, reviews, activity, provider
  usage, and leader messages. The browser stores its pairing key as a
  non-extractable WebCrypto key and removes the invitation secret from the URL
  before connecting.
  A versioned HKDF/AES-GCM protocol protects against replay and tampering; the
  opaque rate-limited WebSocket relay cannot decrypt content. Operators can
  hold traceable, structured conversations with an agent, and Administrators
  can start or restore one. Raw terminal control is a separate per-device
  Administrator permission that is disabled by default, rate-limited, audited,
  and limited to one terminal at a time. Files, notes, portals, credentials,
  tokens, private URLs, and local paths remain on the host.
  Operator and Administrator devices can also dictate leader messages through
  the host's local STT model without sending plaintext audio to the relay.
- Evolved legacy Routines into traceable Automations with manual, schedule,
  task, message, Git commit, GitHub pull request, webhook, file-change, and
  provider-usage triggers; agent prompt, task creation, and desktop notification
  actions; development, design, marketing, research, and operations recipes;
  idempotent Svelar jobs; bounded retries; and detailed execution history.
- Added Automations to Canvas, Workbench, universal search, documentation, and
  onboarding. GitHub credentials are encrypted with Electron `safeStorage`,
  requested from the server process over IPC, and never persisted in SQLite.
- Evolved the focused workspace view into Workbench with persistent open items,
  vertical tabs by default, optional horizontal tabs, and up to eight recursive
  right/down resizable panes for live canvas artifacts.
- Added explicit open-right/open-below actions, tab movement between panes,
  active-pane feedback, safe recovery when persisted nodes no longer exist,
  and keyboard navigation between open items and panes.
- Added a global `Cmd/Ctrl+K` search for workspaces, agents, tasks, notes,
  artifacts, roles, skills, workspace files, settings, and commands, with
  previews, recent items, favorites, and direct pane placement.
- Added workspace-confined ripgrep file search and virtualized result rendering
  for large result sets.
- Added a single workspace attachment pipeline for files up to 10 MB and
  HTTP/HTTPS links, with upload, paste, and drag-and-drop support across agent
  prompts, tasks, notes, and composers. Files are stored under
  `.orkestrai/attachments/` and complete references are delivered to agents.
- Added a compact provider usage footer to the Workbench with every reported
  5-hour, weekly, or monthly quota window and severity-matched percentages.
- Added a lazy-loaded Monaco editor to Workbench files with persistent models,
  undo and view state, find/replace, symbol navigation, formatting, configurable
  minimap and wrapping, optional autosave, and explicit dirty-buffer protection.
- Added offline Markdown, PDF, and image previews with source switching, page
  and zoom controls, image pan and dimensions, plus safe metadata and a system
  application action for binary files.
- Added a Workbench Control Center with append-only agent activity history,
  current tasks, state duration, provider usage, and a verified communications
  inbox that survives view changes and restarts without waking idle terminals.
- Added persistent message delivery tracking under one message id across
  queued, sent, delivered, acknowledged, replied, and failed transitions.
- Added Council decisions from task cards and leader menus: two to five real
  agents run independent, budget-limited perspectives against one structured
  evidence, risk, test, divergence, recommendation, and confidence contract.
  Partial provider failures preserve successful answers, optional leader
  synthesis remains advisory, and the final selection, consensus request, or
  rejection is always human and persisted. Implementation runs use isolated
  Git floors and can land only the selected committed result after a fresh
  clean-target and conflict preview; Council never pushes or merges by itself.
- Made phase 0–8 features discoverable as one product surface: Council now has
  visible entry points in the Canvas toolbar, Workbench explorer, and global
  search; guided tours persist across Canvas/Workbench navigation; every
  documented use case links to its tour; and the tour catalog now includes
  search plus a dedicated reference-attachment workflow.
- Added a Workbench Review Center with structured staged/unstaged Git status,
  branch synchronization, bounded Monaco diffs, persisted file/line comments,
  stale-context detection, task and agent context, and approve, request changes,
  or reject decisions. Requested changes are handed directly to the responsible
  agent when its terminal is available.
- Added Portal Design Mode to the installed desktop app: inspect and highlight
  a real page element, review a cropped screenshot and bounded safe context,
  then create a traceable Kanban task for leader triage, assign a new task to an
  agent, or append it to an existing task. Cookies, headers, tokens, storage,
  query strings, and hidden state are excluded from the captured context.
  Workspace and portal route parameters are validated explicitly so strict
  request validation does not block delivery.
- Added a persistent workspace-scoped Mobile Device node shared by Canvas and
  Workbench. On Apple Silicon Macs it controls local iOS Simulators; on macOS,
  Windows, and Linux it discovers Android Studio SDK tools, starts or attaches
  to local AVDs, and can attach to authorized USB or network Android devices
  after an explicit physical-device confirmation. Android video uses the
  bundled scrcpy 3.1 server with hardware-accelerated WebCodecs decoding and
  supports touch, swipe, pinch, rotation, Back, Home, Recents, text input, APK
  installation, package/activity launch, screenshots, bounded logcat output,
  UIAutomator trees, and runtime permissions. Matching `orkestrai device` CLI
  and MCP tools use the same workspace session. Orkestrai owns at most one
  session per workspace and stops only helpers and emulators it started.

### Changed

- Stabilized the workspace-sharing dialog dimensions across Invitation, Access,
  and Audit, added an unmistakable active-tab treatment, and kept each tab's
  content independently scrollable.
- Made the Canvas tool strip icon-first with accessible tooltips, kept the
  documentation header available while scrolling, reorganized changelog
  releases into collapsible numbered changes, aligned sharing form controls,
  and added explicit Canvas and native Workspace menu entry points for joining
  a remote workspace.
- Rebuilt the application visual system around semantic theme tokens. The
  default dark palette now pairs graphite surfaces with the Orkestrai gold,
  the light palette has deliberate contrast, and Canvas, Workbench, Settings,
  documentation, Provider Center, side panels, dialogs, menus, fields, and
  voice-orb docking now share one compact responsive hierarchy.
- Protected workspace folders on macOS now declare localized Downloads,
  Documents, and Desktop access reasons. Canvas and Workbench replace raw
  `EPERM`/`EACCES` errors with a recovery panel that can reauthorize the exact
  project folder and retry without restarting the app.
- Workspace sharing now defaults to the production
  `wss://relay.orkestrai.app/v1/connect` endpoint. The containerized relay
  accepts the installed app's dynamic loopback origins and the official website
  and Remote PWA origins, while rejecting unrelated browser origins. The web
  companion reconnects with bounded exponential backoff when its host is away.
- Recreated the production relay with the official Remote PWA origin enabled,
  fixing browser and mobile invitations that remained stuck reconnecting before
  their device-approval request reached the host.
- Restarting an Android stream now reopens its stable AVD definition instead
  of trying to boot the expired temporary `emulator-*` serial.
- Mobile Device streams now fit the complete device screen inside both the
  Canvas node and Workbench pane by default. Independent viewport controls add
  stable zoom steps, actual-size mode, automatic refitting after pane resize or
  rotation, and two-axis scrolling without changing device touch coordinates.
- Moved workspace files into a native Workbench explorer and local editor tabs.
  Opening a file from the explorer, Canvas file tree, or global search now goes
  directly to the Workbench instead of creating a disconnected Editor node on
  the canvas.
- Renamed the user-facing Terminals mode to Workbench while preserving the
  existing `/terminal` route and live PTY sessions for compatibility.
- Bundled the variable Inter, Sora, and JetBrains Mono fonts locally so the
  desktop interface no longer depends on Google Fonts or network availability.
- Grouped the Workbench explorer into agents, work, content, and tools, and
  migrated old two-pane layouts automatically to the recursive v2 format.
- Consolidated the Usage panel, Usage node, and Workbench footer onto one
  shared five-minute snapshot and refresh timer to avoid duplicate provider
  requests.
- Limited large text reads at the filesystem boundary and opens the first
  512 KB read-only instead of loading or accidentally overwriting the full file.
- Replaced ten-second activity polling in Canvas and Workbench with WebSocket
  updates from confirmed PTY, task, and bridge events. Informational events stay
  in Control Center; native notifications are reserved for attention and
  completion transitions.
- Made `orkestrai ask` and its MCP tool return the persistent message id and
  succeed only after the response is confirmed and recorded.

### Fixed

- Routed Remote leader messages through the same correlated conversation path
  as direct agent chat, so the overview shows the sent prompt, delivery state,
  and reply. Claude turns that pause for tools now wait for the real `end_turn`
  and combine every assistant text block instead of publishing an interim
  "I will check" message as the final answer.
- Bound remote chat replies to the exact injected prompt for every registered
  provider and repaired stale conversation IDs before publishing a reply,
  preventing output from another CLI session from appearing in the browser.
  Structured transcript completion now also returns without waiting for the
  terminal redraw timeout.
- Made the encrypted remote terminal fit phone, tablet, and desktop viewports,
  recalculate PTY columns on visual viewport changes, and close the agent chat
  dialog before opening the full-screen terminal.
- Let Workbench agent names and roles wrap onto dedicated lines in the explorer,
  and let vertical open-item labels grow to their full name instead of hiding
  distinguishing text behind ellipses.
- Applied cross-origin isolation headers to production static assets so Monaco
  and PDF workers run off the UI thread instead of being blocked after packaging.
- Made note attachment removal delete the inserted Markdown reference and the
  workspace file together instead of hiding only the attachment chip and
  leaving orphaned content under `.orkestrai/attachments/`.
- Docked the pinned voice orb in a dedicated Workbench header slot so it no
  longer covers tabs or contextual actions; unpinned placement remains freely
  movable and keeps the user's saved canvas position.
- Made open-to-the-side switch cleanly to a different workspace before creating
  splits, preventing empty panes and mixed workspace context.
- Removed the slow provider/model diagnostics from the Canvas and Workbench
  startup path, and fixed a command-palette reactive loop that could leave both
  views stuck in their initial loading state despite completed API requests;
  the palette now also keeps its full responsive list-and-preview layout.
- Preserved the visible artifact when closing its active Workbench pane, and
  corrected terminal status semantics and light-theme explorer contrast.
- Deduplicated same-workspace provisioning, isolated checks for different
  workspaces, and made every bridge repair read/write asynchronous, so a pending
  macOS folder prompt cannot block Canvas or Workbench in another workspace.

## 0.10.0 - 2026-08-11

### Added

- Added a focused Terminals workspace view with a searchable cross-workspace
  explorer for live terminals, task boards, notes, portals, files, flows, and
  usage. Switching back to the canvas preserves the active workspace and node.
- Added five terminal palettes for a total of ten named themes, each with a
  complete ANSI color set and a visual swatch selector.

### Changed

- Consolidated provider, role, theme, reload, Maestro Mode, and removal into a
  compact terminal header menu so actions remain usable on narrow nodes.

### Fixed

- Made the global voice orb resolve and open the active workspace leader in
  Terminals mode before starting dictation, instead of reporting that no
  workspace or leader exists.
- Resized existing PTY sessions to the full focused viewport when opening them
  in Terminals mode, preventing agent chats from staying compressed and garbled
  at their smaller canvas dimensions.
- Replaced the overlapping icons in the Terminals header's locate-on-canvas
  action with one clear, optically centered icon.
- Clarified in voice settings that macOS reserves the standalone Fn/Globe key;
  app shortcuts must use a capturable combination or an F1-F12 key.

## 0.9.1 - 2026-08-11

### Fixed

- Generated valid YAML frontmatter for Kimi role agent files and lazily repaired
  legacy or missing instruction files before launching a terminal, preventing
  Kimi from exiting with an `Invalid agent file` error.
- Added a visible, clickable pinned or movable badge to the global voice orb
  and exposed its platform-specific position shortcut in the tooltip instead
  of hiding the controls behind an undocumented modifier click.

## 0.9.0 - 2026-08-11

### Added

- Added an explicit 5-hour, weekly, or monthly window selector to quota-aware
  routing, with a clear unavailable state when a provider does not report the
  selected period.

### Changed

- Installed preset roles through each provider's native instruction mechanism:
  Claude system prompts, Codex developer instructions, and Kimi agent files.
  Other providers now receive a short reference to the versioned role file
  instead of a long terminal paste.

### Fixed

- Parsed Kimi's current remaining-quota response and Codex additional rate
  limits so every reported 5-hour, weekly, or monthly window appears in both
  Usage surfaces without duplicate bars.
- Fixed the generated shadcn switch state selectors so enabled and disabled
  states are visually distinct and accessible.
- Rebuilt the workspace editor with bounded scrolling, responsive fields, a
  stable footer, and CSRF-protected MCP and preset actions.
- Moved the Windows title-bar divider below the native caption overlay so it
  spans the complete window width.

## 0.8.3 - 2026-08-10

### Added

- Added an opt-in voice setting that submits terminal dictation with Enter while
  leaving regular text fields in insert-only mode.

### Fixed

- Rebuilt the searchable provider model selector with the official
  shadcn-svelte combobox composition so its search field remains visible,
  aligned, filterable, and keyboard accessible inside the agent dialog.

## 0.8.2 - 2026-08-10

### Changed

- Made `orkestrai ask` preserve unquoted multi-word messages and require an
  explicitly confirmed provider reply before agents may report a consultation.
- Made `orkestrai task done` hand completion back to the workspace leader
  automatically without colliding with a human draft in the leader terminal.

### Fixed

- Matched Codex rollout sessions by their real workspace directory, preventing
  concurrent Codex terminals in different workspaces from reading each other's
  transcripts or confirming the wrong reply.
- Matched Kimi sessions by the provider's exact workspace-path hash instead of
  a shared final folder name such as `app`.
- Made unconfirmed and timed-out bridge requests fail with a nonzero exit code
  instead of appearing successful to the calling agent.

## 0.8.1 - 2026-08-10

### Added

- Added a searchable, bounded, and scrollable model selector for providers with
  large account catalogs, including Devin.
- Added deterministic canvas organization for either the current node selection
  or the whole workspace through the toolbar, command palette, and shortcut.
- Added a styled Windows desktop title bar with File, Edit, View, Workspace,
  Window, and Help menus while preserving native window controls.

### Changed

- Made the global voice orb pinnable and draggable within the visible canvas and
  kept it clear of open panels such as Presets, Usage, Roles, and Ports.
- Aligned Usage node progress colors with the panel's per-window green, yellow,
  and red thresholds, and loaded an initial Skills search automatically.
- Improved Orkestrai Light contrast across panels, canvas nodes, text, buttons,
  icons, provider marks, hover states, and onboarding surfaces.

### Fixed

- Captured the focused editable field before the global microphone takes focus,
  so dictation works on the first click without incorrectly requiring a leader.
- Validated real provider transcripts before resuming saved conversations,
  clearing stale Claude ids without re-injecting roles or activating idle agents.
- Used Windows command shims instead of launching provider JavaScript files
  directly, preserving CLI startup and workspace session recovery.
- Kept connections behind every canvas node and corrected terminal selection
  coordinates on Windows displays with DPI scaling.

## 0.8.0 - 2026-08-10

### Added

- Added a persistent Usage canvas node for Claude, Codex, and Kimi quotas with
  configurable source provider, fallback provider, and routing threshold.
- Added `orkestrai usage` to the native CLI and MCP bridge so leaders inspect
  the same quota snapshot and recommendation before assigning new work.
- Added three dark application themes, one light theme, and a semantic token
  editor with live preview, duplication, validated JSON import, and export.
- Added localized documentation, use cases, and onboarding tours for quota-aware
  delegation and custom themes in Brazilian Portuguese, English, and Spanish.

### Changed

- Updated the canvas, nodes, Provider Center, Skills, documentation, and Settings
  surfaces to honor the selected global theme tokens.
- Updated leader bridge instructions to route only new work to a healthy fallback
  and never silently move an active task to another provider.

## 0.7.0 - 2026-08-10

### Added

- Added a compact Agents menu to the canvas toolbar that lists every registered
  provider and sends unavailable agents directly to Provider Center.
- Added a global, persistent preference for pinning up to four ready agents as
  direct toolbar buttons in the user's chosen order.
- Added localized documentation, use case, and guided onboarding for the agent
  menu in Brazilian Portuguese, English, and Spanish.

### Changed

- Consolidated the eight provider buttons into the Agents menu while keeping
  Shell directly accessible and preserving the existing agent drawing flow.

## 0.6.0 - 2026-08-10

### Added

- Added Devin as a native provider with official CLI detection, account model
  discovery, autonomous interactive sessions, headless execution, and exact
  conversation resume.
- Added read-only discovery of concurrent Devin sessions by real workspace
  directory and clean agent replies from Devin's ATIF transcripts.
- Added Orkestrai skill and MCP bridge provisioning for Devin through
  `.devin/skills/orkestrai` and `.devin/mcp_config.json`.
- Added a localized Devin use case and guided onboarding tour in Brazilian
  Portuguese, English, and Spanish.

### Fixed

- Started Cursor Agent with workspace trust, MCP approval, and autonomous write
  access so canvas agents do not stop on repeated confirmation prompts.
- Started Antigravity autonomously and exposed its low, medium, and high effort
  controls in the agent configuration.

## 0.5.2 - 2026-08-10

### Fixed

- Raised the packaged server request limit from the adapter's 512 KB default
  so local dictation accepts recordings of approximately 15 minutes instead
  of failing after only a few seconds.
- Added a localized, actionable message when a recording exceeds the bounded
  upload limit in either global or terminal dictation.
- Restored Portal pages automatically when their saved local server starts
  after the canvas, and made automation wait for a real page load instead of
  running against Chromium's empty error document.
- Reserved each new Claude conversation id before spawn, preventing concurrent
  agents in the same workspace from swapping transcript ownership and sending
  corrupted terminal redraws through agent-to-agent replies.
- Preserved actionable Portal failure details through the CLI and rejected raw
  TUI output whenever a structured provider transcript cannot be confirmed.
- Stopped re-injecting roles when provider conversations resume. Restored
  terminals now submit input only to agents with assigned unfinished tasks or
  to the leader when unfinished work still needs an owner, including custom
  Kanban stages.
- Kept the packaged server responsive while macOS waits for workspace-folder
  consent by moving the initial access check off the event loop; a denied or
  interrupted check is retried instead of being cached as provisioned.

## 0.5.1 - 2026-08-10

### Fixed

- Restored every terminal automatically after an application restart by
  discarding process-local PTY identifiers that no longer exist while
  preserving each provider's real conversation identifier.
- Added a stable WebSocket error code and removed the timing window that could
  briefly reattach a recovering terminal to its obsolete PTY identifier.

## 0.5.0 - 2026-08-10

### Added

- Added global local dictation for every editable text field, including task
  titles and descriptions, roles, notes, and forms. When no field is active on
  the canvas, the voice control retains its leader-terminal shortcut.
- Added in-place provider switching for terminal agents. The replacement starts
  a clean provider conversation while preserving the node name, role, Maestro
  status, floor, position, theme, and team connections.
- Added automatic preset-role delivery when a terminal starts and initial
  kanban queue delivery to the leader with complete title, description, images,
  and linked-note context.
- Added task titles, stages, and assignees to the ground and worktree summaries
  in Floors.

### Changed

- Expanded every built-in preset role with a concrete mission, team context,
  operating process, acceptance criteria, handoff requirements, and a
  Kanban-first delegation protocol.
- Classified native notifications as task completion, project completion,
  attention, or information. Completing a task now emits its own explicit task
  notification, while project completion is reserved for the whole project.
- Required leaders to create and assign delegated work on the board before
  sending direct agent messages.

### Fixed

- Matched the shape text editor to the rendered font size, weight, alignment,
  and color so large text remains legible while editing.

## 0.4.0 - 2026-08-09

### Added

- Added native Cursor Agent, Antigravity CLI, and Cline CLI adapters alongside
  Claude Code, Codex CLI, Kimi Code, and OpenCode.
- Added provider-specific model, reasoning-effort, interactive, headless,
  structured-output, and exact-resume contracts where each CLI supports them.
- Added bridge skills and MCP provisioning for Cursor (`.cursor/mcp.json`),
  Cline (`.cline/mcp.json` with workspace-scoped settings), and Antigravity
  (`.agents/mcp_config.json`).
- Added exact session discovery from Cursor transcripts, Antigravity's
  workspace cache, and Cline session manifests, plus clean transcript reads for
  agent-to-agent replies.
- Added localized documentation and onboarding for choosing agents by desired
  outcome, aimed at developers, vibe coders, designers, marketers, creators,
  and product teams.
- Added a localized Provider Center that detects available CLIs, explains each
  provider's capabilities, and provides OS-aware installation and official
  authentication guidance without collecting credentials.
- Added language selection as the first onboarding step, persisted immediately
  for Brazilian Portuguese, English, or Spanish.

### Changed

- Replaced fixed provider enums and effort lists across the canvas, validation,
  tours, recruitment bridge, and PTY transport with adapter registry metadata.
- Prevented ambiguous latest-session fallback for providers whose exact
  conversation ID is not known.
- Changed the default interface language for new installations to English;
  existing saved language preferences remain unchanged.

### Fixed

- Prevented the initial locale request from mixing languages on one screen or
  discarding an early click while the application remounted.
- Ensured preset terminals are materialized through the current provider
  adapter so Claude, Codex, and Kimi start with their autonomous full-access
  flags. Existing provider terminals with empty arguments are repaired lazily,
  while customized arguments remain untouched.

## 0.3.0 - 2026-08-09

### Added

- Added up to ten customizable task-board stages with names, colors, ordering,
  safe deletion, and automatic awareness through the Orkestrai CLI and MCP
  bridge.
- Added Campaign and launch, Brand and design, and Content and SEO teams with
  localized briefs, specialist roles, portable skills, notes, tasks, and canvas
  layouts for marketers, designers, creators, and multidisciplinary teams.
- Added the Orkestrai Contributing preset with a Claude lead, independent Codex
  and Kimi oracles, Svelar, desktop, and QA/release specialists, a six-stage
  board, and a consensus Flow that requires both oracle approvals before task
  creation.

### Changed

- Expanded the product language and documentation beyond software engineering
  so non-programmers can start from familiar goals, briefs, stages, and
  approvals while technical agent controls stay automatic.

## 0.2.0 - 2026-08-09

### Added

- Added a first-class preset library to the canvas with search, category
  filters, create-new and merge-into-current flows, plus ready-made Product,
  React, Next.js, SvelteKit, Svelar, and Laravel teams.
- Added preset format v2 with portable `SKILL.md` files and complete task
  descriptions/status, while preserving compatibility with existing presets
  and never carrying PTY runtime state.
- Added a localized catalog of 12 installable roles covering leadership,
  product, architecture, frontend, backend, Svelar, QA, security,
  accessibility, documentation, release, and performance.
- Added an operational Floors overview that combines active agents, assigned
  tasks, changed files, branch synchronization, and latest commit information
  for ground and every Git worktree.
- Added localized native Electron menus for workspace, editing, view, window,
  documentation, changelog, updates, and issue reporting on macOS, Windows, and
  Linux.

### Changed

- Aligned Settings and Documentation with the website's neutral dark surfaces,
  brand action colors, compact radii, and operational typography.
- Made presets discoverable from the sidebar even before a workspace exists,
  from the bottom canvas toolbar, and from the native desktop menu.

## 0.1.5 - 2026-08-09

### Changed

- Reclassified terminal silence as a neutral idle state, with a green status
  indicator instead of a false attention warning.
- Renamed the terminal navigation shortcut to describe idle agents accurately.

### Fixed

- Stopped ordinary terminal silence and successful unload/reload exits from
  generating native desktop notifications; completion and attention messages
  now require an explicit event, while abnormal exits remain visible.
- Added a per-session composer delivery queue that preserves unfinished human
  drafts, serializes automated agent messages, and prevents concurrent input
  from being combined in the leader terminal.
- Removed the silent 4,000-character truncation from inter-agent messages.
- Corrected missing Brazilian Portuguese accents across the main UI, update,
  voice, workspace, task, terminal, and agent instruction surfaces, with a
  regression test for frequently mistyped words.

## 0.1.4 - 2026-08-08

### Changed

- Required every official macOS release to use Developer ID Application signing
  and Apple notarization; the ad-hoc fallback remains available only for local
  packaging.
- Added a release preflight gate for repository visibility and all five Apple
  signing/notarization secrets.
- Added the one-time dual-feed transition: `0.1.4` is published to both the
  main repository and the legacy public update repository, while future builds
  use the main repository feed.

### Fixed

- Prevented the release workflow from silently publishing an unsigned macOS
  package when a signing credential is missing.
- Added CI verification for the signing authority, Team ID, Hardened Runtime,
  Gatekeeper acceptance, and stapled notarization ticket on Apple Silicon and
  Intel app bundles.

### Notes

- macOS users on an unsigned or ad-hoc-signed build need one manual installation
  of `0.1.4`. This signed and notarized build opens normally and enables trusted
  in-place updates for subsequent releases.

## 0.1.3 - 2026-08-07

### Fixed

- Fixed the partial ad-hoc signature in the macOS `0.1.2` packages, which
  Gatekeeper reported as a damaged application.
- Applied complete ad-hoc signing to unsigned macOS bundles and added deep
  signature, DMG, and ZIP validation before publication.
- Disabled in-place replacement for unsigned macOS builds so the current
  installation is preserved and the app offers a manual download instead.

### Notes

- On first launch of an unsigned macOS package, try opening the app, dismiss the
  warning, then use **System Settings > Privacy & Security > Security > Open
  Anyway**. Automatic replacement without this warning requires Apple Developer
  ID signing and notarization.
- Windows packages were not affected by the macOS signing issue.

## 0.1.2 - 2026-08-07

### Changed

- Increased the automatic Usage refresh interval from 60 seconds to 5 minutes.
- Aligned the server cache with the same interval to prevent duplicate provider
  requests when the panel is reopened or the app returns to the foreground.
- Kept manual refresh as an explicit cache bypass.

### Fixed

- Reduced the risk of Claude HTTP 429 responses during long Usage sessions.

## 0.1.1 - 2026-08-07

### Fixed

- Moved `electron-updater` into production dependencies so installed apps
  contain the updater module.
- Replaced the incorrect "installed app only" diagnosis with a real package
  error when the updater module is unavailable.
- Ensured user-created Kanban tasks reach the leader with the complete title,
  Markdown description, and every attached image.
- Added regression coverage for complete task briefings and packaged updater
  availability.

### Notes

- Installations on `0.0.1` and `0.1.0` must install `0.1.1` manually once.

## 0.1.0 - 2026-08-07

### Added

- Added the first public cross-platform release pipeline for macOS Apple
  Silicon and Intel, Windows x64, and Linux x64.
- Added atomic draft publication with installer, blockmap, manifest, size, and
  SHA-512 validation.
- Added reliable update state reporting between Electron and the renderer.

### Fixed

- Prevented the manual-install fallback from opening on ordinary network or
  GitHub availability errors when no update was found.
- Matched Windows installer names to the assets referenced by `latest.yml`.

## Earlier Development - 2026-08-01 to 2026-08-06

Before the first public release, Orkestrai was rebuilt as a local-first visual
orchestrator with:

- a persistent multi-agent canvas, PTY sessions, Maestro orchestration, Git
  floors, task boards, notes, portals, flows, routines, roles, and presets;
- the native `orkestrai` CLI and MCP bridge for Claude Code, Codex, Kimi Code,
  and OpenCode;
- complete pt-BR, English, and Spanish UI, documentation, onboarding, and tours;
- local multilingual dictation and speech, provider Usage monitoring, managed
  portal ports, session resume, desktop notifications, and automatic updates;
- Electron packaging for macOS, Windows, and Linux with persistent user data.
