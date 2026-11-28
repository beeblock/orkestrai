<script lang="ts">
  import { FileUp } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import * as m from '$lib/paraglide/messages.js';

  /** Drops are handled by the enclosing dialog, so this only offers the picker and shows read errors. */
  let { onFile, error = '' }: { onFile: (file: File) => void; error?: string } = $props();
  let input = $state<HTMLInputElement | null>(null);
  function picked(event: Event) {
    const target = event.currentTarget as HTMLInputElement;
    const file = target.files?.[0];
    target.value = '';
    if (file) onFile(file);
  }
</script>

<div class="bot-import-entry">
  <Button type="button" variant="outline" class="h-auto justify-start gap-2 whitespace-normal py-2" onclick={() => input?.click()} data-testid="bot-import-file">
    <FileUp size={15} />{m['bots.import_file']()}
  </Button>
  <p class="bot-import-hint">{m['bots.import_drop_hint']()}</p>
  <input bind:this={input} type="file" accept=".json,application/json" class="sr-only" tabindex="-1" aria-hidden="true" onchange={picked} data-testid="bot-import-input" />
  {#if error}<p class="bot-import-error" role="alert">{error}</p>{/if}
</div>

<style>
  .bot-import-entry { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .bot-import-hint { margin: 0; padding: 0 2px; font-size: 11px; line-height: 1.45; color: var(--app-text-muted); }
  .bot-import-error { margin: 2px 0 0; padding: 0 2px; font-size: 12px; line-height: 1.45; color: var(--app-danger); }
</style>
