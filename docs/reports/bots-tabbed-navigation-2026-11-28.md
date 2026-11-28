# Bots: tabbed navigation and inline settings — 2026-11-28

## Scope

- Branch `feat/bots-ux`, based on `feat/bot-canvas-notifications` at `1126e7b8` (the installed 0.56.0-beta.3 preview). It contains every commit of that branch plus this UX change; merge or release it instead of the base.
- UI, copy, guides, tours and tests only. No API, schema, migration, service, transport or permission change. Every control calls the same endpoints and commands as before.
- Worktree used: `/private/tmp/orkestrai-bots-ux-20261128`. The owner's checkout was not touched.

## Problem

All the features were there, but configuring one bot meant five places: the Edit bot dialog, its Advanced section (where Workflows lived), two dialogs opened on top of it (Personality and information, Execution and limits), and a 336 px side panel with seven accordions. The headline feature, Workflows, was reachable only through Edit bot → Advanced or a shortcut. WhatsApp's add-conversation form was always open in the narrow panel, and connected chats showed raw JIDs. The workspace selector appeared twice (top bar and sidebar).

## New structure

A selected bot has one header (avatar, name, live status with elapsed seconds, provider and model) and six tabs. `?tab=` deep-links them (`chat`, `channels`, `flows`, `routines`, `activity`, `settings`). Panels mount on first visit and stay mounted, so drafts survive tab switches.

| Tab | Content |
|---|---|
| Chat | The existing `AgentChatFace`, full width. |
| Channels | Left: connected accounts (WhatsApp, Telegram, Slack). Right: "Conversations this bot answers", one card per route. |
| Workflows | Workflow list beside the selected workflow; two-option choices as segmented controls; numbered stages. |
| Routines | "New routine in your own words" plus this bot's routines, live; "All automations" opens the existing dialog. |
| Activity | Recent activity plus memory (sourced facts and active lessons). |
| Settings | Identity and instructions; Model and account; Replies in chats; Control from your phone; Actions and limits; Execution and limits; Remove bot. |

