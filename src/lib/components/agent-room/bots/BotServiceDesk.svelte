<script lang="ts">
  import { untrack } from 'svelte';
  import { Inbox, LoaderCircle, MessageSquare, Paperclip, FileText, KanbanSquare, MessagesSquare, CornerDownRight, UserRound, ShieldCheck } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import * as Sheet from '$lib/components/ui/sheet';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import { botApi } from './bot-api.js';
  import { elapsedParts } from '../agent-identity.js';
  import { elapsedLabel } from '../agent-status-labels.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import type { BotServiceDelivery, BotServiceFilter, BotServiceOrigin, BotServiceRequest, BotServiceRequestDetail, BotServiceRequestPage, BotServiceStageAcceptance, BotServiceState } from '$lib/modules/agent-room/contracts/schemas/bot-service-desk.schema.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, nodeId, chatNames = {}, onOpenChat }: {
    workspaceId: string; nodeId: string; chatNames?: Record<string, string>; onOpenChat?: () => void;
  } = $props();

  const PAGE = 20;
  let filter = $state<BotServiceFilter>('all');
  let items = $state<BotServiceRequest[]>([]), nextCursor = $state<string | null>(null);
  let loading = $state(true), failed = $state(false), loadingMore = $state(false);
  let selectedId = $state<string | null>(null), detail = $state<BotServiceRequestDetail | null>(null);
  let detailLoading = $state(false), detailFailed = $state(false);
  let now = $state(Date.now());
  let generation = 0, detailTicket = 0;
  const sheetOpen = $derived(selectedId !== null);
  const endpoint = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`);

  const filters = $derived([
    { value: 'all' as const, label: m['bots.requests_filter_all']() },
    { value: 'in_progress' as const, label: m['bots.requests_filter_in_progress']() },
    { value: 'completed' as const, label: m['bots.requests_filter_completed']() },
    { value: 'failed' as const, label: m['bots.requests_filter_failed']() },
  ]);

  async function page(cursor: string | null, limit = PAGE) {
    return botApi<BotServiceRequestPage>(endpoint, { command: 'service_requests', nodeId, filter, limit, ...(cursor ? { cursor } : {}) });
  }
  async function reload() {
    const ticket = ++generation;
    try {
      const result = await page(null);
      if (ticket !== generation) return;
      items = result.items; nextCursor = result.nextCursor; failed = false;
    } catch { if (ticket === generation) failed = true; }
    finally { if (ticket === generation) loading = false; }
  }
  /** Live refresh: re-read the newest requests and keep older pages already loaded. */
  async function refreshHead() {
    const ticket = ++generation;
    const span = Math.min(50, Math.max(PAGE, items.length));
    try {
      const result = await page(null, span);
      if (ticket !== generation) return;
      if (items.length <= span) { items = result.items; nextCursor = result.nextCursor; }
      else {
        const fresh = new Set(result.items.map(item => item.id));
        items = [...result.items, ...items.slice(span).filter(item => !fresh.has(item.id))];
      }
      failed = false;
    } catch { /* keep the last confirmed list; the next event retries */ }
  }
  async function more() {
    if (!nextCursor || loadingMore) return;
    loadingMore = true;
    const ticket = generation;
    try {
      const result = await page(nextCursor);
      if (ticket !== generation) return;
      const known = new Set(items.map(item => item.id));
      items = [...items, ...result.items.filter(item => !known.has(item.id))];
      nextCursor = result.nextCursor;
    } catch { failed = true; }
    finally { loadingMore = false; }
  }
  async function loadDetail(id: string) {
    const ticket = ++detailTicket;
    detailLoading = !detail || detail.id !== id; detailFailed = false;
    try {
      const result = await botApi<BotServiceRequestDetail>(endpoint, { command: 'service_request', nodeId, requestId: id });
      if (ticket === detailTicket && selectedId === id) detail = result;
    } catch { if (ticket === detailTicket) detailFailed = true; }
    finally { if (ticket === detailTicket) detailLoading = false; }
  }
  function open(id: string) { selectedId = id; detail = null; void loadDetail(id); }

  $effect(() => {
    void workspaceId; void nodeId; void filter;
    untrack(() => { loading = true; failed = false; items = []; nextCursor = null; void reload(); });
  });
  $effect(() => {
    const channel = `dm:${nodeId}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { void refreshHead(); if (selectedId) void loadDetail(selectedId); }, 400);
    };
    const onMessage = (event: Event) => { if ((event as CustomEvent<{ channel?: string }>).detail?.channel === channel) schedule(); };
    const clock = setInterval(() => { if (document.visibilityState === 'visible') now = Date.now(); }, 30_000);
    window.addEventListener('orkestrai:channel-message', onMessage);
    window.addEventListener('orkestrai:bots-changed', schedule);
    window.addEventListener('orkestrai:bots-reconnected', schedule);
    return () => {
      clearTimeout(timer); clearInterval(clock);
      window.removeEventListener('orkestrai:channel-message', onMessage);
      window.removeEventListener('orkestrai:bots-changed', schedule);
      window.removeEventListener('orkestrai:bots-reconnected', schedule);
    };
  });

  const IN_PROGRESS: BotServiceState[] = ['received', 'acknowledged', 'stage', 'finalizing'];
  function stateLabel(item: Pick<BotServiceRequest, 'state' | 'stage' | 'stages'>) {
    switch (item.state) {
      case 'stage': return m['bots.request_state_stage']({ stage: item.stage ?? 1, total: item.stages ?? 1 });
      case 'received': return m['bots.request_state_received']();
      case 'acknowledged': return m['bots.request_state_acknowledged']();
      case 'finalizing': return m['bots.request_state_finalizing']();
      case 'completed': return m['bots.request_state_completed']();
      case 'failed': return m['bots.request_state_failed']();
      case 'cancelled': return m['bots.request_state_cancelled']();
      case 'stopped': return m['bots.request_state_stopped']();
      default: return m['bots.request_state_unanswered']();
    }
  }
  function tone(state: BotServiceState) {
    if (state === 'completed') return 'success';
    if (state === 'failed') return 'danger';
    if (IN_PROGRESS.includes(state)) return 'info';
    return 'muted';
  }
  function stageLabel(value: BotServiceStageAcceptance) {
    return { accepted: m['bots.stage_accepted'](), working: m['bots.stage_working'](), waiting: m['bots.stage_waiting'](),
      not_started: m['bots.stage_not_started'](), failed: m['bots.stage_failed'](), withdrawn: m['bots.stage_withdrawn']() }[value];
  }
  function stageTone(value: BotServiceStageAcceptance) { return value === 'accepted' ? 'success' : value === 'failed' ? 'danger' : value === 'working' || value === 'waiting' ? 'info' : 'muted'; }
  function deliveryLabel(value: BotServiceDelivery) {
    return { pending: m['bots.request_delivery_pending'](), sent: m['bots.request_delivery_sent'](), uncertain: m['bots.request_delivery_uncertain'](),
      cancelled: m['bots.request_delivery_cancelled'](), in_app: m['bots.request_delivery_in_app']() }[value];
  }
  function deliveryTone(value: BotServiceDelivery) { return value === 'sent' ? 'success' : value === 'uncertain' || value === 'cancelled' ? 'warning' : 'muted'; }
  function cardStatus(status: string) {
    return status === 'todo' ? m['tasks.col_todo']() : status === 'doing' ? m['tasks.col_doing']() : status === 'done' ? m['tasks.col_done']()
      : status === 'blocked' ? m['control_center.state_blocked']() : status;
  }
  function viaLabel(origin: BotServiceOrigin) {
    return origin.via === 'whatsapp' ? 'WhatsApp' : origin.via === 'telegram' ? 'Telegram' : origin.via === 'slack' ? 'Slack' : m['bots.requests_via_app']();
  }
  /** Same readable fallback the Channels tab uses when the account's chat list is not loaded. */
  function chatName(origin: BotServiceOrigin) {
    if (!origin.chatId) return null;
    const known = chatNames[origin.chatId];
    if (known) return known;
    if (origin.via === 'whatsapp' && origin.chatId.endsWith('@s.whatsapp.net')) return `+${origin.chatId.split('@')[0]}`;
    if (origin.via === 'whatsapp' && origin.chatId.endsWith('@g.us')) return m['bots.route_group_unnamed']();
    return origin.chatId;
  }
  function who(origin: BotServiceOrigin) {
    if (origin.kind === 'owner') return m['bots.requests_origin_owner']();
    return origin.sender ?? (origin.kind === 'trusted' ? m['bots.requests_origin_trusted']() : m['bots.requests_origin_customer']());
  }
  function where(origin: BotServiceOrigin) {
    return [viaLabel(origin), chatName(origin), origin.kind === 'trusted' && origin.sender ? m['bots.requests_origin_trusted']() : null].filter(Boolean).join(' · ');
  }
  function time(value: string) {
    const date = new Date(value);
    const today = new Date(now).toDateString() === date.toDateString();
    return new Intl.DateTimeFormat(getLocale(), today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
  }
  function duration(item: BotServiceRequest) {
    const parts = elapsedParts(item.startedAt, item.finishedAt ? Date.parse(item.finishedAt) : Math.max(now, Date.parse(item.updatedAt)));
    return parts ? elapsedLabel(parts) : '';
  }
  const fileHref = (path: string) => `/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/fs/raw?path=${encodeURIComponent(path)}`;
  const boardHref = (id: string) => `/canvas?workspace=${encodeURIComponent(workspaceId)}&node=${encodeURIComponent(id)}`;
</script>

<section class="desk" aria-labelledby="bot-requests-heading" data-testid="bot-service-desk">
  <header class="desk-head">
    <div class="head-text">
      <h3 id="bot-requests-heading">{m['bots.requests_title']()}</h3>
      <p class="hint">{m['bots.requests_hint']()}</p>
    </div>
    <SegmentedControl size="sm" label={m['bots.requests_filter_label']()} value={filter} onValueChange={value => (filter = value)} options={filters} />
  </header>

  {#if loading}
    <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.loading']()}</p>
  {:else if failed && !items.length}
    <div class="card state"><p role="alert">{m['bots.requests_load_failed']()}</p><Button size="sm" variant="outline" onclick={() => { loading = true; void reload(); }}>{m['chat.load_retry']()}</Button></div>
  {:else if !items.length}
    <div class="card empty">
      <span class="empty-icon" aria-hidden="true"><Inbox size={18} /></span>
      <div><h4>{filter === 'all' ? m['bots.requests_empty']() : m['bots.requests_empty_filter']()}</h4>{#if filter === 'all'}<p class="hint">{m['bots.requests_empty_hint']()}</p>{/if}</div>
      {#if nextCursor}<Button size="sm" variant="outline" disabled={loadingMore} onclick={() => void more()}>{m['bots.requests_load_more']()}</Button>{/if}
    </div>
  {:else}
    <ul class="card list" aria-live="polite">
      {#each items as item (item.id)}
        <li>
          <button type="button" class="row" aria-label={`${m['bots.requests_open']()}: ${who(item.origin)}, ${stateLabel(item)}`} onclick={() => open(item.id)} data-testid="bot-service-request" data-state={item.state}>
            <span class="origin-icon" aria-hidden="true">{#if item.origin.kind === 'owner'}<UserRound size={15} />{:else if item.origin.kind === 'trusted'}<ShieldCheck size={15} />{:else}<MessageSquare size={15} />{/if}</span>
            <span class="row-main">
              <span class="row-top">
                <b class="who">{who(item.origin)}</b>
                <span class="where">{where(item.origin)}</span>
                {#if item.workflow}<Badge variant="outline" class="flow-badge">{item.workflow.name}</Badge>{/if}
              </span>
              {#if item.preview}<span class="preview">{item.preview}{item.truncated ? '…' : ''}</span>{/if}
              {#if item.result?.text}<span class="result"><CornerDownRight size={12} aria-hidden="true" /><span>{item.result.text}{item.result.truncated ? '…' : ''}</span></span>{/if}
              <span class="meta">
                <span>{m['bots.requests_started_at']({ time: time(item.startedAt) })}</span>
                <span aria-hidden="true">·</span><span class="num">{m['bots.requests_duration']({ duration: duration(item) })}</span>
                {#if !item.workflow}<span aria-hidden="true">·</span><span>{m['bots.requests_direct']()}</span>{/if}
                {#if item.attachments}<span aria-hidden="true">·</span><span class="num"><Paperclip size={11} aria-hidden="true" class="inline" /> {m['bots.requests_attachments']({ count: item.attachments })}</span>{/if}
                {#if item.result?.files.length}<span aria-hidden="true">·</span><span class="num"><FileText size={11} aria-hidden="true" class="inline" /> {item.result.files.length}</span>{/if}
              </span>
            </span>
            <span class="pill {tone(item.state)}">{stateLabel(item)}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if failed}<p class="hint" role="alert">{m['bots.requests_load_failed']()}</p>{/if}
    {#if nextCursor}
      <div class="more"><Button size="sm" variant="outline" disabled={loadingMore} onclick={() => void more()}>{#if loadingMore}<LoaderCircle size={14} class="animate-spin" />{/if}{m['bots.requests_load_more']()}</Button>{#if filter !== 'all'}<p class="hint">{m['bots.requests_look_further']()}</p>{/if}</div>
    {/if}
  {/if}
</section>

<Sheet.Root open={sheetOpen} onOpenChange={value => { if (!value) { selectedId = null; detail = null; } }}>
  <Sheet.Content side="right" class="flex w-full max-w-[520px] flex-col gap-0 border-[var(--app-border)] bg-[var(--app-surface)] p-0 text-[var(--app-text)] sm:max-w-[520px]" data-testid="bot-service-request-detail">
    <Sheet.Header class="shrink-0 gap-1 border-b border-[var(--app-border)] pb-3 pl-5 pr-12 pt-4 text-left">
      <Sheet.Title class="text-[15px] font-semibold text-[var(--app-text)]">{m['bots.request_detail_title']()}</Sheet.Title>
      <Sheet.Description class="text-[12px] text-[var(--app-text-muted)]">
        {#if detail}{who(detail.origin)} · {where(detail.origin)} · {m['bots.requests_started_at']({ time: time(detail.startedAt) })}{/if}
      </Sheet.Description>
    </Sheet.Header>
    <div class="sheet-body">
      {#if detailLoading}
        <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.loading']()}</p>
      {:else if detailFailed && !detail}
        <p class="hint" role="alert">{m['bots.request_detail_failed']()}</p>
        <Button size="sm" variant="outline" onclick={() => selectedId && void loadDetail(selectedId)}>{m['chat.load_retry']()}</Button>
      {:else if detail}
        <div class="summary">
          <span class="pill {tone(detail.state)}">{stateLabel(detail)}</span>
          {#if detail.workflow}<Badge variant="outline">{detail.workflow.name}</Badge>{:else}<span class="hint">{m['bots.requests_direct']()}</span>{/if}
          <span class="hint num">{m['bots.requests_duration']({ duration: duration(detail) })}</span>
          <span class="hint">{m['bots.requests_updated_at']({ time: time(detail.updatedAt) })}</span>
        </div>
        {#if detail.state === 'stopped'}<p class="hint">{m['bots.request_state_stopped_hint']()}</p>{/if}
        {#if detail.state === 'unanswered'}<p class="hint">{m['bots.request_state_unanswered_hint']()}</p>{/if}

        <section class="block" aria-labelledby="request-message-heading">
          <h4 id="request-message-heading">{m['bots.request_detail_message']()}</h4>
          {#if detail.body}<p class="text">{detail.body}</p>{/if}
          {#if detail.truncated}<p class="hint">{m['bots.request_detail_truncated']()}</p>{/if}
          {#if detail.attachments}<p class="hint num"><Paperclip size={12} aria-hidden="true" class="inline" /> {m['bots.requests_attachments']({ count: detail.attachments })}</p>{/if}
        </section>

        {#if detail.stageList.length}
          <section class="block" aria-labelledby="request-stages-heading">
            <h4 id="request-stages-heading">{m['bots.request_detail_stages']()}</h4>
            <ol class="stages">
              {#each detail.stageList as stage (stage.index)}
                <li>
                  <span class="stage-index num" aria-hidden="true">{stage.index}</span>
                  <div class="stage-main">
                    <div class="stage-top"><b>{stage.agentTitle ?? m['bots.request_detail_agent_removed']()}</b><span class="pill {stageTone(stage.acceptance)}">{stageLabel(stage.acceptance)}</span></div>
                    {#if stage.cardStatus}<p class="hint">{m['bots.request_detail_card']({ status: cardStatus(stage.cardStatus) })}{stage.archived ? ` · ${m['bots.request_detail_card_archived']()}` : ''}</p>{/if}
                    {#if stage.criteria}<p class="criteria"><span>{m['bots.request_detail_criteria']()}:</span> {stage.criteria}</p>{/if}
                  </div>
                </li>
              {/each}
            </ol>
          </section>
          <section class="block" aria-labelledby="request-ack-heading">
            <h4 id="request-ack-heading">{m['bots.request_detail_ack']()}</h4>
            {#if detail.acknowledgment}
              {#if detail.acknowledgment.text}<p class="text">{detail.acknowledgment.text}</p>{/if}
              <span class="pill {deliveryTone(detail.acknowledgment.delivery)}">{deliveryLabel(detail.acknowledgment.delivery)}</span>
            {:else}<p class="hint">{m['bots.request_detail_no_ack']()}</p>{/if}
          </section>
        {/if}

        <section class="block" aria-labelledby="request-answer-heading">
          <h4 id="request-answer-heading">{m['bots.request_detail_answer']()}</h4>
          {#if detail.answer}
            {#if detail.answer.text}<p class="text">{detail.answer.text}</p>{/if}
            {#if detail.answer.truncated}<p class="hint">{m['bots.request_detail_truncated']()}</p>{/if}
            {#if detail.answer.files.length}
              <ul class="files" aria-label={m['bots.requests_files']()}>
                {#each detail.answer.files as file (file.path)}<li><a href={fileHref(file.path)} target="_blank" rel="noopener noreferrer"><FileText size={13} aria-hidden="true" />{file.name}</a></li>{/each}
              </ul>
            {/if}
            <span class="pill {deliveryTone(detail.answer.delivery)}">{deliveryLabel(detail.answer.delivery)}</span>
          {:else}<p class="hint">{m['bots.request_detail_no_answer']()}</p>{/if}
        </section>

        {#if detail.failureNotice}
          <section class="block" aria-labelledby="request-failure-heading">
            <h4 id="request-failure-heading">{m['bots.request_detail_failure']()}</h4>
            {#if detail.failureNotice.text}<p class="text">{detail.failureNotice.text}</p>{/if}
          </section>
        {/if}
      {/if}
    </div>
    {#if detail}
      <footer class="sheet-actions">
        {#if detail.boardNodeId && detail.stageList.some(stage => stage.taskId)}<Button size="sm" variant="outline" href={boardHref(detail.boardNodeId)}><KanbanSquare size={14} />{m['bots.request_detail_open_board']()}</Button>{/if}
        {#if onOpenChat}<Button size="sm" variant="outline" onclick={() => { selectedId = null; detail = null; onOpenChat?.(); }}><MessagesSquare size={14} />{m['bots.request_detail_open_chat']()}</Button>{/if}
      </footer>
    {/if}
  </Sheet.Content>
</Sheet.Root>

<style>
  .desk { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; }
  .desk-head { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; }
  .head-text { display: grid; gap: 4px; min-width: 0; flex: 1 1 260px; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  h4 { margin: 0; font-size: 13px; font-weight: 600; }
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .num { font-variant-numeric: tabular-nums; }
  .card { border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .state, .empty { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 18px; font-size: 13px; }
  .empty-icon { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: var(--app-hover); color: var(--app-text-soft); }
  .empty > div { display: grid; flex: 1; gap: 4px; min-width: 0; }
  .list { display: grid; grid-template-columns: minmax(0, 1fr); margin: 0; padding: 4px; list-style: none; }
  .list li + li { border-top: 1px solid var(--app-border); }
  .row { display: flex; width: 100%; min-width: 0; align-items: flex-start; gap: 12px; border: 0; border-radius: 9px; padding: 12px 14px; color: inherit; text-align: left; background: transparent; cursor: pointer; transition: background-color 120ms ease; }
  .row:hover { background: var(--app-hover); }
  .row:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
  .origin-icon { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--app-hover); color: var(--app-text-soft); }
  .row-main { display: grid; flex: 1; min-width: 0; gap: 4px; }
  .row-top { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
  .who { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
  .where { font-size: 12px; color: var(--app-text-muted); }
  :global(.flow-badge) { max-width: 200px; font-size: 11px !important; }
  .preview, .result span { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; font-size: 13px; line-height: 1.45; overflow-wrap: anywhere; }
  .result { display: flex; gap: 6px; align-items: flex-start; color: var(--app-text-soft); }
  .result :global(svg) { flex: none; margin-top: 4px; }
  .result span { font-size: 12px; }
  .meta { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 11px; color: var(--app-text-muted); }
  .pill { flex: none; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 500; line-height: 16px; white-space: nowrap; background: var(--app-hover); color: var(--app-text-soft); font-variant-numeric: tabular-nums; }
  .pill.success { background: var(--app-success-soft); color: var(--app-success); }
  .pill.danger { background: var(--app-danger-soft); color: var(--app-danger); }
  .pill.info { background: var(--app-info-soft); color: var(--app-info); }
  .pill.warning { background: var(--app-warning-soft); color: var(--app-warning); }
  .more { display: grid; justify-items: start; gap: 6px; }
  .sheet-body { display: grid; align-content: start; grid-template-columns: minmax(0, 1fr); flex: 1; min-height: 0; gap: 18px; overflow-y: auto; padding: 18px 20px 24px; }
  .summary { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .block { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: start; gap: 8px; }
  .text { margin: 0; width: 100%; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; background: var(--app-surface-subtle); font-size: 13px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .stages { display: grid; width: 100%; gap: 8px; margin: 0; padding: 0; list-style: none; }
  .stages li { display: flex; gap: 10px; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; }
  .stage-index { display: grid; flex: none; place-items: center; width: 22px; height: 22px; border-radius: 999px; background: var(--app-hover); font-size: 11px; font-weight: 600; }
  .stage-main { display: grid; flex: 1; min-width: 0; gap: 4px; }
  .stage-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; font-size: 13px; }
  .criteria { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); overflow-wrap: anywhere; }
  .criteria span { color: var(--app-text-muted); }
  .files { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .files a { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--app-text); text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere; }
  .sheet-actions { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--app-border); }
  @media (max-width: 640px) { .row { padding: 10px; gap: 10px; } .origin-icon { display: none; } }
</style>
