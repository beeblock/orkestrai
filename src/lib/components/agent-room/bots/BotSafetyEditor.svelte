<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod } from 'sveltekit-superforms/adapters';
  import { ShieldCheck, LoaderCircle, CircleAlert, ChevronDown } from '@lucide/svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as Select from '$lib/components/ui/select';
  import { Button } from '$lib/components/ui/button';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { Switch } from '$lib/components/ui/switch';
  import { botSafetySchema, type BotSafetySettings } from '$lib/modules/agent-room/contracts/schemas/bot-safety.schema.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import { botApi } from './bot-api.js';
  import BotExternalRoutes from './BotExternalRoutes.svelte';
  import BotSettingsGroupTitle from './BotSettingsGroupTitle.svelte';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, bot, layout = 'dialog', onSaved, onClose = () => {} }: {
    workspaceId: string; bot: PersonalBotSummary; layout?: 'dialog' | 'section'; onSaved: () => void; onClose?: () => void;
  } = $props();
  type Action = { id: string; name: string; revision: number; outputFields: string[] };
  let ownerContacts = $state<Array<{ kind: 'whatsapp' | 'telegram' | 'slack'; senderId: string; name: string }>>([]);
  let colleagueOptions = $state<Array<{ id: string; title: string }>>([]);
  let options = $state<Action[]>([]), loading = $state(false), saving = $state(false), error = $state('');
  let advanced = $state(false), loaded = false;
  const controller = new AbortController();
  // Each editor owns its draft and revision; saving must not remount another bot's editor.
  // A late Superforms action must not match a newly opened editor, even for the same bot.
  const formInstanceId = crypto.randomUUID();
  function instanceOptions() { return { id: `bot-safety-${layout}-${formInstanceId}`, resetForm: layout === 'dialog' }; }
  function snapshotSafety() { return structuredClone($state.snapshot(bot.safety)) as BotSafetySettings; }
  const initial = snapshotSafety();
  let revision = $state(untrack(() => bot.safetyRevision));
  const form = superForm(defaults(initial, zod(botSafetySchema)), { ...instanceOptions(), SPA: true, dataType: 'json', validators: zod(botSafetySchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving) return;
      saving = true; error = '';
      try {
        const saved = await botApi<PersonalBotSummary>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'safety_update', nodeId: bot.id, revision, settings: validated.data });
        const current = botSafetySchema.parse(saved.safety);
        validated.data = current;
        baseline = structuredClone(current); revision = saved.safetyRevision;
        onSaved();
      } catch (failure) { error = failure instanceof Error && failure.message === 'BOT_PUBLIC_POLICY_CONFLICT' ? m['bots.safety_conflict']() : failure instanceof Error && failure.message === 'BOT_CONFIGURATION_BUSY' ? m['bots.edit_busy']() : failure instanceof Error && failure.message === 'BOT_COLLEAGUE_INVALID' ? m['bots.colleagues_invalid']() : failure instanceof Error && failure.message === 'BOT_EXTERNAL_ROUTE_INVALID' ? m['bots.external_route_invalid']() : m['bots.safety_save_failed'](); }
      finally { saving = false; }
    },
  });
  const { form: data, enhance, allErrors } = form;
  // Compare against the normalized form data, not the raw prop, so defaults never count as edits.
  let baseline = $state.raw(structuredClone(get(data)) as BotSafetySettings);
  const dirty = $derived(JSON.stringify($data) !== JSON.stringify(baseline));
  function adoptCurrent() {
    const current = botSafetySchema.parse(snapshotSafety());
    baseline = structuredClone(current); revision = bot.safetyRevision; data.set(current);
  }
  // The compare-and-swap revision belongs to this draft, not the live prop.
  // Pristine forms can follow remote changes; edited drafts retain their old
  // revision so they cannot silently undo a revocation from another editor.
  $effect(() => {
    if (layout !== 'section' || bot.safetyRevision <= revision || dirty || saving) return;
    untrack(adoptCurrent);
  });
  function discard() { if (!saving) { error = ''; adoptCurrent(); } }
  onMount(() => {
    void botApi<typeof ownerContacts>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'owner_senders', nodeId: bot.id }, controller.signal)
      .then(contacts => { if (!controller.signal.aborted) ownerContacts = contacts; }).catch(() => {});
    void botApi<{ bots: PersonalBotSummary[] }>(`/api/agent-room/workspaces/${workspaceId}/bots`, undefined, controller.signal)
      .then(list => { if (!controller.signal.aborted) colleagueOptions = list.bots.filter(item => item.id !== bot.id).map(item => ({ id: item.id, title: item.title })); }).catch(() => {});
    return () => controller.abort();
  });
  function showAdvanced() {
    advanced = !advanced;
    if (!advanced || loaded || loading) return;
    loading = true;
    void botApi<Action[]>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'safety_options', nodeId: bot.id }, controller.signal)
      .then(items => { if (!controller.signal.aborted) { options = items; loaded = true; } })
      .catch(() => { if (!controller.signal.aborted) error = m['bots.error'](); })
      .finally(() => { if (!controller.signal.aborted) loading = false; });
  }

  function toggleAction(action: Action, enabled: boolean) {
    $data.actions = enabled ? [...$data.actions, { toolId: action.id, revision: action.revision, outputFields: [], artifactFields: [] }]
      : $data.actions.filter(item => item.toolId !== action.id);
  }
  function toggleColleague(id: string, enabled: boolean) {
    $data.colleagues = enabled ? [...$data.colleagues.filter(item => item !== id), id] : $data.colleagues.filter(item => item !== id);
  }
  function toggleField(id: string, field: string, enabled: boolean, artifact = false) {
    $data.actions = $data.actions.map(action => {
      if (action.toolId !== id) return action;
      const key: keyof Pick<BotSafetySettings['actions'][number], 'outputFields' | 'artifactFields'> = artifact ? 'artifactFields' : 'outputFields';
      const changed = { ...action, [key]: enabled ? [...action[key], field] : action[key].filter(item => item !== field) };
      if (!artifact && !enabled) changed.artifactFields = changed.artifactFields.filter(item => item !== field);
      return changed;
    });
  }
