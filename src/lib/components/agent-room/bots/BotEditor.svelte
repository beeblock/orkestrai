<script lang="ts">
  import { untrack, tick } from 'svelte';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod } from 'sveltekit-superforms/adapters';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as Select from '$lib/components/ui/select';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Button } from '$lib/components/ui/button';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import { CircleAlert, LoaderCircle } from '@lucide/svelte';
  import ModelCombobox from '../canvas/ModelCombobox.svelte';
  import { personalBotEditorSchema, type PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { AgentModelOption, ProviderProfile } from '$lib/modules/agent-room/domain/types.js';
  import { botApi, type BotProviderOption } from './bot-api.js';
  import * as m from '$lib/paraglide/messages.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import { composeBotInstructions, getBotPreset } from '$lib/modules/agent-room/domain/bot-presets.js';
  import type { BotPresetId } from '$lib/modules/agent-room/domain/bot-preset-types.js';
  import BotPresetPicker from './BotPresetPicker.svelte';
  import { botWorkflowsRequireNative } from '$lib/modules/agent-room/domain/bot-workflows.js';
  import BotWorkflowEditor from './BotWorkflowEditor.svelte';
  import BotSafetyEditor from './BotSafetyEditor.svelte';
  import AgentRuntimeDialog from '../canvas/AgentRuntimeDialog.svelte';
  let workflowAgents = $state<Array<{ id: string; title: string }>>([]);
  $effect(() => { const controller = new AbortController(); void botApi<{ workflowAgents?: Array<{ id: string; title: string }> }>(`/api/agent-room/workspaces/${workspaceId}/bots`, undefined, controller.signal).then(result => { if (!controller.signal.aborted) workflowAgents = result.workflowAgents ?? []; }).catch(() => {}); return () => controller.abort(); });

  let { workspaceId, providers, bot = null, focusWorkflow = false, onSaved, onClose }: {
    workspaceId: string; providers: BotProviderOption[]; bot?: PersonalBotSummary | null; focusWorkflow?: boolean;
    onSaved: (bot: PersonalBotSummary) => void; onClose: () => void;
  } = $props();
  let originalSettings: Record<string, unknown> | null = null;
  let saving = $state(false), error = $state(''), models = $state<AgentModelOption[]>([]), profiles = $state<ProviderProfile[]>([]);
  let metadataLoading = $state(false);
  let runtimeOpen = $state(false), safetyOpen = $state(false);
  let safetyBot = $state<PersonalBotSummary | null>(null);
  let advanced = $state(false);
  let formElement = $state<HTMLFormElement | null>(null);
  $effect(() => { if (!focusWorkflow || !formElement) return; void tick().then(() => formElement?.querySelector<HTMLElement>('[data-testid="bot-workflow-editor"]')?.scrollIntoView({ block: 'start' })); });
  let selectedPreset = $state<BotPresetId | 'custom'>('assistant');
  let titleEdited = $state(false);
  let providerEfforts = $state<string[]>([]);
  const form = superForm(defaults(zod(personalBotEditorSchema)), {
    SPA: true, dataType: 'json', validators: zod(personalBotEditorSchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving) return;
      saving = true; error = '';
      try {
        const { personality, rules, workflow: _legacyWorkflow, ...settings } = validated.data;
        const instructions = bot ? settings.instructions : composeBotInstructions({ purpose: settings.instructions, personality, rules }, getLocale());
        const result = await botApi<PersonalBotSummary>(`/api/agent-room/workspaces/${workspaceId}/bots`, {
          command: bot ? 'update' : 'create', ...(bot ? { nodeId: bot.id } : {}),
          settings: bot ? Object.fromEntries(Object.entries({ ...settings, instructions }).filter(([key, value]) =>
            JSON.stringify(value ?? null) !== JSON.stringify(originalSettings?.[key] ?? null))) : { ...settings, instructions, ...(!bot ? { publicRole: instructions, presetLocale: getLocale(), ...(selectedPreset !== 'custom' ? { presetId: selectedPreset } : {}) } : {}) },
        });
        onSaved(result);
      } catch (failure) {
        const code = failure instanceof Error ? failure.message : '';
        error = code === 'BOT_WORKFLOW_NATIVE_REQUIRED' ? m['bots.flows_native']() : code === 'BOT_CONFIGURATION_BUSY' ? m['bots.edit_busy']() : code === 'BOT_CONFIGURATION_CHANGED' ? m['bots.edit_changed']() : code === 'BOT_WORKFLOW_ACTIVE' ? m['bots.workflow_edit_active']() : code === 'BOT_WORKFLOW_TARGET_INVALID' ? m['bots.workflow_target_invalid']() : code === 'AGENT_TRANSPORT_REQUIRES_SLEEP' ? m['bots.sleep_before_edit']()
          : code === 'BOT_ACCOUNT_CHANGE_USE_PROFILE_SWITCH' ? m['bots.account_change']() : m['bots.error']();
      } finally { saving = false; }
    },
  });
  const { form: data, enhance, errors } = form;
  const nativeWorkflows = $derived(botWorkflowsRequireNative($data.workflows));
  $effect(() => { if (nativeWorkflows) untrack(() => { $data.transport = 'structured'; }); });
  let initialized = false;
  $effect(() => {
    if (initialized) return;
    initialized = true;
    advanced = focusWorkflow;
    const preset = bot ? null : getBotPreset('assistant', getLocale());
    const initial = { title: bot?.title ?? preset?.name ?? '', instructions: bot?.instructions ?? preset?.purpose ?? '',
      personality: preset?.personality ?? '', rules: preset?.rules ?? '', provider: bot?.provider ?? providers[0]?.id ?? '',
      model: bot?.model ?? null, effort: bot?.effort ?? null, profileId: bot?.profileId ?? null, transport: bot?.transport ?? 'structured', workflows: (bot?.workflows ?? (bot?.workflow ? [bot.workflow] : [])).map(plan => ({ ...plan, steps: plan.steps.map(step => ({ ...step })) })) };
    originalSettings = $state.snapshot(initial); data.set(initial);
  });
  async function editPersonality() {
    if (!bot || saving) return;
    try {
      const snapshot = await botApi<{ bots: PersonalBotSummary[] }>(`/api/agent-room/workspaces/${workspaceId}/bots`);
      safetyBot = snapshot.bots.find(item => item.id === bot.id) ?? null;
      safetyOpen = Boolean(safetyBot);
    } catch { error = m['bots.error'](); }
  }
  function selectPreset(id: BotPresetId | 'custom') {
    if (id === selectedPreset) return;
    selectedPreset = id;
    const preset = id === 'custom' ? null : getBotPreset(id, getLocale());
    if (!$data.title.trim() || !titleEdited) $data.title = preset?.name ?? '';
    $data.instructions = preset?.purpose ?? '';
    $data.personality = preset?.personality ?? '';
    $data.rules = preset?.rules ?? '';
  }
  // Superforms publishes the whole form store when any field changes. Depend
  // on the scalar provider value so editing a name cannot reload metadata and
  // disable Save between pointerdown and click.
  const providerId = $derived($data.provider);
  $effect(() => {
    const initial = providers[0]?.id;
    if (!initial) return;
    untrack(() => { if (!$data.provider) $data.provider = bot?.provider ?? initial; });
  });
  const provider = $derived(providers.find(item => item.id === providerId));
  const selectedModel = $derived(models.find(item => item.value === $data.model));
  const efforts = $derived(selectedModel?.efforts ?? providerEfforts);
  $effect(() => {
    const id = providerId;
    const workspace = workspaceId;
    if (!id) return;
    const controller = new AbortController();
    untrack(() => { metadataLoading = true; models = []; profiles = []; });
    void Promise.all([
      botApi<{ models: AgentModelOption[]; efforts: string[] }>(`/api/agent-room/workspaces/${workspace}/bots?providerId=${encodeURIComponent(id)}`, undefined, controller.signal),
      botApi<ProviderProfile[]>(`/api/agent-room/provider-profiles?providerId=${encodeURIComponent(id)}`, undefined, controller.signal),
    ]).then(([status, accounts]) => {
      if (controller.signal.aborted) return;
      models = status.models ?? []; providerEfforts = status.efforts ?? [];
      profiles = accounts;
    }).catch(() => { if (!controller.signal.aborted) error = m['bots.error'](); })
      .finally(() => { if (!controller.signal.aborted) metadataLoading = false; });
    return () => controller.abort();
  });
