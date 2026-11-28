<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { ArrowUp, Headset, LoaderCircle, MessagesSquare, Undo2 } from '@lucide/svelte';
  import * as Sheet from '$lib/components/ui/sheet';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Textarea } from '$lib/components/ui/textarea';
  import BotTranscript from './BotTranscript.svelte';
  import { botApi } from './bot-api.js';
  import type { ChannelBinding, ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';
  import * as m from '$lib/paraglide/messages.js';

  /**
   * "Assumir esta conversa" for one connected chat: the bot goes silent there,
   * new messages keep arriving, and the owner answers personally from here.
   */
  let { workspaceId, binding, name, botTitle }: { workspaceId: string; binding: ChannelBinding; name: string; botTitle: string } = $props();
  let busy = $state(false), sending = $state(false), open = $state(false), error = $state(''), draft = $state('');
  let override = $state<{ bindingId: string; at: string | null } | null>(null);
  let messages = $state<ChannelMessage[]>([]), deliveries = $state<Record<string, string>>({}), loaded = $state(false);
  let generation = 0, reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const url = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`);
  const active = $derived(override?.bindingId === binding.id ? Boolean(override.at) : Boolean(binding.humanTakeoverAt));

  // The live binding list is authoritative once it refreshes.
  $effect(() => { void binding.id; void binding.humanTakeoverAt; untrack(() => { override = null; }); });

  async function load() {
    const ticket = ++generation, id = binding.id;
    try {
      const result = await botApi<{ messages: ChannelMessage[]; deliveries: Record<string, string> }>(url, { command: 'conversation_messages', bindingId: id, limit: 80 });
      if (ticket !== generation || id !== binding.id) return;
      messages = result.messages; deliveries = result.deliveries; loaded = true;
    } catch { if (ticket === generation) error = m['bots.takeover_error'](); }
  }
  function schedule() { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { if (open) void load(); }, 200); }

  onMount(() => {
    const onMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId?: string; channel?: string; message?: ChannelMessage }>).detail;
      if (open && detail?.workspaceId === workspaceId && detail.channel === `dm:${binding.nodeId}` && detail.message?.meta?.bindingId === binding.id) schedule();
    };
    // Outbox progress (sent / not sent) arrives as a workspace change.
    const onChanged = () => { if (open) schedule(); };
    window.addEventListener('orkestrai:channel-message', onMessage);
    window.addEventListener('orkestrai:bots-changed', onChanged);
    return () => { clearTimeout(reloadTimer); window.removeEventListener('orkestrai:channel-message', onMessage); window.removeEventListener('orkestrai:bots-changed', onChanged); };
  });

  function openChanged(value: boolean) { open = value; if (value) { error = ''; void load(); } }

  async function toggle(enabled: boolean) {
    if (busy) return;
    busy = true; error = '';
    try {
      const updated = await botApi<ChannelBinding>(url, { command: 'conversation_takeover', bindingId: binding.id, enabled });
      override = { bindingId: binding.id, at: updated.humanTakeoverAt ?? null };
      if (enabled) openChanged(true);
    } catch { error = m['bots.takeover_error'](); }
    finally { busy = false; }
  }

  async function reply() {
    const body = draft.trim();
    if (!body || sending || !active) return;
    sending = true; error = '';
    try {
      await botApi(url, { command: 'conversation_reply', bindingId: binding.id, body });
      draft = '';
      await load();
    } catch { error = m['bots.takeover_error'](); }
    finally { sending = false; }
  }

  function deliveryLabel(state: string | undefined): string {
    return state === 'accepted' ? m['bots.takeover_sent']() : state === 'cancelled' ? m['bots.takeover_not_sent']()
      : state === 'uncertain' ? m['bots.takeover_uncertain']() : m['bots.takeover_sending']();
  }
</script>

{#snippet details(message: ChannelMessage)}
  {#if message.authorKind !== 'external' && deliveries[message.id]}
    <span class="delivery" class:danger={deliveries[message.id] === 'cancelled' || deliveries[message.id] === 'uncertain'}>{deliveryLabel(deliveries[message.id])}</span>
  {/if}
{/snippet}

<div class="takeover" data-active={active || undefined} data-testid="bot-route-takeover">
  <div class="min-w-0">
    {#if active}
      <p class="state"><span class="dot" aria-hidden="true"></span>{m['bots.takeover_active']()}</p>
      <p class="hint">{m['bots.takeover_active_hint']()}</p>
    {:else}
      <p class="label">{m['bots.takeover_title']()}</p>
      <p class="hint">{m['bots.takeover_hint']()}</p>
    {/if}
    {#if error && !open}<p class="hint danger" role="alert">{error}</p>{/if}
  </div>
  <div class="actions">
    {#if active}
      <Button size="sm" variant="outline" class="gap-1.5" onclick={() => openChanged(true)}><MessagesSquare size={14} aria-hidden="true" />{m['bots.takeover_open']()}</Button>
      <Button size="sm" variant="ghost" class="gap-1.5" disabled={busy} onclick={() => void toggle(false)}><Undo2 size={14} aria-hidden="true" />{m['bots.takeover_release']()}</Button>
    {:else}
      <Button size="sm" variant="outline" class="gap-1.5" disabled={busy || !binding.enabled} onclick={() => void toggle(true)}>{#if busy}<LoaderCircle class="animate-spin" size={14} />{:else}<Headset size={14} aria-hidden="true" />{/if}{m['bots.takeover_start']()}</Button>
    {/if}
  </div>
</div>

<Sheet.Root {open} onOpenChange={openChanged}>
  <Sheet.Content side="right" class="flex w-full max-w-[520px] flex-col gap-0 border-[var(--app-border)] bg-[var(--app-surface)] p-0 text-[var(--app-text)] sm:max-w-[520px]" data-testid="bot-takeover-view">
    <Sheet.Header class="shrink-0 gap-1 border-b border-[var(--app-border)] pb-3 pl-5 pr-12 pt-4 text-left">
      <div class="flex min-w-0 flex-wrap items-center gap-2">
        <Sheet.Title class="min-w-0 truncate text-[14px] font-semibold text-[var(--app-text)]">{name}</Sheet.Title>
        {#if active}<Badge>{m['bots.takeover_active']()}</Badge>{/if}
      </div>
      <Sheet.Description class="text-pretty text-[12px] leading-[1.5] text-[var(--app-text-muted)]">{active ? m['bots.takeover_view_hint']() : m['bots.takeover_released_hint']()}</Sheet.Description>
    </Sheet.Header>
    {#if !loaded}
      <div class="loading"><LoaderCircle class="animate-spin" size={18} /></div>
    {:else}
      <BotTranscript {workspaceId} {messages} {botTitle} ownerLabel={m['bots.takeover_you']()} empty={m['bots.takeover_empty']()} mine="owner" label={name} {details} />
    {/if}
    <div class="composer-area">
      {#if error}<p class="hint danger" role="alert">{error}</p>{/if}
      {#if active}
        <form class="composer" onsubmit={event => { event.preventDefault(); void reply(); }}>
          <Textarea bind:value={draft} rows={2} maxlength={8000} placeholder={m['bots.takeover_placeholder']()} aria-label={m['bots.takeover_placeholder']()} disabled={sending}
            onkeydown={(event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void reply(); } }} />
          <Button type="submit" size="icon" disabled={sending || !draft.trim()} aria-label={m['bots.takeover_send']()} title={m['bots.takeover_send']()}>
            {#if sending}<LoaderCircle class="animate-spin" size={15} />{:else}<ArrowUp size={15} />{/if}
          </Button>
        </form>
        <div class="footer"><Button size="sm" variant="ghost" class="gap-1.5" disabled={busy} onclick={() => void toggle(false)}><Undo2 size={13} aria-hidden="true" />{m['bots.takeover_release']()}</Button></div>
      {:else}
        <div class="footer"><Button size="sm" class="gap-1.5" disabled={busy || !binding.enabled} onclick={() => void toggle(true)}><Headset size={13} aria-hidden="true" />{m['bots.takeover_start']()}</Button></div>
      {/if}
    </div>
  </Sheet.Content>
</Sheet.Root>

<style>
  .takeover { display: flex; flex-wrap: wrap; min-width: 0; align-items: flex-start; justify-content: space-between; gap: 12px 16px; padding: 12px 14px; border-top: 1px solid var(--app-border); }
  .takeover[data-active] { background: var(--app-accent-soft); }
  .label { margin: 0; font-size: 12px; font-weight: 600; }
  .state { display: flex; align-items: center; gap: 7px; margin: 0; font-size: 12px; font-weight: 600; color: var(--app-accent); }
  .dot { width: 7px; height: 7px; border-radius: 999px; background: var(--app-accent); }
  .hint { margin: 2px 0 0; font-size: 12px; line-height: 1.45; color: var(--app-text-muted); text-wrap: pretty; }
  .hint.danger, .delivery.danger { color: var(--app-danger); }
  .actions { display: flex; flex: none; flex-wrap: wrap; gap: 6px; }
  .loading { display: grid; flex: 1; place-items: center; color: var(--app-text-muted); }
  .delivery { font-size: 11px; color: var(--app-text-muted); }
  .composer-area { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 12px 16px; border-top: 1px solid var(--app-border); }
  .composer { display: flex; align-items: flex-end; gap: 8px; }
  .composer :global(textarea) { min-height: 44px; max-height: 160px; resize: vertical; font-size: 13px; }
  .footer { display: flex; justify-content: flex-start; }
</style>
