<p align="center">
  <img src="orkestrai-branding/logo.svg" alt="Orkestrai" width="360">
</p>

Agent task queries return bounded open-work summaries. Use `orkestrai task read <id>`
for a full brief and `task list --assignee <agent> --cursor <id>` for scoped pages;
completed history stays accessible. Shared agent instructions emphasize focused
changes and verified functional delivery, drawing on the
[MIT-licensed Karpathy guidelines](https://github.com/multica-ai/andrej-karpathy-skills/tree/main/skills/karpathy-guidelines).

<p align="center">
  <strong>Orchestrate AI teams for building, designing, marketing, and shipping on a visual canvas.</strong>
</p>

<p align="center">
  <a href="https://github.com/beeblock/orkestrai/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/beeblock/orkestrai?label=release&color=f3c34f"></a>
  <img alt="macOS, Windows and Linux" src="https://img.shields.io/badge/desktop-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-171b20">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/beeblock/orkestrai?color=171b20"></a>
</p>

<p align="center">
  <a href="https://github.com/beeblock/orkestrai/releases/latest"><strong>Download for macOS, Windows or Linux</strong></a> · <a href="https://orkestrai.app">orkestrai.app</a>
</p>

<p align="center">
  English · <a href="README.pt-BR.md">Português (Brasil)</a> · <a href="README.es.md">Español</a>
</p>

<p align="center"><img src="docs/media/readme/orchestrate.webp" alt="The Maestro agent adds a task through the Orkestrai bridge, delegates a command to the Frontend agent and receives its answer on the canvas" width="880"></p>

Orkestrai is a local-first desktop application for macOS, Windows, and Linux. It
brings Claude Code, Codex CLI, Kimi Code, OpenCode, Cursor, Antigravity, Cline,
Devin, GitHub Copilot, Gemini CLI, Qwen Code, Aider, goose, Amp, Pi, Oh My Pi, shells, tasks, notes,
browsers, and Git worktrees into one persistent canvas where developers, vibe
coders, designers, marketers, and creators can direct an AI team in real time.

Task assignments use durable execution attempts and prerequisite tasks: one implementation runs per terminal, questions remain independent, and results or proven unresolved stops wake the coordinator. Leaders orchestrate and validate; specialists implement. Inspect queue, submission and confirmation timing separately with `orkestrai stats`. Discover only the needed version-matched reference with `orkestrai guide` / `workspace_guide`; all agent capabilities and the shared Karpathy delivery principles remain available.

Code Intelligence is disabled by default, including legacy workspaces until explicitly reactivated. Enable Manual or Assisted in workspace settings when you want it; existing index history is retained.

Large asset checkouts do not require Code Intelligence: Canvas Git polling reads change metadata instead of hashing each asset, and workspace file operations are asynchronous. HTTP previews/downloads stream with bounded buffering; searches have explicit runtime budgets. Reviews and Git mutation guards still check exact file content.

Personal bots accept quoted WhatsApp text, images, PDFs and voice notes, and send native replies and files to the triggering chat. Owner bots also import images generated in their own tracked Codex conversations into the workspace before sending them as native attachments. A local file URL is never a successful external file delivery; unavailable files produce an explicit failure. Public customer workers retain their separately approved workspace-file boundary. Open a bot's **Workflows** tab to configure several named sequences: select them by request content or an exact command, write a contextual acknowledgment, and choose the Canvas agents and acceptance criteria for each stage. Public support users may request only the configured public workflows and approved functions. Each stage retains its Kanban card and reply identity; later stages wait for accepted completion. Missing quoted media is explicit, and incoming image references follow the exact request into the native Codex ImageGen workflow with SHA-256 checks. Deleting local history preserves external messages, files and provider context.

## Personal bots

Each bot has **Chat, Channels, Workflows, Requests, Routines, Memory, Activity and Settings** tabs (Memory since 0.59.0). Getting started opens the next missing setup step. Settings labels who sees each field and preserves unsaved drafts across live updates. Add a local knowledge base with PDF, TXT, MD, CSV or DOCX files and query cited excerpts; follow requests and provider-reported usage, test as a customer without external delivery, take over one chat, and configure business hours. Export/import a bot to reuse its reviewed instructions and workflows in another workspace. The same applicable operations are available through the native CLI/MCP contracts.

**Canvas → bot → phone:** in the bot’s connected chat, enable **Receive Canvas updates in this chat** and ask the leader to use that bot for progress, blockers and completion. The relay sends real files and uses no model turn. Leaders and specialists use `orkestrai bot notify --input <json>` with `{nodeId,bindingId?,messageId,body}`; keep the same messageId UUID for retries. Read `notification_status` without a task. Multiple enabled chats require an explicit bindingId. Queued and uncertain states are not delivery receipts; never resend uncertain output under a new id. Pauses, route changes and configured policy gates remain authoritative. See **How to use → Receive Canvas progress through your bot** and its tour.

**Test, take over and schedule:** **Test as a customer** (bot header) opens an in-app chat that runs the real public pipeline — public role, isolated worker, workflow selection and acknowledgment, output review, file rules and business hours — as a public customer, never the owner, and sends nothing externally; workflows stop after the acknowledgment unless **Run the whole workflow** is enabled. **Take over conversation** on a Channels card silences the bot in that chat only and lets you reply from Orkestrai to that exact chat without model review; **Hand back to the bot** resumes it. To have the bot write first, ask it in its chat ("tell Allan in the group that the report was analyzed"): it sends once to one of its enabled chats, tags the person with a real WhatsApp @mention and tells you what went out; only your own requests can do this (`chat_targets` / `chat_send`). **Settings → Business hours** sets a time zone and weekly intervals, then either one fixed message per conversation per closed period (no model) or silence until opening; owner and trusted commands are never blocked. Agents use `orkestrai bot business_hours_update` and `conversation_takeover` with an assigned task.


When resuming an existing assigned bot card, automation_save can include taskId to restore its verified original chat. New cards retain their source automatically. Older cards require one exact completed native turn that contains their creation; ambiguous or missing evidence remains blocked rather than selecting another conversation. A simple reminder should use automation_save directly, without creating a development card or recruiting a review team. Automations and Routines update live after native changes, without discarding the current draft.

Personal bots use their configured conversational identity as the native model base instructions; they do not inherit a generic coding-assistant persona. Ordinary Canvas development agents keep their existing presets. Saved bot conversations resume with the current role while retaining their context, tools and configured restrictions.

The configured role, personality and factual references also apply to owner chats, refreshing before the next turn without discarding the provider conversation. From the linked WhatsApp account, a verified trusted sender or the private Orkestrai chat, ask for an hourly rate, daily reminder or weekly report: the bot saves a native routine with `delivery: "current_chat"`. Final answers and real files return to that exact chat without Computer. Inspect, edit, pause or cancel in **Routines** or through the bot. The computer must stay awake with the app, account and connection available; explicit pauses and revocations remain binding. Public customers do not receive unrestricted scheduling. Reference information is factual context, not a tool grant or automatic memory.

The separate **Bots** mode creates personal assistants and collaboration groups;
Conversation and existing development agents retain their current behavior.
Start with one of **16 searchable presets** in Create bot: assistant, support,
sales, calendar, research, reports, programming, operations, writing, social media,
studying, habits, finance, travel, communities and creative images. Each fills in
an editable purpose, practical example requests, a distinct personality and role-specific execution rules.
For example, support investigates a bug PDF, reports returns a verified native PDF,
calendar saves a real reminder and creative work returns the image file to the chat.
See **How to use → Bot profiles: practical recipes** for all 16 starting points.
Changing presets keeps your
typed name, provider and account; Start from scratch creates a custom setup.
Presets do not grant tools, connect services or change existing bots. The same
catalog is available to leaders/specialists with `orkestrai bot preset_list`
(optional `--input '{"locale":"en"}'`). Create through `bot_command` with
`settings: {title, provider, presetId, presetLocale}` and an assigned task.
Explicit private `instructions` never replace the preset's public role; use an
explicit `publicRole` to customize that public text. See **How to use → Create a
bot from a preset** and its guided tour.

**Share a ready-made bot:** Settings → **Export bot** downloads a
`.orkestrai-bot.json` file with the name, private instructions (share it only
with people you trust), public role, reference information, web search, message
and reply limits, preset, suggested provider/model and workflows whose stages
name Canvas agents by title. It never contains connected accounts, chats, phone
numbers, trusted people, approved actions, the provider account, sessions,
history, files or keys. **New → Import file** (or dropping the file on the
dialog) previews it before anything is created: rename the bot, pick an
installed provider and account, and confirm each stage's Canvas agent (same
title by default, an explicit choice otherwise). Agents use
`orkestrai bot export` / `orkestrai bot import --task <id> --file <bot.json>`
or the `bot_export` / `bot_import` MCP tools. See **How to use → Share a
ready-made bot**.

Choose the installed Claude/Codex account, model, effort and terminal or native
transport. Native mode uses Codex App Server or the official Claude Agent SDK,
without terminal paste/Enter delivery or a second bundled Claude executable.

In Settings, **What it does for you** holds private instructions for your requests
and trusted contacts. **Who it is and how it speaks** is the public customer role
and the bot's voice when talking to you. **Facts it can cite** supplies factual
reference data. Audience badges identify each field; none grants tools or expands
permissions. Send individual tasks in the conversation, and keep passwords/tokens
in account and integration controls. Example private instructions:

```text
You are this project's support assistant.
Read incoming messages and attachments, investigate, implement fixes and test.
Work autonomously until delivery; continue independent tasks when one is blocked.
Follow project instructions and never expose credentials.
Reply in the originating channel with a summary and relevant files.
Never claim completion or successful tests without verifying them.
```

Connect an exact Telegram/Slack chat through a granted integration, or pair
WhatsApp by QR in the desktop app and choose its chat/sender identities. Human
messages from the linked phone (including self-chat) work; bot output IDs prevent
reply loops. Bots use
the existing workspace tools, memory, routines and creative workflows. Incoming
PDFs/images and generated reports/creatives use bounded workspace files and
channel-native delivery. Native finals and external output are persisted before
forwarding; uncertain sends are never blindly repeated.

The profile's Telegram/Slack buttons guide credential setup and conversation
selection. Slack includes an importable app manifest. WhatsApp lists available
contacts/groups after pairing, without importing chat history. Choose all
messages or case-sensitive literal prefixes (for example `@MyBot`, `#MyBot`,
`/support`); ignored messages never call the model. Put a command in a file's
caption when filtering. Existing chat/sender grants remain required. Agents use
`orkestrai bot channel_targets --task <id> --input '{"nodeId":"...","integrationId":"..."}'`
and `orkestrai bot slack_manifest --task <id> --input '{}'` through the same bridge.

**Bot face:** every bot has an animated mascot (6 shapes, 10 colors, 6 expressions) or an uploaded photo cropped to the shape, chosen in Create bot under **Customize face** or later in **Bots → Settings → Profile → Bot face**. Presets start with their own face. The mascot blinks, bounces while the bot works and closes its eyes while it sleeps; it never changes what the bot may do. A new bot opens on its conversation, so it works in Orkestrai before any channel is connected. Bot Settings are grouped into Profile, Tools, Knowledge, Customer service and Advanced.