</script>

{#snippet publicFields()}
  {#if layout === 'section'}
    <label class="grid gap-2 text-sm font-medium"><span class="field-label">{m['bots.public_role']()}<span class="visibility" data-scope="everyone">{m['bots.visibility_everyone']()}</span></span><Textarea name="publicInstructions" bind:value={$data.publicInstructions} maxlength={6000} rows={6} placeholder={m['bots.safety_scope_example']()} /></label>
    <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.public_role_hint']()}</p>
    <label class="grid gap-2 text-sm font-medium"><span class="field-label">{m['bots.public_facts']()}<span class="visibility" data-scope="everyone">{m['bots.visibility_everyone']()}</span></span><Textarea name="publicKnowledge" bind:value={$data.publicKnowledge} maxlength={24000} rows={6} placeholder={m['bots.public_facts_example']()} /></label>
    <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.public_facts_hint']()}</p>
  {:else}
  <label class="grid gap-2 text-sm font-medium">{m['bots.safety_scope']()}<Textarea name="publicInstructions" bind:value={$data.publicInstructions} maxlength={6000} rows={5} placeholder={m['bots.safety_scope_example']()} /></label>
  <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_scope_hint']()}</p>
  <label class="grid gap-2 text-sm font-medium">{m['bots.safety_knowledge']()}<Textarea name="publicKnowledge" bind:value={$data.publicKnowledge} maxlength={24000} rows={4} /></label>
  <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_knowledge_hint']()}</p>
  {/if}
{/snippet}

{#snippet ownerContactList()}
  <div class="grid gap-1"><p class="text-sm font-medium">{m['bots.owner_contacts']()}</p><p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.owner_contacts_hint']()}</p></div>
  {#each ownerContacts as contact (`${contact.kind}:${contact.senderId}`)}<label class="flex items-start gap-3 text-sm"><Checkbox checked={$data.ownerSenders.some(owner => owner.kind === contact.kind && owner.senderId === contact.senderId)} onCheckedChange={(value: unknown) => { $data.ownerSenders = value === true ? [...$data.ownerSenders.filter(owner => owner.kind !== contact.kind || owner.senderId !== contact.senderId), { kind: contact.kind, senderId: contact.senderId }] : $data.ownerSenders.filter(owner => owner.kind !== contact.kind || owner.senderId !== contact.senderId); }} /><span class="min-w-0"><span class="block break-words">{contact.name}</span><span class="block break-all text-xs text-[var(--app-text-muted)]">{contact.kind} · {contact.senderId}</span></span></label>{/each}
  {#if !ownerContacts.length}<p class="text-xs text-[var(--app-text-muted)]">{m['bots.owner_contacts_empty']()}</p>{/if}
{/snippet}

{#snippet colleagueList()}
  {#each colleagueOptions as colleague (colleague.id)}
    <label class="flex items-center gap-3 text-sm"><Checkbox checked={$data.colleagues.includes(colleague.id)} onCheckedChange={(value: unknown) => toggleColleague(colleague.id, value === true)} /><span class="min-w-0 break-words">{colleague.title}</span></label>
  {/each}
  {#each $data.colleagues.filter(id => !colleagueOptions.some(option => option.id === id)) as stale (stale)}
    <div class="flex items-center justify-between gap-3 text-sm"><span class="text-[var(--app-text-muted)]">{m['bots.colleague_removed']()}</span><Button type="button" variant="outline" size="sm" onclick={() => toggleColleague(stale, false)}>{m['bots.remove']()}</Button></div>
  {/each}
  {#if !colleagueOptions.length}<p class="text-xs text-[var(--app-text-muted)]">{m['bots.colleagues_empty']()}</p>{/if}
{/snippet}

{#snippet advancedFields()}
  <section class="space-y-3" aria-label={m['bots.safety_actions']()}>
    <h3 class="text-sm font-medium">{m['bots.safety_actions']()}</h3><p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_actions_hint']()}</p>
    {#if loading}<LoaderCircle size={18} class="animate-spin" />{:else if !options.length}<p class="text-sm text-[var(--app-text-muted)]">{m['bots.safety_no_actions']()}</p>{/if}
    {#each options as action (action.id)}
      {@const grant = $data.actions.find(item => item.toolId === action.id)}
      <div class="rounded-lg border border-[var(--app-border)] p-3">
        <label class="flex items-center gap-3 text-sm font-medium"><Checkbox checked={!!grant} onCheckedChange={(checked: boolean | "indeterminate") => toggleAction(action, checked === true)} />{action.name}<span class="ml-auto text-xs font-normal text-[var(--app-text-muted)]">r{action.revision}</span></label>
        {#if grant}
          {#if grant.revision !== action.revision}<p role="alert" class="mt-3 text-xs text-[var(--app-danger)]">{m['bots.safety_action_changed']()}</p>{/if}
          <p class="mb-2 mt-3 text-xs text-[var(--app-text-muted)]">{m['bots.safety_fields']()}</p>
          <div class="space-y-3">{#each action.outputFields as field}<div class="flex flex-wrap items-center justify-between gap-3"><label class="flex min-w-0 items-center gap-2 text-sm"><Checkbox checked={grant.outputFields.includes(field)} onCheckedChange={(checked: boolean | "indeterminate") => toggleField(action.id, field, checked === true)} /><span class="break-all font-mono text-xs">{field}</span></label>{#if grant.outputFields.includes(field)}<label class="flex items-center gap-2 text-xs text-[var(--app-text-muted)]"><Checkbox checked={grant.artifactFields.includes(field)} onCheckedChange={(checked: boolean | "indeterminate") => toggleField(action.id, field, checked === true, true)} />{m['bots.safety_file_field']()}</label>{/if}</div>{/each}</div>
        {/if}
      </div>
    {/each}
    {#each $data.actions.filter(grant => !options.some(option => option.id === grant.toolId)) as stale}<div class="flex items-center justify-between gap-3 text-sm"><span>{m['bots.safety_action_changed']()}</span><Button type="button" variant="outline" size="sm" onclick={() => ($data.actions = $data.actions.filter(item => item.toolId !== stale.toolId))}>{m['bots.remove']()}</Button></div>{/each}
  </section>
  <div class="grid gap-4 border-t border-[var(--app-border)] pt-4 sm:grid-cols-3">
    {#each [{ key: 'requestsPerMinute', label: m['bots.safety_rate'](), values: [1, 3, 6, 10, 20, 30] }, { key: 'maxActionsPerTurn', label: m['bots.safety_action_limit'](), values: [0, 1, 3, 5, 10, 20] }, { key: 'maxReplyCharacters', label: m['bots.safety_reply_limit'](), values: [500, 1000, 2000, 4000, 8000] }] as limit}
      <div class="grid gap-2"><span class="text-xs font-medium">{limit.label}</span><Select.Root type="single" value={String($data[limit.key as 'requestsPerMinute'])} onValueChange={value => { if (value) $data[limit.key as 'requestsPerMinute'] = Number(value); }}><Select.Trigger class="w-full" aria-label={limit.label}>{$data[limit.key as 'requestsPerMinute']}</Select.Trigger><Select.Content>{#each [...new Set([...limit.values, $data[limit.key as 'requestsPerMinute']])].sort((a, b) => a - b) as value}<Select.Item value={String(value)}>{value}</Select.Item>{/each}</Select.Content></Select.Root></div>
    {/each}
  </div>
  <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_review_cost']()}</p>
{/snippet}

{#snippet messages()}
  {#if $allErrors.length}<p role="alert" class="text-sm text-[var(--app-danger)]">{m['bots.safety_invalid']()}</p>{/if}
  {#if error}<p role="alert" class="flex gap-2 text-sm text-[var(--app-danger)]"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
{/snippet}

{#if layout === 'section'}
  <form use:enhance inert={saving} aria-busy={saving} class="bot-section-form" data-testid="bot-safety-editor">
    {#if bot.transport !== 'structured'}<p role="alert" class="text-sm text-[var(--app-danger)]">{m['bots.safety_structured_required']()}</p>{/if}
    <section class="bot-card" id="bot-colleague-settings" aria-labelledby="bot-colleagues-heading" data-testid="bot-colleagues">
      <header><h3 id="bot-colleagues-heading">{m['bots.colleagues']()}</h3><p>{m['bots.colleagues_hint']()}</p></header>
      {@render colleagueList()}
    </section>
    <section class="bot-card" id="bot-external-settings" aria-labelledby="bot-external-heading">
      <header><h3 id="bot-external-heading">{m['bots.external_title']()}</h3><p>{m['bots.external_hint']()}</p></header>
      <BotExternalRoutes {workspaceId} botId={bot.id} bind:routes={$data.externalConsults} />
    </section>
    <BotSettingsGroupTitle id="bot-group-service" label={m['bots.settings_group_service']()} hint={m['bots.settings_group_service_hint']()} />
    <section class="bot-card" id="bot-public-settings" aria-labelledby="bot-public-heading">
      <header><h3 id="bot-public-heading">{m['bots.settings_public']()}</h3><p>{m['bots.settings_public_hint']()}</p></header>
      {@render publicFields()}
      <div class="bot-toggle-row">
        <div><label for="bot-public-web" class="text-sm font-medium">{m['bots.public_web_search']()}</label><p>{m['bots.public_web_search_hint']()}</p></div>
        <Switch id="bot-public-web" checked={$data.webSearch} onCheckedChange={(value: boolean) => ($data.webSearch = value)} aria-label={m['bots.public_web_search']()} />
      </div>
      <div class="bot-toggle-row" data-testid="bot-owner-approvals">
        <div><label for="bot-owner-approvals" class="text-sm font-medium">{m['bots.owner_approvals']()}</label><p>{m['bots.owner_approvals_hint']()}</p></div>
        <Switch id="bot-owner-approvals" checked={$data.ownerApprovals} onCheckedChange={(value: boolean) => ($data.ownerApprovals = value)} aria-label={m['bots.owner_approvals']()} />
      </div>
      <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_simple_cost']()}</p>
    </section>
    <section class="bot-card" aria-labelledby="bot-owner-heading">
      <header><h3 id="bot-owner-heading">{m['bots.settings_owner']()}</h3><p>{m['bots.settings_owner_hint']()}</p></header>
      <ul class="tiers" aria-label={m['bots.settings_owner']()}>
        <li data-tier="owner"><span class="tier-name">{m['bots.tier_owner']()}</span><span>{m['bots.tier_owner_hint']()}</span></li>
        <li data-tier="trusted"><span class="tier-name">{m['bots.tier_trusted']()}</span><span>{m['bots.tier_trusted_hint']()}</span></li>
        <li data-tier="customers"><span class="tier-name">{m['bots.tier_customers']()}</span><span>{m['bots.tier_customers_hint']()}</span></li>
      </ul>
      <div class="bot-toggle-row">
        <div><label for="bot-owner-phone" class="text-sm font-medium">{m['bots.owner_phone_access']()}</label><p>{m['bots.owner_phone_access_hint']()}</p></div>
        <Switch id="bot-owner-phone" checked={$data.ownerMessages} onCheckedChange={(value: boolean) => ($data.ownerMessages = value)} aria-label={m['bots.owner_phone_access']()} />
      </div>
      {#if $data.ownerMessages}<div class="grid gap-3 border-t border-[var(--app-border)] pt-3">{@render ownerContactList()}</div>{/if}
    </section>
    <section class="bot-card" aria-labelledby="bot-limits-heading">
      <button type="button" class="bot-disclosure" aria-expanded={advanced} onclick={showAdvanced}>
        <span><span id="bot-limits-heading" class="block text-sm font-semibold">{m['bots.settings_limits']()}</span><span class="mt-1 block text-xs font-normal leading-relaxed text-[var(--app-text-muted)]">{m['bots.settings_limits_hint']()}</span></span>
        <ChevronDown size={16} class="shrink-0 transition-transform {advanced ? 'rotate-180' : ''}" />
      </button>
      {#if advanced}<div class="grid gap-4 border-t border-[var(--app-border)] pt-4">{@render advancedFields()}</div>{/if}
    </section>
    {@render messages()}
    <div class="bot-save-bar" data-dirty={dirty || undefined}>
      <span class="bot-save-state" aria-live="polite">{dirty ? m['bots.unsaved']() : ''}</span>
      <Button variant="ghost" type="button" size="sm" disabled={!dirty || saving} onclick={discard}>{m['bots.discard']()}</Button>
      <Button type="submit" size="sm" disabled={saving || !dirty}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
    </div>
  </form>
{:else}
<Dialog.Root open onOpenChange={open => !open && onClose()}>
  <Dialog.Content class="flex max-h-[90dvh] flex-col overflow-hidden sm:max-w-[680px]" data-testid="bot-safety-editor">
    <Dialog.Header class="shrink-0">
      <Dialog.Title class="flex items-center gap-2"><ShieldCheck size={19} />{m['bots.safety_title']()}</Dialog.Title>
      <Dialog.Description>{m['bots.safety_description']()}</Dialog.Description>
    </Dialog.Header>
    <form use:enhance inert={saving} aria-busy={saving} class="flex min-h-0 flex-col gap-4">
      <div class="min-h-0 space-y-5 overflow-y-auto px-1 pb-2">
        <p class="text-sm leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_simple_hint']()}</p>
        {#if bot.transport !== 'structured'}<p role="alert" class="text-sm text-[var(--app-danger)]">{m['bots.safety_structured_required']()}</p>{/if}
        <div class="space-y-3 rounded-lg border border-[var(--app-border)] p-3">
          <label class="flex items-start gap-3 text-sm"><Checkbox checked={$data.ownerMessages} onCheckedChange={(value: unknown) => ($data.ownerMessages = value === true)} /><span><strong class="font-medium">{m['bots.owner_phone_access']()}</strong><span class="mt-1 block text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.owner_phone_access_hint']()}</span></span></label>
          {#if $data.ownerMessages}<div class="grid gap-3 border-t border-[var(--app-border)] pt-3">{@render ownerContactList()}</div>{/if}
          <label class="flex items-start gap-3 text-sm"><Checkbox checked={$data.webSearch} onCheckedChange={(value: unknown) => ($data.webSearch = value === true)} /><span><strong class="font-medium">{m['bots.public_web_search']()}</strong><span class="mt-1 block text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.public_web_search_hint']()}</span></span></label>
        </div>
        {@render publicFields()}
        <p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.safety_simple_cost']()}</p>
        <div class="grid gap-3 rounded-lg border border-[var(--app-border)] p-3" data-testid="bot-colleagues">
          <div class="grid gap-1"><p class="text-sm font-medium">{m['bots.colleagues']()}</p><p class="text-xs leading-relaxed text-[var(--app-text-muted)]">{m['bots.colleagues_hint']()}</p></div>
          {@render colleagueList()}
        </div>
        <Button type="button" variant="ghost" size="sm" class="justify-start" aria-expanded={advanced} onclick={showAdvanced}>{m['bots.advanced']()}</Button>
        {#if advanced}<div class="grid gap-4 border-t border-[var(--app-border)] pt-4">{@render advancedFields()}</div>{/if}
        {@render messages()}
      </div>
      <Dialog.Footer class="shrink-0 border-t border-[var(--app-border)] pt-4"><Button variant="outline" type="button" onclick={onClose}>{m['bots.cancel']()}</Button><Button type="submit" disabled={saving}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button></Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
{/if}

<style>
  .bot-section-form { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 16px; }
  .bot-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); scroll-margin-top: 16px; }
  .bot-card header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .bot-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .bot-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .tiers { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; padding: 0; border: 1px solid var(--app-border); border-radius: 10px; list-style: none; overflow: hidden; }
  .tiers li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 4px 12px; align-items: baseline; padding: 9px 12px; font-size: 12px; line-height: 1.45; color: var(--app-text-muted); }
  .tiers li + li { border-top: 1px solid var(--app-border); }
  .tier-name { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--app-text); }
  .tier-name::before { content: ''; width: 7px; height: 7px; border-radius: 999px; background: var(--app-success); }
  .tiers li[data-tier='trusted'] .tier-name::before { background: var(--app-accent); }
  .tiers li[data-tier='customers'] .tier-name::before { background: var(--app-text-muted); }
  @media (max-width: 640px) { .tiers li { grid-template-columns: minmax(0, 1fr); } }
  .field-label { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .visibility { padding: 1px 8px; border-radius: 999px; background: var(--app-accent-soft); color: var(--app-text); font-size: 11px; font-weight: 500; }
  .bot-toggle-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .bot-toggle-row > div { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 4px; }
  .bot-toggle-row p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .bot-disclosure { display: flex; width: 100%; align-items: flex-start; justify-content: space-between; gap: 12px; border: 0; padding: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
  .bot-disclosure:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 4px; border-radius: 6px; }
  .bot-save-bar { position: static; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 0; background: linear-gradient(to bottom, transparent, var(--app-canvas) 30%); }
  .bot-save-state { margin-right: auto; font-size: 12px; color: var(--app-text-soft); }
  .bot-save-bar[data-dirty] { position: sticky; bottom: 0; }
  .bot-save-bar[data-dirty] .bot-save-state::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 8px; border-radius: 999px; background: var(--app-accent); vertical-align: 1px; }
</style>
