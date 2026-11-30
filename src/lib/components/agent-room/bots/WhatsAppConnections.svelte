<script lang="ts">
  import { untrack } from 'svelte';
  import { MessageCircle, Plus, Link2, RefreshCw, Trash2, LoaderCircle, CircleCheck, ChevronDown } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import * as Select from '$lib/components/ui/select';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import { botApi } from './bot-api.js';
  import ModelCombobox from '../canvas/ModelCombobox.svelte';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import * as m from '$lib/paraglide/messages.js';

  /** Accounts linked here come first; `shared` accounts were linked in another workspace and are reused without a QR code. */
  type Connection = { id: string; name: string; state: string; enabled: boolean; error: string | null; chats: Array<{ id: string; name: string }>;
    shared: boolean; ownerWorkspaceName: string; account: string | null; usedBy: Array<{ workspaceId: string; workspaceName: string }> };
  let { workspaceId, nodeId, title = 'Bot', onChanged, onChats }: {
    workspaceId: string; nodeId: string; title?: string; onChanged: () => void;
    /** Publishes known chat names so connected conversations can show a readable name instead of a raw ID. */
    onChats?: (chats: Array<{ id: string; name: string }>) => void;
  } = $props();
  let connections = $state<Connection[]>([]), selectedId = $state(''), qr = $state<string | null>(null), connectionState = $state('offline');
  let busy = $state(false), failed = $state(false), chatId = $state(''), senders = $state(''), removing = $state(false);
  let replyMode = $state<'all' | 'prefix'>('prefix'), prefixes = $state(''), failureCode = $state('');
  let adding = $state(false), whoMode = $state<'all' | 'some'>('all');
  const prefixRules = $derived(prefixes.split(',').map(value => value.trim()).filter(Boolean));
  const senderRules = $derived(senders.split(',').map(value => value.trim()).filter(Boolean));
  const selected = $derived(connections.find(item => item.id === selectedId));
  const ownConnections = $derived(connections.filter(item => !item.shared));
  const sharedConnections = $derived(connections.filter(item => item.shared));
  const ownerName = $derived(selected?.ownerWorkspaceName ?? '');
  function accountLabel(connection: Connection | undefined) {
    if (!connection) return 'WhatsApp';
    return connection.account ? `${connection.name} · +${connection.account}` : connection.name;
  }
  function stateText(state: string) {
    return state === 'connected' ? m['bots.connected']() : state === 'paused' ? m['bots.whatsapp_paused']() : m['bots.whatsapp_waiting']();
  }
  const base = $derived(`/api/agent-room/workspaces/${workspaceId}/bots`);
  const nodeScope = $derived(`${workspaceId}:${nodeId}`);
  let generation = 0, displayedConnection = '';
  let statusRevision = $state(0);
  async function load() {
    const ticket = ++generation, workspace = workspaceId;
    try {
      const list = await botApi<Connection[]>(`${base}?connections=1`);
      if (ticket !== generation || workspace !== workspaceId) return;
      connections = list;
      if (!list.some(item => item.id === selectedId)) selectedId = list[0]?.id ?? '';
      failed = false; statusRevision++;
      onChats?.(list.flatMap(item => item.chats));
    } catch { if (workspace === workspaceId) failed = true; }
  }
  $effect(() => { void nodeScope; return untrack(() => {
    selectedId = ''; qr = null; chatId = ''; senders = ''; adding = false; whoMode = 'all'; prefixes = `@${title.replace(/\s+/g, '')}`; void load();
    const changed = () => void load();
    window.addEventListener('orkestrai:bots-changed', changed);
    return () => { generation++; window.removeEventListener('orkestrai:bots-changed', changed); };
  }); });
  $effect(() => {
    const workspace = workspaceId, id = selectedId;
    void statusRevision;
    if (displayedConnection !== `${workspace}:${id}`) {
      displayedConnection = `${workspace}:${id}`;
      untrack(() => { qr = null; connectionState = 'connecting'; failureCode = ''; failed = false; });
    }
    if (!id) { qr = null; connectionState = 'offline'; return; }
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const result = await botApi<{ state: string; qr: string | null; error: string | null }>(`/api/agent-room/workspaces/${workspace}/bots?connectionId=${id}`, undefined, controller.signal);
        if (controller.signal.aborted) return;
        qr = result.qr; connectionState = result.state; failed = Boolean(result.error); failureCode = result.error ?? '';
        if (result.state === 'qr' || result.state === 'connecting' || result.state === 'offline') timer = setTimeout(poll, 2500);
      } catch { if (!controller.signal.aborted) { failed = true; qr = null; connectionState = 'error'; } }
    }
    untrack(() => { void poll(); });
    return () => { controller.abort(); clearTimeout(timer); };
  });
  async function start() {
    if (busy) return; busy = true; failed = false;
    try { const result = await botApi<{ id: string }>(base, { command: 'whatsapp_start', name: 'WhatsApp' }, AbortSignal.timeout(130_000)); selectedId = result.id; await load(); }
    catch (error) { failed = true; failureCode = error instanceof Error ? error.message : ''; } finally { busy = false; }
  }
  async function retry() {
    if (busy) return;
    // Another workspace links or relinks a reused account; here only its live state is refreshed.
    if (selected?.shared) { await load(); return; }
    if (!selectedId || connectionState === 'connected') { await load(); return; }
    busy = true; failed = false;
    const workspace = workspaceId, id = selectedId;
    try {
      await botApi(base, { command: 'whatsapp_reconnect', connectionId: id }, AbortSignal.timeout(130_000));
      if (workspace !== workspaceId || id !== selectedId) return;
      qr = null; connectionState = 'connecting'; failureCode = ''; await load();
    } catch (error) { if (workspace === workspaceId) { failed = true; failureCode = error instanceof Error ? error.message : ''; } }
    finally { busy = false; }
  }
  const effectiveSenders = $derived(whoMode === 'some' ? senderRules : []);
  const canBind = $derived(Boolean(selectedId) && Boolean(chatId.trim()) && !busy && !(replyMode === 'prefix' && !prefixRules.length) && !(whoMode === 'some' && !senderRules.length));
  async function bind() {
    if (!canBind) return;
    const raw = chatId.trim().replace(/^\+/, '');
    busy = true; failed = false;
    try {
      await botApi(base, { command: 'connect', binding: { nodeId, integrationId: selectedId, externalChatId: /^\d+$/.test(raw) ? `${raw}@s.whatsapp.net` : raw,
        allowedSenders: effectiveSenders,
        replyPrefixes: replyMode === 'prefix' ? prefixRules : [] } });
      chatId = ''; senders = ''; whoMode = 'all'; adding = false; onChanged();
    } catch (error) { failed = true; failureCode = error instanceof Error ? error.message : ''; } finally { busy = false; }
  }
  async function disconnect() {
    if (!selectedId || busy) return; busy = true;
    try { await botApi(base, { command: 'whatsapp_disconnect', connectionId: selectedId }); selectedId = ''; removing = false; await load(); onChanged(); }
    catch { failed = true; } finally { busy = false; }
  }
  const stateLabel = $derived(connectionState === 'qr' ? m['bots.whatsapp_scan_short']() : stateText(connectionState));
  const failureText = $derived(failureCode === 'WHATSAPP_RELINK_REQUIRED' ? m['bots.whatsapp_relink_required']({ workspace: ownerName }) : failureCode === 'SECURE_STORAGE_UNLOCK_TIMEOUT' || failureCode === 'Secure credential request timed out.' ? m['bots.whatsapp_unlock_timeout']() : failureCode === 'BOT_AUDIO_NOT_READY' ? m['bots.audio_not_ready']() : failureCode.startsWith('BOT_AUDIO_') ? m['bots.audio_unreadable']() : failureCode === 'WHATSAPP_PASSKEY_REQUIRED' ? m['bots.whatsapp_passkey_required']() : failureCode === 'BOT_ROUTE_CONFLICT' ? m['bots.route_conflict']() : failureCode === 'BOT_CHAT_ALREADY_CONNECTED' ? m['bots.route_exists']() : failureCode === 'BOT_SENDER_INVALID' ? m['bots.route_sender_invalid']() : m['bots.whatsapp_error']());
