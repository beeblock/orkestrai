<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod } from 'sveltekit-superforms/adapters';
  import { ArrowLeft, Check, CircleAlert, FileJson, LoaderCircle, LockKeyhole, Minus } from '@lucide/svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as Select from '$lib/components/ui/select';
  import { Input } from '$lib/components/ui/input';
  import { Button } from '$lib/components/ui/button';
  import { Switch } from '$lib/components/ui/switch';
  import { botImportFormSchema } from '$lib/modules/agent-room/contracts/schemas/bot-transfer.schema.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { AgentModelOption, ProviderProfile } from '$lib/modules/agent-room/domain/types.js';
  import { botTransferAgentTitles, matchBotTransferAgents } from '$lib/modules/agent-room/domain/bot-transfer.js';
  import { getBotPreset } from '$lib/modules/agent-room/domain/bot-presets.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import { botApi, type BotProviderOption } from './bot-api.js';
  import type { BotTransferFile } from './bot-transfer-client.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, providers, file, onBack, onCreated, onCancel }: {
    workspaceId: string; providers: BotProviderOption[]; file: BotTransferFile;
    onBack: () => void; onCreated: (bot: PersonalBotSummary) => void; onCancel: () => void;
  } = $props();

  // The file is fixed for this preview; picking another file remounts it.
  const sheet = untrack(() => file.document);
  const titles = botTransferAgentTitles(sheet);
  const preferred = sheet.preferences ?? null;
  const flowCount = sheet.workflows.length;
  /** Flows customers may request in authorized chats are called out, since they start agent work for the public. */
  const publicFlows = sheet.workflows.filter(plan => plan.publicChat).length;

  let saving = $state(false), error = $state('');
  let agents = $state<Array<{ id: string; title: string }> | null>(null), agentsFailed = $state(false);
  let choices = $state<Record<string, string>>({});
  let detecting = $state(true), preferenceInstalled = $state<boolean | null>(null), providerPicked = false;
  let metadataLoading = $state(false), models = $state<AgentModelOption[]>([]), profiles = $state<ProviderProfile[]>([]);

  // A unique form identity per mount: a late result from another editor must never reach this form.
  const formInstanceId = crypto.randomUUID();
  const form = superForm(defaults({ title: sheet.title, provider: '', model: null, effort: null, profileId: null,
    workflows: (flowCount ? 'include' : 'omit') as 'include' | 'omit', agents: [] }, zod(botImportFormSchema)), {
    id: `bot-import-${formInstanceId}`, resetForm: false, SPA: true, dataType: 'json', validators: zod(botImportFormSchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving || !ready) return;
      saving = true; error = '';
      try {
        onCreated(await botApi<PersonalBotSummary>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'import', document: sheet, settings: validated.data }));
      } catch (failure) {
        const code = failure instanceof Error ? failure.message : '';
        error = code === 'BOT_IMPORT_AGENT_UNMAPPED' ? m['bots.import_unresolved']()
          : code === 'BOT_IMPORT_AGENT_INVALID' || code === 'BOT_WORKFLOW_TARGET_INVALID' ? m['bots.import_agent_invalid']()
          : code === 'BOT_IMPORT_CONTAINS_SECRET' || code === 'BOT_PUBLIC_COPY_CONTAINS_SECRET' ? m['bots.import_secret']() : m['bots.import_failed']();
      } finally { saving = false; }
    },
  });
  const { form: data, enhance, errors } = form;

  const includeFlows = $derived($data.workflows === 'include' && flowCount > 0);
  const automatic = $derived(agents ? matchBotTransferAgents(titles, agents) : []);
  const unresolved = $derived(includeFlows ? titles.filter(title => !choices[title]) : []);
  const ready = $derived(!detecting && !metadataLoading && Boolean($data.provider) && (!includeFlows || (agents !== null && !unresolved.length)));
  const provider = $derived(providers.find(item => item.id === $data.provider));
  const providerName = (id: string) => providers.find(item => item.id === id)?.displayName ?? id;
  const preset = sheet.presetId ? getBotPreset(sheet.presetId, getLocale()) : null;

  // Stage mappings travel in the shared schema's `agents` list, so the same rules validate them here and on the server.
  $effect(() => {
    const next = includeFlows ? titles.flatMap(title => choices[title] ? [{ title, nodeId: choices[title] }] : []) : [];
    untrack(() => { if (JSON.stringify(next) !== JSON.stringify($data.agents)) $data.agents = next; });
  });

  async function loadAgents() {
    agentsFailed = false; agents = null;
    try {
      const result = await botApi<{ workflowAgents?: Array<{ id: string; title: string }> }>(`/api/agent-room/workspaces/${workspaceId}/bots`);
      const list = result.workflowAgents ?? [];
      const picked: Record<string, string> = {};
      for (const match of matchBotTransferAgents(titles, list)) if (match.nodeId) picked[match.title] = match.nodeId;
      choices = picked; agents = list;
      // Without any Canvas agent the workflows cannot run here: they are left out and the preview says so.
      if (!list.length) $data.workflows = 'omit';
    } catch { agentsFailed = true; }
  }

  // The file's provider is only a preference: use it when installed here, otherwise the first installed one.
  // Detection runs once per preview; live page refreshes replace the providers array but must not restart it.
  const lifetime = new AbortController();
  async function pickProvider(options: BotProviderOption[]) {
    detecting = true;
    const ordered = [...options].sort((a, b) => Number(b.id === preferred?.provider) - Number(a.id === preferred?.provider));
    let chosen: string | null = null;
    for (const option of ordered) {
      try {
        const status = await botApi<{ installed: boolean }>(`/api/agent-room/workspaces/${workspaceId}/bots?providerId=${encodeURIComponent(option.id)}`,
          undefined, AbortSignal.any([lifetime.signal, AbortSignal.timeout(20_000)]));
        if (option.id === preferred?.provider) preferenceInstalled = status.installed;
        if (status.installed) { chosen = option.id; break; }
      } catch { if (lifetime.signal.aborted) return; }
    }
    if (lifetime.signal.aborted) return;
    if (preferred && !options.some(option => option.id === preferred.provider)) preferenceInstalled = false;
    $data.provider = chosen ?? options[0]?.id ?? '';
    detecting = false;
  }

  onMount(() => { void loadAgents(); return () => lifetime.abort(); });
  $effect(() => {
    if (!providers.length || providerPicked) return;
    providerPicked = true;
    const options = $state.snapshot(providers) as BotProviderOption[];
    untrack(() => void pickProvider(options));
  });

  const providerId = $derived($data.provider);
  $effect(() => {
    const id = providerId;
    if (!id) return;
    const controller = new AbortController();
    untrack(() => { metadataLoading = true; models = []; profiles = []; });
    void Promise.all([
      botApi<{ models: AgentModelOption[]; efforts: string[] }>(`/api/agent-room/workspaces/${workspaceId}/bots?providerId=${encodeURIComponent(id)}`, undefined, controller.signal),
      botApi<ProviderProfile[]>(`/api/agent-room/provider-profiles?providerId=${encodeURIComponent(id)}`, undefined, controller.signal),
    ]).then(([status, accounts]) => {
      if (controller.signal.aborted) return;
      models = status.models ?? []; profiles = accounts;
      // Model and reasoning are preferences too: apply them only when this provider offers them.
      const model = id === preferred?.provider && preferred.model && models.some(option => option.value === preferred.model) ? preferred.model : null;
      const modelEfforts = models.find(option => option.value === model)?.efforts;
      const effort = id === preferred?.provider && preferred.effort && (status.efforts ?? []).includes(preferred.effort)
        && (!modelEfforts || modelEfforts.includes(preferred.effort)) ? preferred.effort : null;
      untrack(() => {
        $data.model = model; $data.effort = effort;
        if ($data.profileId && !accounts.some(account => account.id === $data.profileId)) $data.profileId = null;
      });
    }).catch(() => { if (!controller.signal.aborted) error = m['bots.error'](); })
      .finally(() => { if (!controller.signal.aborted) metadataLoading = false; });
    return () => controller.abort();
  });

  const preferenceLabel = $derived(preferred ? [providerName(preferred.provider), preferred.model, preferred.effort].filter(Boolean).join(' · ') : '');
  const modelUnavailable = $derived(Boolean(preferred?.model) && $data.provider === preferred?.provider && !metadataLoading && $data.model !== preferred?.model);

  function stageRefs(title: string) {
    return sheet.workflows.flatMap(plan => plan.steps.flatMap((step, index) => step.agent === title
      ? [m['bots.import_stage_ref']({ workflow: plan.name ?? (plan.trigger || m['bots.flows_new']()), step: index + 1 })] : [])).join('; ');
  }
  function agentLabel(agent: { id: string; title: string }) {
    const same = (agents ?? []).filter(item => item.title === agent.title);
    return same.length > 1 ? `${agent.title} (${same.findIndex(item => item.id === agent.id) + 1})` : agent.title;
  }
  function mappingStatus(title: string): { tone: 'ok' | 'warn'; label: string } {
    const auto = automatic.find(match => match.title === title);
    if (choices[title]) return { tone: 'ok', label: choices[title] === auto?.nodeId ? m['bots.import_agent_matched']() : m['bots.import_agent_chosen']() };
    return { tone: 'warn', label: auto?.status === 'ambiguous' ? m['bots.import_agent_ambiguous']() : m['bots.import_agent_missing']() };
  }
