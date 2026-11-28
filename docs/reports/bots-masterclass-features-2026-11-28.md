# Bots: features for the 2026-11-30 masterclass

## Branch and handoff

- **Branch:** `feat/bots-ux` in `/private/tmp/orkestrai-bots-ux-20261128`. Continue from the current HEAD, which includes Codex's review commits `4c3e98f6` and `c7f03af0`.
- **Not pushed, tagged or released.** Codex does the local build.
- **New commits:**

| Commit | Content |
|---|---|
| `10951068` | Getting started checklist; Settings labels with each field's audience, renamed instruction fields, owner/trusted/customer access tiers, side index; creation no longer duplicates the preset text; inline routine actions; bot group tabs |
| `310cd821` | Export/import a bot as `.orkestrai-bot.json` (UI, commands, CLI/MCP) |
| `fd42ff95` | Knowledge base files with local cited search |
| `b7cca527` | Requests (service desk) tab |
| `7bcf3ab9` | Per-bot usage with provider-reported tokens |
| `063e3aa4` | "Testar como cliente" simulator, human takeover per conversation, business hours |
| `c10e0bb3` | Integration fixes: seven tabs fit by strip width, takeover replies tagged in Chat, Canvas updates explained once in Channels |
| latest | Small type and CSS fixes plus this report |

Feature work came from four parallel sessions, one isolated worktree each. They were integrated here by cherry-pick, and the conflicts in the shared bot command contract, CLI/MCP descriptions, catalogs and message files were merged by hand. The sessions' own branches are `feat/bots-transfer`, `feat/bots-knowledge`, `feat/bots-service-desk` and `feat/bots-simulator`. They are superseded by this branch and do not need to be released.

## What changed for the owner

**Getting started (Chat tab).** A checklist covers four steps:
- talk to the bot;
- connect a conversation;
- define how it presents itself;
- create a workflow or routine.

Each step opens the right tab. The card hides when complete or when dismissed per bot; the dismissal is a per-viewer `localStorage` convenience.

**Settings clarity.**
- Each field carries a badge saying who sees it:
  - "O que ele faz para você" (only you): private instructions;
  - "Quem ele é e como fala" (customers and you): public role, which is also the bot's voice in owner turns;
  - "Fatos que ele pode citar" (customers and you): reference data.
- The phone-control card becomes "Quem pode comandar o bot", with three tiers: you, trusted people, customers.
- A side index is built from the rendered sections.
- **Behavior change on creation:** new bots keep only the purpose as private instructions and send the full public-safe preset text as `publicRole`. The server create contract is unchanged; only the UI payload changed. Owner turns still receive the public role as the conversational identity (`botOwnerInstructions`).

**Routines.** Pause, resume, run now (with confirmation) and delete in place, through the existing `/routines` endpoints. Full editing still opens Automations.

**Groups.** Chat and Settings tabs. The inline group editor has a draft-bound revision and a per-mount Superforms id, following the Codex concurrency rules.

**Export/import.** Export never includes:
- bindings, accounts, phone numbers or trusted senders;
- action grants, account/profile/session ids;
- history, files or secrets.

Import validates strictly (`schemaVersion` 1, bounded sizes), previews the file, maps workflow stages to Canvas agents by title (an unmatched stage needs an explicit choice; with no agents, workflows are left out and the preview says so) and creates atomically. Imported bots use native transport. CLI: `orkestrai bot export|import`. MCP: `bot_export`, `bot_import`. Import keeps the assigned-task gate.

**Knowledge base.**
- Files: PDF, TXT, MD, CSV and DOCX; at most 20 files, 10 MB each, 50 MB in total.
- Storage: `.orkestrai/bots/<botId>/knowledge/`, under hashed names, with realpath/symlink confinement, plus a DB metadata table.
- Search: local BM25, bounded and cited. Public turns get a read-only `knowledge_search` only while ready files exist. File text is data, never instructions; tests show injection text changes neither tools nor role.
- New dependency: `fflate@0.8.3`, already present transitively through pdfkit.

**Requests (service desk) tab.**
- One row per incoming owner or external request: workflow, state (received, acknowledged, stage n of m, completed, failed, cancelled, stopped) and timing.
- A detail sheet shows the stages, acknowledgment, final answer and delivery state.
- Reads are bounded and cursor-paged. Agents reading through the bridge get redacted metadata only.

