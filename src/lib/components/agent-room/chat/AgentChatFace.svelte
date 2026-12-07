<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { getCsrfToken } from '@beeblock/svelar/http';
  import { ArrowUp, LoaderCircle, Mic, UserRound } from '@lucide/svelte';
  import MarkdownView from '../MarkdownView.svelte';
  import BotMascot from '../BotMascot.svelte';
  import type { BotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';
  import QuestionCard from './QuestionCard.svelte';
  import ComposerVoice from '../canvas/ComposerVoice.svelte';
  import { TEXT_DICTATION_COMMAND } from '../text-dictation.js';
  import AttachmentList from '../AttachmentList.svelte';
  import ComposerAttachButton from '../ComposerAttachButton.svelte';
  import MessageAttachments, { messageAttachments } from '../MessageAttachments.svelte';
  import { ComposerAttachments } from '../composer-attachments.svelte.js';
  import type { WorkspaceAttachment } from '$lib/modules/agent-room/domain/types.js';
  import { answersByQuestion, buildTimeline, mergeLoaded, upsertMessage } from './chat-timeline.js';
  import { directChannel, type ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';
  import * as m from '$lib/paraglide/messages.js';
  import { botMessageContent } from '../bots/bot-message-content.js';
  import { botApi } from '../bots/bot-api.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import BotHistoryAction from '../bots/BotHistoryAction.svelte';
  import BotWorkflowProgress from '../bots/BotWorkflowProgress.svelte';
  import BotQuotedMessage from '../bots/BotQuotedMessage.svelte';
  import { botFailureNotice } from '../bots/review-reason.js';

  /**
   * The agent's direct conversation shown inside its Canvas node: the same
   * messages as in Chat, without reading the terminal screen. With `voice`,
   * the microphone stays available alongside Send to continue a dictated draft.
   */
  let { workspaceId, nodeId, title, voice = false, personalBot = false, starters = [], avatar = null }: { workspaceId: string; nodeId: string; title: string; voice?: boolean; personalBot?: boolean;
    /** First tasks for an empty chat; choosing one only fills the composer, it never sends. */
    starters?: string[];
    /** A bot's face, greeting above the first tasks. */
    avatar?: BotAvatar | null } = $props();
  function useStarter(text: string) { draft = text; void tick().then(() => field?.focus()); }

  let messages = $state<ChannelMessage[]>([]);
  let draft = $state('');
  let sending = $state(false);
  let failed = $state(false);
  let scroller = $state<HTMLElement | null>(null);
  let field = $state<HTMLInputElement | null>(null);
  let listening = $state(false);
  let repairing = $state<string | null>(null);
  let repairFailed = $state(false);
  let loadGeneration = 0;
  const staged = new ComposerAttachments(() => workspaceId);
  // The draft is this agent's: another agent, another workspace or closing the face discards its files.
  $effect(() => {
    void workspaceId;
    void nodeId;
    return staged.reset;
  });
  const channel = $derived(directChannel(nodeId));
  const url = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channel)}/messages`);
  const timeline = $derived(buildTimeline(messages));
  const answers = $derived(answersByQuestion(messages));

  function missingNativeFiles(message: ChannelMessage): boolean {
    return personalBot && message.authorKind === 'agent' && message.authorNodeId === nodeId && Boolean(message.replyToId && message.meta.bindingId)
      && message.meta.artifactRepairQueued !== true && !(Array.isArray(message.meta.artifacts) && message.meta.artifacts.length)
      && /!?\[[^\]\n]*\]\(\s*<?(?:\/|[a-z]:[\\/])/i.test(message.body);
  }
  async function repairFiles(message: ChannelMessage) {
    if (repairing) return;
    const ownerWorkspace = workspaceId, ownerNode = nodeId;
    repairing = message.id; repairFailed = false;
    try {
      const saved = await botApi<ChannelMessage>(`/api/agent-room/workspaces/${ownerWorkspace}/bots`, { command: 'repair_artifact_delivery', nodeId: ownerNode, messageId: message.id });
      if (workspaceId !== ownerWorkspace || nodeId !== ownerNode) return;
      if (saved) await load();
    } catch { if (workspaceId === ownerWorkspace && nodeId === ownerNode) repairFailed = true; }
    finally { repairing = null; }
  }

  async function scrollEnd() {
    await tick();
    if (scroller) scroller.scrollTop = scroller.scrollHeight;
  }

  async function load() {
    const workspace = workspaceId, ownerChannel = channel, ticket = ++loadGeneration;
    const response = await fetch(`${url}?limit=60`, { cache: 'no-store' }).catch(() => null);
    const body = response?.ok ? await response.json().catch(() => null) : null;
    if (workspace !== workspaceId || ownerChannel !== channel || ticket !== loadGeneration) return;
    if (Array.isArray(body?.data)) {
      messages = personalBot ? body.data.slice().reverse() : mergeLoaded(body.data, messages);
      await scrollEnd();
    }
  }

  /** Whether the message was stored (then it owns its attachments) and whether the agent's inbox took it. */
  async function post(text: string, replyToId: string | null = null, attachments: WorkspaceAttachment[] = []): Promise<{ stored: boolean; delivered: boolean }> {
    const csrf = getCsrfToken();
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: JSON.stringify({ body: text, replyToId, attachments }),
    }).catch(() => null);
    const result = response?.ok ? await response.json().catch(() => null) : null;
    if (!result?.data?.message) return { stored: false, delivered: false };
    if (personalBot) await load();
    else messages = upsertMessage(messages, result.data.message);
    await scrollEnd();
    return { stored: true, delivered: !(result.data.delivered ?? []).some((entry: { ok: boolean }) => !entry.ok) };
  }

  async function send() {
    const text = draft.trim();
    if ((!text && !staged.items.length) || sending || staged.busy) return;
    const submission = staged.reserve();
    sending = true;
    const result = await post(text, null, submission.attachments);
    sending = false;
    failed = !result.delivered;
    // Stored, the message owns its files and text; only a message never stored stays a draft.
    if (!result.stored) {
      submission.release();
      return;
    }
    submission.commit();
    if (draft.trim() === text) draft = '';
  }

  async function onVoice(text: string, mode: 'send' | 'edit') {
    draft = draft.trim() ? `${draft.trimEnd()} ${text}` : text;
    if (mode === 'send') await send();
    else requestAnimationFrame(() => field?.focus());
  }

  function onVoiceSetup() {
    listening = false;
    requestAnimationFrame(() => {
      field?.focus();
      window.dispatchEvent(new Event(TEXT_DICTATION_COMMAND));
    });
  }

  onMount(() => {
    void load();
    // The Canvas page relays live channel frames to the nodes that show them.
    const onMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ channel?: string; message?: ChannelMessage }>).detail;
      if (detail?.channel !== channel || !detail.message) return;
      if (personalBot) { void load(); return; }
      messages = upsertMessage(messages, detail.message);
      void scrollEnd();
    };
    window.addEventListener('orkestrai:channel-message', onMessage);
    const onHistory = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (personalBot && detail?.workspaceId === workspaceId && detail?.channel === channel) void load();
    };
    const reconnect = () => { if (personalBot) void load(); };
    window.addEventListener('orkestrai:channel-history', onHistory);
    window.addEventListener('orkestrai:bots-reconnected', reconnect);
    return () => { loadGeneration++; window.removeEventListener('orkestrai:channel-message', onMessage); window.removeEventListener('orkestrai:channel-history', onHistory); window.removeEventListener('orkestrai:bots-reconnected', reconnect); };
  });
</script>

<div class="face nodrag nowheel" data-testid="agent-chat-face">
  {#if personalBot}<div class="flex justify-end border-b border-[var(--app-border)] px-2"><BotHistoryAction {workspaceId} {channel} throughMessageId={messages.at(-1)?.id ?? null} onChanged={load} /></div>{/if}
  <div class="list" bind:this={scroller}>
    {#each timeline as row (row.key)}
      {#if row.type === 'group'}
        <div class="group" class:mine={row.authorKind === 'owner'}>
          <small>{#if row.authorKind === 'owner'}<UserRound size={11} />{m['chat.you']()}{:else if row.authorKind === 'external'}{String(row.messages[0].meta.sender ?? '')}{:else if row.authorNodeId && row.authorNodeId !== nodeId && typeof row.messages[0].meta.authorTitle === 'string'}{row.messages[0].meta.authorTitle}{:else}{title}{/if}</small>
          {#each row.messages as message (message.id)}
            {#if message.kind === 'question'}
              <QuestionCard question={message} answer={answers.get(message.id) ?? null} authorTitle={title} onAnswer={(id, text) => post(text, id).then((result) => result.delivered)} />
            {:else}
              <div class="bubble" class:history-actions={personalBot}>
                {#if personalBot}<div class="absolute right-1 top-1"><BotHistoryAction {workspaceId} {channel} messageId={message.id} onChanged={load} /></div>{/if}
                {#if personalBot && message.meta.humanReply}<span class="takeover-tag">{m['bots.takeover_reply_tag']()}</span>{/if}
                {#if personalBot}<BotQuotedMessage meta={message.meta} /><BotWorkflowProgress {workspaceId} {nodeId} meta={message.meta} />{/if}
                {#if message.meta.attachmentsOnly !== true}<MarkdownView content={personalBot ? botMessageContent(message.body, message.meta, workspaceId) : message.body} compact {workspaceId} />{/if}
                {#if messageAttachments(message.meta).length}<MessageAttachments {workspaceId} attachments={messageAttachments(message.meta)} />{/if}
                {#if missingNativeFiles(message)}
                  <Button variant="secondary" size="sm" class="mt-2" disabled={repairing !== null} onclick={() => repairFiles(message)}>{repairing === message.id ? m['bots.repair_files_wait']() : m['bots.repair_files']()}</Button>
                {/if}
                {#if personalBot && message.meta.publicBotBlocked}
                  <p class="mt-2 text-xs text-[var(--app-danger)]" role="alert">{m['bots.safety_notice_body']()}</p>
                {:else if personalBot && message.meta.modelFailure}
                  <p class="mt-2 text-xs text-[var(--app-danger)]" role="alert">{botFailureNotice(message.meta)}</p>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    {:else}
      {#if starters.length}
        <div class="starters" data-testid="chat-starters">
          {#if avatar}<span class="starter-face" aria-hidden="true"><BotMascot {avatar} size={64} track {workspaceId} /></span>{/if}
          <p>{m['chat.starters_title']({ name: title })}</p>
          <div class="starter-list">{#each starters as starter (starter)}<button type="button" onclick={() => useStarter(starter)}>{starter}</button>{/each}</div>
          <small>{m['chat.starters_hint']()}</small>
        </div>
      {:else}
        <p class="empty">{m['chat.empty_direct_hint']()}</p>
      {/if}
    {/each}
  </div>
  {#if repairFailed}<p class="error" role="alert">{m['bots.repair_files_failed']()}</p>{/if}
  {#if failed || staged.error}<p class="error" role="alert">{staged.error || m['composer.failed']({ name: title })}</p>{/if}
  {#if staged.items.length}<div class="staged"><AttachmentList {workspaceId} attachments={staged.items} compact onRemove={staged.sending ? undefined : staged.remove} /></div>{/if}
  <form class="composer" class:dropping={staged.dragging} aria-label={m['composer.drop_files']()} onsubmit={(event) => { event.preventDefault(); void send(); }} ondragover={staged.dragover} ondragleave={staged.dragleave} ondrop={staged.drop}>
    {#if listening}
      <ComposerVoice onTranscript={onVoice} onClose={() => (listening = false)} onSetupNeeded={onVoiceSetup} />
    {:else}
      <input bind:this={field} bind:value={draft} placeholder={m['chat.placeholder_direct']({ name: title })} aria-label={m['chat.placeholder_direct']({ name: title })} onpaste={staged.paste} />
      <ComposerAttachButton attachments={staged} class="attach" />
      {#if voice}
        <button type="button" class="mic" disabled={sending} onclick={() => (listening = true)} aria-label={m['composer.voice_label']()} title={m['composer.voice_label']()}><Mic size={14} /></button>
      {/if}
      <button type="submit" disabled={(!draft.trim() && !staged.items.length) || sending || staged.busy} aria-label={m['composer.send']()}>
        {#if sending}<LoaderCircle size={14} class="animate-spin" />{:else}<ArrowUp size={14} />{/if}
      </button>
    {/if}
  </form>
</div>

<style>
  .face {
    height: 100%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--app-surface);
  }

  .list {
    min-height: 0;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    overflow-y: auto;
  }

  .list > :global(*) {
    flex-shrink: 0;
  }

  .group {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
  }

  .group.mine {
    align-items: flex-end;
  }

  .group small {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--app-text-muted);
    font-size: 11px;
  }

  .bubble {
    max-width: 92%;
    padding: 7px 11px;
    border-radius: 12px;
    background: var(--app-surface-raised);
    color: var(--app-text);
    font-size: 13px;
    line-height: 1.5;
  }

  .mine .bubble {
    background: var(--app-accent-soft);
  }
  .takeover-tag { display: inline-block; margin-bottom: 4px; padding: 1px 7px; border-radius: 999px; background: var(--app-accent-soft); color: var(--app-text); font-size: 11px; font-weight: 500; }
  .bubble.history-actions { position: relative; padding-right: 42px; min-height: 40px; }

  .starter-face { justify-self: center; margin-bottom: 4px; animation: starter-face-in 420ms cubic-bezier(.2, .9, .3, 1.3) both; }
  @keyframes starter-face-in { from { transform: translateY(8px) scale(.85); opacity: 0; } to { transform: none; opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .starter-face { animation: none; } }
  .starters { display: grid; gap: 10px; margin: auto; width: min(100%, 460px); text-align: center; }
  .starters p { margin: 0; font-size: 13px; font-weight: 500; color: var(--app-text); }
  .starters small { font-size: 11.5px; color: var(--app-text-muted); }
  .starter-list { display: grid; gap: 6px; }
  .starter-list button { padding: 9px 12px; border: 1px solid var(--app-border); border-radius: 10px; background: var(--app-surface); color: var(--app-text-soft); font-size: 12.5px; line-height: 1.4; text-align: left; cursor: pointer; transition: border-color 120ms ease, color 120ms ease, background-color 120ms ease; }
  .starter-list button:hover { border-color: var(--app-text-muted); color: var(--app-text); background: var(--app-hover); }
  .starter-list button:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 2px; }
  .empty {
    margin: auto;
    max-width: 280px;
    color: var(--app-text-muted);
    font-size: 12.5px;
    text-align: center;
  }

  .error {
    margin: 0 12px 4px;
    color: var(--app-danger);
    font-size: 12px;
  }

  .composer {
    display: flex;
    gap: 6px;
    padding: 8px;
    border-top: 1px solid var(--app-border);
  }

  .composer input {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: var(--app-surface-raised);
    color: var(--app-text);
    font: inherit;
    font-size: 13px;
    outline: none;
  }

  .composer input:focus-visible {
    box-shadow: inset 0 0 0 1px var(--app-accent);
  }

  .composer button {
    width: 32px;
    height: 32px;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 8px;
    background: var(--app-accent);
    color: var(--app-accent-contrast);
    cursor: pointer;
  }

  .composer button:disabled,
  .composer :global(.attach:disabled) {
    opacity: 0.45;
    cursor: default;
  }

  .composer :global(.attach) {
    width: 32px;
    height: 32px;
    flex: none;
    display: grid;
    place-items: center;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--app-text-muted);
    cursor: pointer;
  }

  .composer :global(.attach:hover:not(:disabled)) {
    background: var(--app-hover);
    color: var(--app-text);
  }

  .composer :global(.attach:focus-visible) {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
    border-radius: 8px;
  }

  .composer.dropping {
    box-shadow: inset 0 0 0 1px var(--app-accent);
  }

  .staged {
    padding: 6px 8px 0;
    border-top: 1px solid var(--app-border);
  }

  .staged + .composer {
    border-top: 0;
  }
  form button.mic { background: transparent; color: var(--app-text-muted); }
  form button.mic:hover:not(:disabled) { background: var(--app-hover); color: var(--app-text); }
</style>
