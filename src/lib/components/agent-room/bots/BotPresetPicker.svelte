<script lang="ts">
  import { PenLine, Check } from '@lucide/svelte';
  import BotMascot from '../BotMascot.svelte';
  import { PRESET_AVATARS } from '$lib/modules/agent-room/domain/bot-avatar.js';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { listBotPresets } from '$lib/modules/agent-room/domain/bot-presets.js';
  import type { BotPresetId } from '$lib/modules/agent-room/domain/bot-preset-types.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import * as m from '$lib/paraglide/messages.js';
  import BotImportFileButton from './BotImportFileButton.svelte';

  let { value, onValueChange, onImportFile, importError = '' }: { value: BotPresetId | 'custom'; onValueChange: (id: BotPresetId | 'custom') => void;
    onImportFile?: (file: File) => void; importError?: string } = $props();
  let query = $state('');
  const presets = $derived(listBotPresets(getLocale()));
  const searchText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase(getLocale());
  const visible = $derived(presets.filter(item => searchText(`${item.name} ${item.description}`).includes(searchText(query.trim()))));
</script>

<div class="flex flex-col gap-3 md:min-h-0 border-b border-[var(--app-border)] bg-[var(--app-bg)]/40 p-4 md:border-r md:border-b-0" data-testid="bot-preset-picker">
  <div class="flex items-center justify-between gap-2">
    <h3 class="text-sm font-medium">{m['bots.preset_heading']()}</h3>
    <span class="text-xs tabular-nums text-[var(--app-text-muted)]">{presets.length}</span>
  </div>
  <Input type="search" bind:value={query} placeholder={m['bots.preset_search']()} aria-label={m['bots.preset_search']()} />
  <div class="grid max-h-[200px] min-h-0 auto-rows-max grid-cols-2 content-start gap-1.5 overflow-y-auto pr-1 md:max-h-none md:flex-1 md:grid-cols-1" role="group" aria-label={m['bots.preset_heading']()}>
    {#each visible as preset (preset.id)}
      <Button type="button" variant={value === preset.id ? 'secondary' : 'ghost'}
        class="h-auto min-h-10 items-center justify-start gap-2.5 whitespace-normal px-2 py-1.5 text-left"
        aria-label={preset.name} aria-description={preset.description} title={preset.description} aria-pressed={value === preset.id} onclick={() => onValueChange(preset.id)}>
        <BotMascot avatar={PRESET_AVATARS[preset.id]} size={26} />
        <span class="min-w-0 flex-1 text-sm leading-snug">{preset.name}</span>
        {#if value === preset.id}<Check class="size-3.5 shrink-0" />{/if}
      </Button>
    {/each}
    {#if !visible.length}<p class="col-span-full p-2 text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.preset_empty']()}</p>{/if}
  </div>
  <Button type="button" variant={value === 'custom' ? 'secondary' : 'outline'} class="h-auto justify-start gap-2 whitespace-normal py-2"
    aria-pressed={value === 'custom'} onclick={() => onValueChange('custom')}><PenLine size={15} />{m['bots.preset_custom']()}</Button>
  {#if onImportFile}<BotImportFileButton onFile={onImportFile} error={importError} />{/if}
</div>