**Channels tab**
- WhatsApp shows its state (Connected, Waiting for the QR scan, or No account linked).
- "Add conversation" opens a three-step form: choose the conversation; who can trigger it (everyone in this chat, or only specific people); when to reply (leading command or every message). The account selector appears only when there are several accounts.
- Disconnect sits under "Manage account".
- Each conversation card shows the chat name (resolved from the linked account's chat list; `+number` or "WhatsApp group" as fallback), the command and allowed senders, the last message, and the raw ID in small mono.
- The card has the active switch, edit (pencil), and remove. Remove now asks for confirmation; before, the trash icon deleted immediately.
- Canvas notifications are a row inside each card.

**Workflows tab**
- "Use support example" is the primary empty-state action.
- Each workflow carries a badge for who can request it (customers vs owner and trusted people).
- Stages have up and down buttons; down is new.

**Settings tab**
- Each section has its own save bar: an unsaved-changes dot, Discard and Save.
- Save is disabled until something changes. The bar becomes sticky only while there are unsaved changes.

**Other changes**
- A new bot opens on Channels, the next setup step.
- The quota notice's "Change account" opens Settings → Model and account.
- The missing-public-role notice links to Settings → Replies in chats.
- The duplicated sidebar workspace selector was removed; the top-bar switcher already drives this page through `registerWorkspaceSelector`.
- On phones (≤ 640 px) the bot list collapses to avatars and the tabs to icons, with accessible names and tooltips kept.

## Implementation notes

**`BotEditor.svelte`**
- New props `layout: 'dialog' | 'section'` and `part: 'all' | 'profile' | 'workflows'`. The dialog is unchanged and is now used only for creation.
- Workflows are no longer offered in the creation dialog; they are configured after creation in the Workflows tab.
- Section instances use distinct Superforms ids and `resetForm: false`.
- After a save, the submitted data becomes the new baseline. For workflows, the server-assigned UUID v7 IDs are written into `validated.data`, because Superforms writes that object back into the form after `onUpdate`.
- The settings diff is unchanged: only edited keys are sent. A workflows-only save still posts `settings: { workflows }`, and the background-edit test still covers that.

**`BotSafetyEditor.svelte`**
- Adds `layout: 'section'` with Switches for phone control and web search.
- The dirty baseline is taken from the normalized form data. The page re-keys it after a save to pick up the new `safetyRevision`.

**`BotWorkflowEditor.svelte`**
- Rewritten layout: list and detail on a container query, segmented controls, numbered stages, a move-down control.
- It is mounted only after the form's workflow list exists. Binding `undefined` to the `$bindable([])` fallback raised `props_invalid_value`, and that blanked the whole page.

**`WhatsAppConnections.svelte`**
- Status header, "Add conversation" disclosure with three steps, "Manage account" disclosure.
- Publishes known chat names through `onChats`.
- Same commands as before (`whatsapp_start`, `whatsapp_reconnect`, `connect`, `whatsapp_disconnect`).

**`AgentAlwaysOnPanel.svelte`**
- Adds the bot-only `accounts` and `routes` snippets plus `bindingCount`, a `chatNames` prop, and a confirmation before removing a route.
- The Telegram/Slack add form moved into a shared `addForm` snippet. The existing `channels` snippet and the Conversa profile are unchanged.

**New `BotRoutines.svelte` and `BotMemory.svelte`**
- They reuse the routines, memory and learning fetch and live-update logic that `AgentProfilePanel` already had.

**Copy**
- 48 new message keys in pt-BR, en and es.
- `bots.route_exists`, `bots.model_safety_failed`, `bots.safety_structured_required` and `bots.safety_conflict` now point to the new locations.
- Guides (`src/lib/i18n/docs/*`) and tours (`tours/catalog/*`) were updated in all three languages wherever they described the old panel, dialogs or shortcuts. Historical changelog entries are untouched.
- `CHANGELOG.md` Unreleased gains a "Changed" entry; the in-app Unreleased changelog has the same item in three languages.

## Verification

- Production build passed (`npm run build`, including postbuild hosts).
- Bots e2e against that build passed 22/22 (two consecutive runs; the last one after the final change):
  - `bot-profile-layout`: 3 locales × light/dark, widths from 1440 to 320, drafts kept across tabs, live routines, automations dialog.
  - `bot-channel-layout`, `bot-safety`, `bot-whatsapp-routing`, `bot-presets`, `bots` (native fixture transport, rename without metadata reload, live instruction changes, groups, Telegram setup, fixed and contextual workflows in three locales).
- The specs were updated to the tabbed layout; their original assertions are kept, not removed.
- Conversa e2e that use the same channel panel (`chat`, `chat-availability`, `chat-conversation-isolation`) passed 4/4.
- Catalog integrity tests (`docs-catalog`, `tours-catalog`, `bot-presets`) passed 24/24.
- Full vitest: 3,656 passed, 42 skipped, 3 timed out. All three timeouts are outside this change:
  - `tests/feature/agent-runtime-service.test.ts` › cached quota block;
  - `tests/unit/image-workflow.test.ts` › visible draft next to the Codex;
  - `tests/unit/image-workflow.test.ts` › ten-image carousel.

  The first two fail identically on the untouched base commit in this environment. The carousel one passed when re-run on its own.
- svelte-check: no errors or warnings in the changed files. The repository-wide baseline is unchanged apart from removed diagnostics.
- Screenshots are kept outside the repository at `/private/tmp/orkestrai-bots-ux-20261128-qa.noindex/`:
  - `screens/`: every tab in dark and light, the add-conversation form, unsaved state, 390 px;
  - `before/`: the old layout, taken from the owner's installed app. It contains private conversation text, so do not publish it.

## Not verified

- Windows. The owner's students use Windows. This change is CSS and Svelte only, but no native Windows or WSL session was run, and the base branch's bot features have not been run on Windows hardware either. Please package and smoke-test Bots on Windows before the 2026-11-30 class: create a bot, link WhatsApp by QR, add a conversation, save a workflow, send a voice note.
- A real WhatsApp, Telegram or Slack account. Linked-phone states were mocked in the browser checks, as in the existing specs.

## Notes for follow-up

- `AgentProfilePanel`'s `embedded` branch (bot accordions) has no caller any more; only Conversa uses the panel, non-embedded. It can be removed in a separate cleanup.
- At 390 px the global top bar overlaps its own items. This is pre-existing and not part of this change.
- With Playwright's fake clock installed, bits-ui dialog exit timers do not run, so `bot-profile-layout` closes the automations dialog with its Close button. Escape works in the real app; this was verified without the fake clock.
