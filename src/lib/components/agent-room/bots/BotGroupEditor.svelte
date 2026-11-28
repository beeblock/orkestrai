<script lang="ts">
  import { untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod } from 'sveltekit-superforms/adapters';
  import { LoaderCircle } from '@lucide/svelte';
  import { botGroupSettingsSchema } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as Select from '$lib/components/ui/select';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Checkbox } from '$lib/components/ui/checkbox';
  import { Button } from '$lib/components/ui/button';
  import type { PersonalBotGroup, PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import { botApi } from './bot-api.js';
  import * as m from '$lib/paraglide/messages.js';
  let { workspaceId, bots, group = null, layout = 'dialog', onSaved, onClose = () => {} }: {
    workspaceId: string; bots: PersonalBotSummary[]; group?: PersonalBotGroup | null; layout?: 'dialog' | 'section';
    onSaved: (group: PersonalBotGroup) => void; onClose?: () => void;
  } = $props();
  const initial = untrack(() => ({ title: group?.title ?? '', instructions: group?.instructions ?? '', memberIds: group?.memberIds ?? [], coordinatorId: group?.coordinatorId ?? '' }));
  // The revision belongs to the draft: a stale draft must receive the existing conflict, never borrow a newer revision.
  let draftRevision = $state(untrack(() => group?.revision));
  let saving = $state(false), error = $state(false);
  function instanceOptions() { return { id: `bot-group-${layout}-${crypto.randomUUID()}`, resetForm: layout === 'dialog' }; }
  const form = superForm(defaults(initial, zod(botGroupSettingsSchema)), {
    ...instanceOptions(),
    SPA: true, dataType: 'json', validators: zod(botGroupSettingsSchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving) return;
      saving = true; error = false;
      try {
        const saved = await botApi<PersonalBotGroup>(`/api/agent-room/workspaces/${workspaceId}/bots`, {
          command: group ? 'group_update' : 'group_create', ...(group ? { groupId: group.id, revision: draftRevision } : {}), settings: validated.data,
        });
        draftRevision = saved.revision;
        baseline = JSON.parse(JSON.stringify(validated.data));
        onSaved(saved);
      } catch { error = true; } finally { saving = false; }
    },
  });
  const { form: data, errors, enhance } = form;
  let baseline = $state.raw(structuredClone(get(data)));
  const dirty = $derived(JSON.stringify($data) !== JSON.stringify(baseline));
  function adoptCurrent() {
    if (!group || group.revision < (draftRevision ?? -1)) { data.set(structuredClone(baseline)); return; }
    const current = { title: group.title, instructions: group.instructions, memberIds: [...group.memberIds], coordinatorId: group.coordinatorId };
    baseline = structuredClone(current); draftRevision = group.revision; data.set(current);
  }
  $effect(() => {
    if (layout !== 'section' || !group || group.revision <= (draftRevision ?? -1) || dirty || saving) return;
    untrack(adoptCurrent);
  });
  const members = $derived(bots.filter(bot => $data.memberIds.includes(bot.id)));
  function toggle(id: string, checked: boolean) {
    $data.memberIds = checked ? [...new Set([...$data.memberIds, id])] : $data.memberIds.filter(value => value !== id);
    if (!$data.memberIds.includes($data.coordinatorId)) $data.coordinatorId = $data.memberIds[0] ?? '';
  }
  function discard() { if (!saving) { error = false; adoptCurrent(); } }
  const canSave = $derived(!saving && Boolean($data.title.trim()) && Boolean($data.coordinatorId) && (layout === 'dialog' || dirty));
</script>

{#snippet fields()}
  <label class="grid gap-1.5 text-sm font-medium">{m['bots.name']()}<Input name="title" bind:value={$data.title} maxlength={120} required /></label>
  <label class="grid gap-1.5 text-sm font-medium">{m['bots.instructions']()}<Textarea name="instructions" bind:value={$data.instructions} rows={layout === 'section' ? 5 : 3} maxlength={12000} /></label>
  <fieldset class="grid gap-2"><legend class="mb-2 text-sm font-medium">{m['bots.members']()}</legend>
    {#each bots as bot}<label class="flex min-w-0 items-center gap-3 rounded-lg border border-[var(--app-border)] px-3 py-2"><Checkbox checked={$data.memberIds.includes(bot.id)} onCheckedChange={(checked: boolean | 'indeterminate') => toggle(bot.id, checked === true)} /><span class="min-w-0 truncate text-sm">{bot.title}</span></label>{/each}
  </fieldset>
  <div class="grid grid-cols-1 gap-1.5"><span class="text-sm font-medium">{m['bots.coordinator']()}</span>
    <Select.Root type="single" value={$data.coordinatorId} onValueChange={value => ($data.coordinatorId = value)}>
      <Select.Trigger aria-label={m['bots.coordinator']()}><span class="truncate">{members.find(bot => bot.id === $data.coordinatorId)?.title ?? m['bots.choose_members']()}</span></Select.Trigger>
      <Select.Content>{#each members as bot}<Select.Item value={bot.id}>{bot.title}</Select.Item>{/each}</Select.Content>
    </Select.Root>
  </div>
  {#if $errors.memberIds}<p role="alert" class="text-sm text-[var(--app-danger)]">{$errors.memberIds}</p>{/if}
  {#if error}<p role="alert" class="text-sm text-[var(--app-danger)]">{m['bots.error']()}</p>{/if}
{/snippet}

{#if layout === 'section' && group}
  <form use:enhance class="group-form" data-testid="bot-group-form" inert={saving} aria-busy={saving}>
    <section class="group-card" aria-labelledby="bot-group-settings-heading">
      <header><h3 id="bot-group-settings-heading">{m['bots.edit_group']()}</h3><p>{m['bots.group_hint']()}</p></header>
      {@render fields()}
    </section>
    <div class="save-bar" data-dirty={dirty || undefined}>
      <span class="save-state" aria-live="polite">{dirty ? m['bots.unsaved']() : ''}</span>
      <Button variant="ghost" type="button" size="sm" disabled={!dirty || saving} onclick={discard}>{m['bots.discard']()}</Button>
      <Button type="submit" size="sm" disabled={!canSave}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
    </div>
  </form>
{:else}
<Dialog.Root open onOpenChange={value => !value && onClose()}>
  <Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-[540px]">
    <Dialog.Header><Dialog.Title>{group ? m['bots.edit_group']() : m['bots.create_group']()}</Dialog.Title><Dialog.Description>{m['bots.group_hint']()}</Dialog.Description></Dialog.Header>
    <form use:enhance class="grid gap-4" inert={saving} aria-busy={saving}>
      {@render fields()}
      <Dialog.Footer><Button variant="outline" type="button" onclick={onClose}>{m['bots.cancel']()}</Button><Button type="submit" disabled={!canSave}>{m['bots.save']()}</Button></Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
{/if}

<style>
  .group-form { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 16px; }
  .group-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .group-card header { display: grid; gap: 4px; }
  .group-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .group-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .save-bar { position: static; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 0; background: linear-gradient(to bottom, transparent, var(--app-canvas) 30%); }
  .save-bar[data-dirty] { position: sticky; bottom: 0; }
  .save-state { margin-right: auto; font-size: 12px; color: var(--app-text-soft); }
  .save-bar[data-dirty] .save-state::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 8px; border-radius: 999px; background: var(--app-accent); vertical-align: 1px; }
</style>
