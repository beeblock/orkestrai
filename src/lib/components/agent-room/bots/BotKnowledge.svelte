<script lang="ts">
  import { untrack } from 'svelte';
  import { getCsrfToken } from '@beeblock/svelar/http';
  import { CircleAlert, FileSpreadsheet, FileText, LoaderCircle, RotateCw, ShieldCheck, Trash2, Upload, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Badge } from '$lib/components/ui/badge';
  import { Progress } from '$lib/components/ui/progress';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import { BOT_KNOWLEDGE_ACCEPT } from '$lib/modules/agent-room/contracts/schemas/bot-knowledge.schema.js';
  import { BOT_KNOWLEDGE_LIMITS, botKnowledgeExtension, type BotKnowledgeFileSummary, type BotKnowledgeOverview } from '$lib/modules/agent-room/domain/bot-knowledge.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import { localeState } from '$lib/i18n/locale.svelte.js';
  import { botApi } from './bot-api.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, bot }: { workspaceId: string; bot: PersonalBotSummary } = $props();
  type PendingUpload = { key: string; name: string; progress: number; error: string };
  let overview = $state<BotKnowledgeOverview | null>(null), loading = $state(true), failed = $state(false);
  let uploads = $state<PendingUpload[]>([]), dragging = $state(false), dragDepth = 0;
  let pendingRemoval = $state<BotKnowledgeFileSummary | null>(null), busyFile = $state(''), actionError = $state('');
  let picker = $state<HTMLInputElement | null>(null);
  let generation = 0, refreshed = $state(0);
  const limits = $derived(overview?.limits ?? BOT_KNOWLEDGE_LIMITS);
  const files = $derived(overview?.files ?? []);
  const uploading = $derived(uploads.some(item => !item.error));
  const commands = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/bots`);

  function bytes(value: number) {
    const format = (amount: number, unit: string) => `${new Intl.NumberFormat(localeState.current, { maximumFractionDigits: amount < 10 ? 1 : 0 }).format(amount)} ${unit}`;
    return value < 1024 * 1024 ? format(Math.max(value, 1) / 1024, 'KB') : format(value / (1024 * 1024), 'MB');
  }
  const count = (value: number) => new Intl.NumberFormat(localeState.current).format(value);

  async function load(id = bot.id) {
    const ticket = ++generation;
    try {
      const next = await botApi<BotKnowledgeOverview>(commands, { command: 'knowledge_list', nodeId: id });
      if (ticket !== generation) return;
      overview = next; failed = false;
    } catch { if (ticket === generation) failed = true; }
    finally { if (ticket === generation) { loading = false; refreshed += 1; } }
  }

  // A different bot gets its own list; stale responses for the previous bot are ignored.
  $effect(() => {
    const id = bot.id;
    void workspaceId;
    untrack(() => { overview = null; loading = true; failed = false; uploads = []; actionError = ''; void load(id); });
  });

  // Extraction runs on the server; poll only while a file is still being read.
  // Every finished refresh (even a failed one) reschedules the next check.
  $effect(() => {
    void refreshed;
    if (!untrack(() => overview)?.files.some(file => file.status === 'processing')) return;
    const timer = setTimeout(() => void load(), 1500);
    return () => clearTimeout(timer);
  });

  function errorText(code: string, name: string) {
    if (code === 'BOT_KNOWLEDGE_TYPE') return m['bots.knowledge_error_type']({ name });
    if (code === 'BOT_KNOWLEDGE_FILE_SIZE') return m['bots.knowledge_error_size']({ name, max: bytes(limits.maxFileBytes) });
    if (code === 'BOT_KNOWLEDGE_LIMIT_FILES') return m['bots.knowledge_error_count']({ name, max: limits.maxFiles });
    if (code === 'BOT_KNOWLEDGE_LIMIT_TOTAL') return m['bots.knowledge_error_total']({ name, max: bytes(limits.maxTotalBytes) });
    if (code === 'BOT_KNOWLEDGE_DUPLICATE') return m['bots.knowledge_error_duplicate']({ name });
    if (code === 'BOT_KNOWLEDGE_EMPTY') return m['bots.knowledge_error_empty']({ name });
    if (code === 'BOT_KNOWLEDGE_PATH_DENIED') return m['bots.knowledge_error_path']({ name });
    return m['bots.knowledge_error_failed']({ name });
  }

  /** Same bounds as the server, so most mistakes are explained before any upload starts. */
  function precheck(file: File, accepted: { count: number; total: number }) {
    if (!botKnowledgeExtension(file.name)) return 'BOT_KNOWLEDGE_TYPE';
    if (!file.size) return 'BOT_KNOWLEDGE_EMPTY';
    if (file.size > limits.maxFileBytes) return 'BOT_KNOWLEDGE_FILE_SIZE';
    if (accepted.count >= limits.maxFiles) return 'BOT_KNOWLEDGE_LIMIT_FILES';
    if (accepted.total + file.size > limits.maxTotalBytes) return 'BOT_KNOWLEDGE_LIMIT_TOTAL';
    return '';
  }

  function send(file: File, item: PendingUpload, nodeId: string): Promise<string> {
    return new Promise(resolve => {
      // XHR reports upload progress; fetch cannot.
      const request = new XMLHttpRequest();
      request.open('POST', `${commands}/knowledge`);
      const csrf = getCsrfToken();
      if (csrf) request.setRequestHeader('X-CSRF-Token', csrf);
      request.responseType = 'json';
      request.timeout = 120_000;
      request.upload.onprogress = event => { if (event.lengthComputable) item.progress = Math.round(event.loaded / event.total * 100); };
      request.onload = () => {
        const code = (request.response as { error?: unknown } | null)?.error;
        resolve(request.status >= 200 && request.status < 300 ? '' : typeof code === 'string' ? code : 'BOT_KNOWLEDGE_FAILED');
      };
      request.onerror = request.ontimeout = () => resolve('BOT_KNOWLEDGE_FAILED');
      const body = new FormData();
      body.set('nodeId', nodeId);
      body.set('file', file);
      request.send(body);
    });
  }

  async function add(list: FileList | File[] | null | undefined) {
    const selected = [...(list ?? [])];
    if (!selected.length) return;
    const nodeId = bot.id;
    const accepted = { count: files.length, total: files.reduce((sum, file) => sum + file.size, 0) };
    for (const file of selected) {
      const item: PendingUpload = { key: crypto.randomUUID(), name: file.name, progress: 0, error: '' };
      uploads = [...uploads, item];
      const tracked = uploads.at(-1)!;
      const problem = precheck(file, accepted);
      const code = problem || await send(file, tracked, nodeId);
      if (nodeId !== bot.id) return;
      if (code) { tracked.error = errorText(code, file.name); continue; }
      accepted.count += 1; accepted.total += file.size;
      uploads = uploads.filter(entry => entry.key !== item.key);
      await load(nodeId);
    }
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    dragDepth = 0; dragging = false;
    void add(event.dataTransfer?.files);
  }

  async function reprocess(file: BotKnowledgeFileSummary) {
    busyFile = file.id; actionError = '';
    try { await botApi(commands, { command: 'knowledge_reprocess', nodeId: bot.id, fileId: file.id }); await load(); }
    catch { actionError = m['bots.knowledge_reprocess_failed'](); }
    finally { busyFile = ''; }
  }

  async function confirmRemove() {
    const file = pendingRemoval;
    pendingRemoval = null;
    if (!file) return;
    busyFile = file.id; actionError = '';
    try { await botApi(commands, { command: 'knowledge_remove', nodeId: bot.id, fileId: file.id }); await load(); }
    catch { actionError = m['bots.knowledge_remove_failed'](); }
    finally { busyFile = ''; }
  }

  function status(file: BotKnowledgeFileSummary): { label: string; tone: 'busy' | 'ok' | 'warn' | 'error'; detail: string } {
    if (file.status === 'processing') return { label: m['bots.knowledge_status_processing'](), tone: 'busy', detail: m['bots.knowledge_processing_hint']() };
    if (file.status === 'too_large') return { label: m['bots.knowledge_status_too_large'](), tone: 'error', detail: m['bots.knowledge_too_large_hint']({ max: count(limits.maxCachedCharacters) }) };
    if (file.status === 'failed') {
      const reasons: Record<string, () => string> = { empty: m['bots.knowledge_failure_empty'], unsupported: m['bots.knowledge_failure_unsupported'],
        encrypted: m['bots.knowledge_failure_encrypted'], timeout: m['bots.knowledge_failure_timeout'], secret: m['bots.knowledge_failure_secret'],
        missing: m['bots.knowledge_failure_missing'] };
      return { label: m['bots.knowledge_status_failed'](), tone: 'error', detail: (reasons[file.failure ?? ''] ?? m['bots.knowledge_failure_unreadable'])() };
    }
    if (file.partial) return { label: m['bots.knowledge_status_partial'](), tone: 'warn', detail: m['bots.knowledge_partial_hint']() };
    return { label: m['bots.knowledge_status_ready'](), tone: 'ok', detail: '' };
  }
</script>

<section class="knowledge-card" id="bot-knowledge" aria-labelledby="bot-knowledge-heading" data-testid="bot-knowledge">
  <header>
    <h3 id="bot-knowledge-heading">{m['bots.knowledge_title']()}</h3>
    <p>{m['bots.knowledge_hint']()}</p>
  </header>

  {#if bot.transport !== 'structured'}<p class="notice" role="note"><CircleAlert size={14} aria-hidden="true" />{m['bots.knowledge_native_required']()}</p>{/if}

  <div class="drop" role="group" aria-labelledby="bot-knowledge-heading" data-dragging={dragging || undefined} data-testid="bot-knowledge-drop"
    ondragenter={(event) => { event.preventDefault(); dragDepth += 1; dragging = true; }}
    ondragover={(event) => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; }}
    ondragleave={() => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dragging = false; }}
    ondrop={drop}>
    <span class="drop-icon" aria-hidden="true"><Upload size={18} /></span>
    <span class="drop-text">{dragging ? m['bots.knowledge_drop_active']() : m['bots.knowledge_drop']()}</span>
    <Button type="button" variant="outline" size="sm" disabled={files.length >= limits.maxFiles} onclick={() => picker?.click()}>{m['bots.knowledge_choose']()}</Button>
    <span class="hint">{m['bots.knowledge_types']({ size: bytes(limits.maxFileBytes), files: limits.maxFiles, total: bytes(limits.maxTotalBytes) })}</span>
    <input bind:this={picker} type="file" multiple accept={BOT_KNOWLEDGE_ACCEPT} hidden data-testid="bot-knowledge-input"
      onchange={(event) => { const input = event.currentTarget; void add(input.files).finally(() => { input.value = ''; }); }} />
  </div>

  {#if uploads.length}
    <ul class="uploads" aria-live="polite">
      {#each uploads as item (item.key)}
        <li class:error={!!item.error}>
          {#if item.error}
            <CircleAlert size={14} class="shrink-0" aria-hidden="true" /><span role="alert" class="min-w-0 flex-1">{item.error}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={m['bots.knowledge_dismiss']()} onclick={() => (uploads = uploads.filter(entry => entry.key !== item.key))}><X size={14} /></Button>
          {:else}
            <span class="upload-row"><LoaderCircle size={14} class="shrink-0 animate-spin" aria-hidden="true" /><span class="min-w-0 flex-1 truncate">{m['bots.knowledge_uploading']({ name: item.name })}</span><span class="pct">{item.progress}%</span></span>
            <Progress value={item.progress} max={100} aria-label={m['bots.knowledge_uploading']({ name: item.name })} />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if loading}
    <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.knowledge_loading']()}</p>
  {:else if failed && !overview}
    <div class="grid justify-items-start gap-2"><p class="hint" role="alert">{m['bots.knowledge_load_failed']()}</p><Button type="button" size="sm" variant="outline" onclick={() => { loading = true; void load(); }}>{m['chat.load_retry']()}</Button></div>
  {:else if files.length}
    <ul class="files" aria-label={m['bots.knowledge_list']()} data-testid="bot-knowledge-files">
      {#each files as file (file.id)}
        {@const state = status(file)}
        <li data-status={file.status}>
          <span class="icon" aria-hidden="true">{#if file.extension === 'csv'}<FileSpreadsheet size={15} />{:else}<FileText size={15} />{/if}</span>
          <span class="text">
            <b title={file.name}>{file.name}</b>
            <span class="meta">{[file.extension.toUpperCase(), bytes(file.size), file.pages ? m['bots.knowledge_pages']({ count: file.pages }) : null].filter(Boolean).join(' · ')}</span>
            {#if state.detail}<span class="detail" class:danger={state.tone === 'error'}>{state.detail}</span>{/if}
          </span>
          <Badge variant={state.tone === 'error' ? 'destructive' : state.tone === 'ok' ? 'outline' : 'secondary'} class="status" data-tone={state.tone}>
            {#if state.tone === 'busy'}<LoaderCircle class="animate-spin" aria-hidden="true" />{/if}{state.label}
          </Badge>
          <span class="actions">
            {#if file.status === 'failed' || file.status === 'too_large' || file.partial}
              <Button type="button" variant="ghost" size="sm" disabled={busyFile === file.id} aria-label={m['bots.knowledge_reprocess_named']({ name: file.name })} onclick={() => void reprocess(file)}><RotateCw size={14} />{m['bots.knowledge_reprocess']()}</Button>
            {/if}
            <Button type="button" variant="ghost" size="sm" class="text-[var(--app-danger)]" disabled={busyFile === file.id} aria-label={m['bots.knowledge_remove_named']({ name: file.name })} onclick={() => (pendingRemoval = file)}><Trash2 size={14} />{m['bots.knowledge_remove']()}</Button>
          </span>
        </li>
      {/each}
    </ul>
    <p class="hint usage">
      <span>{m['bots.knowledge_usage']({ files: overview!.usage.files, maxFiles: limits.maxFiles, bytes: bytes(overview!.usage.bytes), maxBytes: bytes(limits.maxTotalBytes) })}</span>
      <span>{m['bots.knowledge_characters']({ used: count(overview!.usage.characters), max: count(limits.maxCachedCharacters) })}</span>
    </p>
  {:else if !uploading}
    <p class="empty">{m['bots.knowledge_empty']()}</p>
  {/if}

  {#if actionError}<p role="alert" class="flex gap-2 text-sm text-[var(--app-danger)]"><CircleAlert size={16} class="mt-0.5 shrink-0" />{actionError}</p>{/if}
  <p class="privacy"><ShieldCheck size={14} aria-hidden="true" />{m['bots.knowledge_privacy']()}</p>
</section>

<AlertDialog.Root open={pendingRemoval !== null} onOpenChange={open => { if (!open) pendingRemoval = null; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{m['bots.knowledge_remove_title']({ name: pendingRemoval?.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{m['bots.knowledge_remove_body']()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer>
      <AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel>
      <AlertDialog.Action onclick={() => void confirmRemove()}>{m['bots.knowledge_remove']()}</AlertDialog.Action>
    </AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<style>
  .knowledge-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); scroll-margin-top: 16px; }
  header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  header p, .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .notice { display: flex; align-items: flex-start; gap: 8px; margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .notice :global(svg) { margin-top: 2px; flex: none; }
  .drop { display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 8px; padding: 20px 16px; border: 1px dashed var(--app-border); border-radius: 10px; text-align: center; transition: border-color 120ms ease, background-color 120ms ease; }
  .drop[data-dragging] { border-color: var(--app-accent); background: var(--app-accent-soft); }
  .drop-icon { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 10px; background: var(--app-hover); color: var(--app-text-soft); }
  .drop-text { font-size: 13px; font-weight: 500; }
  ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 0; list-style: none; }
  .uploads li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; font-size: 12px; }
  .uploads li.error { display: flex; align-items: center; gap: 8px; color: var(--app-danger); }
  .upload-row { display: flex; min-width: 0; align-items: center; gap: 8px; }
  .pct { flex: none; font-variant-numeric: tabular-nums; color: var(--app-text-muted); }
  .files li { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: 10px 12px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; }
  .icon { display: grid; flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--app-hover); color: var(--app-text-soft); }
  .text { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1 1 200px; min-width: 0; gap: 2px; }
  .text b { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .meta, .detail { font-size: 12px; line-height: 1.45; color: var(--app-text-muted); overflow-wrap: anywhere; }
  .detail.danger { color: var(--app-danger); }
  .files :global(.status) { flex: none; }
  .files :global(.status[data-tone='ok']) { color: var(--app-success); border-color: color-mix(in srgb, var(--app-success) 40%, transparent); }
  .actions { display: flex; flex: none; flex-wrap: wrap; gap: 2px; margin-left: auto; }
  .usage { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; font-variant-numeric: tabular-nums; }
  .empty { margin: 0; padding: 16px; border: 1px dashed var(--app-border); border-radius: 10px; font-size: 13px; line-height: 1.5; color: var(--app-text-muted); }
  .privacy { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding-top: 12px; border-top: 1px solid var(--app-border); font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
  .privacy :global(svg) { margin-top: 2px; flex: none; color: var(--app-success); }
</style>