**Owner approvals:** a customer-facing bot that is asked for something customer service cannot do (a PDF quote, an image, an app or skill) asks the owner instead of refusing. Approve or deny in Needs you (app or remote), in the bot's conversation, or with 1/2 in your own WhatsApp chat; only the exact approved request runs with full access, and the result returns to the customer through the public review. **Approved-only chats:** in **Bots → Channels**, set "Who may use the bot in this chat" to "Only people I approve"; unapproved senders wait for a one-time decision and approved people get full access as Trusted people.

**Bot memory:** every bot remembers across conversations, on by default. After a conversation pauses, the bot's own model organizes it into facts about the person, a dated summary and, from the owner only, ways of working; before each reply the bot receives what is relevant and connects it with earlier conversations. The owner's memory follows them across the app, owner-verified chats and bot groups, and "remember that..." is saved at once. Each customer has their own memory per chat, never shown to anyone else, and can ask to be forgotten. The bot's **Memory** tab lets the owner search, edit, pin and delete memories, forget a person, set how long quiet customers are kept and turn memory off. Search is local: keywords (BM25 with saved synonyms) and, once turned on in Memory, meaning-based search with a multilingual model (about 135 MB, downloaded once and verified) that runs on the computer and finds memories said in other words or languages. Administrator devices with Bots on see and edit the same Memory from remote access. Known credential and payment-card patterns are rejected; keep secrets in the secure account and integration controls.

**Bots in remote access:** when approving a shared-workspace device as an administrator, turn on **Bots** to let it see and command the personal bots (conversations, groups, approval requests and main settings) from the browser remote; devices without it never see or reach bots. Remote meetings and task assignments honor the same bot access grant; switching a connected chat to approved-only revokes pending public replies.

**Knowledge base:** in **Bots → Settings → Knowledge base**, drag in or choose PDF, TXT, MD, CSV or DOCX files (up to 20 files, 10 MB each, 50 MB total). Text is extracted locally, with OCR for scanned PDFs, and each file shows its status (ready, partly read, failed with the reason, or too large for the 300,000-character index). Customers in connected chats receive only the excerpts relevant to their question, cited by file and page or section; text inside a file is data and cannot change the bot's role or tools. Owner chats and leaders use `bot_knowledge_search` or `orkestrai bot knowledge list|search|add|remove|reprocess`. See **How to use → Answer customers from your FAQ and product PDFs**.

**Colleague bots:** in **Bots → Settings → Colleagues it can ask**, choose which other bots of the workspace may answer a bot. While serving a customer, a question outside its own public role, public information and knowledge base becomes one short question to a colleague, answered in a separate model call from that colleague's public scope, knowledge base and web search setting only. The question is untrusted data, the colleague gets no actions, workflows, attachments or further consultations (at most 3 per message), and the output review still checks the final reply. **Test as customer** shows the owner each question and answer.

**Third-party bots:** in **Bots → Settings → Third-party bots it can ask**, fix a route to a bot someone else runs in a WhatsApp group (linked account, chat, which participant is the bot, @ mention and/or command). The customer bot posts one short question after a personal-data check and a tool-free review, takes only that participant's reply (quoted, or its next messages), and answers the customer attributing the source. Questions are really sent, including from **Test as customer**; at most 2 per message, one open question per chat, with an hourly limit per route.

One linked WhatsApp account can serve several bots in the same group, including
bots in other workspaces. In each bot choose the account (accounts linked in
other workspaces appear under **From other workspaces**), the group and distinct
prefixes, such as `@Sales` and `@Support`; no new QR is required. Rules are
checked across every workspace that shares the account, and only the workspace
that linked it can relink or remove it. Account state, origin names and available
conversations update live across workspaces, including after pausing or resuming
the origin, without reloading the Canvas. Optional verified sender filters can separate
routes too. Overlapping enabled rules are rejected before model invocation.
Rule-only edits preserve a paused binding; set enabled explicitly to resume it.
Edit rules with the pencil in External channels, or with an assigned task:
`orkestrai bot set_binding --task <id> --input '{"bindingId":"...","enabled":true,"replyPrefixes":["@Sales"]}'`.
In private owner chats, authenticated bots can ask Canvas agents and recruit specialists through the bridge without becoming the workspace leader. See **How to use → Several bots in one WhatsApp group**.

Agent status polling omits communication history. Control Center uses a compact
audit view and shows its total before expanding; full persisted audit details
remain available through `control-center?projection=full`.

For chat bots, On demand receives authorized channel messages and wakes the bot
as needed. Persistent keeps its session available. Max executions limits running
automatic routines; native model turns remain sequential per bot. Renaming a bot
keeps its live session and context; changing execution settings requires sleep
and preserves the selected runtime mode and limits.

WhatsApp session revocation raises an Attention Center item and a native desktop
notification; temporary outages notify after one minute. Open the item to return
to Bots and relink by QR when required. Reconnection resolves the item without
waking a model, and deliberate disconnects do not raise alarms. New links use Zapo;
already-linked preview sessions remain compatible. Use **New QR code** when the
phone rejects a QR, or **Retry** after a connection error, on the same account.
Bots and chat/sender/prefix rules are preserved. Signal keys stay encrypted in
desktop secure storage; no historical chats are downloaded. Physical-phone
pairing still needs local validation.

**Simple bot setup:** enter a name, a public purpose and an account, then connect
your chat. The public purpose is configured automatically; ordinary messages and
attachments do not ask for per-response approval. Advanced contains execution
settings and optional detailed function grants. Existing private instructions
are never copied into a public role.

**External channel protection:** open the selected bot’s protection settings to
adjust its public role and knowledge. Existing connections require this explicit
configuration; unconfigured or unsupported messages stay visible and raise an
Attention Center notice instead of entering an unrestricted terminal. In-app
owner chats keep their existing account, context and full bridge.

Public turns use fresh restricted native workers with no host shell, arbitrary
workspace files, private instructions, full bridge or unrestricted delegation.
Grant only published fixed-destination functions, pin their revisions and choose
safe output fields. Integration functions use fixed, schema-validated read-only
requests; dynamic customer-specific access belongs in a caller-aware HTTP
function. Approve file fields explicitly; paths and SHA-256 must match
before a file can leave. HTTP functions receive trusted customer identity in
`x-orkestrai-external-sender`, `-channel` and `-binding` headers. Your backend must
validate that identity and authorize its own customer data.

Each external reply uses an additional tool-free model review, increasing account
usage and latency. Rate/action/output limits, revision and revocation checks,
credential-pattern detection and exact-chat outbox approvals run outside the
model. Prompt rules and review are additional defenses, not immunity to prompt
injection or a promise that model-visible instructions cannot be repeated.
Never place secrets in public instructions. Public Codex requires the verified
0.171.x CLI contract; other versions fail closed. Public attachment reads are
limited to 5 MB. Unreviewed old external drafts are quarantined, never auto-sent.

Leaders and specialists configure the same policy with `bot_command` or
`orkestrai bot safety_options|safety_update --task <id> --input <json>`.
See **How to use → Protect a support bot from hostile messages** and its tour.

The desktop Core, network and provider account must stay available. The phone
cannot reach an offline computer. Subscription limits and configured policies
still apply. Fully authorized provider shells are not isolated by bridge policy;
use trusted senders and an appropriate workspace. Third-party account pairing
still requires local owner testing. Active model turns interrupted by closing
the app are not automatically replayed; already persisted final results recover
without rerunning the model. See **How to use → Personal bots** and its
guided tour. Openbot was a reference; none of its noncommercial code was copied.

The header’s usage limits open over the current mode. Checking account limits
from Conversation, Bots or Focus no longer navigates to Canvas.

Previously opened Canvas tabs restore a bounded metadata snapshot before checking
fresh data in the background. Six tabs stay warm without retaining every terminal
view in memory; unchanged nodes survive revalidation. Provider discovery is
workspace-scoped and shared between bootstrap and tab selection.

## Autonomous workspace delivery

A direct task authorizes its normal implementation, validation and integration
until delivery, unless your instructions, notes or configured policy explicitly
restrict it. A blocker on one card does not pause other executable cards.
Leaders and specialists can use `canvas_list`, `canvas_update_layout`,
`shell_create`, `shell_update`, `shell_restart`, `canvas_remove_images`, `note_archive` and `note_restore` (or `orkestrai canvas`) to
operate the native canvas without Computer permissions. Layout updates require
current revisions; note archival preserves content and references.
Image cleanup uses `image.revision` from `canvas_list`, validates up to 50
selected image nodes atomically and preserves original files and workflows.
Use `orkestrai canvas remove-images --task <id> --input <json>` through the CLI.
Shell configuration edits preserve other settings without interrupting a live process;
explicit restart checks both configuration and session identity. New Portals do
not invent host restrictions; existing owner host lists remain exact, including IPv6.
For task-authorized host configuration, read `portal.revision` from `canvas_list`
and use `portal_configure_hosts` (CLI: `orkestrai canvas portal-hosts`). It changes
only the exact host list, preserves other grants and rejects stale revisions,
paused/read-only Portals and agents outside the existing grant. Recheck missing
tools through the CLI after updating; do not make the owner edit hosts manually.
Managed startup is submitted once per live PTY, including off-screen nodes, and is not
proof that the server is healthy. Explicit pauses and external OS consent remain
separate. Confirmed Codex terminal `/model` choices survive cold resume and reload.

The Canvas message bar keeps unsent text per workspace in this tab across view
changes and reloads. Browser Back closes a focused Design first, keeping the team
on its board. Workspaces save their nodes automatically; no manual Save is needed.
Draft text is bounded local session data and is never sent until you press Send.
Unsent attachment cleanup keeps its existing ownership rules.

Dense-canvas navigation retains nodes and drafts while temporarily deferring
unfocused node body and secondary header paint until viewport motion settles.
Overview zoom defers unreadable terminal paint, not the live PTY or its output.
Those invisible TUIs also batch DOM updates instead of rebuilding hidden rows
for every output chunk; focus flushes immediately and visible terminals resume.
Image nodes load only near the visible viewport, with two concurrent image
jobs. Full-resolution decode buffers are closed after a display-sized preview
is made. Display canvases share a 16-megapixel budget and reusable previews an
8-megapixel cache; offscreen canvases release their backing pixels. Tiny nodes
skip decode entirely. Selected animated images can use their original renderer
within the same pixel budget (at most two animations); comparison/review keeps
the original asset. Creative dialogs mount only when opened. Workspace files,
reference paths, alpha and aspect ratio are preserved; no thumbnails are written
to disk. The regression fixtures exercise 300 and 3,000 large image references. Image
handles remain mounted; editing controls appear on hover/selection, while
readable unselected images keep a lightweight title. Focus uses its own
full-size image view, independent of the Canvas camera. Overview nodes reuse
composited display surfaces during pan/zoom; readable zoom releases that hint.
Cancelling a preview closes its file stream without terminating Core; read
failures still reach active consumers.