</script>

<Dialog.Root open onOpenChange={value => !value && onClose()}>
  <Dialog.Content class={`flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 ${bot ? 'sm:max-w-[620px]' : 'sm:max-w-[900px]'}`}>
    <Dialog.Header class="shrink-0 p-5 pr-10">
      <Dialog.Title>{bot ? m['bots.edit']() : m['bots.create']()}</Dialog.Title>
      <Dialog.Description>{bot ? m['bots.instructions_hint']() : m['bots.preset_hint']()}</Dialog.Description>
    </Dialog.Header>
    <form bind:this={formElement} use:enhance class="flex min-h-0 flex-col overflow-hidden" data-testid="bot-editor">
      <div class={`grid min-h-0 flex-1 overflow-y-auto ${!bot ? 'md:grid-cols-[250px_minmax(0,1fr)] md:overflow-hidden' : ''}`}>
      {#if !bot}<BotPresetPicker value={selectedPreset} onValueChange={selectPreset} />{/if}
      <div class="min-h-0 space-y-4 p-5 pt-1 md:overflow-y-auto">
      {#if !bot}<div class="space-y-1 text-xs text-[var(--app-text-muted)]" aria-live="polite">
        <p class="font-medium">{selectedPreset === 'custom' ? m['bots.preset_custom']() : m['bots.preset_selected']({ name: getBotPreset(selectedPreset, getLocale()).name })}</p>
        <p class="leading-relaxed">{selectedPreset === 'custom' ? m['bots.preset_custom_hint']() : getBotPreset(selectedPreset, getLocale()).description}</p>
      </div>{/if}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} oninput={() => (titleEdited = true)} maxlength={48} required /></label>
      {#if $errors.title}<p class="text-sm text-[var(--app-danger)]">{$errors.title}</p>{/if}
      {#if !bot}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.purpose']()}<Textarea name="instructions" bind:value={$data.instructions} rows={3} maxlength={3000} placeholder={m['bots.purpose_example']()} required /></label>
      <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.purpose_public_hint']()}</p>
      {#if $errors.instructions}<p class="text-sm text-[var(--app-danger)]">{$errors.instructions}</p>{/if}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.personality']()}<Textarea name="personality" bind:value={$data.personality} rows={2} maxlength={1200} /></label>
      {#if $errors.personality}<p class="text-sm text-[var(--app-danger)]">{$errors.personality}</p>{/if}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.rules']()}<Textarea name="rules" bind:value={$data.rules} rows={3} maxlength={1600} /></label>
      {#if $errors.rules}<p class="text-sm text-[var(--app-danger)]">{$errors.rules}</p>{/if}
      <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.preset_permissions_hint']()}</p>
      {/if}
      {#if bot}
        <label class="grid gap-1.5 text-sm font-medium">{m['bots.instructions']()}<Textarea name="instructions" bind:value={$data.instructions} rows={5} maxlength={24000} required /></label>
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.edit_live_hint']()}</p>
        {#if $errors.instructions}<p class="text-sm text-[var(--app-danger)]">{$errors.instructions}</p>{/if}
        <Button type="button" variant="outline" size="sm" disabled={saving} onclick={() => void editPersonality()}>{m['bots.edit_personality']()}</Button>
      {/if}
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.provider']()}</span>
          <Select.Root type="single" value={$data.provider} onValueChange={value => { $data.provider = value; $data.model = null; $data.effort = null; $data.profileId = null; }}>
            <Select.Trigger class="w-full" aria-label={m['bots.provider']()}>{provider?.displayName ?? m['bots.provider']()}</Select.Trigger>
            <Select.Content>{#each providers as option}<Select.Item value={option.id}>{option.displayName}</Select.Item>{/each}</Select.Content>
          </Select.Root>
        </div>
        <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.profile']()}</span>
          <Select.Root type="single" value={$data.profileId ?? '__default__'} onValueChange={value => ($data.profileId = value === '__default__' ? null : value)}>
            <Select.Trigger class="w-full" aria-label={m['bots.profile']()}><span class="truncate">{profiles.find(item => item.id === $data.profileId)?.name ?? m['bots.default_profile']()}</span></Select.Trigger>
            <Select.Content><Select.Item value="__default__">{m['bots.default_profile']()}</Select.Item>{#each profiles as account}<Select.Item value={account.id}>{account.name}</Select.Item>{/each}</Select.Content>
          </Select.Root>
        </div>
      </div>
      <Button type="button" variant="ghost" size="sm" class="justify-start" aria-expanded={advanced} onclick={() => (advanced = !advanced)}>{m['bots.advanced']()}</Button>
      {#if advanced}
      <BotWorkflowEditor bind:value={$data.workflows} agents={workflowAgents} excludedId={bot?.id} />
      {#if nativeWorkflows}<p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_native']()}</p>{/if}
      {#if $errors.workflows}<p class="text-sm text-[var(--app-danger)]" role="alert">{m['bots.workflow_invalid']()}</p>{/if}
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.model']()}</span>
          <ModelCombobox value={$data.model ?? ''} options={models} defaultLabel={m['bots.default_model']()} searchPlaceholder={m['bots.search_models']()} emptyLabel={m['bots.no_models']()} ariaLabel={m['bots.model']()} onValueChange={value => { $data.model = value || null; $data.effort = null; }} />
        </div>
        <div class="grid gap-1.5"><span class="text-sm font-medium">{m['bots.effort']()}</span>
          <Select.Root type="single" value={$data.effort ?? '__default__'} onValueChange={value => ($data.effort = value === '__default__' ? null : value)}>
            <Select.Trigger class="w-full" aria-label={m['bots.effort']()}>{$data.effort ?? m['bots.default_model']()}</Select.Trigger>
            <Select.Content><Select.Item value="__default__">{m['bots.default_model']()}</Select.Item>{#each efforts as effort}<Select.Item value={effort}>{effort}</Select.Item>{/each}</Select.Content>
          </Select.Root>
        </div>
      </div>
      <div class="grid gap-2 border-t border-[var(--app-border)] pt-4">
        <span class="text-sm font-medium">{m['bots.transport']()}</span>
        <SegmentedControl fill label={m['bots.transport']()} value={$data.transport} onValueChange={value => ($data.transport = value)} options={[
          { value: 'structured', label: provider?.transportName ?? m['bots.structured']() }, { value: 'terminal', label: m['bots.terminal'](), disabled: nativeWorkflows },
        ]} />
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.transport_hint']()}</p>
      </div>
      {/if}
      {#if error}<p class="flex gap-2 text-sm text-[var(--app-danger)]" role="alert"><CircleAlert size={16} />{error}</p>{/if}
      </div>
      </div>
      <Dialog.Footer class="mx-0 mt-0 mb-0 shrink-0 border-t border-[var(--app-border)] p-4">
        {#if bot}<Button variant="ghost" type="button" class="sm:mr-auto" disabled={saving} onclick={() => (runtimeOpen = true)}>{m['bots.runtime_controls']()}</Button>{/if}
        <Button variant="outline" type="button" onclick={onClose}>{m['bots.cancel']()}</Button>
        <Button type="submit" disabled={saving || metadataLoading || !$data.provider}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>

{#if bot && runtimeOpen}<AgentRuntimeDialog open {workspaceId} nodeId={bot.id} onChanged={() => {}} onClose={() => (runtimeOpen = false)} />{/if}
{#if safetyOpen && safetyBot}<BotSafetyEditor {workspaceId} bot={safetyBot} onSaved={() => (safetyOpen = false)} onClose={() => (safetyOpen = false)} />{/if}