</script>

<Dialog.Header class="shrink-0 p-5 pr-10">
  <Dialog.Title>{m['bots.import_title']()}</Dialog.Title>
  <Dialog.Description>{m['bots.import_description']()}</Dialog.Description>
</Dialog.Header>
<form use:enhance inert={saving} aria-busy={saving} class="flex min-h-0 flex-col overflow-hidden" data-testid="bot-import-preview">
  <div class="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
    <div class="import-grid">
      <div class="import-main">
        <section class="import-card" aria-labelledby="bot-import-name-heading">
          <header><h3 id="bot-import-name-heading">{m['bots.import_name_heading']()}</h3><p class="import-file"><FileJson size={13} aria-hidden="true" class="shrink-0" /><span class="truncate">{m['bots.import_from_file']({ name: file.fileName })}</span></p></header>
          <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} maxlength={48} required data-testid="bot-import-title" /></label>
          {#if $errors.title}<p class="text-sm text-[var(--app-danger)]">{$errors.title}</p>{/if}
        </section>

        <section class="import-card" aria-labelledby="bot-import-model-heading">
          <header><h3 id="bot-import-model-heading">{m['bots.settings_model']()}</h3><p>{m['bots.import_model_hint']()}</p></header>
          {#if !providers.length}<p class="import-notice" role="status"><CircleAlert size={15} aria-hidden="true" class="mt-0.5 shrink-0" />{m['bots.import_no_providers']()}</p>
          {:else if detecting}<p class="import-hint flex items-center gap-2" role="status"><LoaderCircle size={14} class="animate-spin" aria-hidden="true" />{m['bots.import_checking_providers']()}</p>
          {:else}
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.provider']()}</span>
                <Select.Root type="single" value={$data.provider} onValueChange={value => { $data.provider = value; $data.profileId = null; }}>
                  <Select.Trigger class="w-full" aria-label={m['bots.provider']()}>{provider?.displayName ?? m['bots.provider']()}</Select.Trigger>
                  <Select.Content>{#each providers as option (option.id)}<Select.Item value={option.id}>{option.displayName}</Select.Item>{/each}</Select.Content>
                </Select.Root>
              </div>
              <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.profile']()}</span>
                <Select.Root type="single" value={$data.profileId ?? '__default__'} onValueChange={value => ($data.profileId = value === '__default__' ? null : value)}>
                  <Select.Trigger class="w-full" aria-label={m['bots.profile']()}><span class="truncate">{profiles.find(item => item.id === $data.profileId)?.name ?? m['bots.default_profile']()}</span></Select.Trigger>
                  <Select.Content><Select.Item value="__default__">{m['bots.default_profile']()}</Select.Item>{#each profiles as account (account.id)}<Select.Item value={account.id}>{account.name}</Select.Item>{/each}</Select.Content>
                </Select.Root>
              </div>
            </div>
            {#if preferred}<p class="import-hint">{m['bots.import_preference']({ preference: preferenceLabel })}</p>{/if}
            {#if preferred && preferenceInstalled === false}<p class="import-hint">{m['bots.import_preference_unavailable']({ provider: providerName(preferred.provider) })}</p>
            {:else if modelUnavailable}<p class="import-hint">{m['bots.import_model_default']()}</p>{/if}
          {/if}
        </section>

        {#if flowCount}
          <section class="import-card" aria-labelledby="bot-import-flows-heading" data-testid="bot-import-workflows">
            <header><h3 id="bot-import-flows-heading">{m['bots.import_workflows_heading']()}</h3><p>{m['bots.import_workflows_hint']()}</p></header>
            {#if agentsFailed}
              <div class="import-notice" role="alert"><CircleAlert size={15} aria-hidden="true" class="mt-0.5 shrink-0" /><span class="min-w-0 flex-1">{m['bots.import_agents_failed']()}</span><Button type="button" variant="outline" size="sm" onclick={() => void loadAgents()}>{m['bots.import_retry']()}</Button></div>
            {:else if agents === null}
              <p class="import-hint flex items-center gap-2" role="status"><LoaderCircle size={14} class="animate-spin" aria-hidden="true" />{m['bots.import_loading_agents']()}</p>
            {:else if !agents.length}
              <p class="import-notice" role="status" data-testid="bot-import-no-agents"><CircleAlert size={15} aria-hidden="true" class="mt-0.5 shrink-0" /><span>{m['bots.import_workflows_no_agents']({ count: flowCount })}</span></p>
            {:else}
              <div class="import-toggle">
                <div><label for="bot-import-flows" class="text-sm font-medium">{m['bots.import_workflows_toggle']()}</label><p>{m['bots.import_workflows_toggle_hint']({ count: flowCount })}</p></div>
                <Switch id="bot-import-flows" checked={$data.workflows === 'include'} onCheckedChange={(value: boolean) => ($data.workflows = value ? 'include' : 'omit')} aria-label={m['bots.import_workflows_toggle']()} />
              </div>
              {#if includeFlows}
                <ul class="agent-map" aria-label={m['bots.import_workflows_heading']()}>
                  {#each titles as title (title)}
                    {@const status = mappingStatus(title)}
                    <li>
                      <div class="agent-source"><span class="agent-title" title={title}>{title}</span><span class="agent-uses">{stageRefs(title)}</span></div>
                      <Select.Root type="single" value={choices[title] ?? ''} onValueChange={value => { if (value) choices[title] = value; }}>
                        <Select.Trigger class="w-full" aria-label={m['bots.import_agent_label']({ title })}><span class="truncate">{agents.find(agent => agent.id === choices[title]) ? agentLabel(agents.find(agent => agent.id === choices[title])!) : m['bots.workflow_choose_agent']()}</span></Select.Trigger>
                        <Select.Content>{#each agents as agent (agent.id)}<Select.Item value={agent.id}>{agentLabel(agent)}</Select.Item>{/each}</Select.Content>
                      </Select.Root>
                      <span class="agent-status" data-tone={status.tone}>{#if status.tone === 'ok'}<Check size={12} aria-hidden="true" />{:else}<CircleAlert size={12} aria-hidden="true" />{/if}{status.label}</span>
                    </li>
                  {/each}
                </ul>
                {#if unresolved.length}<p class="import-hint" role="status">{m['bots.import_unresolved']()}</p>{/if}
              {:else}
                <p class="import-hint" role="status">{m['bots.import_workflows_omitted']({ count: flowCount })}</p>
              {/if}
            {/if}
          </section>
        {/if}
      </div>

      <aside class="import-card" aria-labelledby="bot-import-included-heading" data-testid="bot-import-included">
        <header><h3 id="bot-import-included-heading">{m['bots.import_included_heading']()}</h3></header>
        <ul class="included">
          <li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_instructions']()}<span class="private-badge"><LockKeyhole size={11} aria-hidden="true" />{m['bots.import_private_badge']()}</span></span></li>
          {#if sheet.publicRole}<li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_public_role']()}</span></li>
          {:else}<li class="muted"><Minus size={14} aria-hidden="true" /><span>{m['bots.import_item_public_role_default']()}</span></li>{/if}
          {#if sheet.publicKnowledge}<li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_knowledge']()}</span></li>{/if}
          <li><Check size={14} aria-hidden="true" /><span>{sheet.webSearch ? m['bots.import_item_web_on']() : m['bots.import_item_web_off']()}</span></li>
          <li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_limits']({ messages: sheet.limits.requestsPerMinute, characters: sheet.limits.maxReplyCharacters })}</span></li>
          {#if preset}<li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_preset']({ name: preset.name })}</span></li>{/if}
          {#if flowCount}<li><Check size={14} aria-hidden="true" /><span>{m['bots.import_item_workflows']({ count: flowCount })}</span></li>{/if}
          {#if publicFlows}<li><CircleAlert size={14} aria-hidden="true" class="attention" /><span>{m['bots.import_item_public_workflows']({ count: publicFlows })}</span></li>{/if}
        </ul>
        <p class="import-hint">{m['bots.import_not_included']()}</p>
      </aside>
    </div>
    {#if error}<p class="mt-4 flex gap-2 text-sm text-[var(--app-danger)]" role="alert"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
  </div>
  <Dialog.Footer class="mx-0 mt-0 mb-0 shrink-0 border-t border-[var(--app-border)] p-4">
    <Button variant="ghost" type="button" class="sm:mr-auto" disabled={saving} onclick={onBack}><ArrowLeft size={15} />{m['bots.import_back']()}</Button>
    <Button variant="outline" type="button" onclick={onCancel}>{m['bots.cancel']()}</Button>
    <Button type="submit" disabled={saving || !ready || !$data.title.trim()} data-testid="bot-import-create">{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.import_create']()}</Button>
  </Dialog.Footer>
</form>

<style>
  .import-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; align-items: start; }
  @media (min-width: 768px) { .import-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 280px); } }
  .import-main { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 16px; }
  .import-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .import-card header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .import-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .import-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .import-file { display: flex; min-width: 0; align-items: center; gap: 6px; }
  .import-hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .import-notice { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; margin: 0; padding: 10px 12px; border: 1px solid var(--app-border); border-radius: 8px;
    background: var(--app-warning-soft); font-size: 12px; line-height: 1.5; color: var(--app-text); }
  .import-toggle { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .import-toggle > div { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 4px; }
  .import-toggle p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); }
  .agent-map { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--app-border); }
  .agent-map li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--app-border); }
  @media (min-width: 640px) { .agent-map li { grid-template-columns: minmax(0, 1fr) minmax(0, 200px); align-items: center; } .agent-status { grid-column: 2; } }
  .agent-source { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 2px; }
  .agent-title { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .agent-uses { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; font-size: 11px; line-height: 1.45; color: var(--app-text-muted); }
  .agent-status { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--app-text-soft); }
  .agent-status[data-tone='warn'] { color: var(--app-text); }
  .agent-status :global(svg) { flex: none; color: var(--app-success); } .agent-status[data-tone='warn'] :global(svg) { color: var(--app-warning); }
  .included { display: grid; grid-template-columns: minmax(0, 1fr); gap: 9px; margin: 0; padding: 0; list-style: none; }
  .included li { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; line-height: 1.45; }
  .included li :global(svg) { flex: none; margin-top: 2px; color: var(--app-success); }
  .included li :global(svg.attention) { color: var(--app-warning); }
  .included li.muted { color: var(--app-text-muted); } .included li.muted :global(svg) { color: var(--app-text-muted); }
  .private-badge { display: inline-flex; align-items: center; gap: 4px; margin-left: 8px; padding: 1px 7px; border-radius: 999px; background: var(--app-warning-soft);
    color: var(--app-text); font-size: 11px; font-weight: 500; vertical-align: 1px; white-space: nowrap; }
  .private-badge :global(svg) { margin-top: 0 !important; color: inherit !important; }
</style>