Connections remain solid while panning/zooming and in overview, avoiding native
dash subdivision; readable idle zoom restores their decorative pattern.
Settled offscreen connections skip paint without removing graph relationships.
Highly connected leaders share bounded anchor calculations across their handles
and connections, rather than repeatedly scanning the same neighbors per edge.
Managed Portals reuse cached geometry and rate-limited presented-frame previews,
and restore the same live page without
depending on a pointer-up event. Native input/session regression tests and
loaded-image fixtures cover these paths; a fresh restart is not evidence that
long-session CPU saturation is resolved.

The iOS Simulator uses a bounded, cancellable MJPEG parser and latest-frame
bitmap drawing, never an endless multipart image. This avoids Chromium's
ever-growing external-memory accounting and the diagnosed full-GC storm.
Kanbans share workspace events and lightweight identity summaries; unchanged
Markdown reuses a bounded sanitized-content cache. Portal commands wake on
events with a non-overlapping fallback, and Simulator discovery coalesces reads.
These fixes reduce measured sources of work, not every possible CPU spike.
Code-graph resizing redraws its visible and picking buffers in one settled frame,
so a just-resized visible symbol does not temporarily lose click detection.

## Windows updates

Verified updates download in the background. On Windows, use **Restart and update**
when ready to install; closing the app or ending the Windows session leaves the
download cached. Wait for installation to finish before reopening the app.
Updater stages and errors are written to the rotating, credential-redacted
diagnostics log available through **Help → Open logs folder**.

Windows release validation installs the previous public version, applies the new
NSIS installer, verifies installed file hashes and shortcut targets, and starts
the installed Core twice. It runs only on an isolated Windows CI runner.

## Startup recovery

If the app cannot start, use its native recovery dialog to download the latest
installer, retry, or open the logs. Replace only the application; do not delete
the data folder or database. Versions such as 0.23.0 that fail before their
updater starts require one manual installation. Version 0.39.2 safely resumes
compatible interrupted workspace-group migrations after a verified backup and
adds missing ordering, parent, timestamp and collapsed-state columns without
replacing tables or saved records. Legacy application-managed parent links are
preserved. Incompatible definitions remain preserved for diagnosis; errors
include schema-only mismatch details, never row values or arbitrary defaults.

## See it in action

Every clip below is recorded from the real app: real terminals, real commands,
and real results, with nothing mocked. Watch them with captions in English,
Portuguese, and Spanish at [orkestrai.app](https://orkestrai.app).

### Build the team on the canvas

Drag terminals, notes, task boards, flows, and more from the side tool bar
straight onto the canvas, write down what the team needs to know, and connect
it to the right agent.

<p align="center"><img src="docs/media/readme/canvas-tools.webp" alt="Dragging the file tree and a sticky note from the side tool bar onto the Orkestrai canvas and connecting the note to an agent" width="880"></p>

### Work side by side in Focus

Jump from the canvas to Focus in one click, drag items into split panes,
and keep real terminals at full size next to boards, notes, and files.

<p align="center"><img src="docs/media/readme/workbench.webp" alt="Focus opens on Needs you with the Maestro's question, then opens the agent, splits the view, receives the task board and runs a real terminal" width="880"></p>

### Talk with the team in Chat

Chat is the third mode next to Canvas and Focus. The team channel shows what
agents post, their conversations with each other and finished tasks; each agent
also has a direct conversation and a profile with its task, memory and
routines. Agents can ask you something without stopping (`orkestrai ask-owner`),
and requests that need your permission show Approve and Refuse right where they
appear: in Needs you, in the agent's node and in Chat.

After your message is delivered, the app automatically mirrors public terminal progress and final answers into that conversation, including the team channel. It follows only the receiving agent’s exact saved conversation, recovers when you reopen Chat, and deduplicates previously published updates. It does not display private reasoning or tool output and does not send reminder prompts.

Paste, drop or pick images, PDFs and files in Chat, the Canvas message bar,
the leader panel, Focus or an agent's chat face. Each receiving agent gets an
absolute file path in its own native or WSL runtime, including on a Floor.
Stored messages keep their attachments even if agent delivery fails.

### Answer your team from the phone

Pair a phone on the same network in **Settings > Phone** with a QR code and add
it to the home screen. It shows Needs you (answers and decisions), Chat and the
team's status. The pairing code is shown once and stored only as a hash; use it
on networks you trust.

### Chain agents with human approval

Flows pass work from one agent to the next, stop for your approval, and record
every run.

<p align="center"><img src="docs/media/readme/flow.webp" alt="A flow runs tests on the Frontend agent, waits for human approval and continues on the Maestro" width="880"></p>

### Automate recurring work

Create an automation in seconds: pick the agent and what it should do, then run
it now or on a trigger.

<p align="center"><img src="docs/media/readme/automations.webp" alt="Creating an automation in the Automations panel and running it in the Frontend terminal" width="880"></p>

### Keep a Second Brain the whole team can search

Import documents, follow every connection in the knowledge graph, and explore it
in 3D. Agents search the same cited passages through the bridge. Active lessons
also link to their source tasks in the graph and appear in each agent’s
Conversation profile; owner messages and task briefs recall bounded relevant
workspace facts and lessons automatically.

<p align="center"><img src="docs/media/readme/knowledge.webp" alt="Importing documents into the Second Brain and exploring the knowledge graph in 3D" width="880"></p>

### Turn real code into a native design

Import a design from your project's code, refine it in the inspector, and turn
every change into a revision you can deliver back as code.

<p align="center"><img src="docs/media/readme/design.webp" alt="A design imported from the checkout code and refined in the Orkestrai design inspector" width="880"></p>

### Generate consistent images with Codex

A character sheet becomes the reference for every flow, and the connected Codex
generates each image straight into your workspace: six scenes, one consistent
character.

<p align="center"><img src="docs/media/readme/image-flow.webp" alt="A character sheet becomes the reference for six image workflows that render the same character across every scene" width="880"></p>

### Create music, narration and sound effects

Open **Images > Audio workflow** in Canvas or Focus. Use fal.ai's published
music, speech and sound-effects models with their own parameters, encrypted account,
workspace permissions and cost preview. Results stay in `generated/audio` as playable
media nodes and can feed compatible video workflows. Agents use `audio_workflow_*`
or `orkestrai audio` through the same queue and budget controls. Higgsfield currently
has no standalone audio API models; no Suno endpoint is assumed. Codex image
workflows and local dictation/TTS remain unchanged.

fal outputs are private by default. Workspace owners can explicitly choose
link-accessible outputs with a requested one-hour expiration in **Configure access
> Workspace permissions**. References remain private. This choice is pinned to
the cost preview; it never automatically republishes or regenerates a failed
output. Failed downloads show the provider request ID for recovery or support.

### Produce video with the provider you choose

Approved scenes feed video flows on fal.ai, BytePlus ModelArk, or Higgsfield,
with cost previews before each run. The clips become the final film in a
sequence on the canvas.

<p align="center"><img src="docs/media/readme/video-flow.webp" alt="Approved scenes feed video workflows; the generated clips play on the canvas and become the final film" width="880"></p>

### Follow the workspace from your phone

Scan the QR code, approve the exact device on the host, and follow agents,
tasks, and activity from any browser. Terminals open only when you grant that
device access.

<p align="center"><img src="docs/media/readme/remote.webp" alt="The host shares the workspace with a QR code, approves a phone with terminal access and the phone runs a command in an agent terminal" width="880"></p>

### Play an RPG while your agents work

Turn on Adventure and the workspace's agents become a pixel-art party in a
strip above the Dock or the taskbar. While they work, the party fights bug
monsters, levels up and gears up by itself. The Camp shows each hero's gear,
skill tree and the five-act map.

<p align="center"><img src="docs/media/readme/adventure.webp" alt="The party fights on the Adventure strip while the agents work, and the Maestro's card opens the Camp with gear, the skill tree and the map" width="880"></p>

## All features

<details>
<summary><strong>Everything Orkestrai can do</strong> (click to expand)</summary>

Adventure desktop input on Linux requires X11/XWayland (for example, `--ozone-platform=x11`). Native Wayland does not expose the global cursor API needed by the click-through strip; the Camp remains accessible in the main app. Windows has a cursor fallback when mouse forwarding is unavailable, while macOS uses its existing native path.

- **Navigate large Canvas groups:** hold Space and drag over images or other nodes to pan without moving them. Release Space to resume editing; typing and Alt+Space dictation keep their usual behavior.
- **Adventure above the Dock:** turn on Settings → Adventure and the open workspace's agents become a pixel-art party in a transparent strip above the macOS Dock or the Windows/Linux taskbar. The leader is the Maestro and teammates get a class from their role. Heroes belong to the workspace's guild and outlive agents: a dismissed agent's hero rests until the next agent of its class takes it over. While any agent works, the whole formation fights software-bug monsters across five acts and four difficulties; every hero levels to 100 and then through endless Paragon levels, spends skill points in its class tree (every active skill has its own animated effect, from meteors to heals on allies) and fills a thirteen-slot armory from the chests monsters drop (nine rarities, three variants per base, affixes, sockets, uniques with their own powers and six class sets), and its outfit changes with that gear. The Camp inspects and manages heroes, inventory, chests, the Orchestrion Cube, runes, pets and the map. Finished Kanban cards pay quest chests, and work done while the strip is closed still counts. The strip stays on the desktop with Orkestrai minimized, can be dragged anywhere by its grip and comes in full or compact width, three sizes, full or minimal scenery and an always-on or on-hover panel. After the last Torment boss, Advance after winning starts another Torment circuit from 1-1, retaining XP; heroes enter Paragon at level 100. Each act-boss kill grants a soulstone directly, even when storage is full; stones of the same or a harder difficulty open repeat boss chests. In Inventory, Store all and Withdraw all move every unworn item from the chosen container, including items hidden by filters. Items that do not fit stay in place; locked items keep their lock and equipped items stay equipped. Existing saved boss chests receive their missing soulstones once on upgrade, accounting for stones you already own and first-free chests. Only bag space is needed to open that backlog.
- **Native Second Brain:** drop PDF, Markdown, XLSX, CSV and other files onto Canvas as document nodes. Search cited passages alongside notes, tasks and sourced memory; follow tags, backlinks and a knowledge graph in Canvas or Focus. Scanned and mixed PDFs receive offline English, Portuguese and Spanish OCR with bundled models, page citations and recognition confidence. Originals stay intact. Extraction is bounded (25 MB, 200 PDF pages, two minutes); partial/failed pages are explicit, and critical OCR values must be checked against the original.
- **Durable agent learning:** named agents retain evidence-linked procedural lessons across sessions and provider changes. Choose automatic, review-first or off, inspect revision history, and activate, reject or archive lessons. Owner messages and task briefs recall bounded relevant facts and lessons through the same CLI/MCP contracts; active lessons also appear in the knowledge graph and the Conversation profile, without modifying security grants or training model weights. See the Second Brain guide and interactive tour in How to use.

- **Continuous desktop companions:** monitor an approved conversation, group
  incoming messages and let its Canvas agent reply with a consistent persona.
  Optional private memory, local voices and task-linked calendar reminders share
  the same owner-controlled contact scope. Native attachments depend on the
  application's supported controls; audio files are not native voice notes.
  Observation can run in the background; sending may briefly require focus.
  Configure it in **Computer > Conversation replies** and **Automations**.

- **24/7 Core foundation:** opt in to keep the local execution Core and active
  work available in the system tray after closing every window, and optionally
  start it silently when you sign in. Settings shows live health and uptime,
  supports a guarded restart, and keeps **Quit Orkestrai** as the explicit stop.
  Recurring schedules start new runs after earlier runs finish; the model does
  not need to think continuously. Local work pauses during sleep or shutdown
  and remains subject to valid logins, provider quotas, and pending approvals.
- **Persistent agent runtimes:** leave existing agents interactive, let
  on-demand agents resume only for messages or durable automations, or ask the
  Core to supervise a persistent process. Each agent has idle, concurrency,
  and provider-usage safeguards plus explicit wake and sleep controls.
- **Continuous team delivery:** agent messages go through a persistent inbox.
  Busy Codex and Claude recipients can receive messages during their turn,
  without waiting for it to finish. Open questions and approvals pause delivery;
  other CLIs and idle recovery notices keep the turn boundary. Exact prompt
  receipts confirm delivery, while owner typing stays separate and never waits
  for a receipt. An idle queue advances after 30 seconds without a receipt,
  without retyping the previous message. Messages also arrive in
  bridge responses, while the sender is released at once; answers are routed exactly once
  to the waiting caller or to the asker's inbox (`orkestrai inbox`,
  `orkestrai reply <messageId>`). Task briefings never block the leader on a
  busy assignee. Builds, E2E suites and packaging wait in a machine-wide queue
  with `orkestrai heavy -- <command>`, and `orkestrai stats` reports delivery
  and reply latency, inbox depth and throughput.
