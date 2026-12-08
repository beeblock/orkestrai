<script lang="ts">
  import { untrack } from 'svelte';
  import { ArrowLeft, Brain, CircleAlert, History, Lightbulb, ListChecks, LoaderCircle, Pencil, Pin, PinOff, Plus, Search, ShieldCheck, Sparkles, Trash2, UserRound, Users } from '@lucide/svelte';
  import { Progress } from '$lib/components/ui/progress';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Switch } from '$lib/components/ui/switch';
  import { Label } from '$lib/components/ui/label';
  import * as Select from '$lib/components/ui/select';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import { BOT_MEMORY } from '$lib/modules/agent-room/domain/bot-memory.js';
  import { BOT_MEMORY_RETENTION_OPTIONS, type BotMemoryItem, type BotMemoryOverview, type BotMemorySearchHit, type BotMemorySettings,
    type BotMemorySubjectDetail, type BotMemorySubjectSummary } from '$lib/modules/agent-room/contracts/schemas/bot-memory.schema.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import { localeState } from '$lib/i18n/locale.svelte.js';
  import { botApi } from './bot-api.js';
  import { subscribeKnowledge } from '../knowledge-live.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, bot, active = true }: { workspaceId: string; bot: PersonalBotSummary; active?: boolean } = $props();
  type View = 'owner' | 'contacts' | 'procedures';
  type Draft = { id?: string; revision?: number; kind: 'fact' | 'procedure'; subjectId?: string; title: string; content: string; pinned: boolean; withCustomers: boolean };

  let overview = $state<BotMemoryOverview | null>(null), loading = $state(true), failed = $state(false);
  let owner = $state<BotMemorySubjectDetail | null>(null), contact = $state<BotMemorySubjectDetail | null>(null);
  let view = $state<View>('owner'), query = $state(''), hits = $state<BotMemorySearchHit[] | null>(null), searching = $state(false);
  let draft = $state<Draft | null>(null), saving = $state(false), error = $state(''), dialogError = $state('');
  let pendingDelete = $state<BotMemoryItem | null>(null), pendingForget = $state<BotMemorySubjectSummary | null>(null);
  let confirmSemanticOff = $state(false), semanticBusy = $state(false);
  let generation = 0, selection = 0, cardWidth = $state(0);
  const commands = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`);
  const settings = $derived(overview?.settings ?? { enabled: true, customers: true, retentionDays: 365 as const });
  const date = (iso: string) => new Intl.DateTimeFormat(localeState.current, { dateStyle: 'medium' }).format(new Date(iso));
  const count = (value: number) => new Intl.NumberFormat(localeState.current).format(value);
  const plural = (value: number, one: (input: { count: string }) => string, other: (input: { count: string }) => string) =>
    // Exactly one is singular in all three languages; Portuguese plural rules would also call zero singular ("0 fato").
    (value === 1 ? one : other)({ count: count(value) });
  const facts = (value: number) => plural(value, m['bots.memory_count_facts_one'], m['bots.memory_count_facts_other']);
  const conversations = (value: number) => plural(value, m['bots.memory_count_conversations_one'], m['bots.memory_count_conversations_other']);
  /** Pinned first, then the most recently confirmed. */
  const byImportance = (items: BotMemoryItem[]) => [...items].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt.localeCompare(a.updatedAt));
  const retentionLabel = (days: number) => ({ 90: m['bots.memory_retention_90'], 180: m['bots.memory_retention_180'], 365: m['bots.memory_retention_365'],
    730: m['bots.memory_retention_730'], 0: m['bots.memory_retention_0'] } as Record<number, () => string>)[days]?.() ?? '';
  const channelLabel = (channel: string) => ({ whatsapp: 'WhatsApp', telegram: 'Telegram', slack: 'Slack', simulator: m['bots.memory_channel_simulator'](),
    app: m['bots.memory_channel_app'](), group: m['bots.memory_channel_group']() } as Record<string, string>)[channel] ?? channel;
  const contactName = (subject: Pick<BotMemorySubjectSummary, 'label' | 'senderId'>) => subject.label || m['bots.memory_unknown_contact']();
  const originLabel = (item: BotMemoryItem) => item.origin === 'owner' ? m['bots.memory_origin_owner']() : item.origin === 'bot' ? m['bots.memory_origin_bot']() : m['bots.memory_origin_conversation']();

  async function command<T>(body: Record<string, unknown>) { return botApi<T>(commands, { ...body, nodeId: bot.id }); }

  async function load(id = bot.id) {
    const ticket = ++generation;
    try {
      const next = await botApi<BotMemoryOverview>(commands, { command: 'memory_overview', nodeId: id });
      const mine = next.owner ? await botApi<BotMemorySubjectDetail>(commands, { command: 'memory_subject', nodeId: id, subjectId: next.owner.id }) : null;
      const selected = contact?.subject.id, selectedAt = selection;
      const open = selected ? await botApi<BotMemorySubjectDetail>(commands, { command: 'memory_subject', nodeId: id, subjectId: selected }).catch(() => null) : null;
      if (ticket !== generation) return;
      overview = next; owner = mine; if (selectedAt === selection) contact = open; failed = false;
    } catch { if (ticket === generation) failed = true; }
    finally { if (ticket === generation) loading = false; }
  }

  $effect(() => {
    const id = bot.id;
    void workspaceId;
    untrack(() => { overview = null; owner = null; contact = null; hits = null; query = ''; view = 'owner'; loading = true; failed = false; void load(id); });
  });

  $effect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeKnowledge(workspaceId, () => {
      clearTimeout(timer); timer = setTimeout(() => void load(), 100);
    }, () => undefined, ['botMemoryChanged', 'botMemorySemanticChanged']);
    return () => { unsubscribe(); clearTimeout(timer); };
  });

  // Conversations are organized a little after they pause, and the meaning model downloads in the background:
  // refresh while either is in progress.
  $effect(() => {
    const downloading = overview?.semantic.state === 'downloading';
    if (!active || (!overview?.totals.pending && !downloading)) return;
    const timer = setTimeout(() => void load(), downloading ? 1_500 : 8_000);
    return () => clearTimeout(timer);
  });

  const megabytes = (bytes: number) => `${new Intl.NumberFormat(localeState.current, { maximumFractionDigits: 0 }).format(bytes / 1_000_000)} MB`;
  async function semantic(enable: boolean) {
    semanticBusy = true; error = '';
    try { await botApi(commands, { command: 'memory_semantic', enable }); await load(); }
    catch { error = m['bots.memory_semantic_failed'](); }
    finally { semanticBusy = false; }
  }

  // Search as the owner types, after a short pause.
  $effect(() => {
    const text = query.trim();
    if (!text) { untrack(() => { hits = null; searching = false; }); return; }
    const timer = setTimeout(async () => {
      searching = true;
      try { const result = await command<BotMemorySearchHit[]>({ command: 'memory_search', query: text, limit: BOT_MEMORY.maxSearchResults }); if (query.trim() === text) hits = result; }
      catch { if (query.trim() === text) hits = []; }
      finally { if (query.trim() === text) searching = false; }
    }, 250);
    return () => clearTimeout(timer);
  });

  async function saveSettings(next: Partial<BotMemorySettings>) {
    error = '';
    const value = { ...settings, ...next } as BotMemorySettings;
    if (overview) overview = { ...overview, settings: value };
    try { await command({ command: 'memory_settings', settings: next }); }
    catch { error = m['bots.memory_error_save'](); await load(); }
  }

  async function openContact(subject: BotMemorySubjectSummary) {
    error = '';
    const ticket = ++selection;
    try { const next = await command<BotMemorySubjectDetail>({ command: 'memory_subject', subjectId: subject.id }); if (ticket === selection) contact = next; }
    catch { if (ticket === selection) error = m['bots.memory_error_load'](); }
  }

  function failure(code: unknown) {
    const text = code instanceof Error ? code.message : '';
    return text === 'BOT_MEMORY_SECRET' ? m['bots.memory_error_secret']() : text === 'BOT_MEMORY_CONFLICT' ? m['bots.memory_error_conflict']() : m['bots.memory_error_save']();
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    saving = true; dialogError = '';
    try {
      if (draft.id) await command({ command: 'memory_update', id: draft.id, revision: draft.revision, title: draft.title, content: draft.content, pinned: draft.pinned,
        ...(draft.kind === 'procedure' ? { withCustomers: draft.withCustomers } : {}) });
      else await command({ command: 'memory_create', kind: draft.kind, title: draft.title, content: draft.content, pinned: draft.pinned,
        withCustomers: draft.kind === 'procedure' && draft.withCustomers, ...(draft.subjectId ? { subjectId: draft.subjectId } : {}) });
      draft = null;
      await load();
    } catch (problem) { dialogError = failure(problem); }
    finally { saving = false; }
  }

  async function toggle(item: BotMemoryItem, change: { pinned?: boolean; withCustomers?: boolean }) {
    error = '';
    try { await command({ command: 'memory_update', id: item.id, revision: item.revision, ...change }); await load(); }
    catch (problem) { error = failure(problem); await load(); }
  }

  async function confirmDelete() {
    const item = pendingDelete;
    pendingDelete = null;
    if (!item) return;
    try { await command({ command: 'memory_delete', id: item.id }); hits = hits?.filter(hit => hit.id !== item.id) ?? null; await load(); }
    catch { error = m['bots.memory_error_save'](); }
  }

  async function confirmForget() {
    const subject = pendingForget;
    pendingForget = null;
    if (!subject) return;
    try { await command({ command: 'memory_forget_subject', subjectId: subject.id }); contact = null; await load(); }
    catch { error = m['bots.memory_error_save'](); }
  }

  const ownerFacts = $derived(byImportance(owner?.memories.filter(item => item.kind === 'fact') ?? []));
  const ownerEpisodes = $derived(owner?.memories.filter(item => item.kind === 'episode') ?? []);
  const contactFacts = $derived(byImportance(contact?.memories.filter(item => item.kind === 'fact') ?? []));
  const contactEpisodes = $derived(contact?.memories.filter(item => item.kind === 'episode') ?? []);
  const views = $derived([
    { value: 'owner' as const, label: m['bots.memory_view_owner'](), icon: UserRound },
    { value: 'contacts' as const, label: m['bots.memory_view_contacts'](), icon: Users, count: overview?.totals.contacts || undefined },
    { value: 'procedures' as const, label: m['bots.memory_view_procedures'](), icon: ListChecks, count: overview?.totals.procedures || undefined },
  ]);
</script>

{#snippet memory(item: BotMemoryItem, editable: boolean)}
  {@const Icon = item.kind === 'episode' ? History : item.kind === 'procedure' ? ListChecks : Lightbulb}
  <li class="item" data-kind={item.kind} data-testid="bot-memory-item">
    <span class="kind" aria-hidden="true"><Icon size={14} /></span>
    <span class="text">
      <b>{item.title}</b>
      <span class="content">{item.content}</span>
      <span class="meta">
        {date(item.kind === 'episode' ? item.occurredAt : item.updatedAt)} · {originLabel(item)}
        {#if item.pinned}<Badge variant="secondary" class="tag"><Pin aria-hidden="true" />{m['bots.memory_pinned']()}</Badge>{/if}
      </span>
      {#if item.kind === 'procedure'}
        <span class="with-customers">
          <Switch id={`memory-customers-${item.id}`} checked={item.withCustomers} onCheckedChange={(value: boolean) => void toggle(item, { withCustomers: value })} />
          <Label for={`memory-customers-${item.id}`} class="text-xs font-normal">{m['bots.memory_with_customers']()}</Label>
        </span>
      {/if}
    </span>
    {#if editable}
      <span class="actions">
        {#if item.kind !== 'episode'}
          <Button type="button" variant="ghost" size="icon-sm" aria-label={item.pinned ? m['bots.memory_unpin_named']({ title: item.title }) : m['bots.memory_pin_named']({ title: item.title })}
            title={item.pinned ? m['bots.memory_unpin']() : m['bots.memory_pin']()} onclick={() => void toggle(item, { pinned: !item.pinned })}>{#if item.pinned}<PinOff size={14} />{:else}<Pin size={14} />{/if}</Button>
        {/if}
        <Button type="button" variant="ghost" size="icon-sm" aria-label={m['bots.memory_edit_named']({ title: item.title })} title={m['bots.memory_edit']()}
          onclick={() => (draft = { id: item.id, revision: item.revision, kind: item.kind === 'procedure' ? 'procedure' : 'fact', title: item.title, content: item.content, pinned: item.pinned, withCustomers: item.withCustomers })}><Pencil size={14} /></Button>
        <Button type="button" variant="ghost" size="icon-sm" class="text-[var(--app-danger)]" aria-label={m['bots.memory_delete_named']({ title: item.title })} title={m['bots.memory_delete']()}
          onclick={() => (pendingDelete = item)}><Trash2 size={14} /></Button>
      </span>
    {/if}
  </li>
{/snippet}

{#snippet person(facts: BotMemoryItem[], episodes: BotMemoryItem[], empty: string)}
  {#if !facts.length && !episodes.length}
    <p class="empty">{empty}</p>
  {:else}
    {#if facts.length}
      <h4>{m['bots.memory_facts']()}</h4>
      <ul class="list">{#each facts as item (item.id)}{@render memory(item, true)}{/each}</ul>
    {/if}
    {#if episodes.length}
      <h4>{m['bots.memory_episodes']()}</h4>
      <ul class="list timeline">{#each episodes as item (item.id)}{@render memory(item, true)}{/each}</ul>
    {/if}
  {/if}
{/snippet}

<section class="memory-card" aria-labelledby="bot-long-memory-heading" data-testid="bot-long-memory" bind:clientWidth={cardWidth}>
  <header class="head">
    <span class="badge-icon" aria-hidden="true"><Brain size={18} /></span>
    <div class="min-w-0">
      <h3 id="bot-long-memory-heading">{m['bots.memory_title']()}</h3>
      <p>{m['bots.memory_hint']({ name: bot.title })}</p>
    </div>
  </header>

  <div class="settings" data-testid="bot-memory-settings">
    <div class="setting inline">
      <div class="min-w-0"><Label for="bot-memory-enabled">{m['bots.memory_enabled']()}</Label><p>{m['bots.memory_enabled_hint']()}</p></div>
      <Switch id="bot-memory-enabled" checked={settings.enabled} disabled={!overview} onCheckedChange={(value: boolean) => void saveSettings({ enabled: value })} />
    </div>
    <div class="setting inline" class:muted={!settings.enabled}>
      <div class="min-w-0"><Label for="bot-memory-customers">{m['bots.memory_customers']()}</Label><p>{m['bots.memory_customers_hint']()}</p></div>
      <Switch id="bot-memory-customers" checked={settings.customers} disabled={!overview || !settings.enabled} onCheckedChange={(value: boolean) => void saveSettings({ customers: value })} />
    </div>
    <div class="setting" class:muted={!settings.enabled || !settings.customers}>
      <div class="min-w-0"><Label id="bot-memory-retention-label">{m['bots.memory_retention']()}</Label><p>{m['bots.memory_retention_hint']()}</p></div>
      <Select.Root type="single" value={String(settings.retentionDays)} disabled={!overview || !settings.enabled || !settings.customers}
        onValueChange={(value: string) => void saveSettings({ retentionDays: Number(value) as BotMemorySettings['retentionDays'] })}>
        <Select.Trigger class="w-[170px]" aria-labelledby="bot-memory-retention-label" data-testid="bot-memory-retention"><span class="truncate">{retentionLabel(settings.retentionDays)}</span></Select.Trigger>
        <Select.Content>{#each BOT_MEMORY_RETENTION_OPTIONS as days (days)}<Select.Item value={String(days)}>{retentionLabel(days)}</Select.Item>{/each}</Select.Content>
      </Select.Root>
    </div>
  </div>

  {#if overview}
    {@const meaning = overview.semantic}
    <div class="semantic" data-testid="bot-memory-semantic" data-state={meaning.state}>
      <span class="semantic-icon" aria-hidden="true"><Sparkles size={16} /></span>
      <div class="min-w-0 flex-1">
        <b>{m['bots.memory_semantic_title']()}</b>
        <p role={meaning.state === 'failed' ? 'alert' : undefined}>{
          meaning.state === 'ready' ? m['bots.memory_semantic_ready']()
          : meaning.state === 'downloading' ? m['bots.memory_semantic_downloading']({ progress: meaning.progress })
          : meaning.state === 'failed' ? m['bots.memory_semantic_failed']()
          : m['bots.memory_semantic_off']({ size: megabytes(meaning.sizeBytes) })}</p>
        {#if meaning.state === 'downloading'}<Progress value={meaning.progress} max={100} class="mt-2" aria-label={m['bots.memory_semantic_title']()} />{/if}
      </div>
      {#if meaning.state === 'ready'}
        <Button type="button" size="sm" variant="ghost" disabled={semanticBusy} onclick={() => (confirmSemanticOff = true)}>{m['bots.memory_semantic_disable']()}</Button>
      {:else if meaning.state === 'downloading'}
        <Button type="button" size="sm" variant="ghost" disabled={semanticBusy} onclick={() => void semantic(false)}>{m['bots.cancel']()}</Button>
      {:else}
        <Button type="button" size="sm" variant="outline" disabled={semanticBusy} data-testid="bot-memory-semantic-enable" onclick={() => void semantic(true)}>
          {meaning.state === 'failed' ? m['bots.memory_semantic_retry']() : m['bots.memory_semantic_enable']({ size: megabytes(meaning.sizeBytes) })}</Button>
      {/if}
    </div>
  {/if}

  {#if loading}
    <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.memory_loading']()}</p>
  {:else if failed && !overview}
    <div class="grid justify-items-start gap-2"><p class="hint" role="alert">{m['bots.memory_error_load']()}</p><Button type="button" size="sm" variant="outline" onclick={() => { loading = true; void load(); }}>{m['chat.load_retry']()}</Button></div>
  {:else if overview}
    {#if !settings.enabled}<p class="notice" role="note"><CircleAlert size={14} aria-hidden="true" />{m['bots.memory_off']()}</p>{/if}
    <p class="stats" data-testid="bot-memory-stats">
      <span>{[facts(overview.totals.facts), plural(overview.totals.episodes, m['bots.memory_count_episodes_one'], m['bots.memory_count_episodes_other']),
        plural(overview.totals.procedures, m['bots.memory_count_procedures_one'], m['bots.memory_count_procedures_other'])].join(' · ')}</span>
      {#if overview.totals.pending}<span class="pending" role="status"><LoaderCircle size={12} class="animate-spin" aria-hidden="true" />{m['bots.memory_pending']({ count: count(overview.totals.pending) })}</span>{/if}
    </p>

    <div class="search">
      <Search size={14} class="search-icon" aria-hidden="true" />
      <Input type="search" bind:value={query} maxlength={BOT_MEMORY.maxQueryCharacters} placeholder={m['bots.memory_search_placeholder']()} aria-label={m['bots.memory_search']()} class="pl-8" data-testid="bot-memory-search" />
    </div>

    {#if query.trim()}
      {#if searching && !hits}
        <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.memory_searching']()}</p>
      {:else if hits?.length}
        <ul class="list" aria-label={m['bots.memory_search_results']()} data-testid="bot-memory-results">
          {#each hits as hit (hit.id)}
            <li class="hit-owner">{hit.subjectKind === 'owner' ? m['bots.memory_view_owner']() : contactName({ label: hit.subjectLabel, senderId: '' })}</li>
            {@render memory(hit, true)}
          {/each}
        </ul>
      {:else}
        <p class="empty">{m['bots.memory_search_empty']()}</p>
      {/if}
    {:else}
      <!-- A narrow card (phone) shows the three views as icons with their names as labels and tooltips. -->
      <SegmentedControl options={views} bind:value={view} label={m['bots.memory_views']()} iconOnly={cardWidth > 0 && cardWidth < 470} onValueChange={() => (contact = null)} />

      {#if view === 'owner'}
        <div class="section" data-testid="bot-memory-owner">
          <div class="section-actions"><Button type="button" size="sm" variant="outline" disabled={!settings.enabled}
            onclick={() => (draft = { kind: 'fact', title: '', content: '', pinned: false, withCustomers: false })}><Plus size={14} />{m['bots.memory_add_fact']()}</Button></div>
          {@render person(ownerFacts, ownerEpisodes, m['bots.memory_owner_empty']())}
        </div>
      {:else if view === 'contacts'}
        <div class="section" data-testid="bot-memory-contacts">
          {#if contact}
            {@const subject = contact.subject}
            <div class="contact-head">
              <Button type="button" variant="ghost" size="sm" class="-ml-2 justify-self-start" onclick={() => (contact = null)}><ArrowLeft size={14} />{m['bots.memory_contact_back']()}</Button>
              <div class="contact-row">
                <span class="avatar" aria-hidden="true">{contactName(subject).slice(0, 1).toLocaleUpperCase()}</span>
                <div class="min-w-0 flex-1">
                  <b class="contact-name">{contactName(subject)}</b>
                  <span class="meta">{channelLabel(subject.channel)} · {m['bots.memory_contact_meta']({ first: date(subject.firstSeenAt), last: date(subject.lastSeenAt) })}</span>
                </div>
                {#if subject.status === 'active'}
                  <span class="contact-actions">
                    <Button type="button" size="sm" variant="outline" disabled={!settings.enabled}
                      onclick={() => (draft = { kind: 'fact', subjectId: subject.id, title: '', content: '', pinned: false, withCustomers: false })}><Plus size={14} />{m['bots.memory_add_fact']()}</Button>
                    <Button type="button" size="sm" variant="ghost" class="text-[var(--app-danger)]" onclick={() => (pendingForget = subject)}><Trash2 size={14} />{m['bots.memory_forget_contact']()}</Button>
                  </span>
                {/if}
              </div>
            </div>
            {#if subject.status === 'opted_out'}<p class="notice" role="note"><ShieldCheck size={14} aria-hidden="true" />{m['bots.memory_contact_opted_out_hint']()}</p>{/if}
            {@render person(contactFacts, contactEpisodes, m['bots.memory_contact_empty']())}
          {:else if overview.contacts.length}
            <ul class="contacts" aria-label={m['bots.memory_view_contacts']()}>
              {#each overview.contacts as subject (subject.id)}
                <li>
                  <button type="button" class="contact" onclick={() => void openContact(subject)} data-testid="bot-memory-contact">
                    <span class="avatar" aria-hidden="true">{contactName(subject).slice(0, 1).toLocaleUpperCase()}</span>
                    <span class="text">
                      <b>{contactName(subject)}</b>
                      <span class="meta">{channelLabel(subject.channel)} · {date(subject.lastSeenAt)}</span>
                    </span>
                    {#if subject.status === 'opted_out'}<Badge variant="secondary">{m['bots.memory_contact_opted_out']()}</Badge>
                    {:else}<span class="counts">{facts(subject.facts)} · {conversations(subject.episodes)}</span>{/if}
                  </button>
                </li>
              {/each}
            </ul>
          {:else}
            <p class="empty">{settings.customers ? m['bots.memory_contacts_empty']() : m['bots.memory_customers_off']()}</p>
          {/if}
        </div>
      {:else}
        <div class="section" data-testid="bot-memory-procedures">
          <p class="hint">{m['bots.memory_procedures_hint']()}</p>
          <div class="section-actions"><Button type="button" size="sm" variant="outline" disabled={!settings.enabled}
            onclick={() => (draft = { kind: 'procedure', title: '', content: '', pinned: false, withCustomers: false })}><Plus size={14} />{m['bots.memory_add_procedure']()}</Button></div>
          {#if overview.procedures.length}
            <ul class="list">{#each overview.procedures as item (item.id)}{@render memory(item, true)}{/each}</ul>
          {:else}
            <p class="empty">{m['bots.memory_procedures_empty']()}</p>
          {/if}
        </div>
      {/if}
    {/if}
  {/if}

  {#if error}<p role="alert" class="flex gap-2 text-sm text-[var(--app-danger)]"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
  <p class="privacy"><ShieldCheck size={14} aria-hidden="true" />{m['bots.memory_privacy']()}</p>
</section>

<Dialog.Root open={draft !== null} onOpenChange={open => { if (!open) { draft = null; dialogError = ''; } }}>
  <Dialog.Content class="sm:max-w-[520px]" data-testid="bot-memory-dialog">
    {#if draft}
      <form class="grid gap-4" onsubmit={submit}>
        <Dialog.Header>
          <Dialog.Title>{draft.id ? m['bots.memory_dialog_edit']() : draft.kind === 'procedure' ? m['bots.memory_dialog_add_procedure']() : m['bots.memory_dialog_add_fact']()}</Dialog.Title>
          <Dialog.Description>{draft.kind === 'procedure' ? m['bots.memory_dialog_procedure_hint']() : m['bots.memory_dialog_fact_hint']()}</Dialog.Description>
        </Dialog.Header>
        <div class="grid gap-1.5">
          <Label for="bot-memory-title">{m['bots.memory_field_title']()}</Label>
          <Input id="bot-memory-title" bind:value={draft.title} required maxlength={BOT_MEMORY.maxTitleCharacters} />
        </div>
        <div class="grid gap-1.5">
          <Label for="bot-memory-content">{draft.kind === 'procedure' ? m['bots.memory_field_content_procedure']() : m['bots.memory_field_content']()}</Label>
          <Textarea id="bot-memory-content" bind:value={draft.content} required rows={5} maxlength={BOT_MEMORY.maxContentCharacters} />
        </div>
        <label class="flex items-center gap-2 text-sm"><Switch bind:checked={draft.pinned} />{m['bots.memory_pin_field']()}</label>
        {#if draft.kind === 'procedure'}
          <label class="grid grid-cols-[auto_1fr] items-start gap-2 text-sm"><Switch bind:checked={draft.withCustomers} /><span>{m['bots.memory_with_customers']()}<span class="block text-xs text-[var(--app-text-muted)]">{m['bots.memory_with_customers_hint']()}</span></span></label>
        {/if}
        {#if dialogError}<p role="alert" class="text-sm text-[var(--app-danger)]">{dialogError}</p>{/if}
        <Dialog.Footer>
          <Button type="button" variant="outline" onclick={() => (draft = null)}>{m['bots.cancel']()}</Button>
          <Button type="submit" disabled={saving || !draft.title.trim() || !draft.content.trim()}>{#if saving}<LoaderCircle size={14} class="animate-spin" />{/if}{m['bots.memory_save']()}</Button>
        </Dialog.Footer>
      </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<AlertDialog.Root open={pendingDelete !== null} onOpenChange={open => { if (!open) pendingDelete = null; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m['bots.memory_delete_title']()}</AlertDialog.Title>
      <AlertDialog.Description>{m['bots.memory_delete_body']()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => void confirmDelete()}>{m['bots.memory_delete']()}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={confirmSemanticOff} onOpenChange={open => { if (!open) confirmSemanticOff = false; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m['bots.memory_semantic_disable_title']()}</AlertDialog.Title>
      <AlertDialog.Description>{m['bots.memory_semantic_disable_body']()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => { confirmSemanticOff = false; void semantic(false); }}>{m['bots.memory_semantic_disable']()}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={pendingForget !== null} onOpenChange={open => { if (!open) pendingForget = null; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m['bots.memory_forget_contact_title']({ name: pendingForget ? contactName(pendingForget) : '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m['bots.memory_forget_contact_body']()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => void confirmForget()}>{m['bots.memory_forget_contact']()}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<style>
  .memory-card { container-type: inline-size; display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .head { display: flex; align-items: flex-start; gap: 12px; }
  .badge-icon { display: grid; flex: none; place-items: center; width: 36px; height: 36px; border-radius: 10px; background: var(--app-accent-soft); color: var(--app-accent); }
  h3 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
  h4 { margin: 4px 0 0; font-size: 12px; font-weight: 600; color: var(--app-text-soft); }
  .head p, .hint, .setting p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .settings { display: grid; grid-template-columns: minmax(0, 1fr); border: 1px solid var(--app-border); border-radius: 10px; }
  .setting { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 12px 14px; }
  .setting + .setting { border-top: 1px solid var(--app-border); }
  .setting > div { flex: 1 1 240px; }
  .setting.inline { flex-wrap: nowrap; }
  .setting.inline > div { flex: 1 1 0; }
  .setting :global([role='switch']) { flex: none; }
  .setting.muted { opacity: .6; }
  .notice { display: flex; align-items: flex-start; gap: 8px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .notice :global(svg) { margin-top: 2px; flex: none; }
  .semantic { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; }
  .semantic[data-state='ready'] { border-color: color-mix(in srgb, var(--app-success) 35%, var(--app-border)); }
  .semantic b { font-size: 13px; font-weight: 600; }
  .semantic p { margin: 2px 0 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .semantic[data-state='failed'] p { color: var(--app-danger); }
  .semantic-icon { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--app-accent-soft); color: var(--app-accent); }
  .semantic > div { flex: 1 1 220px; }
  .stats { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; margin: 0; font-size: 12px; color: var(--app-text-muted); font-variant-numeric: tabular-nums; }
  .pending { display: inline-flex; align-items: center; gap: 6px; color: var(--app-text-soft); }
  .search { position: relative; }
  .search :global(.search-icon) { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); color: var(--app-text-muted); pointer-events: none; }
  .section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .section-actions { display: flex; justify-content: flex-end; }
  .list, .contacts { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 0; list-style: none; }
  .item { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; min-width: 0; align-items: start; gap: 10px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; }
  .kind { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--app-hover); color: var(--app-text-soft); }
  .item[data-kind='procedure'] .kind { color: var(--app-accent); }
  .text { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1 1 auto; min-width: 0; gap: 3px; }
  .text b { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
  .content { font-size: 13px; line-height: 1.5; color: var(--app-text-soft); white-space: pre-wrap; overflow-wrap: anywhere; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--app-text-muted); }
  .meta :global(.tag) { gap: 4px; }
  .with-customers { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 12px; }
  .actions { display: flex; flex: none; gap: 2px; }
  .hit-owner { margin-top: 6px; font-size: 12px; font-weight: 600; color: var(--app-text-soft); }
  .hit-owner:first-child { margin-top: 0; }
  .contact { display: flex; width: 100%; min-width: 0; align-items: center; gap: 10px; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; background: transparent; color: inherit; text-align: left; cursor: pointer; transition: background-color 120ms ease, border-color 120ms ease; }
  .contact:hover { background: var(--app-hover); }
  .contact:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 2px; }
  .avatar { display: grid; flex: none; place-items: center; width: 30px; height: 30px; border-radius: 999px; background: var(--app-accent-soft); color: var(--app-accent); font-size: 13px; font-weight: 600; }
  .counts { flex: none; font-size: 12px; color: var(--app-text-muted); font-variant-numeric: tabular-nums; }
  .contact-head { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .contact-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; }
  .contact-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
  .contact-name { display: block; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
  .empty { margin: 0; padding: 16px; border: 1px dashed var(--app-border); border-radius: 10px; font-size: 13px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .privacy { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding-top: 12px; border-top: 1px solid var(--app-border); font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .privacy :global(svg) { margin-top: 2px; flex: none; color: var(--app-success); }
  @container (max-width: 520px) {
    .item { grid-template-columns: auto minmax(0, 1fr); padding: 10px 12px; }
    .actions { grid-column: 2; justify-self: end; margin: -4px -6px -4px 0; }
    .contact-actions { margin-left: 0; }
  }
</style>
