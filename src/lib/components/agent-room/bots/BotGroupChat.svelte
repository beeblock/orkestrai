<script lang="ts">
  import { untrack, tick } from 'svelte';
  import { Send, Mic, LoaderCircle } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Textarea } from '$lib/components/ui/textarea';
  import MarkdownView from '../MarkdownView.svelte';
  import ComposerVoice from '../canvas/ComposerVoice.svelte';
  import ComposerAttachButton from '../ComposerAttachButton.svelte';
  import AttachmentList from '../AttachmentList.svelte';
  import MessageAttachments, { messageAttachments } from '../MessageAttachments.svelte';
  import { ComposerAttachments } from '../composer-attachments.svelte.js';
  import { botApi } from './bot-api.js';
  import { botMessageContent } from './bot-message-content.js';
  import type { PersonalBotGroup, PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';
  import * as m from '$lib/paraglide/messages.js';
  import BotHistoryAction from './BotHistoryAction.svelte';
  import BotMascot from '../BotMascot.svelte';
  let { workspaceId, group, bots }: { workspaceId: string; group: PersonalBotGroup; bots: PersonalBotSummary[] } = $props();
  let messages = $state<ChannelMessage[]>([]), draft = $state(''), sending = $state(false), failed = $state(false), listening = $state(false);
  let scroller = $state<HTMLDivElement | null>(null);
  const staged = new ComposerAttachments(() => workspaceId);
  const conversationIdentity = $derived(`${workspaceId}:${group.id}`);
  let generation = 0;
  async function load() {
    const workspace = workspaceId, id = group.id, ticket = ++generation;
    try {
      const result = await botApi<ChannelMessage[]>(`/api/agent-room/workspaces/${workspace}/bots?groupId=${id}`);
      if (workspace !== workspaceId || id !== group.id || ticket !== generation) return;
      const nearEnd = !scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 120;
      messages = result.slice().reverse();
      if (nearEnd) { await tick(); if (scroller) scroller.scrollTop = scroller.scrollHeight; }
    } catch { if (workspace === workspaceId && id === group.id) failed = true; }
  }
  $effect(() => { void conversationIdentity; return untrack(() => {
    draft = ''; messages = []; void load();
    const update = (event: Event) => { const frame = (event as CustomEvent).detail; if (frame?.workspaceId === workspaceId && frame?.message?.channel === `botgroup:${group.id}`) void load(); };
    const reconnect = () => void load();
    const history = (event: Event) => { const frame = (event as CustomEvent).detail; if (frame?.workspaceId === workspaceId && frame?.channel === `botgroup:${group.id}`) void load(); };
    window.addEventListener('orkestrai:channel-message', update); window.addEventListener('orkestrai:bots-changed', reconnect);
    window.addEventListener('orkestrai:channel-history', history);
    return () => { generation++; staged.reset(); window.removeEventListener('orkestrai:channel-message', update); window.removeEventListener('orkestrai:bots-changed', reconnect); window.removeEventListener('orkestrai:channel-history', history); };
  }); });
  async function send() {
    if ((!draft.trim() && !staged.items.length) || staged.busy || sending) return;
    const text = draft.trim(), workspace = workspaceId, id = group.id, files = staged.reserve();
    sending = true; failed = false;
    try {
      await botApi(`/api/agent-room/workspaces/${workspace}/bots`, { command: 'group_send', groupId: id, body: text || files.attachments.map(item => item.name).join(', '), attachments: files.attachments });
      files.commit();
      if (workspace === workspaceId && id === group.id) { if (draft.trim() === text) draft = ''; await load(); }
    } catch { files.release(); if (workspace === workspaceId && id === group.id) failed = true; }
    finally { sending = false; }
  }
  const members = $derived(group.memberIds.map(id => bots.find(bot => bot.id === id)).filter((bot): bot is PersonalBotSummary => Boolean(bot)));
  const everyoneMention = $derived(m['bots.group_everyone_mention']());
  /** Addresses the message: a chip only inserts the @mention at the start of the draft. */
  function address(mention: string) {
    if (draft.toLocaleLowerCase().split(/\s+/).includes(mention.toLocaleLowerCase())) return;
    draft = `${mention} ${draft.trimStart()}`;
  }
  function dictated(text: string) { draft = [draft.trim(), text.trim()].filter(Boolean).join(' '); listening = false; }
</script>
<div class="flex min-h-0 flex-1 flex-col" data-testid="bot-group-chat">
  <div class="flex justify-end px-4"><BotHistoryAction {workspaceId} channel={`botgroup:${group.id}`} throughMessageId={messages.at(-1)?.id ?? null} onChanged={load} /></div>
  <div class="min-h-0 flex-1 overflow-y-auto p-6" bind:this={scroller} aria-live="polite">
    {#if !messages.length}
      <section class="group-intro" aria-labelledby="group-intro-heading" data-testid="bot-group-intro">
        <div class="crew" aria-hidden="true">{#each members.slice(0, 6) as member, index (member.id)}<span style:--i={index}><BotMascot avatar={member.avatar} size={44} {workspaceId} /></span>{/each}</div>
        <h3 id="group-intro-heading">{m['bots.group_intro_title']()}</h3>
        <ol>
          <li>{m['bots.group_intro_coordinator']({ name: members.find(member => member.id === group.coordinatorId)?.title ?? members[0]?.title ?? '' })}</li>
          <li>{m['bots.group_intro_mentions']({ everyone: everyoneMention })}</li>
          <li>{m['bots.group_intro_uses']()}</li>
        </ol>
      </section>
    {/if}
    {#each messages as message (message.id)}{@const author = message.authorKind === 'owner' ? null : bots.find(bot => bot.id === message.authorNodeId)}<article class={`mx-auto mb-6 max-w-3xl rounded-xl ${message.authorKind === 'owner' ? 'bg-[var(--app-accent-soft)] p-4' : ''}`}><div class="flex items-center justify-between"><small class="author mb-2 text-xs text-[var(--app-text-muted)]">{#if author}<BotMascot avatar={author.avatar} size={20} {workspaceId} />{/if}{message.authorKind === 'owner' ? m['chat.you']() : author?.title ?? m['bots.title']()}</small>{#if message.kind !== 'question' || message.answeredAt}<BotHistoryAction {workspaceId} channel={`botgroup:${group.id}`} messageId={message.id} onChanged={load} />{/if}</div><MarkdownView {workspaceId} content={botMessageContent(message.body, message.meta, workspaceId)} /><MessageAttachments {workspaceId} attachments={messageAttachments(message.meta)} /></article>{/each}
  </div>
  <div class="group-to px-4" role="group" aria-label={m['bots.group_to']()}>
    <span class="to-label">{m['bots.group_to']()}</span>
    <button type="button" class="to-chip" onclick={() => address(everyoneMention)}>{everyoneMention}</button>
    {#each members as member (member.id)}<button type="button" class="to-chip" onclick={() => address(`@${member.title}`)}>@{member.title}{#if member.id === group.coordinatorId}<span class="coord">{m['bots.group_coordinator_tag']()}</span>{/if}</button>{/each}
  </div>
  {#if failed || staged.error}<p class="px-6 text-sm text-[var(--app-danger)]" role="alert">{staged.error || m['bots.error']()}</p>{/if}
  <div class="px-6">{#if staged.items.length}<AttachmentList {workspaceId} attachments={staged.items} compact onRemove={staged.sending ? undefined : staged.remove} />{/if}</div>
  <form class="m-4 flex items-end gap-2 rounded-xl border border-[var(--app-border)] bg-[var(--app-surface)] p-2" aria-label={m['composer.drop_files']()} ondragover={staged.dragover} ondragleave={staged.dragleave} ondrop={staged.drop} onsubmit={(event: SubmitEvent) => { event.preventDefault(); void send(); }}>
    {#if listening}<ComposerVoice onTranscript={text => dictated(text)} onClose={() => (listening = false)} onSetupNeeded={() => { listening = false; failed = true; }} />
    {:else}<Textarea bind:value={draft} rows={2} class="min-h-14 flex-1 resize-none border-0 bg-transparent shadow-none" placeholder={m['bots.message']()} aria-label={m['bots.message']()} onpaste={staged.paste} onkeydown={(event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } }} /><ComposerAttachButton attachments={staged} /><Button type="button" variant="ghost" size="icon-sm" aria-label={m['composer.voice_label']()} onclick={() => (listening = true)}><Mic size={16} /></Button><Button type="submit" size="icon-sm" disabled={sending || staged.busy || (!draft.trim() && !staged.items.length)} aria-label={m['bots.send']()}>{#if sending}<LoaderCircle class="animate-spin" size={17} />{:else}<Send size={17} />{/if}</Button>{/if}
  </form>
</div>

<style>
  .author { display: flex; align-items: center; gap: 8px; }
  .group-intro { display: grid; justify-items: center; gap: 14px; max-width: 560px; margin: 24px auto; padding: 24px; border: 1px solid var(--app-border); border-radius: 16px; background: var(--app-surface); text-align: center; }
  .group-intro h3 { margin: 0; font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
  .group-intro ol { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; counter-reset: step; text-align: left; }
  .group-intro li { position: relative; padding-left: 32px; font-size: 13px; line-height: 1.5; color: var(--app-text-soft); text-wrap: pretty; counter-increment: step; }
  .group-intro li::before { content: counter(step); position: absolute; left: 0; top: 0; display: grid; place-items: center; width: 22px; height: 22px; border-radius: 999px; background: var(--app-accent-soft); color: var(--app-text); font-size: 12px; font-weight: 600; }
  .crew { display: flex; }
  .crew span { margin-left: -8px; animation: crew-in 420ms cubic-bezier(.2, .9, .3, 1.25) both; animation-delay: calc(var(--i) * 70ms); }
  .crew span:first-child { margin-left: 0; }
  @keyframes crew-in { from { transform: translateY(10px) scale(.8); opacity: 0; } to { transform: none; opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .crew span { animation: none; } }
  .group-to { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding-top: 6px; }
  .to-label { font-size: 12px; color: var(--app-text-muted); }
  .to-chip { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border: 1px solid var(--app-border); border-radius: 999px; background: var(--app-surface); color: var(--app-text-soft); font-size: 12px; cursor: pointer; }
  .to-chip:hover { color: var(--app-text); background: var(--app-hover); }
  .to-chip:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 2px; }
  .coord { padding: 0 6px; border-radius: 999px; background: var(--app-accent-soft); color: var(--app-text); font-size: 10.5px; }
</style>