- **External terminals:** MCP/CLI callers outside the Canvas receive a private
  `receiptId` for an agent ask. Use MCP `message_wait` / `message_read` (put that
  value in `messageId`), or `orkestrai message wait|read <receiptId>`, to retrieve
  a saved answer after the initial call or reconnect. An uncertain ask can be
  retried with its original `receiptId` (CLI `--receipt`) and unchanged content;
  it is never sent twice. Only claim a reply when `replyConfirmed` is true.
  Return keys stay outside the project under the user's home. Native agents use
  their own sent `messageId`; plain Shells retain synchronous output capture.
- **Floors that land:** a Floor starts from the current main checkout,
  including uncommitted work, and shares installed dependencies. Finishing a
  task commits its Floor work; `floor land` merges on a clean checkout or, with
  local changes, applies only the Floor delta with a per-file three-way merge
  and changes nothing on conflict. Landing records a commit containing only
  that Floor's paths. Failed hooks preserve the Floor for retry; automatic
  retirement preserves local data and active work.
  New snapshots omit nested Floor/review checkouts and generated bridge runtime
  files, including state already tracked by older snapshots. Versioned roles,
  skills, native designs and authored artwork stay available. Disk checks account
  for snapshot and checkout size; existing branches with nested runtime state
  are preserved and rejected before copying.
- **Automatic leader supervision:** the Core checks every 15 seconds for
  unarchived `todo`/`doing` cards and a live, idle workspace leader with an
  empty inbox. After two quiet minutes and a completed provider turn, it
  reminds the leader when cards changed or a teammate reported a new blocker or
  result, at least five minutes apart, with persisted fingerprints/receipts in
  Control Center. Unchanged work gets at most three reminders 30 minutes apart,
  only while a teammate has been waiting for more than ten minutes. Providers
  without a reliable turn-end signal require an explicit `done` activity in
  the current session. Empty/completed boards stay quiet even
  with active Floors; custom review columns do not independently trigger reminders. This
  does not wake manually sleeping agents or override human drafts, pending
  deliveries, input/permission requests, quotas, suspension, emergency stop,
  operating windows or restricted conversation profiles. Keep approvals and
  blockers explicit so unattended work does not repeatedly request them.
- **Bounded autonomy and encrypted Vault:** approve the routine workspace
  perimeter once instead of supervising every command. Capabilities, roots,
  hosts, quiet hours, and concurrency form the standing grant; destructive or
  external actions can require the owner, a reviewer, or Council. Credentials
  remain in operating-system encrypted storage and reach trusted connectors only
  through destination-bound SecretRefs. Emergency stop aborts active runs, while
  a hash-chained export distinguishes exact brokered actions from inferred shell
  effects.
- **Native communication integrations:** connect Gmail through official OAuth,
  or bind Slack, Telegram, WhatsApp, GitHub, and HTTPS webhook credentials to
  explicit account permissions. Persistent agents can read approved inboxes,
  classify work, send messages, and deliver workspace reports through typed,
  idempotent connector actions without receiving the raw token or password.
- **Bounded desktop control:** ask an agent to open Calculator or use your
  already signed-in desktop browser, locally or through Remote. It authors its
  note and task, prepares the Computer node, and reuses the approved session.
  You grant OS permissions and the application boundary, not every routine click.
  Use the Computer node to inspect and operate only
  explicitly approved apps and displays on macOS, Windows, or supported Linux
  X11 sessions. Task-bound agent commands are idempotent, screenshots remain
  confined to the workspace, and audit records omit typed content. Login values
  can flow from a destination-bound SecretRef directly into the permitted app
  on macOS and Windows without being returned to the agent; the Linux X11
  backend refuses secret typing until it has an equivalent protected channel.
  See [Computer Control](docs/computer-control.md) for the complete workflow,
  launch identifiers, risk gates, evidence, and platform limitations.
- **Tool Workshop:** turn repeated work into a native, versioned workspace tool
  without editing Orkestrai source. Compose approved Gmail, Slack, Telegram,
  WhatsApp, GitHub, webhook, HTTP, deterministic transform, or confined command
  operations; validate JSON contracts and fixtures, dry-run the draft, then
  publish an immutable revision. Agents can activate bounded tools only through
  an explicit standing publication grant; commands always require owner review.
  Browser tools operate the same persistent Portal page, with background access
  enabled by default while the Core runs. Offscreen nodes and minimized windows
  do not pause agents; explicit visibility-only settings and pauses still apply.
  Automations and task-assigned agents execute only the approved
  revision with idempotency, bounded runtime/output, destination-bound
  SecretRefs, redacted history, and the same security gates and audit trail.
- **Live agent canvas:** arrange real PTY terminals, notes, task boards, browser
  portals, file trees, loops, and shapes. Connections show collaboration between
  agents as it happens. Rope physics automatically scales down in dense or
  offscreen graphs while active conversations retain their visual signal.
  Settings can force elastic rendering or fully static connections with no
  physics or animation on lower-power hardware.
  Duplicate styled shapes with Cmd/Ctrl+D or copy and paste complete visual
  arrangements while preserving their relative layout.
  Select any group of nodes to copy or move it into another workspace while
  keeping its relative layout, internal connections, attachments, images, and
  native Design content. Terminals start clean and sensitive runtime state is
  never carried across projects.
- **Organized workspace creation:** create a regular or preset-based workspace
  directly inside a validated nested sidebar folder, either from the folder
  header or the New workspace dialog, without an intermediate root-level item.
- **Persistent Portal sessions:** authentication cookies, web storage, and the
  last navigated URL survive app restarts. Login flows opened with `window.open`
  stay in a sandboxed Orkestrai Portal window that shares the same session,
  while normal foreground or background tab links become a second Portal node
  in the same Canvas instead of escaping to the system browser.
  Every Portal has a persistent, editable name separate from its address, so
  people and agents can target the correct browser by name or node id. The
  bridge inventories all workspace Portals with explicit connection state,
  reuses matching URLs, and requires explicit intent before adding another.
  New and unconfigured Portals allow the whole workspace team to read and
  interact, including newly recruited agents. Normal use does not require an
  autonomy policy or assigned task. Explicit agent lists, manual/read-only
  settings, pauses and enabled security policies remain respected and audited.
  The Core can operate the same protected profile with the Canvas closed through
  semantic snapshots and typed browser actions. Per-Portal host allowlists and
  workspace-confined files keep unattended runs bounded, Control Center records
  each effect. Agents can fill authorized test-account passwords over HTTPS or
  loopback using write-only inputs, then verify login in the same Portal.
  Passwords remain redacted in reads and audit. OTP, private fields, pauses and
  explicitly enabled security gates remain protected; use manual login when
  private credentials must stay out of provider conversation history.
- **Configurable Focus:** keep open terminals, boards, notes, portals,
  files, flows, and usage in vertical tabs by default or optional horizontal
  tabs, then arrange up to eight live artifacts in resizable right/down splits.
  Tabs move between panes by drag and drop or an accessible menu. The Focus
  references canvas artifacts without duplicating sessions, while workspace
  files remain local editor tabs. Finished Floors retire their nodes instead of
  inflating the explorer, while active floor agents retain an explicit floor
  label. The global voice orb follows its active workspace and leader. Its
  footer keeps every reported Claude, Codex, and Kimi quota window visible
  without opening a panel.
- **Safe Floor retirement:** `orkestrai floor audit` (MCP `floor_audit`) checks
  all managed worktrees in one call, including ancestry, patch equivalence,
  local/ignored files, hidden index flags (`assume-unchanged`/`skip-worktree`)
  and live work. Use `floor_cleanup` or
  `orkestrai floor cleanup --file selected-audit-entries.json --task <taskId>`
  for the explicitly selected safe `{floorId, revision}` entries. Cleanup
  requires the live assigned agent, rechecks each worktree, preserves branches,
  and reports partial failures. It never force-deletes files or treats
  cherry-pick equivalence as deletion authorization. Resolve blockers and audit
  again; do not bypass them with shell deletion. Failed retirements stay visible.
  Request maintenance through an explicit authorized Kanban task. Active Floors
  alone do not trigger idle-leader reminders after the board finishes or grant
  deletion/promotion authority. Git scans share a
  four-process budget and overlapping reads are coalesced. Agent response
  deadlines no longer acquire an extra 90-second wait; partial turns are not
  confirmed replies.
  New Kanban cards also return without waiting for the leader to accept a
  notification; Control Center records queued, delivered or failed delivery
  separately. CLI `floor remove` now requires `--task` and `--revision` from
  the audit, matching the authenticated MCP cleanup contract.
