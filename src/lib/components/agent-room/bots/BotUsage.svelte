<script lang="ts">
  import { untrack } from 'svelte';
  import { LoaderCircle } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import { botApi } from './bot-api.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import { BOT_TURN_KINDS, type BotTurnKind, type BotUsageSummary, type BotUsageWindowId } from '$lib/modules/agent-room/contracts/schemas/bot-service-desk.schema.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, nodeId }: { workspaceId: string; nodeId: string } = $props();
  let summary = $state<BotUsageSummary | null>(null), loading = $state(true), failed = $state(false);
  let windowId = $state<BotUsageWindowId>('24h');
  let generation = 0;
  const current = $derived(summary?.windows.find(item => item.window === windowId) ?? null);
  const windows = $derived([
    { value: '24h' as const, label: m['bots.usage_window_24h']() },
    { value: '7d' as const, label: m['bots.usage_window_7d']() },
    { value: '30d' as const, label: m['bots.usage_window_30d']() },
  ]);
  const kindLabels: Record<BotTurnKind, () => string> = {
    owner: () => m['bots.usage_kind_owner'](), public: () => m['bots.usage_kind_public'](), workflow_ack: () => m['bots.usage_kind_workflow_ack'](),
    workflow: () => m['bots.usage_kind_workflow'](), routine: () => m['bots.usage_kind_routine'](), group: () => m['bots.usage_kind_group'](), other: () => m['bots.usage_kind_other'](),
  };
  const kinds = $derived(current ? BOT_TURN_KINDS.filter(kind => current.byKind[kind] > 0).map(kind => ({ kind, label: kindLabels[kind](), count: current.byKind[kind] })) : []);

  async function load() {
    const ticket = ++generation;
    try {
      const result = await botApi<BotUsageSummary>(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`, { command: 'usage', nodeId });
      if (ticket === generation) { summary = result; failed = false; }
    } catch { if (ticket === generation) failed = true; }
    finally { if (ticket === generation) loading = false; }
  }
  $effect(() => {
    void workspaceId; void nodeId;
    untrack(() => { summary = null; loading = true; failed = false; void load(); });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = `dm:${nodeId}`;
    // Counters change with each message; one read per burst of live events is enough.
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 1_500); };
    const onMessage = (event: Event) => { if ((event as CustomEvent<{ channel?: string }>).detail?.channel === channel) schedule(); };
    window.addEventListener('orkestrai:channel-message', onMessage);
    window.addEventListener('orkestrai:bots-reconnected', schedule);
    return () => { clearTimeout(timer); window.removeEventListener('orkestrai:channel-message', onMessage); window.removeEventListener('orkestrai:bots-reconnected', schedule); };
  });

  const number = (value: number) => new Intl.NumberFormat(getLocale()).format(value);
  const compact = (value: number) => new Intl.NumberFormat(getLocale(), value >= 100_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value);
  const date = (value: string) => new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
</script>

<section class="card" aria-labelledby="bot-usage-heading" data-testid="bot-usage">
  <header class="head">
    <div class="head-text">
      <h3 id="bot-usage-heading">{m['bots.usage_title']()}</h3>
      <p class="hint">{m['bots.usage_hint']()}</p>
    </div>
    <SegmentedControl size="sm" label={m['bots.usage_window_label']()} value={windowId} onValueChange={value => (windowId = value)} options={windows} />
  </header>
  {#if loading}
    <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.loading']()}</p>
  {:else if failed && !summary}
    <div class="failed"><p class="hint" role="alert">{m['bots.usage_load_failed']()}</p><Button size="sm" variant="outline" onclick={() => { loading = true; void load(); }}>{m['chat.load_retry']()}</Button></div>
  {:else if current}
    <dl class="metrics">
      <div><dt>{m['bots.usage_conversations']()}</dt><dd>{number(current.conversations)}</dd></div>
      <div><dt>{m['bots.usage_messages_in']()}</dt><dd>{number(current.messagesIn)}</dd></div>
      <div><dt>{m['bots.usage_messages_out']()}</dt><dd>{number(current.messagesOut)}</dd></div>
      <div><dt>{m['bots.usage_turns']()}</dt><dd>{number(current.turns)}</dd>{#if current.failedTurns}<span class="sub">{m['bots.usage_failed_turns']({ count: number(current.failedTurns) })}</span>{/if}</div>
      <div>
        <dt>{m['bots.usage_input_tokens']()}</dt>
        {#if current.inputTokens === null}<dd class="unknown" data-testid="bot-usage-unknown">{current.turns ? m['bots.usage_not_reported']() : '—'}</dd>
        {:else}<dd>{compact(current.inputTokens)}</dd>{#if current.cachedInputTokens !== null}<span class="sub">{m['bots.usage_cached']({ count: compact(current.cachedInputTokens) })}</span>{/if}{/if}
      </div>
      <div>
        <dt>{m['bots.usage_output_tokens']()}</dt>
        {#if current.outputTokens === null}<dd class="unknown">{current.turns ? m['bots.usage_not_reported']() : '—'}</dd>{:else}<dd>{compact(current.outputTokens)}</dd>{/if}
      </div>
    </dl>
    {#if current.reportedTurns > 0 && current.reportedTurns < current.turns}<p class="hint">{m['bots.usage_partial']({ reported: number(current.reportedTurns), turns: number(current.turns) })}</p>{/if}
    {#if kinds.length}
      <div class="kinds" aria-label={m['bots.usage_by_kind']()}>
        <span class="kinds-label">{m['bots.usage_by_kind']()}</span>
        {#each kinds as item (item.kind)}<span class="kind">{item.label} <b>{number(item.count)}</b></span>{/each}
      </div>
    {:else}<p class="hint">{m['bots.usage_no_turns']()}</p>{/if}
    {#if summary && !summary.metered}<p class="hint" data-testid="bot-usage-unmetered">{m['bots.usage_terminal_hint']()}</p>{/if}
    <p class="hint footnote">{summary?.firstRecordAt ? m['bots.usage_since']({ date: date(summary.firstRecordAt), days: summary.retentionDays }) : m['bots.usage_none_yet']({ days: summary?.retentionDays ?? 90 })}</p>
  {/if}
</section>

<style>
  .card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 10px; }
  .head-text { display: grid; flex: 1 1 200px; gap: 4px; min-width: 0; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .failed { display: grid; justify-items: start; gap: 8px; }
  .metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 10px; margin: 0; }
  .metrics > div { display: grid; align-content: start; gap: 2px; min-width: 0; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; }
  dt { font-size: 11px; color: var(--app-text-muted); }
  dd { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -.01em; font-variant-numeric: tabular-nums; }
  dd.unknown { font-size: 12px; font-weight: 500; line-height: 1.4; color: var(--app-text-soft); }
  .sub { font-size: 11px; color: var(--app-text-muted); font-variant-numeric: tabular-nums; }
  .kinds { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; }
  .kinds-label { color: var(--app-text-muted); }
  .kind { padding: 2px 8px; border-radius: 999px; background: var(--app-hover); color: var(--app-text-soft); font-size: 11px; }
  .kind b { color: var(--app-text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .footnote { font-size: 11px; }
</style>
