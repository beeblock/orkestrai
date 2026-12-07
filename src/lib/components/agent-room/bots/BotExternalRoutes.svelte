<script lang="ts">
  import { onMount } from 'svelte';
  import { RefreshCw, Plus, Trash2, Pencil, TriangleAlert } from '@lucide/svelte';
  import * as Select from '$lib/components/ui/select';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { botExternalRouteSchema, type BotExternalRoute } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
  import { BOT_EXTERNAL } from '$lib/modules/agent-room/domain/bot-external.js';
  import { botApi } from './bot-api.js';
  import * as m from '$lib/paraglide/messages.js';

  /**
   * Owner-fixed routes to bots someone else runs. The customer never picks a destination:
   * each route names one linked WhatsApp account, one chat and which participant is the bot.
   */
  let { workspaceId, botId, routes = $bindable() }: { workspaceId: string; botId: string; routes: BotExternalRoute[] } = $props();
  type Connection = { id: string; name: string; state: string; account: string | null; shared: boolean; ownerWorkspaceName: string; chats: Array<{ id: string; name: string }> };
  type Sender = { id: string; name: string; lastSeenAt: string };
  let connections = $state<Connection[]>([]);
  let draft = $state<BotExternalRoute | null>(null), editingId = $state<string | null>(null);
  let senders = $state<Sender[]>([]), manualSender = $state(''), manualChat = $state(''), loadingSenders = $state(false), invalid = $state(false);
  const isGroup = (jid: string) => jid.endsWith('@g.us');
  const controller = new AbortController();
  const timeouts = [30, 60, 90, 120, 150];
  const base = $derived(`/api/agent-room/workspaces/${workspaceId}/bots`);
  const connection = $derived(connections.find(item => item.id === draft?.connectionId));
  const chats = $derived([...(connection?.chats ?? [])].sort((a, b) => Number(b.id.endsWith('@g.us')) - Number(a.id.endsWith('@g.us')) || a.name.localeCompare(b.name)));
  const chatName = (route: BotExternalRoute) => connections.find(item => item.id === route.connectionId)?.chats.find(chat => chat.id === route.chatId)?.name ?? route.chatId;

  onMount(() => {
    void botApi<Connection[]>(`${base}?connections=1`, undefined, controller.signal).then(list => { if (!controller.signal.aborted) connections = list; }).catch(() => {});
    return () => controller.abort();
  });

  function start(route?: BotExternalRoute) {
    invalid = false; manualSender = ''; senders = [];
    editingId = route?.id ?? null;
    draft = route ? structuredClone($state.snapshot(route)) as BotExternalRoute : { id: crypto.randomUUID(), name: '', covers: '', connectionId: connections[0]?.id ?? '', chatId: '',
      botSenders: [], mention: true, prefix: '', timeoutSeconds: BOT_EXTERNAL.defaultTimeoutSeconds, maxPerHour: BOT_EXTERNAL.defaultPerHour };
    if (route) void loadSenders();
  }
  async function loadSenders() {
    if (!draft?.connectionId || !draft.chatId) { senders = []; return; }
    loadingSenders = true;
    try {
      const result = await botApi<{ senders: Sender[] }>(base, { command: 'external_targets', nodeId: botId, integrationId: draft.connectionId, chatId: draft.chatId }, controller.signal);
      senders = result.senders;
    } catch { senders = []; } finally { loadingSenders = false; }
  }
  /** In a private chat the contact itself is the bot. */
  function chooseChat(value: string) {
    if (!draft || !value) return;
    draft.chatId = value;
    draft.botSenders = isGroup(value) ? [] : [value];
    senders = [];
    if (isGroup(value)) void loadSenders();
  }
  function usePrivateNumber() {
    const raw = manualChat.trim().replace(/^\+/, '').replace(/[\s().-]/g, '');
    if (!/^\d{8,15}$/.test(raw)) return;
    chooseChat(`${raw}@s.whatsapp.net`);
    manualChat = '';
  }
  function toggleSender(id: string, on: boolean) {
    if (!draft) return;
    draft.botSenders = on ? [...draft.botSenders.filter(item => item !== id), id].slice(0, BOT_EXTERNAL.maxSenders) : draft.botSenders.filter(item => item !== id);
  }
  function addManual() {
    const raw = manualSender.trim().replace(/^\+/, '').replace(/[\s().-]/g, '');
    if (!raw) return;
    toggleSender(/^\d+$/.test(raw) ? `${raw}@s.whatsapp.net` : raw, true);
    manualSender = '';
  }
  function confirm() {
    const parsed = botExternalRouteSchema.safeParse($state.snapshot(draft));
    if (!parsed.success) { invalid = true; return; }
    routes = editingId ? routes.map(route => route.id === editingId ? parsed.data : route) : [...routes, parsed.data];
    draft = null; editingId = null;
  }
  function remove(id: string) { routes = routes.filter(route => route.id !== id); }