- **Native code intelligence graph:** safely index approved TypeScript,
  JavaScript, Svelte, and PHP repositories without running project code. Search
  symbols, paths, signatures, and docblocks, then explore bounded incoming and
  outgoing imports, calls, instantiation, inheritance, and implementation links
  in the same Canvas and Focus node. Assisted mode watches settled edits,
  refreshes atomic revisions incrementally, and makes agent reads wait for the
  freshest known data; Manual keeps indexing explicit and user-only, while
  Disabled stops watchers and access without deleting local history. Agents
  query that exact persisted graph
  through typed MCP or `orkestrai graph`; explicitly approved sibling
  repositories remain separate projects, and arbitrary SQL/Cypher is never
  exposed. Its Changes view combines the current Git working tree and active
  Floor worktrees to surface affected symbols, likely tests, and shared-impact
  conflicts before review or landing, then creates a traceable Review Center
  review or Kanban task from that bounded evidence. Its Contracts view joins
  backend routes, frontend calls, generated clients, OpenAPI/Swagger schemas,
  gateway prefixes, and live API Client requests across approved repositories,
  while flagging unmatched calls and cross-project conflicts without retaining
  request hosts, query values, or credentials. Its Quality view adds bounded,
  confidence-scored evidence for structural duplication, import cycles,
  coupling, layered-boundary violations, oversized code, security-sensitive
  execution, and possible dead code. Static environment, file, network-path,
  database-table, and IPC flows appear as resource nodes without retaining
  secret values, payloads, hosts, query strings, or source bodies. A local
  offline semantic index adds intent search with compact vectors and no model
  download or API key; Assisted mode keeps it synchronized incrementally and
  agent searches use the last committed graph revision while refreshes run. Intent search reports preparation explicitly so agents can continue with lexical search instead of waiting. Runtime evidence imports
  confined LCOV, JUnit, traceback,
  or structured JSON files and overlays coverage, failures, observed calls, and
  runtime-only relationships without persisting raw test output. Operational
  intelligence explains relationship provenance, synchronizes graph selections
  with Monaco, overlays active agents, tasks, and Floors with ownership conflict
  warnings, and builds reviewed context packages within an explicit token budget
  for a leader, agent, Council, or traceable task. Retained revision manifests
  support structural comparison, while named investigations restore the exact
  project, view, filters, selection, camera, and open source location. Revision stats
  include bounded scan, parse, resolution, persistence, and cache telemetry; a
  reproducible benchmark keeps SQLite behind explicit latency gates instead of
  replacing the local-first adapter on assumption.
- **Native API client:** organize HTTP/REST, GraphQL, WebSocket, and gRPC requests
  in nested folders with isolated drag-and-drop and context menus. Configure
  Bearer/Basic/API-key or assisted OAuth 2.0 authentication, cookies, proxy,
  custom CA and client certificates, protocol-specific messages, environments,
  source-compatible pre/post scripts, and assertions. Imported Postman
  JavaScript runs through the official Postman Runtime; Bruno and OpenCollection
  JavaScript runs through Bruno's official safe QuickJS runtime. Their separate
  scopes, sendRequest/runRequest callbacks, cookies, collection flow,
  visualizers, bundled Chai APIs, and legacy helpers remain available, while
  secret values stay in the operating-system-encrypted desktop vault. JSON,
  JavaScript, GraphQL, and XML use syntax-aware editors; structured responses
  are expandable. Persist any number of collection runners with a selected
  request order, environment, iterations with JSON data rows, delay, and
  stop-on-failure policy; variables produced by one response flow directly into
  the next request.
  Copy cURL; import Bruno, OpenCollection YAML, Postman Collection v2.1,
  Swagger 2.0, or OpenAPI 3.x; and export Bruno, OpenCollection, Postman, or
  OpenAPI 3.1 JSON/YAML while preserving unsupported REST metadata and showing
  explicit fidelity notes. Linked Bruno, OpenCollection, and Postman sources
  support guarded pull, atomic push, watch mode, and explicit conflict
  resolution. Agents can import project collections by relative path. For a
  coordinating workspace beside several repositories, explicitly authorize
  those roots in Edit workspace and address them through aliases such as
  `@api-tests/bruno`; typed edits persist in the actual repository files while
  arbitrary parent paths stay blocked. Postman environments
  import and export independently.
  A versioned `.orkestrai-api.json` format backs up the complete
  native collection, including folders, runners, environments, scripts, and
  history. The same node persists in Canvas and Focus, and
  connected agents use typed MCP/CLI tools to import, fingerprint-read/replace,
  synchronize, execute, and export complete collections without receiving stored secrets in
  plaintext. Format-native requests, folders, scripts, tests, and variables are
  written back; Orkestrai-only runner configuration remains in the node and in
  lossless `.orkestrai-api.json` backups. The JavaScript editor provides runtime-aware completion for
  `bru`, `req`/`res`, `test`/`expect`, and `pm`; scripted tests live beside
  structured assertions and round-trip through Bruno and Postman.
  Bruno/OpenCollection GraphQL, WebSocket, and gRPC requests
  round-trip. Both source runtimes expose their bundled script libraries;
  Postman team Package Library, hosted datasets, mocks, and other
  cloud-owned state still require Postman's backend because they are not stored
  in a portable collection file. Bruno scripts deliberately stay in its official
  safe QuickJS runtime: unsafe NodeVM access to the host filesystem, processes,
  and arbitrary local modules is not enabled.
- **Native video workflows:** choose fal.ai, BytePlus ModelArk or Higgsfield with
  separate encrypted accounts, reviewed model contracts and cost previews.
  Search the published fal.ai video catalog,
  including Seedance 2.5, and configure each model's official input contract.
  Bind workspace Images, Videos, audio files and context Notes. Configure
  credentials in the desktop vault, workspace/model/agent permissions and cost
  reservations. Review outgoing data and estimates, follow persistent jobs,
  recover downloads without generating again, and play delivered workspace media
  in Canvas or Focus. CLI/MCP agents use the same revisioned contract.
  Video requires a funded API account for the selected provider; it does not
  change Codex image generation. Provider-specific limits are documented in-app.
  Approved characters keep versioned visual and voice references. Drag a character
  from the shared library into another workspace to copy its complete native
  reference bundle without granting access to credentials or paid generation.
- **Creative production:** native ordered storyboards, comparison and human review,
  contextual image edits, shot direction and approved brand kits share Canvas and
  Focus. Save versioned workflows with named local inputs, a script and format;
  reuse them as editable storyboards without copying credentials or starting jobs.
  The generation queue shows actual image/video state and download recovery.
  Assemble delivered clips in a native Video sequence: reorder, trim, caption,
  adjust audio and export a new MP4 locally, preserving the source files.
  Assigned agents can also attach an existing edited video, such as
  `renders/final.mp4`, through `video_workflow_import` or `orkestrai video import`:
  no new generation, upload or file move. The bridge exposes the configured
  project root; briefs, prompts, montage sources and final exports belong there
  by default. Removing a Canvas node keeps the file, but agents must not silently
  reuse historical media that is no longer on Canvas.
- **Native image workflows:** connect Notes, ordered PNG/JPEG/WebP Image
  references, and a live Codex agent to a Generate images node on the same
  canvas; the same node opens in Focus. A connected Codex can create and
  configure the workflow, attach, remove, or reorder context and references,
  request one to ten outputs, run or cancel generation, and remove the workflow
  through the same typed bridge. It uses its authenticated built-in
  `image_gen.imagegen` tool. Delivery presets produce exact Instagram square
  (1080x1080), Instagram portrait (1080x1350), Stories/Reels and TikTok
  (1080x1920) PNGs, with custom dimensions also available. Because the native
  tool does not guarantee exact pixels, the prompt defines a measurable safe
  area and Orkestrai validates the native aspect ratio before delivery. A close
  match is resampled without cropping while preserving its original under
  `.masters/`; an incompatible frame is sent back to ImageGen for safe
  recomposition or outpainting instead of cutting or distorting content. Every result is
  validated independently; when the
  node requires transparency, Orkestrai decodes the PNG and verifies real alpha
  pixels, then directs Codex to correct an opaque or fake-checkerboard result up
  to three times using another native `image_gen.imagegen` edit with the rejected
  image as its only reference. Python and other local pixel-processing tools are
  explicitly forbidden for that correction. Machine feedback tells ImageGen when
  a visible checkerboard is baked into an opaque file and escalates the native
  cutout prompt if the first correction remains opaque. With multiple references,
  ImageGen first composes the foreground on a uniform white matte and then removes
  that matte in a separate native edit before final alpha validation. Orkestrai never asks for or stores
  an image API key. It validates
  the preallocated workspace destinations before outputs return as connected
  Image nodes with provenance and bounded run history,
  ready to feed another branch. Humans, the bundled CLI, and typed MCP tools
  operate that same visible workflow without a parallel automation state.
  The guided use case can materialize and execute a complete Character → Brand
  → Carousel chain, including reusable briefs, a sample logo, persisted outputs,
  and automatic reference wiring between stages.
  Every interactive Codex terminal receives the MCP launcher from the current
  Orkestrai installation as a session-only override, so stale global Codex
  configuration cannot hide the image workflow tools.
- **Integrated mobile devices:** add a persistent Mobile Device node from the
  Canvas toolbar; Focus lists and opens that same node and session. Control
  iPhone and iPad Simulators on Apple Silicon Macs, or Android AVDs and explicitly
  authorized physical devices on macOS, Windows, and Linux. Stream the screen,
  send gestures and system buttons, install and launch workspace apps, manage
  permissions, inspect bounded logs and accessibility data, and save screenshots.
  Android uses Android Studio Platform Tools plus the bundled scrcpy server; the
  live screen is decoded with WebCodecs and fits either surface by default.
  Agents run the same workspace-scoped flow through the bundled CLI or MCP tools.
  A previously attached virtual device resumes on the same Mobile node after a
  Core restart. Unloaded workspaces stay stopped, another workspace's device is
  not taken over, and physical devices still require confirmation. Recovery
  failures are shown with a retry action instead of an endless loader.
- **Operational Control Center:** inspect every agent's current task, state,
  state duration, provider, role, and usage. Its persistent communications inbox
  projects every handoff into a canonical, idempotent message envelope and proves
  whether it was queued, delivered, acknowledged, replied to, or failed. A
  semantic activity timeline explains messages, tasks, reviews, decisions, Git,
  and system events without waking idle terminals after restart. The global
  Attention Center gathers questions, permission requests, blockers, and failures
  from every workspace, expands the full original message in place, and keeps
  source navigation separate when its agent or task still exists. Command/Ctrl+K
  recovers the same history with structured filters.
  Counts include only the Ground floor and currently active Floors; historical
  floor nodes stay archived for task attribution instead of appearing as agents.
- **Traceable Workstreams:** every active Kanban task becomes a live delivery
  view in Focus, combining its assignee, Floor and branch, semantic history,
  Council decisions, Review Center evidence, exact Git revision, tests, risks,
  and linked files. It projects the existing records instead of creating a
  second tracker, and explicitly counts work that is not yet linked to a task.
- **Sourced workspace memory:** preserve reusable decisions, facts, preferences,
  constraints, references, and lessons with explicit evidence, immutable
  revisions, conflict protection, search, and archive history. Agents query the
  same memory on demand through typed MCP/CLI tools instead of receiving an
  expensive full-memory prompt on every turn.
- **Traceable annotations:** review code and native Design feedback from one
  Annotation Center in Canvas or Focus. Every item keeps its canonical
  artifact, author, target, captured revision, resolution state, and stale-code
  warning; opening it returns to the original review or Design document.
- **Versioned Team Packs:** turn a working workspace into a portable team with
  agents, roles, skills, task stages, routines, MCP configuration, and layout.
  Semantic versions, release notes, immutable history, SHA-256 verification,
  bounded imports, and runtime-state stripping make packs safe to evolve and
  share without carrying live sessions or credentials.
- **Persistent agent Huddles:** bring a person and selected agents into one
  voice-assisted room with a facilitator, agenda, targeted turns, dictation,
  optional local TTS, and a durable bounded transcript. Agents contribute through
  typed CLI/MCP tools, remote participants use separate encrypted view/speak/manage
  permissions, and the completed conversation can become linked Kanban and
  Workstream evidence.
