<script lang="ts">
  import { CircleAlert, Download, LoaderCircle, LockKeyhole } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { BotTransferDocument } from '$lib/modules/agent-room/contracts/schemas/bot-transfer.schema.js';
  import { botApi } from './bot-api.js';
  import { downloadBotTransferFile } from './bot-transfer-client.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, bot }: { workspaceId: string; bot: PersonalBotSummary } = $props();
  let exporting = $state(false), error = $state(''), done = $state('');

  async function exportBot() {
    if (exporting) return;
    exporting = true; error = ''; done = '';
    try {
      // The server builds the file from an allowlist; the browser only saves what it returns.
      const result = await botApi<{ fileName: string; document: BotTransferDocument }>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'export', nodeId: bot.id });
      downloadBotTransferFile(result.fileName, result.document);
      done = m['bots.export_done']({ file: result.fileName });
    } catch (failure) {
      const code = failure instanceof Error ? failure.message : '';
      error = code === 'BOT_EXPORT_CONTAINS_SECRET' ? m['bots.export_secret']() : code === 'BOT_EXPORT_TOO_LARGE' ? m['bots.export_too_large']() : code === 'BOT_EXPORT_AGENT_MISSING' ? m['bots.export_agent_missing']()
        : code === 'BOT_EXPORT_AGENT_AMBIGUOUS' ? m['bots.export_agent_ambiguous']() : m['bots.export_failed']();
    } finally { exporting = false; }
  }
</script>

<section class="bot-card" aria-labelledby="bot-export-heading" data-testid="bot-export-card">
  <header><h3 id="bot-export-heading">{m['bots.export_title']()}</h3><p>{m['bots.export_hint']()}</p></header>
  <p class="bot-export-private"><LockKeyhole size={14} aria-hidden="true" class="mt-px shrink-0" /><span>{m['bots.export_private']()}</span></p>
  <dl class="bot-export-scope">
    <div><dt>{m['bots.export_included_label']()}</dt><dd>{m['bots.export_included']()}</dd></div>
    <div><dt>{m['bots.export_excluded_label']()}</dt><dd>{m['bots.export_excluded']()}</dd></div>
  </dl>
  {#if error}<p class="flex gap-2 text-sm text-[var(--app-danger)]" role="alert"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
  <div class="bot-export-actions">
    <span class="bot-export-status" role="status">{done}</span>
    <Button type="button" variant="outline" size="sm" disabled={exporting} onclick={() => void exportBot()} data-testid="bot-export-download">
      {#if exporting}<LoaderCircle class="animate-spin" size={15} />{:else}<Download size={15} />{/if}{m['bots.export_download']()}
    </Button>
  </div>
</section>

<style>
  .bot-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .bot-card header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .bot-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .bot-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .bot-export-private { display: flex; align-items: flex-start; gap: 8px; margin: 0; padding: 9px 12px; border: 1px solid var(--app-border); border-radius: 8px;
    background: var(--app-warning-soft); color: var(--app-text); font-size: 12px; line-height: 1.5; }
  .bot-export-scope { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin: 0; }
  .bot-export-scope div { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .bot-export-scope dt { font-size: 12px; font-weight: 600; color: var(--app-text-soft); }
  .bot-export-scope dd { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .bot-export-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
  .bot-export-status { margin-right: auto; min-width: 0; font-size: 12px; color: var(--app-text-soft); overflow-wrap: anywhere; }
</style>
