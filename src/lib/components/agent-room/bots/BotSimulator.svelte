<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { ArrowUp, CircleAlert, Clock, FlaskConical, LoaderCircle, RotateCcw, ShieldAlert, TriangleAlert, Workflow } from '@lucide/svelte';
  import * as Sheet from '$lib/components/ui/sheet';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Switch } from '$lib/components/ui/switch';
  import BotTranscript from './BotTranscript.svelte';
  import { botApi } from './bot-api.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import * as m from '$lib/paraglide/messages.js';
  import { publicReviewReason } from './review-reason.js';

  type Stage = { index: number; nodeId: string; title: string; instructions: string; taskId: string | null };
  type Run = { name: string; command: string | null; state: string; simulation: 'dry_run' | 'full' | null; simulatedStop: boolean; acknowledged: boolean; stages: Stage[] };
  type Transcript = {
    bindingId: string | null; prefix: string; closed: { key: string; opensAt: string | null } | null;
    ready: { structured: boolean; publicRole: boolean; publicWorkflows: number };
    messages: ChannelMessage[]; runs: Record<string, Run>; deliveries: Record<string, string>;
  };
  const REVIEW_CODES = ['BOT_PUBLIC_OUTPUT_BLOCKED', 'BOT_PUBLIC_ARTIFACT_DENIED', 'BOT_PUBLIC_REPLY_UNAPPROVED'];

  /** "Testar como cliente": the bot's real public pipeline with an in-app transcript. */
  let { workspaceId, bot }: { workspaceId: string; bot: PersonalBotSummary } = $props();
  let open = $state(false), loading = $state(false), sending = $state(false), resetting = $state(false), error = $state('');
  let transcript = $state<Transcript | null>(null);
  let draft = $state(''), senderName = $state(''), prefix = $state(''), runWorkflows = $state(false), ignored = $state('');
  let generation = 0, reloadTimer: ReturnType<typeof setTimeout> | undefined;
  const scope = $derived(`${workspaceId}:${bot.id}`);
  const url = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`);
  const messages = $derived(transcript?.messages ?? []);
  const replied = $derived(new Set(messages.filter(message => message.authorKind === 'agent' && message.replyToId).map(message => message.replyToId!)));
  const pending = $derived.by(() => {
    const last = messages.findLast(message => message.authorKind === 'external');
    if (!last || replied.has(last.id)) return false;
    return !last.meta.modelFailure && !last.meta.publicBotBlocked && !last.meta.businessHoursClosed && !transcript?.runs[last.id]?.simulatedStop;
  });

  // Each bot has its own test chat; switching bots never carries a draft over.
  $effect(() => {
    void scope;
    untrack(() => { generation++; transcript = null; draft = ''; ignored = ''; error = ''; runWorkflows = false; prefix = ''; senderName = m['bots.simulator_sender_default'](); if (open) void load(); });
  });

  async function load() {
    const ticket = ++generation, id = bot.id;
    if (!transcript) loading = true;
    try {
      const result = await botApi<Transcript>(url, { command: 'simulator_transcript', nodeId: id });
      if (ticket !== generation || id !== bot.id) return;
      transcript = result; error = '';
      if (!prefix && result.prefix) prefix = result.prefix;
    } catch { if (ticket === generation) error = m['bots.simulator_load_failed'](); }
    finally { if (ticket === generation) loading = false; }
  }
  function schedule() { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => { if (open) void load(); }, 250); }

  onMount(() => {
    const onMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ workspaceId?: string; channel?: string; message?: ChannelMessage }>).detail;
      if (open && detail?.workspaceId === workspaceId && detail.channel === `dm:${bot.id}` && detail.message?.meta?.simulation === true) schedule();
    };
    const onChanged = () => { if (open) schedule(); };
    window.addEventListener('orkestrai:channel-message', onMessage);
    window.addEventListener('orkestrai:bots-changed', onChanged);
    // Live frames normally arrive first; this only covers a dropped connection while waiting.
    const poll = setInterval(() => { if (open && pending && document.visibilityState === 'visible') void load(); }, 5_000);
    return () => { clearTimeout(reloadTimer); clearInterval(poll); window.removeEventListener('orkestrai:channel-message', onMessage); window.removeEventListener('orkestrai:bots-changed', onChanged); };
  });

  function openChanged(value: boolean) { open = value; if (value) void load(); }

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    sending = true; error = ''; ignored = '';
    try {
      const result = await botApi<{ ignored: 'prefix' | null }>(url, { command: 'simulator_send', nodeId: bot.id, body,
        senderName: senderName.trim().slice(0, 60), prefix: prefix.trim().slice(0, 80), runWorkflows });
      draft = '';
      if (result.ignored === 'prefix') ignored = prefix.trim();
      await load();
    } catch (failure) {
      error = failure instanceof Error && failure.message === 'BOT_PUBLIC_STRUCTURED_REQUIRED' ? m['bots.simulator_not_structured']() : m['bots.simulator_error']();
    } finally { sending = false; }
  }

  async function reset() {
    if (resetting) return;
    resetting = true; error = ''; ignored = '';
    try { await botApi(url, { command: 'simulator_reset', nodeId: bot.id }); transcript = null; await load(); }
    catch { error = m['bots.simulator_error'](); }
    finally { resetting = false; }
  }

  function opensAt(value: string | null): string {
    return value ? new Date(value).toLocaleString(getLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  }
  type Consult = { title: string; question: string; answer: string | null; failed: boolean };
  /** Owner-only view of the questions this bot put to its colleagues for this message. */
  function consults(message: ChannelMessage): Consult[] {
    const value = message.meta.colleagueConsults;
    return Array.isArray(value) ? value.flatMap(item => item && typeof item === 'object' && typeof item.title === 'string' && typeof item.question === 'string'
      ? [{ title: item.title.slice(0, 80), question: item.question.slice(0, 400), answer: typeof item.answer === 'string' ? item.answer.slice(0, 1200) : null, failed: item.failed === true }] : []).slice(0, 6) : [];
  }
  type External = { name: string; question: string; answer: string | null; status: string };
  /** Owner-only view of the questions this bot posted to third-party bots for this message. */
  function externals(message: ChannelMessage): External[] {
    const value = message.meta.externalConsults;
    return Array.isArray(value) ? value.flatMap(item => item && typeof item === 'object' && typeof item.name === 'string' && typeof item.question === 'string'
      ? [{ name: item.name.slice(0, 60), question: item.question.slice(0, 400), answer: typeof item.answer === 'string' ? item.answer.slice(0, 1200) : null, status: String(item.status ?? '') }] : []).slice(0, 4) : [];
  }
  function externalLabel(item: External): string {
    return item.status === 'answered' ? m['bots.simulator_external_answered']({ name: item.name }) : item.status === 'no_answer' ? m['bots.simulator_external_no_answer']({ name: item.name })
      : item.status === 'blocked' ? m['bots.simulator_external_blocked']({ name: item.name }) : item.status === 'waiting' ? m['bots.simulator_external_waiting']({ name: item.name })
        : m['bots.simulator_external_failed']({ name: item.name });
  }
  function reviewBlocked(message: ChannelMessage): boolean {
    return REVIEW_CODES.includes(String(message.meta.modelFailureCode ?? ''));
  }
  function deliveryLabel(state: string | undefined): string {
    return state === 'accepted' ? m['bots.simulator_shown_here']() : state === 'cancelled' || state === 'uncertain' ? m['bots.simulator_blocked_delivery']() : m['bots.simulator_queued']();
  }
</script>

{#snippet details(message: ChannelMessage)}
  {#if message.authorKind === 'external'}
    {@const run = transcript?.runs[message.id]}
    <div class="tags">
      <Badge variant="outline" title={m['bots.simulator_public_hint']()}>{m['bots.simulator_public_badge']()}</Badge>
      {#if run}<Badge variant="secondary"><Workflow aria-hidden="true" />{m['bots.simulator_workflow']({ name: run.name || run.command || '—' })}</Badge>{/if}
      {#if reviewBlocked(message)}<Badge variant="destructive" title={m['bots.simulator_review_blocked_hint']()}><ShieldAlert aria-hidden="true" />{m['bots.simulator_review_blocked']()}</Badge>{/if}
      {#if message.meta.businessHoursClosed}<Badge variant="outline"><Clock aria-hidden="true" />{message.meta.businessHoursHeld ? m['bots.simulator_held_badge']() : m['bots.simulator_closed_badge']()}</Badge>{/if}
    </div>
    {#if message.meta.publicBotBlocked}<p class="note danger" role="alert">{m['bots.simulator_no_public_role']()}</p>
    {:else if message.meta.modelFailure && !reviewBlocked(message)}<p class="note danger" role="alert">{m['bots.simulator_failed']()}</p>
    {:else if reviewBlocked(message) && publicReviewReason(message.meta)}<p class="note danger" role="status">{publicReviewReason(message.meta)}</p>{/if}
    {#if externals(message).length}
      <div class="run consults" data-testid="bot-simulator-externals">
        <p>{m['bots.simulator_externals']()}</p>
        <ol>{#each externals(message) as item, index (index)}<li><strong>{externalLabel(item)}</strong><span>{item.question}</span>{#if item.answer}<span class="answer">{item.answer}</span>{/if}</li>{/each}</ol>
      </div>
    {/if}
    {#if consults(message).length}
      <div class="run consults" data-testid="bot-simulator-consults">
        <p>{m['bots.simulator_consults']()}</p>
        <ol>{#each consults(message) as consult, index (index)}<li><strong>{consult.failed ? m['bots.simulator_consult_failed']({ name: consult.title }) : m['bots.simulator_consulted']({ name: consult.title })}</strong><span>{consult.question}</span>{#if consult.answer}<span class="answer">{consult.answer}</span>{/if}</li>{/each}</ol>
      </div>
    {/if}
    {#if run?.simulation === 'dry_run'}
      <div class="run" data-testid="bot-simulator-run">
        {#if run.simulatedStop}
          <p>{m['bots.simulator_dry_run']()}</p>
          <ol>{#each run.stages as stage (stage.index)}<li><strong>{stage.title || m['bots.simulator_stage_agent']()}</strong><span>{stage.instructions}</span></li>{/each}</ol>
        {:else}<p>{m['bots.simulator_dry_run_pending']()}</p>{/if}
      </div>
    {:else if run?.simulation === 'full'}
      <div class="run full"><p>{m['bots.simulator_full_run']({ done: String(run.stages.filter(stage => stage.taskId).length), total: String(run.stages.length) })}</p></div>
    {/if}
  {:else if message.authorKind === 'agent'}
    <div class="tags">
      {#if message.meta.businessHoursNotice || message.meta.operationalFailure}<Badge variant="outline">{m['bots.simulator_fixed_notice']()}</Badge>{/if}
      <span class="delivery">{deliveryLabel(transcript?.deliveries[message.id])}</span>
    </div>
  {/if}
{/snippet}

<Button size="sm" variant="outline" class="gap-1.5" onclick={() => openChanged(true)} data-testid="bot-simulator-open" aria-label={m['bots.simulator_open']()} title={m['bots.simulator_open']()}>
  <FlaskConical size={14} aria-hidden="true" /><span class="max-sm:sr-only">{m['bots.simulator_open']()}</span>
</Button>

<Sheet.Root {open} onOpenChange={openChanged}>
  <Sheet.Content side="right" class="flex w-full max-w-[520px] flex-col gap-0 border-[var(--app-border)] bg-[var(--app-surface)] p-0 text-[var(--app-text)] sm:max-w-[520px]" data-testid="bot-simulator">
    <Sheet.Header class="shrink-0 gap-1 border-b border-[var(--app-border)] pb-3 pl-5 pr-12 pt-4 text-left">
      <div class="flex min-w-0 items-center gap-2">
        <Sheet.Title class="truncate text-[14px] font-semibold text-[var(--app-text)]">{m['bots.simulator_open']()}</Sheet.Title>
        <Badge variant="secondary">{m['bots.simulator_badge']()}</Badge>
      </div>
      <Sheet.Description class="text-pretty text-[12px] leading-[1.5] text-[var(--app-text-muted)]">{m['bots.simulator_hint']()}</Sheet.Description>
      {#if bot.safety.externalConsults?.length}<p class="note warning" role="note">{m['bots.simulator_external_real']()}</p>{/if}
    </Sheet.Header>

    <div class="settings" role="group" aria-label={m['bots.simulator_settings']()}>
      <div class="fields">
        <label class="field"><span>{m['bots.simulator_sender']()}</span><Input bind:value={senderName} maxlength={60} disabled={sending} /></label>
        <label class="field"><span>{m['bots.simulator_prefix']()}</span><Input bind:value={prefix} maxlength={80} placeholder="#bot" disabled={sending} /></label>
      </div>
      <p class="hint">{m['bots.simulator_prefix_hint']()}</p>
      <div class="toggle">
        <div class="min-w-0"><label for={`simulator-run-${bot.id}`}>{m['bots.simulator_run_workflows']()}</label><p class="hint">{m['bots.simulator_run_workflows_hint']()}</p></div>
        <Switch id={`simulator-run-${bot.id}`} checked={runWorkflows} disabled={sending} onCheckedChange={(value: boolean) => (runWorkflows = value)} aria-label={m['bots.simulator_run_workflows']()} />
      </div>
      {#if runWorkflows}<p class="note warning" role="alert"><TriangleAlert size={14} aria-hidden="true" />{m['bots.simulator_run_workflows_warning']()}</p>{/if}
    </div>

    {#if transcript && !transcript.ready.structured}<p class="banner danger" role="alert"><CircleAlert size={14} aria-hidden="true" />{m['bots.simulator_not_structured']()}</p>
    {:else if transcript && !transcript.ready.publicRole}<p class="banner danger" role="alert"><CircleAlert size={14} aria-hidden="true" />{m['bots.simulator_no_public_role']()}</p>{/if}
    {#if transcript?.closed}<p class="banner" role="status"><Clock size={14} aria-hidden="true" />{m['bots.simulator_closed']()}{#if transcript.closed.opensAt} · {opensAt(transcript.closed.opensAt)}{/if}</p>{/if}

    {#if loading && !transcript}
      <div class="loading"><LoaderCircle class="animate-spin" size={18} /></div>
    {:else}
      <BotTranscript {workspaceId} {messages} botTitle={bot.title} ownerLabel={m['bots.takeover_you']()} empty={m['bots.simulator_empty']()} mine="external" label={m['bots.simulator_open']()} {details} />
    {/if}

    <div class="composer-area">
      {#if pending}<p class="status" role="status"><LoaderCircle class="animate-spin" size={13} aria-hidden="true" />{m['bots.simulator_waiting']()}</p>{/if}
      {#if ignored}<p class="note" role="status">{m['bots.simulator_ignored']({ prefix: ignored })}</p>{/if}
      {#if error}<p class="note danger" role="alert">{error}</p>{/if}
      <form class="composer" onsubmit={event => { event.preventDefault(); void send(); }}>
        <Textarea bind:value={draft} rows={2} maxlength={4000} placeholder={m['bots.simulator_placeholder']()} aria-label={m['bots.simulator_placeholder']()} disabled={sending}
          onkeydown={(event: KeyboardEvent) => { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void send(); } }} />
        <Button type="submit" size="icon" disabled={sending || !draft.trim()} aria-label={m['bots.simulator_send']()} title={m['bots.simulator_send']()}>
          {#if sending}<LoaderCircle class="animate-spin" size={15} />{:else}<ArrowUp size={15} />{/if}
        </Button>
      </form>
      <div class="footer">
        <Button size="sm" variant="ghost" class="gap-1.5" disabled={resetting || sending || !transcript?.bindingId} onclick={() => void reset()}><RotateCcw size={13} aria-hidden="true" />{m['bots.simulator_reset']()}</Button>
      </div>
    </div>
  </Sheet.Content>
</Sheet.Root>

<style>
  .settings { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 14px 20px; border-bottom: 1px solid var(--app-border); }
  .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(180px, 100%), 1fr)); gap: 10px; }
  .field { display: grid; gap: 4px; font-size: 12px; font-weight: 500; color: var(--app-text-soft); }
  .toggle { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; padding-top: 4px; }
  .toggle label { font-size: 13px; font-weight: 500; }
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .note { display: flex; align-items: flex-start; gap: 6px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .note.danger { color: var(--app-danger); }
  .note.warning { padding: 8px 10px; border-radius: 8px; background: var(--app-warning-soft); color: var(--app-warning); }
  .banner { display: flex; align-items: flex-start; gap: 8px; margin: 12px 20px 0; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); background: var(--app-canvas); }
  .banner.danger { color: var(--app-danger); }
  .banner :global(svg), .note :global(svg) { flex: none; margin-top: 2px; }
  .loading { display: grid; flex: 1; place-items: center; color: var(--app-text-muted); }
  .tags { display: flex; max-width: 92%; flex-wrap: wrap; align-items: center; justify-content: inherit; gap: 4px; }
  .delivery { font-size: 11px; color: var(--app-text-muted); }
  .run { max-width: 92%; padding: 10px 12px; border: 1px dashed var(--app-border); border-radius: 10px; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .run p { margin: 0; }
  .run ol { display: grid; gap: 6px; margin: 8px 0 0; padding-left: 18px; }
  .run li { display: grid; gap: 2px; }
  .run li span { color: var(--app-text-muted); overflow-wrap: anywhere; }
  .run li span.answer { color: var(--app-text-soft); white-space: pre-line; }
  .composer-area { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 12px 16px 12px; border-top: 1px solid var(--app-border); }
  .status { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; color: var(--app-text-muted); }
  .composer { display: flex; align-items: flex-end; gap: 8px; }
  .composer :global(textarea) { min-height: 44px; max-height: 160px; resize: vertical; font-size: 13px; }
  .footer { display: flex; justify-content: flex-start; }
</style>