- **Encrypted workspace sharing (experimental):** host an end-to-end encrypted
  session, choose a browser/mobile or installed-app invite, approve the device
  fingerprint, and assign a Viewer, Collaborator, Operator, or Administrator
  role. The installable Remote PWA follows sanitized team state, tasks, reviews,
  activity, provider usage, and leader messages. Team details expose each
  agent's current focus, recent semantic events, and bounded coordination totals
  without sending internal message bodies or terminal output through the relay.
  Responsive navigation keeps every area reachable on phones and tablets, with
  a readable per-column task view and explicit return actions. Its pairing key stays
  non-extractable in the browser and the invitation secret is removed from the
  URL before connecting. Installed-app invites open Orkestrai automatically;
  guests can also paste one through **Workspace → Join remote workspace**.
  Operators share the app's Conversa: the team channel and each agent's direct
  conversation, with questions, answers and delivery state. What they write
  there reaches the agent like a message written in the app, whole messages and
  older history load on demand, and the agents' messages to each other stay on
  the host. They also answer and decide what waits in Needs you. Dictation is available for leader, agent, and
  terminal input through the host's local STT without exposing plaintext audio
  to the relay; terminal dictation inserts text without submitting it.
  Administrators can start or restore an agent. Raw terminal control is a
  separate Administrator-only switch for each approved device, disabled by
  default, responsive to its viewport, rate-limited, limited to one terminal,
  and audited. Files, notes, portals,
  credentials, private URLs, and local paths stay on the host. Access is
  revocable and every command is audited.
- **Traceable automations:** trigger work manually, on a schedule, from task or
  message events, Git commits, GitHub pull requests, webhooks, file changes, or
  provider usage thresholds. Actions can prompt an agent, create a Kanban task,
  or notify the desktop. Database-backed runs use renewable leases and
  checkpoints, recover after a stopped worker or sleeping computer, start or
  resume closed agents, and expose cancellation, bounded backoff, dead-letter
  state, and replay in execution history. GitHub credentials remain
  encrypted in Electron secure storage instead of the workspace database.
- **Git Review Center:** inspect staged and unstaged changes, compare files in a
  Monaco diff, create reviews linked to tasks and assignees, leave persistent
  file and line comments, and approve, reject, or request changes. Feedback is
  routed back to the responsible live agent without losing the review history.
- **Native Git workspace:** add one persistent Git node to Canvas or Focus
  to manage changes, commit history, branches, tags, remotes, stashes, and the
  worktrees owned by Floors. Every destructive operation is previewed against
  an exact repository revision; WSL uses the selected distribution, and agents
  receive the same guarded operations only from their authenticated live
  terminal while working on an assigned task.
- **Portal Design Mode:** point at the exact interface element that needs work,
  review its cropped screenshot and safe visual context, then track feedback in
  a new leader-triage task, a task assigned to an agent, or an existing task.
  Browser secrets and hidden state stay excluded.
- **Native Design Mode:** create structured interface documents directly on the
  Canvas and open the same artifact in Focus. Draw vector paths with direct
  anchor, segment, and Bezier-handle editing; box-select and transform vector
  points, continue open paths, resize layers directly, and edit text in place,
  combine shapes, use masks, gradients, effects, snapping, guides, auto layout,
  grids, and responsive constraints; import SVGs as editable hierarchical vector layers,
  group or ungroup them, find and replace matching colors across the design,
  and copy or export a selection as SVG or PNG. Create typed design tokens in
  collections with multiple modes, aliases, presets, DTCG/CSS import, and
  DTCG/CSS/Tailwind export; audit repetition and bind compatible properties.
  Turn frames into reusable components with linked instances, properties,
  variants, slots, and local overrides. Publish versioned libraries only to
  authorized workspaces, and statically extract CSS variables, Tailwind tokens,
  and Svelte, React, or Vue component contracts without executing project code.
  Switching a mode updates every bound layer immediately, components and tokens
  are searchable, and agents use the same revision-safe operations through MCP.
  Organize large files with first-class pages and a searchable, collapsible
  hierarchy; rename, reorder, reparent, copy, cut, paste, and duplicate through
  the same revisioned command bus used by the UI, CLI, and connected agents.
  Hover layers before selecting them, Command/Ctrl-click through nested or
  overlapping artwork, rotate directly with 15-degree snapping, inspect spacing
  with Alt/Option, follow labeled smart guides, and align, distribute, or tidy
  complete hierarchies without detaching their children.
  The compact contextual inspector supports draggable numeric values,
  calculations, fixed/hug/fill sizing, min/max bounds, complete auto layout,
  rich text controls, and multi-selection edits. Its color workflow includes
  Hex, RGB, HSL, alpha, native eyedropper, recent and document colors, variable
  binding, and editable solid, linear, and radial gradient stops.
  Raster images remain reusable
  assets, while full documents export to SVG, PNG, JPEG, WebP, or PDF. A designer or leader
  can edit the exact same revision through typed Orkestrai tools while the UI
  updates live. Documents, assets, thumbnails, and history stay under
  `.orkestrai/designs` in the workspace.
- **Guided UI exploration:** start from one objective and create a linked spec,
  eight progressive Kanban tasks, and three native directions: Clarity,
  Expressive, and Efficient. Each agent first renders one desktop and one mobile
  concept through compact semantic composition; the Canvas shows waiting,
  working, stalled, and ready states. A revision-aware visual review gate accepts
  or returns each concept with traceable feedback, while the automatic audit is
  kept explicitly structural. Approval records one delivery target and can
  dispatch the tracked expansion task to the leader. An eight-part readiness
  checklist then requires platform frames, a visible Brand board, typed and
  bound tokens, components, a prototype, applied framework code, and approval
  of the current revision; incomplete expansion, implementation, and validation
  tasks cannot be closed. Large directions remain sharp and navigable in their
  Canvas nodes and in focus mode by trackpad, Hand tool, Space-drag, fit-all,
  and zoom down to 2%.
- **Live Design collaboration:** see human and agent presence, cursors, and
  selections; follow another participant; discuss a page or layer in anchored
  comment threads; and review visual proposals as structural diffs before an
  explicit approval applies them atomically. Short layer leases prevent
  conflicting edits. Proposals can move into Council or an isolated Git Floor,
  while the encrypted Remote Companion receives only sanitized summaries and
  separately granted View, Comment, Propose, Edit, and Decide permissions.
- **Focused prototype and inspect workflows:** draw an interaction directly
  from a selected layer to its destination frame, select its visible canvas
  connection, and refine triggers, actions, transitions, flows, and motion in
  Prototype. Inspect keeps accessibility, resolved tokens, component and Code
  Connect contracts, Figma provenance, generated artifacts, and copyable CSS
  together. Reviews and quality history open as contextual drawers so they do
  not replace the layer properties needed during the decision.
- **Official Figma interoperability:** the managed official Figma MCP gives
  compatible agents direct design context, while Inspect → Figma inspects
  links and imports selected pages or frames, vectors, assets, styles,
  variables, components, variants, instances, and external-library identities
  into the same Orkestrai document. Linked
  sources compare remote and local hashes before selective synchronization, and
  existing Code Connect mappings form a Figma node → Orkestrai layer → code
  relationship. A bundled first-party, loopback-only plugin transfers live
  selections, editable SVG or structural JSON, opens an Orkestrai document on a
  new Figma page with native design resources, and sends only linked local
  changes reviewed in Orkestrai back to the current file.
  REST credentials stay encrypted in the operating-system vault.
- **Design delivery and visual validation:** import HTML/Tailwind, Svelte,
  React/JSX, or Vue structure as editable native layers, then generate
  Svelar/Svelte 5, React, Next.js, Vue 3, or HTML/Tailwind from a selected frame
  with a complete preview before writing. Existing component mappings are
  reused first, generated files open in Monaco, and the live implementation can
  be captured from a Portal or attached iOS/Android device. Pixel diff and an
  adjustable overlay link the visual result to a Kanban feedback task or the
  Review Center Git diff. Claude, Codex, Kimi, and other connected agents use
  the same revision-safe import, preview, and protected-write flow through the
  bundled CLI or typed MCP tools.
- **Interactive prototypes and native motion:** connect any layer to another
  frame, overlay, scroll target, history action, or variable mode using click,
  press, hover, and timed triggers. Preview flows in a focused player with
  transitions, fixed layers, overflow, hotspots, and device framing, then
  share a self-contained read-only HTML prototype. Reusable motion tokens,
  per-layer tracks, keyframes, easing, CSS keyframes, and Motion.dev output all
  remain inside the same revisioned Design document, editable by people and
  connected agents without a parallel prototype file.
- **Council decisions:** open Council from the Canvas toolbar, the workspace in
  Focus, or `Cmd/Ctrl+K`, then ask two to five real agents for independent,
  budget-limited perspectives on one task or objective, compare the same
  evidence, risk, test, disagreement, and confidence contract, then record the
  human selection, consensus request, or rejection. Implementation prototypes
  stay in isolated Git floors and land only after an explicit safe preview.
- **Universal search:** press `Cmd/Ctrl+K` to find workspaces, agents, tasks,
  notes, roles, skills, files, settings, and commands, with recent and favorite
  items plus direct actions to open in the current pane, right, or below.
- **Rich local editor and previews:** browse the workspace's native file tree
  and open files directly in local Focus tabs, without creating canvas
  nodes. The lazy-loaded Monaco editor keeps undo, cursor, dirty state, find/replace,
  formatting, outline, minimap, wrapping, and optional autosave. Preview
  Markdown, PDFs, and images offline; binary files show safe metadata and open
  through the system application.
- **Shared reference material:** drop, paste, or select images, PDFs, files, and
  HTTP/HTTPS links in agent prompts, task cards, notes, and composers. Files up
  to 10 MB stay inside the workspace under `.orkestrai/attachments/`, and agents
  receive each message attachment's absolute path in their own runtime or the URL.
- **Maestro mode:** assign a leader that can propose a team, recruit agents,
  delegate complete task briefings, coordinate work, and dismiss agents when the
  work is done. Recruitment inherits the leader's active Floor and is confirmed
  only after the provider terminal starts; task assignment restores an offline
  agent and moves to progress only after the briefing is delivered.
  Specialists implement; leader assignments through CLI/MCP require explicit
  `leaderWork=coordination|review` (`--leader-work` in the CLI). Assignment
  already dispatches the briefing, so a duplicate `ask` is unnecessary. An
  approved plan includes routine owned dev-server and Portal verification work;
  explicit security gates, provider exclusions and budgets still apply.
- **Ready-made teams:** start or expand a workspace with complete Product,
  Campaign and launch, Brand and design, Content and SEO, React, Next.js,
  SvelteKit, Svelar, Laravel, and Orkestrai Contributing presets. Their agents
  start with autonomous full access and native system/developer-level roles,
  with validated Kimi agent-file frontmatter and without long instructions
  blocking the terminal as pasted text. The lead receives and assigns the
  complete initial task without repeated prompts.
- **Workflows that fit the work:** name, color, and reorder up to ten board
  stages. Leads and agents discover and update the same stages automatically.
