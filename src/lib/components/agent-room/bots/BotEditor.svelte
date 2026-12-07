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
  import { CircleAlert, LoaderCircle, Palette, ChevronDown } from '@lucide/svelte';
  import BotMascot, { MASCOT_COLORS } from '../BotMascot.svelte';
  import BotAvatarPicker from './BotAvatarPicker.svelte';
  import { PRESET_AVATARS, randomBotAvatar, type BotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';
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
  import BotImportPreview from './BotImportPreview.svelte';
  import { botTransferDropTarget, botTransferReadMessage, readBotTransferFile, type BotTransferFile } from './bot-transfer-client.js';

  /**
   * `dialog` keeps the original modal (creation and legacy entry points).
   * `section` renders one part of an existing bot inline, with its own save bar,
   * so the Bots page can place identity/model and workflows in separate tabs.
   */
  type EditorPart = 'all' | 'profile' | 'workflows';
  let { workspaceId, providers, bot = null, focusWorkflow = false, layout = 'dialog', part = 'all', onSaved, onClose = () => {} }: {
    workspaceId: string; providers: BotProviderOption[]; bot?: PersonalBotSummary | null; focusWorkflow?: boolean;
    layout?: 'dialog' | 'section'; part?: EditorPart;
    onSaved: (bot: PersonalBotSummary) => void; onClose?: () => void;
  } = $props();
  const showProfile = $derived(part !== 'workflows');
  const showWorkflows = $derived(part !== 'profile' && Boolean(bot));
  let workflowAgents = $state<Array<{ id: string; title: string }>>([]);
  $effect(() => {
    if (!showWorkflows) return;
    const controller = new AbortController();
    void botApi<{ workflowAgents?: Array<{ id: string; title: string }> }>(`/api/agent-room/workspaces/${workspaceId}/bots`, undefined, controller.signal)
      .then(result => { if (!controller.signal.aborted) workflowAgents = result.workflowAgents ?? []; }).catch(() => {});
    return () => controller.abort();
  });
  let originalSettings = $state.raw<Record<string, unknown> | null>(null);
  let saving = $state(false), error = $state(''), models = $state<AgentModelOption[]>([]), profiles = $state<ProviderProfile[]>([]);
  let metadataLoading = $state(false);
  let runtimeOpen = $state(false), safetyOpen = $state(false);
  let safetyBot = $state<PersonalBotSummary | null>(null);
  let advanced = $state(false);
  let formElement = $state<HTMLFormElement | null>(null);
  $effect(() => { if (layout !== 'dialog' || !focusWorkflow || !formElement) return; void tick().then(() => formElement?.querySelector<HTMLElement>('[data-testid="bot-workflow-editor"]')?.scrollIntoView({ block: 'start' })); });
  let selectedPreset = $state<BotPresetId | 'custom'>('assistant');
  let titleEdited = $state(false);
  let providerEfforts = $state<string[]>([]);
  // Layout and part are fixed for an editor instance. Several editors can be mounted on the Bots page at
  // once, so each needs its own form identity; inline sections stay open and keep their saved values.
  // Superforms broadcasts action results by ID, even after the submitting instance unmounts.
  const formInstanceId = crypto.randomUUID();
  function instanceOptions() { return { id: `bot-editor-${layout}-${part}-${formInstanceId}`, resetForm: layout === 'dialog' }; }
  const form = superForm(defaults(zod(personalBotEditorSchema)), {
    ...instanceOptions(),
    SPA: true, dataType: 'json', validators: zod(personalBotEditorSchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving) return;
      saving = true; error = '';
      try {
        const { personality, rules, workflow: _legacyWorkflow, ...settings } = validated.data;
        // New bots keep only the purpose as private instructions; the complete public-safe preset text becomes the
        // public role, which owner turns also receive as the bot's voice. This avoids the same text in two fields.
        const instructions = settings.instructions;
        const publicRole = bot ? undefined : composeBotInstructions({ purpose: settings.instructions, personality, rules }, getLocale());
        const result = await botApi<PersonalBotSummary>(`/api/agent-room/workspaces/${workspaceId}/bots`, {
          command: bot ? 'update' : 'create', ...(bot ? { nodeId: bot.id } : {}),
          settings: bot ? Object.fromEntries(Object.entries({ ...settings, instructions }).filter(([key, value]) =>
            JSON.stringify(value ?? null) !== JSON.stringify(originalSettings?.[key] ?? null))) : { ...settings, instructions, ...(!bot ? { publicRole, presetLocale: getLocale(), ...(selectedPreset !== 'custom' ? { presetId: selectedPreset } : {}) } : {}) },
        });
        // Inline sections stay mounted after saving: the saved values become the new baseline without
        // reloading models or accounts. Workflows adopt the server-assigned IDs returned by the save.
        // Superforms writes `validated.data` back into the form after this callback, so adjust that object.
        if (layout === 'section') {
          if (part === 'workflows' && Array.isArray(result?.workflows)) validated.data.workflows = result.workflows.map(plan => ({ ...plan, steps: plan.steps.map(step => ({ ...step })) }));
          originalSettings = JSON.parse(JSON.stringify(validated.data));
        }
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
  const profileKeys = ['title', 'instructions', 'provider', 'model', 'effort', 'profileId', 'transport', 'avatar'] as const;
  const dirty = $derived.by(() => {
    if (!originalSettings) return false;
    const keys: readonly string[] = part === 'workflows' ? ['workflows'] : part === 'profile' ? profileKeys : [...profileKeys, 'workflows'];
    const current = $data as Record<string, unknown>;
    return keys.some(key => JSON.stringify(current[key] ?? null) !== JSON.stringify(originalSettings?.[key] ?? null));
  });
  function discard() {
    if (!originalSettings || saving) return;
    error = '';
    data.set(structuredClone(originalSettings) as typeof $data);
  }
  let initialized = false;
  $effect(() => {
    if (initialized) return;
    initialized = true;
    advanced = focusWorkflow;
    const preset = bot ? null : getBotPreset('assistant', getLocale());
    const initial = { title: bot?.title ?? preset?.name ?? '', instructions: bot?.instructions ?? preset?.purpose ?? '',
      personality: preset?.personality ?? '', rules: preset?.rules ?? '', provider: bot?.provider ?? providers[0]?.id ?? '', avatar: bot?.avatar ?? PRESET_AVATARS.assistant,
      model: bot?.model ?? null, effort: bot?.effort ?? null, profileId: bot?.profileId ?? null, transport: bot?.transport ?? 'structured', workflows: (bot?.workflows ?? (bot?.workflow ? [bot.workflow] : [])).map(plan => ({ ...plan, steps: plan.steps.map(step => ({ ...step })) })) };
    originalSettings = $state.snapshot(initial); data.set(initial);
  });
  $effect(() => {
    const current = bot;
    if (layout !== 'section' || !current) return;
    const saved = { title: current.title, instructions: current.instructions, provider: current.provider,
      model: current.model ?? null, effort: current.effort ?? null, profileId: current.profileId ?? null,
      transport: current.transport, workflows: current.workflows ?? (current.workflow ? [current.workflow] : []), avatar: current.avatar };
    untrack(() => {
      if (!originalSettings || saving) return;
      const values = $state.snapshot($data) as Record<string, unknown>;
      const baseline = { ...originalSettings };
      const equal = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      const changingAccount = ['provider', 'profileId'].some(key => !equal(values[key], baseline[key]));
      let changed = false;
      for (const [key, value] of Object.entries($state.snapshot(saved))) {
        if (changingAccount && ['provider', 'model', 'effort', 'profileId', 'transport'].includes(key)) continue;
        if (!equal(values[key], baseline[key]) || equal(values[key], value)) continue;
        values[key] = structuredClone(value); baseline[key] = structuredClone(value); changed = true;
      }
      if (changed) { originalSettings = baseline; data.set(values as typeof $data); }
    });
  });
  async function editPersonality() {
    if (!bot || saving) return;
    try {
      const snapshot = await botApi<{ bots: PersonalBotSummary[] }>(`/api/agent-room/workspaces/${workspaceId}/bots`);
      safetyBot = snapshot.bots.find(item => item.id === bot.id) ?? null;
      safetyOpen = Boolean(safetyBot);
    } catch { error = m['bots.error'](); }
  }
  // The face follows the chosen preset until the owner customizes it.
  let avatarEdited = $state(false), faceOpen = $state(false), detailsOpen = $state(false);
  const avatar = $derived<BotAvatar>($data.avatar ?? PRESET_AVATARS.assistant);
  const avatarKey = $derived(JSON.stringify(avatar));
  const heroTint = $derived(avatar.kind === 'mascot' ? MASCOT_COLORS[avatar.color].body : 'var(--app-accent)');
  function chooseAvatar(next: BotAvatar) { $data.avatar = next; if (!bot) avatarEdited = true; }
  function selectPreset(id: BotPresetId | 'custom') {
    if (id === selectedPreset) return;
    selectedPreset = id;
    if (!avatarEdited) $data.avatar = id === 'custom' ? randomBotAvatar() : PRESET_AVATARS[id];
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
    if (!id || !showProfile) return;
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
  const canSave = $derived(!saving && !metadataLoading && Boolean($data.provider) && (layout === 'dialog' || dirty));
  // --- Import a bot file (creation dialog only): the preview replaces the form until Back. ---
  let imported = $state<BotTransferFile | null>(null), importError = $state('');
  async function importFile(file: File) {
    const result = await readBotTransferFile(file);
    if (result.ok) { imported = result.file; importError = ''; } else importError = botTransferReadMessage(result.reason);
  }
  const importDrop = botTransferDropTarget(file => void importFile(file));
  // --- end import ---
</script>

{#snippet accountFields()}
  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
    <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.provider']()}</span>
      <Select.Root type="single" value={$data.provider} onValueChange={value => { $data.provider = value; $data.model = null; $data.effort = null; $data.profileId = null; }}>
        <Select.Trigger class="w-full" aria-label={m['bots.provider']()}>{provider?.displayName ?? m['bots.provider']()}</Select.Trigger>
        <Select.Content>{#each providers as option}<Select.Item value={option.id}>{option.displayName}</Select.Item>{/each}</Select.Content>
      </Select.Root>
    </div>
    <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.profile']()}</span>
      <Select.Root type="single" value={$data.profileId ?? '__default__'} onValueChange={value => ($data.profileId = value === '__default__' ? null : value)}>
        <Select.Trigger class="w-full" aria-label={m['bots.profile']()}><span class="truncate">{profiles.find(item => item.id === $data.profileId)?.name ?? m['bots.default_profile']()}</span></Select.Trigger>
        <Select.Content><Select.Item value="__default__">{m['bots.default_profile']()}</Select.Item>{#each profiles as account}<Select.Item value={account.id}>{account.name}</Select.Item>{/each}</Select.Content>
      </Select.Root>
    </div>
  </div>
{/snippet}

{#snippet modelFields()}
  <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
    <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.model']()}</span>
      <ModelCombobox value={$data.model ?? ''} options={models} defaultLabel={m['bots.default_model']()} searchPlaceholder={m['bots.search_models']()} emptyLabel={m['bots.no_models']()} ariaLabel={m['bots.model']()} onValueChange={value => { $data.model = value || null; $data.effort = null; }} />
    </div>
    <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.effort']()}</span>
      <Select.Root type="single" value={$data.effort ?? '__default__'} onValueChange={value => ($data.effort = value === '__default__' ? null : value)}>
        <Select.Trigger class="w-full" aria-label={m['bots.effort']()}>{$data.effort ?? m['bots.default_model']()}</Select.Trigger>
        <Select.Content><Select.Item value="__default__">{m['bots.default_model']()}</Select.Item>{#each efforts as effort}<Select.Item value={effort}>{effort}</Select.Item>{/each}</Select.Content>
      </Select.Root>
    </div>
  </div>
  <div class="grid grid-cols-1 gap-2">
    <span class="text-sm font-medium">{m['bots.transport']()}</span>
    <SegmentedControl fill label={m['bots.transport']()} value={$data.transport} onValueChange={value => ($data.transport = value)} options={[
      { value: 'structured', label: provider?.transportName ?? m['bots.structured']() }, { value: 'terminal', label: m['bots.terminal'](), disabled: nativeWorkflows },
    ]} />
    <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.transport_hint']()}</p>
  </div>
{/snippet}

{#snippet workflowFields()}
  <!-- Mount only after initialization: binding an undefined list to the editor's fallback is invalid. -->
  {#if Array.isArray($data.workflows)}<BotWorkflowEditor bind:value={$data.workflows} agents={workflowAgents} excludedId={bot?.id} />{/if}
  {#if nativeWorkflows}<p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.flows_native']()}</p>{/if}
  {#if $errors.workflows}<p class="text-sm text-[var(--app-danger)]" role="alert">{m['bots.workflow_invalid']()}</p>{/if}
{/snippet}

{#snippet errorLine()}
  {#if error}<p class="flex gap-2 text-sm text-[var(--app-danger)]" role="alert"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
{/snippet}

{#snippet saveBar()}
  <div class="bot-save-bar" data-dirty={dirty || undefined}>
    <span class="bot-save-state" aria-live="polite">{dirty ? m['bots.unsaved']() : ''}</span>
    <Button variant="ghost" type="button" size="sm" disabled={!dirty || saving} onclick={discard}>{m['bots.discard']()}</Button>
    <Button type="submit" size="sm" disabled={!canSave}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
  </div>
{/snippet}

{#if layout === 'section' && bot}
  <form bind:this={formElement} use:enhance inert={saving} aria-busy={saving} class="bot-section-form" data-testid={part === 'workflows' ? 'bot-flows-form' : 'bot-profile-form'}>
    {#if part === 'workflows'}
      {@render workflowFields()}
    {:else}
      <section class="bot-card" id="bot-face-settings" aria-labelledby="bot-face-heading" data-testid="bot-face-settings">
        <div class="face-head">
          {#key avatarKey}<span class="hero-pop"><BotMascot {avatar} size={56} track {workspaceId} /></span>{/key}
          <header><h3 id="bot-face-heading">{m['bots.avatar_title']()}</h3><p>{m['bots.avatar_hint']()}</p></header>
        </div>
        <BotAvatarPicker value={avatar} {workspaceId} onChange={chooseAvatar} />
      </section>
      <section class="bot-card" aria-labelledby="bot-identity-heading">
        <header><h3 id="bot-identity-heading">{m['bots.settings_identity']()}</h3><p>{m['bots.settings_identity_hint']()}</p></header>
        <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} maxlength={48} required /></label>
        {#if $errors.title}<p class="text-sm text-[var(--app-danger)]">{$errors.title}</p>{/if}
        <label class="grid gap-1.5 text-sm font-medium"><span class="field-label">{m['bots.private_instructions']()}<span class="visibility" data-scope="owner">{m['bots.visibility_owner']()}</span></span><Textarea name="instructions" bind:value={$data.instructions} rows={8} maxlength={24000} placeholder={m['bots.private_instructions_example']()} required /></label>
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.private_instructions_hint']()}</p>
        {#if $errors.instructions}<p class="text-sm text-[var(--app-danger)]">{$errors.instructions}</p>{/if}
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.edit_live_hint']()}</p>
      </section>
      <section class="bot-card" aria-labelledby="bot-model-heading">
        <header><h3 id="bot-model-heading">{m['bots.settings_model']()}</h3><p>{m['bots.settings_model_hint']()}</p></header>
        {@render accountFields()}
        {@render modelFields()}
      </section>
    {/if}
    {@render errorLine()}
    {@render saveBar()}
  </form>
{:else}
<Dialog.Root open onOpenChange={value => !value && onClose()}>
  <Dialog.Content class={`flex max-h-[90dvh] flex-col gap-0 overflow-hidden p-0 ${bot ? 'sm:max-w-[620px]' : 'sm:max-w-[900px]'}`} {...(!bot ? importDrop : {})}>
    {#if !bot && imported}{#key imported}<BotImportPreview {workspaceId} {providers} file={imported} onBack={() => (imported = null)} onCreated={onSaved} onCancel={onClose} />{/key}{:else}
    <Dialog.Header class="shrink-0 p-5 pr-10">
      <Dialog.Title>{bot ? m['bots.edit']() : m['bots.create']()}</Dialog.Title>
      <Dialog.Description>{bot ? m['bots.instructions_hint']() : m['bots.preset_hint']()}</Dialog.Description>
    </Dialog.Header>
    <form bind:this={formElement} use:enhance inert={saving} aria-busy={saving} class="flex min-h-0 flex-col overflow-hidden" data-testid="bot-editor">
      <div class={`grid min-h-0 flex-1 overflow-y-auto ${!bot ? 'md:grid-cols-[250px_minmax(0,1fr)] md:overflow-hidden' : ''}`}>
      {#if !bot}<BotPresetPicker value={selectedPreset} onValueChange={selectPreset} onImportFile={file => void importFile(file)} {importError} />{/if}
      <div class="space-y-4 p-5 pt-1 md:min-h-0 md:overflow-y-auto">
      {#if !bot}
        <div class="create-hero" style:--hero={heroTint} data-testid="bot-create-hero">
          <button type="button" class="hero-face" tabindex="-1" aria-hidden="true" title={m['bots.avatar_customize']()} onclick={() => (faceOpen = !faceOpen)}>
            {#key avatarKey}<span class="hero-pop"><BotMascot {avatar} size={72} track {workspaceId} /></span>{/key}
            <span class="hero-badge" aria-hidden="true"><Palette size={12} /></span>
          </button>
          <div class="hero-fields">
            <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} oninput={() => (titleEdited = true)} maxlength={48} required /></label>
            <p class="hero-preset" aria-live="polite"><strong>{selectedPreset === 'custom' ? m['bots.preset_custom']() : m['bots.preset_selected']({ name: getBotPreset(selectedPreset, getLocale()).name })}</strong>
              {selectedPreset === 'custom' ? m['bots.preset_custom_hint']() : getBotPreset(selectedPreset, getLocale()).description}</p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="sm" class="justify-start" aria-expanded={faceOpen} aria-controls="bot-create-face" onclick={() => (faceOpen = !faceOpen)}>
          <Palette size={14} />{m['bots.avatar_customize']()}<ChevronDown size={14} class="transition-transform {faceOpen ? 'rotate-180' : ''}" />
        </Button>
        {#if faceOpen}<div id="bot-create-face" class="face-panel"><BotAvatarPicker value={avatar} {workspaceId} onChange={chooseAvatar} /></div>{/if}
      {:else}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} oninput={() => (titleEdited = true)} maxlength={48} required /></label>
      {/if}
      {#if $errors.title}<p class="text-sm text-[var(--app-danger)]">{$errors.title}</p>{/if}
      {#if !bot}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.purpose']()}<Textarea name="instructions" bind:value={$data.instructions} rows={3} maxlength={3000} placeholder={m['bots.purpose_example']()} required /></label>
      <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.purpose_public_hint']()}</p>
      {#if $errors.instructions}<p class="text-sm text-[var(--app-danger)]">{$errors.instructions}</p>{/if}
      <button type="button" class="details-toggle" aria-expanded={detailsOpen || Boolean($errors.personality || $errors.rules)} aria-controls="bot-create-details" onclick={() => (detailsOpen = !detailsOpen)}>
        <span><strong>{m['bots.create_details']()}</strong><small>{m['bots.create_details_hint']()}</small></span>
        <ChevronDown size={16} class="shrink-0 transition-transform {detailsOpen ? 'rotate-180' : ''}" />
      </button>
      {#if detailsOpen || $errors.personality || $errors.rules}
      <div id="bot-create-details" class="grid gap-4">
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.personality']()}<Textarea name="personality" bind:value={$data.personality} rows={2} maxlength={1200} /></label>
      {#if $errors.personality}<p class="text-sm text-[var(--app-danger)]">{$errors.personality}</p>{/if}
      <label class="grid gap-1.5 text-sm font-medium">{m['bots.rules']()}<Textarea name="rules" bind:value={$data.rules} rows={3} maxlength={1600} /></label>
      {#if $errors.rules}<p class="text-sm text-[var(--app-danger)]">{$errors.rules}</p>{/if}
      </div>
      {/if}
      <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.preset_permissions_hint']()}</p>
      {/if}
      {#if bot}
        <label class="grid gap-1.5 text-sm font-medium">{m['bots.instructions']()}<Textarea name="instructions" bind:value={$data.instructions} rows={5} maxlength={24000} required /></label>
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.edit_live_hint']()}</p>
        {#if $errors.instructions}<p class="text-sm text-[var(--app-danger)]">{$errors.instructions}</p>{/if}
        <Button type="button" variant="outline" size="sm" disabled={saving} onclick={() => void editPersonality()}>{m['bots.edit_personality']()}</Button>
      {/if}
      {@render accountFields()}
      <Button type="button" variant="ghost" size="sm" class="justify-start" aria-expanded={advanced} onclick={() => (advanced = !advanced)}>{m['bots.advanced']()}</Button>
      {#if advanced}
      {#if showWorkflows}{@render workflowFields()}{/if}
      <div class="grid gap-4 border-t border-[var(--app-border)] pt-4">{@render modelFields()}</div>
      {/if}
      {@render errorLine()}
      </div>
      </div>
      <Dialog.Footer class="mx-0 mt-0 mb-0 shrink-0 border-t border-[var(--app-border)] p-4">
        {#if bot}<Button variant="ghost" type="button" class="sm:mr-auto" disabled={saving} onclick={() => (runtimeOpen = true)}>{m['bots.runtime_controls']()}</Button>{/if}
        <Button variant="outline" type="button" onclick={onClose}>{m['bots.cancel']()}</Button>
        <Button type="submit" disabled={!canSave}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
      </Dialog.Footer>
    </form>
    {/if}
  </Dialog.Content>
</Dialog.Root>
{/if}

{#if bot && runtimeOpen}<AgentRuntimeDialog open {workspaceId} nodeId={bot.id} onChanged={() => {}} onClose={() => (runtimeOpen = false)} />{/if}
{#if safetyOpen && safetyBot}<BotSafetyEditor {workspaceId} bot={safetyBot} onSaved={() => (safetyOpen = false)} onClose={() => (safetyOpen = false)} />{/if}

<style>
  .bot-section-form { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 16px; }
  .bot-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .bot-card header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .bot-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .field-label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .visibility { padding: 1px 8px; border-radius: 999px; background: var(--app-hover); color: var(--app-text-soft); font-size: 11px; font-weight: 500; }
  .bot-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .bot-save-bar { position: static; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 0; background: linear-gradient(to bottom, transparent, var(--app-canvas) 30%); }
  .bot-save-state { margin-right: auto; font-size: 12px; color: var(--app-text-soft); }
  .bot-save-bar[data-dirty] { position: sticky; bottom: 0; }
  .create-hero { display: flex; align-items: center; gap: 16px; padding: 16px; border: 1px solid color-mix(in srgb, var(--hero) 28%, var(--app-border)); border-radius: 14px;
    background: radial-gradient(120% 140% at 0% 0%, color-mix(in srgb, var(--hero) 16%, transparent), transparent 62%), var(--app-surface); }
  .hero-face { position: relative; flex: none; display: grid; place-items: center; width: 88px; height: 88px; border: 0; border-radius: 22px; background: transparent; cursor: pointer; }
  .hero-face:hover { background: color-mix(in srgb, var(--hero) 10%, transparent); }
  .hero-face:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 2px; }
  .hero-badge { position: absolute; right: 4px; bottom: 4px; display: grid; place-items: center; width: 22px; height: 22px; border: 1px solid var(--app-border); border-radius: 999px; background: var(--app-surface); color: var(--app-text-soft); }
  .hero-fields { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-width: 0; gap: 8px; }
  .hero-preset { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .hero-preset strong { display: block; font-weight: 600; color: var(--app-text-soft); }
  .hero-pop { display: inline-grid; animation: hero-pop 260ms cubic-bezier(.2, .9, .3, 1.3); }
  @keyframes hero-pop { from { transform: scale(.82); opacity: .4; } to { transform: scale(1); opacity: 1; } }
  .face-panel { padding: 14px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .face-head { display: flex; align-items: center; gap: 14px; min-width: 0; }
  .face-head header { flex: 1; min-width: 0; }
  .details-toggle { display: flex; width: 100%; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 10px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
  .details-toggle:hover { background: var(--app-hover); }
  .details-toggle:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 2px; }
  .details-toggle span { display: grid; gap: 2px; min-width: 0; }
  .details-toggle strong { font-size: 13px; font-weight: 600; }
  .details-toggle small { font-size: 12px; line-height: 1.45; color: var(--app-text-muted); }
  @media (prefers-reduced-motion: reduce) { .hero-pop { animation: none; } }
  .bot-save-bar[data-dirty] .bot-save-state::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 8px; border-radius: 999px; background: var(--app-accent); vertical-align: 1px; }
</style>
