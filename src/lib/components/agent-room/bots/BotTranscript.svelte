<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import MarkdownView from '../MarkdownView.svelte';
  import { botMessageContent } from './bot-message-content.js';
  import type { ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';

  /**
   * One external conversation as a chat: customers, the bot and the owner.
   * `mine` is the side the person using Orkestrai speaks from: the customer
   * in the test chat, the owner in a taken-over conversation.
   */
  let { workspaceId, messages, botTitle, ownerLabel, empty, mine, details, label }: {
    workspaceId: string; messages: ChannelMessage[]; botTitle: string; ownerLabel: string; empty: string;
    mine: 'external' | 'owner'; details?: Snippet<[ChannelMessage]>; label: string;
  } = $props();
  let scroller = $state<HTMLDivElement | null>(null);

  function author(message: ChannelMessage): string {
    if (message.authorKind === 'owner') return ownerLabel;
    if (message.authorKind === 'external') return String(message.meta.sender ?? '').slice(0, 120);
    return botTitle;
  }
  $effect(() => {
    void messages.length;
    void tick().then(() => { if (scroller) scroller.scrollTop = scroller.scrollHeight; });
  });
</script>

<div class="transcript" bind:this={scroller} role="log" aria-label={label} aria-live="polite">
  {#each messages as message (message.id)}
    <div class="row" class:mine={message.authorKind === mine}>
      <small>{author(message)}</small>
      <div class="bubble"><MarkdownView content={botMessageContent(message.body, message.meta, workspaceId)} compact {workspaceId} /></div>
      {@render details?.(message)}
    </div>
  {:else}
    <p class="empty">{empty}</p>
  {/each}
</div>

<style>
  .transcript { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 12px; padding: 16px; overflow-y: auto; }
  .transcript > :global(*) { flex-shrink: 0; }
  .row { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; gap: 4px; }
  .row.mine { align-items: flex-end; }
  .row small { max-width: 92%; overflow: hidden; font-size: 11px; color: var(--app-text-muted); text-overflow: ellipsis; white-space: nowrap; }
  .bubble { max-width: 92%; min-width: 0; padding: 8px 12px; border-radius: 12px; background: var(--app-surface-raised); color: var(--app-text); font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
  .mine .bubble { background: var(--app-accent-soft); }
  .empty { margin: auto; max-width: 300px; font-size: 13px; line-height: 1.55; color: var(--app-text-muted); text-align: center; text-wrap: pretty; }
</style>