</script>

<div class="grid gap-3" data-testid="bot-external-routes">
  <p class="flex gap-2 rounded-lg bg-[var(--app-warning-soft)] px-3 py-2 text-xs leading-relaxed text-[var(--app-warning)]"><TriangleAlert size={14} class="mt-0.5 shrink-0" />{m['bots.external_warning']()}</p>
  {#each routes as route (route.id)}
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--app-border)] px-3 py-2 text-sm">
      <span class="min-w-0"><span class="block font-medium break-words">{route.name}</span><span class="block truncate text-xs text-[var(--app-text-muted)]">{chatName(route)} · {m['bots.external_wait']({ seconds: String(route.timeoutSeconds) })}</span></span>
      <span class="flex gap-1">
        <Button type="button" variant="ghost" size="icon-sm" aria-label={m['bots.external_edit']({ name: route.name })} onclick={() => start(route)}><Pencil size={14} /></Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={m['bots.external_remove']({ name: route.name })} onclick={() => remove(route.id)}><Trash2 size={14} /></Button>
      </span>
    </div>
  {/each}
  {#if draft}
    <div class="grid gap-3 rounded-lg border border-[var(--app-border)] p-3">
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.external_name']()}<Input bind:value={draft.name} maxlength={60} placeholder={m['bots.external_name_example']()} /></label>
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.external_covers']()}<Textarea bind:value={draft.covers} maxlength={400} rows={2} placeholder={m['bots.external_covers_example']()} /></label>
      <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.whatsapp_account']()}</span>
        <Select.Root type="single" value={draft.connectionId} onValueChange={value => { if (draft && value) { draft.connectionId = value; draft.chatId = ''; draft.botSenders = []; senders = []; } }}>
          <Select.Trigger class="w-full min-w-0" aria-label={m['bots.whatsapp_account']()}><span class="min-w-0 truncate">{connection ? `${connection.account ?? connection.name}${connection.shared ? ` · ${connection.ownerWorkspaceName}` : ''}` : m['bots.external_choose']()}</span></Select.Trigger>
          <Select.Content>{#each connections as item (item.id)}<Select.Item value={item.id} label={item.account ?? item.name}>{item.account ?? item.name}{#if item.shared} · {item.ownerWorkspaceName}{/if}</Select.Item>{/each}</Select.Content>
        </Select.Root>
      </div>
      <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.external_chat']()}</span>
        <Select.Root type="single" value={draft.chatId} onValueChange={value => chooseChat(value)}>
          <Select.Trigger class="w-full min-w-0" aria-label={m['bots.external_chat']()}><span class="min-w-0 truncate">{chats.find(chat => chat.id === draft?.chatId)?.name ?? (draft.chatId || m['bots.external_choose']())}</span></Select.Trigger>
          <Select.Content>{#each chats as chat (chat.id)}<Select.Item value={chat.id} label={chat.name}>{chat.name}</Select.Item>{/each}</Select.Content>
        </Select.Root>
        <div class="flex gap-2"><Input bind:value={manualChat} placeholder={m['bots.external_chat_number']()} aria-label={m['bots.external_chat_number']()} onkeydown={(event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); usePrivateNumber(); } }} /><Button type="button" variant="outline" size="sm" onclick={usePrivateNumber}>{m['bots.external_use_chat_number']()}</Button></div>
      </div>
      {#if draft.chatId && !isGroup(draft.chatId)}
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.external_private_chat']()}</p>
      {:else if draft.chatId}
        <div class="grid gap-2">
          <div class="flex items-center justify-between gap-2"><span class="text-sm font-medium">{m['bots.external_who']()}</span>
            <Button type="button" variant="ghost" size="sm" disabled={loadingSenders} onclick={() => void loadSenders()}><RefreshCw size={14} class={loadingSenders ? 'animate-spin' : ''} />{m['bots.external_refresh']()}</Button></div>
          <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.external_who_hint']()}</p>
          {#each senders as sender (sender.id)}
            <label class="flex items-center gap-3 text-sm"><Checkbox checked={draft.botSenders.includes(sender.id)} onCheckedChange={(value: unknown) => toggleSender(sender.id, value === true)} /><span class="min-w-0"><span class="block break-words">{sender.name || sender.id}</span><span class="block break-all text-xs text-[var(--app-text-muted)]">{sender.id}</span></span></label>
          {/each}
          {#each draft.botSenders.filter(id => !senders.some(sender => sender.id === id)) as id (id)}
            <label class="flex items-center gap-3 text-sm"><Checkbox checked onCheckedChange={(value: unknown) => toggleSender(id, value === true)} /><span class="break-all">{id}</span></label>
          {/each}
          <div class="flex gap-2"><Input bind:value={manualSender} placeholder={m['bots.external_number']()} aria-label={m['bots.external_number']()} onkeydown={(event: KeyboardEvent) => { if (event.key === 'Enter') { event.preventDefault(); addManual(); } }} /><Button type="button" variant="outline" size="sm" onclick={addManual}>{m['bots.external_add_number']()}</Button></div>
        </div>
      {/if}
      {#if !draft.chatId || isGroup(draft.chatId)}<label class="flex items-start gap-3 text-sm"><Checkbox checked={draft.mention} onCheckedChange={(value: unknown) => { if (draft) draft.mention = value === true; }} /><span>{m['bots.external_mention']()}</span></label>{/if}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.external_prefix']()}<Input bind:value={draft.prefix} maxlength={40} placeholder="/pergunta" /></label>
      <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.external_timeout']()}</span>
        <Select.Root type="single" value={String(draft.timeoutSeconds)} onValueChange={value => { if (draft && value) draft.timeoutSeconds = Number(value); }}>
          <Select.Trigger class="w-full" aria-label={m['bots.external_timeout']()}>{m['bots.external_wait']({ seconds: String(draft.timeoutSeconds) })}</Select.Trigger>
          <Select.Content>{#each timeouts as seconds}<Select.Item value={String(seconds)}>{m['bots.external_wait']({ seconds: String(seconds) })}</Select.Item>{/each}</Select.Content>
        </Select.Root>
      </div>
      {#if invalid}<p role="alert" class="text-xs text-[var(--app-danger)]">{m['bots.external_invalid']()}</p>{/if}
      <div class="flex justify-end gap-2"><Button type="button" variant="ghost" size="sm" onclick={() => { draft = null; editingId = null; }}>{m['bots.cancel']()}</Button><Button type="button" size="sm" onclick={confirm}>{m['bots.external_use']()}</Button></div>
    </div>
  {:else if routes.length < BOT_EXTERNAL.maxRoutes}
    <Button type="button" variant="outline" size="sm" class="justify-self-start" disabled={!connections.length} onclick={() => start()}><Plus size={14} />{m['bots.external_add']()}</Button>
    {#if !connections.length}<p class="text-xs text-[var(--app-text-muted)]">{m['bots.external_no_account']()}</p>{/if}
  {/if}
</div>