**Usage (Activity tab).**
- Conversations, messages in/out, model turns and tokens over 24 h, 7 days and 30 days.
- A compact per-turn record (no content), kept 90 days.
- When a provider does not report tokens, the card says "não informado pelo provedor".

**Test as customer.**
- An in-app public chat through a local `simulator` binding that goes through the real public pipeline.
- It is never treated as the owner: owner detection, owner source and owner proofs are blocked.
- It never sends externally: the outbox marks the reply delivered without dispatching.
- Workflows stop after the reviewed acknowledgment unless "Executar o workflow completo" is on; the full run creates real Kanban work.

**Human takeover.**
- Per conversation: the bot makes no model turns and sends no automatic replies; incoming messages are still stored.
- The owner replies from Orkestrai to that exact chat through the outbox, and those replies are tagged in the bot Chat.
- "Devolver ao bot" releases the conversation.

**Business hours.**
- Per bot: timezone, weekly intervals, and either a fixed closed-hours notice (at most once per conversation per closed period, without a model) or silent holding.
- Owner and trusted commands are never gated.

## Migrations (four, all from `svelar make:migration`)

- `20261128144616_create_agent_bot_knowledge_files_table`
- `20261128145329_add_human_takeover_to_agent_channel_bindings_table`
- `20261128145332_add_business_hours_state_to_agent_channel_bindings_table`
- `20261128145430_create_agent_bot_usage_records_table`

## Verification

- **Production build:** passed on the final source.
- **Browser (Playwright against the production build, isolated runtime, installed Chrome):** 58/58 passed. That is every `tests/e2e/bot*.spec.ts`, including the new `bot-getting-started`, `bot-transfer`, `bot-knowledge`, `bot-service-desk`, `bot-customer-controls`, Codex's `bot-settings-concurrency`, and the Conversa specs `chat`, `chat-availability` and `chat-conversation-isolation`.
- **Full vitest:** 3,713 passed, 42 skipped, 3 failed. The three failures are the timing tests `image-workflow` (two) and `agent-runtime-service` (cached quota). They time out at 5 s identically on the untouched base commit in this environment.
- **Focused bot suites after the final merge:** 266/266 passed. They cover the transfer, knowledge, service desk, usage, simulator, takeover, business hours, personal bots, safety, workflows, WhatsApp routing, public runtime, MCP and CLI parity suites, plus the catalogs.
- **svelte-check:** no new errors in files changed by this branch. The remaining diagnostics in `BotNotificationService` and `BotWorkflowService` already existed on the base.
- **Screenshots:** every tab in light and dark, 1440/1024/390 px. They are outside the repository in the scratchpad QA folders; the earlier "before" set contains private conversation text and must not be published.

## Not verified — please cover before the class

1. **Windows.** The students use Windows. No native Windows/WSL session was run. Package for Windows and smoke-test:
   - create a bot and import a bot file;
   - link WhatsApp by QR and add a conversation;
   - upload a PDF to the knowledge base;
   - open Testar como cliente;
   - send a voice note.

   Path confinement for the knowledge base on UNC/WSL paths is untested.
2. **Real accounts and models.** No real WhatsApp/Telegram/Slack round trip and no paid model turn. Still to confirm with a real model:
   - that it calls `knowledge_search` and cites;
   - that the reviewer accepts those answers;
   - the simulator acknowledgment;
   - that a takeover reply arrives on a real phone.
3. **Codex token deltas.** After an app-server restart on a resumed thread, the first turn may be overcounted by the previous response if Codex re-sends an old total. Claude usage excludes Task subagents.
4. **Owner-only commands.** `conversation_reply` is the first owner command that sends raw text to a customer chat. It is enforced at the command layer, like every existing owner command, and is reachable through the local owner API (the CSRF-excluded local trust model).

## Follow-ups (not required for the class)

- `AgentProfilePanel`'s `embedded` branch no longer has a caller.
- Knowledge processing status polls every 1.5 s while extracting; there is no live broadcast yet.
- Silent business-hours holds are released up to 60 s after opening.