</script>

<section class="wa" aria-labelledby="bot-whatsapp-heading" data-testid="bot-whatsapp">
  <header class="wa-head">
    <span class="wa-mark" aria-hidden="true"><MessageCircle size={16} /></span>
    <div class="wa-title"><h3 id="bot-whatsapp-heading">WhatsApp</h3>
      {#if connections.length}<p class="wa-state" data-state={connectionState} role="status">{#if connectionState === 'connected'}<CircleCheck size={13} />{:else if connectionState === 'connecting'}<LoaderCircle size={13} class="animate-spin" />{/if}{stateLabel}</p>
      {:else}<p class="wa-state">{m['bots.whatsapp_not_linked']()}</p>{/if}
    </div>
    {#if connections.length}<Button size="icon-sm" variant="ghost" aria-label={m['bots.whatsapp_add']()} title={m['bots.whatsapp_add']()} disabled={busy} onclick={() => void start()}>{#if busy}<LoaderCircle size={15} class="animate-spin" />{:else}<Plus size={15} />{/if}</Button>{/if}
  </header>

  {#if connections.length}
    {#if connections.length > 1}
      <Select.Root type="single" bind:value={selectedId}>
        <Select.Trigger class="w-full min-w-0" aria-label={m['bots.whatsapp_account']()}><span class="min-w-0 truncate" title={accountLabel(selected)}>{accountLabel(selected)}{#if selected?.shared}<span class="wa-origin"> · {m['bots.whatsapp_shared_from']({ workspace: selected.ownerWorkspaceName })}</span>{/if}</span></Select.Trigger>
        <Select.Content>
          {#if ownConnections.length}
            <Select.Group>
              {#if sharedConnections.length}<Select.GroupHeading>{m['bots.whatsapp_this_workspace']()}</Select.GroupHeading>{/if}
              {#each ownConnections as connection (connection.id)}<Select.Item class="max-w-full whitespace-normal break-all" value={connection.id} label={accountLabel(connection)}>{accountLabel(connection)} · {stateText(connection.state)}</Select.Item>{/each}
            </Select.Group>
          {/if}
          {#if sharedConnections.length}
            <Select.Group>
              <Select.GroupHeading>{m['bots.whatsapp_other_workspaces']()}</Select.GroupHeading>
              {#each sharedConnections as connection (connection.id)}<Select.Item class="max-w-full whitespace-normal break-all" value={connection.id} label={accountLabel(connection)}>{accountLabel(connection)} · {connection.ownerWorkspaceName} · {stateText(connection.state)}</Select.Item>{/each}
            </Select.Group>
          {/if}
        </Select.Content>
      </Select.Root>
    {:else}
      <p class="wa-account" title={accountLabel(selected)}><span class="sr-only">{m['bots.whatsapp_account']()}: </span>{accountLabel(selected)}{#if selected?.shared}<span class="wa-origin"> · {m['bots.whatsapp_shared_from']({ workspace: selected.ownerWorkspaceName })}</span>{/if}</p>
    {/if}
    {#if selected?.shared}<p class="hint" data-testid="bot-whatsapp-shared">{connectionState === 'paused' ? m['bots.whatsapp_paused_hint']({ workspace: selected.ownerWorkspaceName }) : m['bots.whatsapp_shared_hint']({ workspace: selected.ownerWorkspaceName })}</p>{/if}
    {#if qr}<div class="wa-qr"><img src={qr} width="208" height="208" alt={m['bots.whatsapp_scan']()} /><p>{m['bots.whatsapp_scan']()}</p></div>{/if}

    {#if connectionState === 'connected'}
      {#if !adding}
        <Button size="sm" class="justify-self-start" onclick={() => (adding = true)}><Plus size={14} />{m['bots.whatsapp_add_chat']()}</Button>
      {:else}
        <form class="wa-add" aria-label={m['bots.whatsapp_add_chat']()} onsubmit={(event: SubmitEvent) => { event.preventDefault(); void bind(); }}>
          <div class="wa-step"><span class="wa-step-n" aria-hidden="true">1</span><div class="wa-step-body">
            <span class="wa-step-title">{m['bots.whatsapp_step_chat']()}</span>
            {#if selected?.chats.length}
              <ModelCombobox value={chatId} options={selected.chats.map(chat => ({ value: chat.id, label: `${chat.name} · ${chat.id.endsWith('@g.us') ? m['bots.whatsapp_group']() : m['bots.whatsapp_contact']()}` }))} defaultLabel={m['bots.whatsapp_chat']()} searchPlaceholder={m['bots.whatsapp_search']()} emptyLabel={m['bots.whatsapp_no_contacts']()} ariaLabel={m['bots.whatsapp_chat']()} onValueChange={value => (chatId = value)} />
            {:else}<p class="hint">{m['bots.whatsapp_no_contacts']()}</p>{/if}
            <label class="field">{m['bots.whatsapp_chat_id']()}<Input class="w-full min-w-0" bind:value={chatId} maxlength={120} required placeholder="5511999999999" /></label>
          </div></div>
          <div class="wa-step"><span class="wa-step-n" aria-hidden="true">2</span><div class="wa-step-body">
            <span class="wa-step-title">{m['bots.whatsapp_step_who']()}</span>
            <SegmentedControl fill label={m['bots.whatsapp_step_who']()} value={whoMode} onValueChange={value => (whoMode = value)} options={[{ value: 'all', label: m['always_on.anyone']() }, { value: 'some', label: m['bots.whatsapp_who_some']() }]} />
            {#if whoMode === 'some'}<label class="field">{m['bots.allowed_senders']()}<Input class="w-full min-w-0" bind:value={senders} maxlength={6000} placeholder="5511999999999" /></label><p class="hint">{m['bots.allowed_senders_hint']()}</p>{/if}
          </div></div>
          <div class="wa-step"><span class="wa-step-n" aria-hidden="true">3</span><div class="wa-step-body">
            <span class="wa-step-title">{m['bots.reply_when']()}</span>
            <SegmentedControl fill label={m['bots.reply_when']()} value={replyMode} onValueChange={value => (replyMode = value)} options={[{ value: 'prefix', label: m['bots.reply_prefix']() }, { value: 'all', label: m['bots.reply_all']() }]} />
            {#if replyMode === 'prefix'}<label class="field">{m['bots.prefixes']()}<Input class="w-full min-w-0" bind:value={prefixes} maxlength={809} required /></label><p class="hint">{m['bots.prefixes_hint']()}</p>{/if}
          </div></div>
          <div class="wa-actions"><Button size="sm" variant="ghost" type="button" disabled={busy} onclick={() => (adding = false)}>{m['bots.cancel']()}</Button><Button size="sm" type="submit" disabled={!canBind}><Link2 size={14} />{m['bots.connect']()}</Button></div>
        </form>
      {/if}
    {/if}
    {#if !failed && !selected?.shared && (connectionState === 'offline' || connectionState === 'error' || connectionState === 'qr')}<Button size="sm" variant="outline" class="justify-self-start" disabled={busy} onclick={() => void retry()}><RefreshCw size={13} />{connectionState === 'qr' ? m['bots.whatsapp_new_qr']() : m['chat.profile_memory_retry']()}</Button>{/if}
    {#if !selected?.shared}
      <details class="wa-more">
        <summary>{m['bots.whatsapp_manage']()}<ChevronDown size={14} aria-hidden="true" /></summary>
        <p class="hint">{m['bots.whatsapp_routes_hint']()}</p>
        <Button size="sm" variant="ghost" class="justify-self-start text-[var(--app-danger)]" disabled={busy} onclick={() => (removing = true)}><Trash2 size={13} />{m['bots.disconnect']()}</Button>
      </details>
    {/if}
  {:else}
    <p class="hint">{m['bots.whatsapp_hint']()}</p>
    <Button size="sm" class="justify-self-start" disabled={busy} onclick={() => void start()}>{#if busy}<LoaderCircle size={14} class="animate-spin" />{:else}<Plus size={14} />{/if}{m['bots.whatsapp_add']()}</Button>
  {/if}
  {#if failed}<p class="wa-error" role="alert">{failureText}</p>{#if !selected?.shared}<Button size="sm" variant="outline" class="justify-self-start" disabled={busy} onclick={() => void retry()}><RefreshCw size={13} />{connectionState === 'qr' ? m['bots.whatsapp_new_qr']() : m['chat.profile_memory_retry']()}</Button>{/if}{/if}
</section>
<AlertDialog.Root bind:open={removing}><AlertDialog.Content><AlertDialog.Header><AlertDialog.Title>{m['bots.disconnect']()}</AlertDialog.Title><AlertDialog.Description>{m['bots.whatsapp_disconnect_hint']()}{#if selected?.usedBy.length} {m['bots.whatsapp_disconnect_shared']({ workspaces: selected.usedBy.map(item => item.workspaceName).join(', ') })}{/if}</AlertDialog.Description></AlertDialog.Header><AlertDialog.Footer><AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel><AlertDialog.Action onclick={() => void disconnect()}>{m['bots.disconnect']()}</AlertDialog.Action></AlertDialog.Footer></AlertDialog.Content></AlertDialog.Root>

<style>
  .wa { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 12px; }
  .wa-head { display: flex; min-width: 0; align-items: center; gap: 10px; }
  .wa-mark { display: grid; grid-template-columns: minmax(0, 1fr); flex: none; place-items: center; width: 30px; height: 30px; border-radius: 8px; background: color-mix(in srgb, var(--app-success) 14%, var(--app-surface)); color: var(--app-success); }
  .wa-title { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-width: 0; gap: 2px; }
  .wa-title h3 { margin: 0; font-size: 14px; font-weight: 600; }
  .wa-state { display: flex; align-items: center; gap: 5px; margin: 0; font-size: 12px; color: var(--app-text-muted); }
  .wa-state[data-state='connected'] { color: var(--app-success); }
  .wa-account { overflow: hidden; margin: 0; font-size: 12px; color: var(--app-text-soft); text-overflow: ellipsis; white-space: nowrap; }
  .wa-origin { color: var(--app-text-muted); }
  .wa-state[data-state='paused'] { color: var(--app-warning); }
  .wa-qr { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 8px; padding: 14px; border: 1px solid var(--app-border); border-radius: 12px; }
  .wa-qr img { max-width: 100%; border-radius: 8px; background: #fff; }
  .wa-qr p { margin: 0; font-size: 12px; line-height: 1.5; text-align: center; color: var(--app-text-muted); }
  .wa-add { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 14px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-canvas); }
  .wa-step { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; }
  .wa-step-n { display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; width: 22px; height: 22px; border-radius: 999px; background: var(--app-hover); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--app-text-soft); }
  .wa-step-body { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 8px; }
  .wa-step-title { font-size: 13px; font-weight: 600; line-height: 22px; }
  .wa-actions { display: flex; justify-content: flex-end; gap: 6px; }
  .field { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 5px; font-size: 12px; color: var(--app-text-soft); }
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .wa-error { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-danger); }
  .wa-more { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .wa-more summary { display: inline-flex; align-items: center; gap: 4px; width: fit-content; font-size: 12px; color: var(--app-text-muted); cursor: pointer; list-style: none; }
  .wa-more summary::-webkit-details-marker { display: none; }
  .wa-more[open] summary :global(svg) { transform: rotate(180deg); }
  .wa-more[open] { gap: 8px; }
</style>