- **Operational team views:** install specialized roles from a 12-role catalog
  or discover reusable `.orkestrai/roles/` definitions from another selected
  project folder, then inspect each task title, stage, assignee, and Git state
  across every floor. Imported roles stay bounded, validated, and confined to
  the selected project.
- **Native agent bridge:** the bundled `orkestrai` CLI and MCP server expose
  typed commands for messages, tasks, notes, portals, mobile devices, floors,
  roles, and desktop notifications. Codex receives the Orkestrai and official
  Figma MCP definitions as ephemeral launch overrides, so workspace
  provisioning never rewrites the user's global `~/.codex/config.toml`.
  Automatic handoffs use one serialized delivery path; on Windows and WSL,
  Orkestrai waits for the TUI composer to settle and confirms the exact prompt
  in the provider transcript before reporting that the message was delivered.
  Task-scoped handoffs expire instead of reaching an agent after that task was
  completed or reassigned, and late status cannot reopen completed work.
- **Parallel workspaces:** agents continue running when you switch to another
  workspace, with activity indicators and native notifications.
- **Mixed Windows and WSL runtimes:** choose a default runtime per workspace,
  then let each terminal inherit it, use native Windows, or target an exact WSL
  distribution and Linux project path. Provider discovery, sessions, resume,
  Council, recruited agents, and the bridge follow each terminal, so one team
  can combine tools installed across Windows, Ubuntu, Debian, or other distros.
  Orkestrai validates the selected Linux environment before spawn and restores
  only a conversation confirmed inside that distribution's own home. Maestro
  recruitment validates and starts the PTY in that same environment instead of
  leaving a hidden or non-running agent record behind. Windows packages include
  a pinned console Node runtime verified by SHA-256; WSL bridge launchers use
  that known runtime when available and fall back to Node inside the selected
  distribution, never the GUI-subsystem executable that discards command output.
- **Git floors:** isolate work in Git worktrees, inspect conflicts, and land
  completed changes from the canvas.
- **Local voice:** dictate into any text field or use the no-focus workspace
  shortcut for the leader, then listen to replies in Brazilian Portuguese, US
  English, or Latin American Spanish. Terminal dictation can optionally submit
  with Enter; regular text fields remain insert-only. Choose and test the input
  and output devices under Settings → Voice; every dictation surface, preview,
  and spoken reply follows that preference and falls back safely if the device
  is removed. Dictation records direct PCM through the same path as the live
  input meter, normalizes quiet speech, and distinguishes an input with no
  signal from speech that could not be recognized. The voice orb's pin badge
  opens its position controls directly, while the tooltip also reveals the
  platform shortcut. STT and TTS run locally.
- **Quota-aware delegation:** pin Claude, Codex, and Kimi usage to the canvas,
  configure a source, fallback, 5-hour/weekly/monthly window, and threshold,
  and let the leader consult the same recommendation through the CLI or MCP
  before assigning new work. The same panel inventories Antigravity, Cursor,
  Devin, OpenCode, and Cline and explains their documented CLI, admin-API, or
  model-provider usage source without inventing a percentage. Leader routing
  stays at the top of the node, while provider details scroll independently in
  compact nodes without zooming the canvas.
- **Production Design quality:** audit naming, clipping, overlap, WCAG contrast,
  and accessibility, jump to the affected layer, start from complete editable
  product, marketing, mobile, and design-system templates, and rely on automatic
  backups, recovery, schema migration, bounded history, and incremental rendering
  for large documents. Agents use the same typed audit and template commands.
- **Custom appearance:** start from a coherent graphite-and-gold dark system or
  a high-contrast light palette, choose the other built-in themes, or duplicate
  one and edit semantic tokens with live preview and JSON import/export.
- **Readable terminals:** choose 1 of 11 complete ANSI palettes from the compact
  terminal options menu, alongside provider, role, reload, and Maestro controls.
  Font metrics settle before PTY reattachment so the cursor remains aligned
  after switching between Canvas, Focus, Settings, and documentation.
- **Reusable terminal commands:** save searchable commands for one terminal or
  globally, execute them manually in any terminal, or opt pure shells into a
  once-per-session startup command. Agent conversations never auto-run saved
  text, and the UI warns against storing credentials in plain-text commands.
- **Project-isolated environments:** shells retain the user's operating-system
  environment and the Orkestrai bridge without inheriting the desktop server's
  private configuration. Framework `.env` files stay authoritative, including
  Laravel's `APP_KEY` for encrypted application data.
- **Operational controls:** manage local portal ports, configure recurring
  routines, and install skills from the marketplace.
- **Provider Center:** detect registered CLIs locally, follow OS-aware
  installation and official sign-in guidance, inspect public service status,
  and route named account profiles without persisting credentials in canvas
  data. New agents inherit their same-CLI leader's account in Canvas, teams,
  presets and CLI/MCP recruitment. Explicit selections take priority; use
  `recruit --default-profile` (MCP: `defaultProfile: true`) to deliberately use
  the default account. Existing agents keep their accounts. Switching one Claude
  agent between your own profiles now retains its exact saved conversation, tool
  results and tasks. Credentials and unrelated sessions are never copied. Native
  and WSL reads follow the selected profile; conflicting destination history
  aborts the change. CLI/MCP: `agent-profile --profile <name> --task <id>` /
  `agent_profile_switch` (specialists: self; authenticated leaders: teammates).
- **Personal agent toolbar:** choose any service from one compact Agents menu
  and pin up to four ready favorites globally across workspaces and restarts.
- **Replaceable providers:** switch a team member from Claude to Codex, Kimi, or
  another installed provider while preserving its role, floor, and connections.
- **Session continuity:** providers with an implemented conversation reader resume
  their exact session after restart. Other providers start a new conversation;
  Orkestrai never resumes a neighboring agent's latest session by directory.

</details>

## Supported Platforms

| Platform | Architectures | Package |
| --- | --- | --- |
| macOS | Apple Silicon and Intel | DMG and update ZIP |
| Windows | x64 | NSIS installer |
| Linux | x64 | AppImage and RPM |

The desktop application uses your locally installed agent CLIs. Install and
authenticate only the providers you plan to use:

- [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
- [Codex CLI](https://github.com/openai/codex)
- [Kimi Code](https://www.kimi.com/code)
- [OpenCode](https://opencode.ai/)
- [Cursor Agent CLI](https://docs.cursor.com/en/cli/overview)
- [Antigravity CLI](https://antigravity.google/docs/cli/getting-started)
- [Cline CLI](https://docs.cline.bot/cli/cli-reference)
- [Devin CLI](https://docs.devin.ai/cli)
- [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli)
- [Gemini CLI](https://geminicli.com/docs/)
- [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/)
- [Aider](https://aider.chat/docs/)
- [goose](https://goose-docs.ai/docs/)
- [Amp](https://ampcode.com/docs)
- [Pi](https://pi.dev/docs/latest/)
- [Oh My Pi](https://github.com/can1357/oh-my-pi)

Pi and Oh My Pi support interactive terminals, model/thinking controls, native
role prompts and headless JSON execution. Their agents use `orkestrai ask`,
`orkestrai inbox` and `orkestrai reply` through the workspace bridge. Pi profiles
use its documented `PI_CODING_AGENT_DIR`; Oh My Pi profile selection stays in its
CLI until the app implements that separate contract. Automatic session restore
and transcript mirroring are not available for these two providers yet.

You do not need every provider or terminal expertise. Orkestrai enables the CLIs
it detects, keeps their conversations separate, and lets you organize agents by
outcome: research, design, content, marketing, product, engineering, or review.
Open Provider Center from the canvas cable icon, `Cmd/Ctrl+2`, or the native
Workspace menu to prepare a provider and check it again after installation.
New installations start in English and ask for the preferred interface language
as the first onboarding step.

## Troubleshooting

For desktop troubleshooting, open **View → Developer tools** and reproduce the
problem with Console visible. **Help → Open logs folder** opens the rotating
`orkestrai.log`, which captures renderer and internal-server failures with
common credentials redacted; normal agent output is not persisted.

## Canvas source files and quick messages

Use **Show file in folder** in an image, document, media or editor node header to
reveal its actual workspace file in Finder, Explorer or the Linux file manager.
Imported nodes use their workspace copy. Agents have the same confined operation
through `orkestrai fs reveal <path>` / `fs_reveal`, including approved repository aliases.
In **Settings → Terminal**, turn **Quick message bar on agent nodes** off to hide
that lower input globally. Agents keep running; terminal and Conversation input remain available.

## Development

Requirements:

- Node.js 24 or newer
- npm 11 or newer
- Git

```bash
git clone https://github.com/beeblock/orkestrai.git
cd orkestrai
npm install --global npm@11.6.2
npm run install:dependencies

npm run dev            # SvelteKit at http://localhost:5173
npm run electron:dev   # production build followed by Electron
```

The dependency installer verifies the lockfile without lifecycle scripts, applies
the reviewed compatibility patches, and only then builds native modules. Use it
for a clean checkout instead of a plain `npm ci`.

Voice works without Docker or Python. On first use, Orkestrai asks before
downloading the embedded runtime and local models. An OpenAI-compatible voice
sidecar remains available as an optional backend. Desktop installers include
the native voice libraries for their target CPU, with lockfile integrity and
binary architecture checks before signing. Release gates execute packaged
voice under real Node on Intel and Apple Silicon Macs, Windows and Linux.

## Architecture

Orkestrai is built with Svelte 5, SvelteKit, Electron, Svelar, SQLite,
`node-pty`, and `@xyflow/svelte`.

Shared app schemas import `zod/v3` from the pinned Zod 4.6.7 package to preserve
their existing contracts. Verified postinstall patches add early collection
size limits to that compatibility API and keep Svelar 0.7.9 on it; see
[release validation notes](docs/releases.md#validação-de-coleções-na-0441).

- `src/lib/modules/agent-room/` contains the application, domain, persistence,
  PTY, bridge, voice, and provider adapter layers.
- `src/lib/modules/collaboration/` owns host sessions, sanitized projections,
  role policies, commands, device approval, revocation, and audit records.
- `src/routes/canvas/`, `src/routes/terminal/`, and
  `src/lib/components/agent-room/canvas/` implement the two desktop workspace
  views.
- `packages/orkestrai-cli/` provides the agent-facing CLI and MCP bridge.
- `packages/orkestrai-collaboration-protocol/` defines the versioned encrypted
  envelope for Node and browser WebCrypto clients;
  `packages/orkestrai-relay/` is an opaque WebSocket
  transport that cannot decrypt workspace content. The production service is
  available at `wss://relay.orkestrai.app/v1/connect`.
- `electron/` owns the desktop lifecycle, native notifications, and updates.
- `docs/` contains build and release documentation.

Read [AGENTS.md](AGENTS.md) before changing the architecture. It documents the
required Svelar flow, i18n rules, release discipline, and platform constraints.

## Quality Checks

```bash
npm test
npm run build
npm run test:e2e
npm run benchmark:code-graph
```

The code-graph benchmark is read-only against the current repository and makes
temporary mirrors for incremental writes. To include up to four approved local
Laravel or monorepo fixtures, set `ORKESTRAI_CODE_GRAPH_BENCH_ROOTS` to a JSON
array such as `[{"name":"Laravel","path":"/absolute/path"}]`. It enforces p95
targets for search and bounded traversal plus a two-second single-file
incremental target, and removes its temporary workspaces afterward.

End-to-end tests run serially against the production build. Follow the cleanup
rules in [AGENTS.md](AGENTS.md) after packaging or E2E runs.

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md) and use
GitHub Issues for reproducible bugs and focused proposals. Report security
problems privately as described in [SECURITY.md](SECURITY.md).

## Releases

Tags follow Semantic Versioning. The `Release Desktop` workflow builds all
platforms, validates update manifests, and publishes verified artifacts as
[GitHub Releases](https://github.com/beeblock/orkestrai/releases).
See [docs/releases.md](docs/releases.md) for the complete process.

## Delegated model access

Lend selected Claude/Codex account profiles from **Provider Center → Model access**, independently of workspace collaboration.

1. **Owner:** choose **Lend access**, select account profiles, allowed models from each provider’s dropdown, compatible effort levels, expiry and request/concurrency limits. Send the private invitation to the selected guest.
2. **Guest:** open **Use invitation** in their own Orkestrai and paste the invitation. Compare the displayed device fingerprint with the owner; the owner approves that exact device. The open invitation switches to Connected automatically; approval, refusal, revocation and model/image request counts update live on both desktops. Device approval itself does not consume a model request.
3. **Guest:** select **Orkestrai** and the received account/model when creating or changing an agent. Each agent can use a different received access. Leaders recruit through received access with `--provider shared --model "<leader connection/offering/model>"`; `claude` and `codex` select local accounts. Work in a local workspace as usual: tools, files, commands and integrations execute on the guest computer. The owner supplies model responses and retains provider credentials. Selected conversation inputs and tool results pass through the owner computer and provider.
4. **Images:** the owner separately enables Codex image access for that account. The guest selects the received Codex access for the native image workflow. References and generated PNGs stay in the guest workspace; each generation counts toward the access request limit.
5. **Owner:** inspect, change limits or revoke access in Model access. Expiry/revocation cancels active and queued inference. Both desktops must remain online and connected to the inference relay. Other paid integrations keep their own accounts and billing.

The in-app manual and guided tour cover this flow in Portuguese, English and Spanish. See the [public manual](https://orkestrai.app/en/docs#subscription-lending), [use case](https://orkestrai.app/en/use-cases#subscription-lending), and [implementation and verification](docs/design/subscription-lending.md).

## License

Orkestrai is licensed under the [Apache License 2.0](LICENSE). Third-party
components and downloaded models remain subject to the licenses listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

### Code graph isolation and measured usage

Code indexing uses a private worker and a separate embedded SQLite database; conversations and task delivery retain their own connection and transaction gate. Interactive reads use a committed graph snapshot while refreshes run. Source excerpts require a bounded file read matching the indexed hash; changed files are omitted until the matching revision is available. No additional server, Python installation, model download or graph-engine binary is required. Explicit indexing still waits for completion. An agent query made before the first committed graph receives `graph_preparing` promptly and can continue with bounded file search. Unchanged files reuse a parser cache capped at 128 MiB across workspaces. Semantic searches reuse a derived accelerator capped at 128 MiB decoded (64 MiB compressed across workspaces), with identical vector scoring and a paged fallback; the analysis worker exits after 30 seconds idle.

Open **Usage and performance** in the Code Graph header, or run `orkestrai graph metrics` / MCP `code_graph_metrics`. Counters distinguish agent and owner queries, report latency buckets and estimated context returned, and retain up to 30 days from this update. Estimated context is not measured token savings. Query text, prompts, credentials and source bodies are not telemetry.

Incremental relationship lookups use affected file IDs rather than scanning the
whole stored revision. Unity projects omit generated root caches (`Library`,
`Temp`, `obj`, `Logs`, `UserSettings`) from code scanning, file watching and new
Floor snapshots. Authored `Assets`, `Packages` and approved generated artwork
are preserved. Folder validation and instruction synchronization use asynchronous,
bounded file reads independently of whether Code Intelligence is enabled.

The first boot moves verified graph data to `<database>.code-graph.sqlite` before compacting the retired primary rows. Migration failure preserves the original data and does not prevent conversations from opening. Future migration backups are a pair: restore the main `.bak-<timestamp>` together with the matching `.code-graph.sqlite.bak-<timestamp>`. New history shares unchanged chunks instead of copying the entire graph every revision; retained legacy history is preserved.

For a production-size concurrency check, explicitly set `ORKESTRAI_GRAPH_BENCH_SOURCE` (a read-only SQLite source), `ORKESTRAI_GRAPH_BENCH_WORKSPACE`, and optionally `ORKESTRAI_GRAPH_BENCH_RESULT`, then run `vitest run --config vitest.graph-runtime.config.ts`. The benchmark copies only graph metadata into an isolated database, never opens a live provider, and measures message persistence during the real indexing engine. These are service measurements; desktop interaction and HTTP overhead require separate production-build checks.

### Leadership handoff and independent deputy

Choose Leader, optional Deputy or Specialist when creating an agent. For an
existing agent, open its menu → Team leadership. A transfer records workspace
instructions, bounded recent public conversation context, open cards and sourced
references without replacing either agent's conversation, model or account. The
new primary reads and acknowledges the handoff; the former primary can add a
brief without blocking the new one. Older saved context remains available by
reference, including prior handoffs. Cross-provider transfer does not copy hidden
reasoning or turn a Claude conversation into a native Codex conversation.

With a deputy, `task done` requests independent reviews instead of closing the
card. Land Floor work and prepare the relevant file/native-node artifacts. Both
reviewers submit their own decision for the same revision with concrete evidence.
Findings require corrections and a new round approved by both. Changed artifacts,
criteria or reviewers invalidate approvals. Confirmed completion is durable and
recovers after restart. The gate belongs to one card, so other executable work
continues. Without a deputy, completion follows the existing single-leader flow.

Use `orkestrai leadership status`, `leadership handoff read|brief|acknowledge`,
`leadership review prepare|read|approve|changes`, or
`leadership command --input '<json>'` (MCP `leadership_status`,
`leadership_command`). Votes require the actual reviewer's live terminal identity.
Coordinators can transfer leadership with an active assigned task, but cannot
remove an existing independent reviewer gate. The owner can explicitly change it. A coordinator promoted on a Floor retains
that checkout and its conversation; transfer the role before retiring that Floor.

The Attention Center can **Mark all as read** across local workspaces, including older notices beyond the visible page. Questions and approvals still require their own decision. Agents can acknowledge their own workspace with `orkestrai attention read-all` (MCP `attention_mark_all_read`). Conversation, the Canvas message bar, leader panel and agent conversation keep **Dictate** and **Send** separate: dictate again to extend a draft, then send when ready. Pure Shell nodes restore their last reported directory in Canvas and Focus, including Windows PowerShell, Command Prompt and WSL, without editing shell profile files. Agents started manually inside an owned Shell use their current directory and exact saved question, or an authenticated bridge reply, to capture a clean answer; a quiet terminal screen is never a confirmed model answer. The Shell keeps its own temporary bridge identity and original workspace when changing directories, without becoming a native provider node.

### Phone commands, voice and native bot tools (local preview)

Control your workspace from your phone: send a command from the same WhatsApp account linked by QR. The transport authenticates that identity; typing “I am the owner” never grants access. In External channel protection, leave linked-account control enabled or disable it explicitly. For another number or a Telegram/Slack account, first send one message, then select its verified contact under People with workspace control. Approve only a person who may act as you, including reading private data, recruiting specialists, running native tools and creating routines. Everyone else retains the public role and selected actions. Existing pauses, route rules and configured gates still apply.

Ask for a current exchange rate with sources, a native Codex image workflow, or a recurring report. The bot may recruit a specialist without becoming leader; actual generated images and PDFs return to the originating chat after path/hash checks. Recurring tasks need a saved routine and the relevant configured integrations, rather than a promise in conversation. Public contacts can search public web information if enabled, but cannot access private tools by asking.

Send a readable PDF or image with the configured command in its caption. For a WhatsApp voice note, say the bot name first, for example “Jarvis, remind me tomorrow”; it maps to the configured #jarvis prefix. OGG/Opus, MP3 and WAV are supported up to 5 minutes / 10 MB. Configure/download the existing speech models in Voice settings first; a missing model or unsupported audio raises Attention Center and a connection warning without starting a model turn. AAC/M4A is not supported in this preview. If automatic delivery is paused by quota, Bots shows the exact selected account usage and cap; queued messages are preserved. Output protection failures are identified separately from connection failures.

Saved bot instructions, personality, reference information, model and effort apply to the next reply in the same conversation. Edit bot also opens personality and execution controls; idle account/provider/transport changes restart automatically. Running work and unsent terminal input remain protected.

Bots can use several named workflows with contextual acknowledgments: read the request and PDF/voice/image attachments, select the configured plan, delegate fixed stages to Canvas agents and return a reviewed result to the same chat. The editor includes a support example, separate completion criteria and explicit customer access for each plan.

Each bot's **Requests** tab lists what it handled — your messages, trusted senders and customers in connected chats — with the matched workflow, state (received, acknowledged, stage n of m, completed, failed, cancelled, stopped), times, duration, final answer and files. Filter by in progress, completed or failed and open a request for its stages, agents, Kanban card status, acceptance criteria, acknowledgment and delivery status. The **Usage** card in Activity shows conversations, messages, model turns and provider-reported tokens for 24 hours, 7 days and 30 days; it keeps counters only, never message content, for 90 days, and says when a provider did not report tokens. Agents read both with `orkestrai bot requests` / `orkestrai bot usage` (MCP `bot_requests` / `bot_usage`) and receive metadata only.


Native macOS/Windows credential access is asynchronous: an operating-system unlock can wait without blocking the app UI or falsely failing Core startup. Existing encrypted credentials remain compatible; OS consent is still honored.

Personal bots return generated images, PDFs, spreadsheets and archives as native chat attachments, with workspace confinement and verified file hashes. In Bots, older owner replies that contain only a local file link offer **Send files to the original chat**: this queues the existing files for the exact original recipient without calling a model or regenerating an image. The CLI/MCP equivalent is `bot_command` / `orkestrai bot repair_artifact_delivery --input '{"nodeId":"<bot-id>","messageId":"<reply-id>"}'` with a live identity and assigned active task; an agent can repair only its own bot replies.

Authenticated owner bots can also manage their specialist executors (connect, role changes, dismissal and account profiles) with a live bridge identity, without becoming the workspace leader. Workspace pauses, configured gates and protected leadership remain authoritative. Public customer workers stay isolated.

In Bots, use the trash icon to delete one message or **Clear conversation** above the chat. Confirmation explains that only local history is removed: files, external chats and provider context remain, open questions stay actionable, and already accepted work may still complete. Undelivered requests are withdrawn before waking an agent. Changes update other open tabs. Native CLI/MCP commands `history_delete` and `history_clear` use the same validation and conversation scope with an active assigned task.

Production desktop builds run Vite and the official Node adapter in separate Node
processes, releasing the compiler graph before server bundling. `npm run build`
continues to produce the complete `build/` directory and Computer host.
