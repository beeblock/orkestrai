<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { defaults, superForm } from 'sveltekit-superforms';
  import { zod } from 'sveltekit-superforms/adapters';
  import { CircleAlert, Clock, LoaderCircle, Plus, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { Textarea } from '$lib/components/ui/textarea';
  import { Switch } from '$lib/components/ui/switch';
  import { SegmentedControl } from '$lib/components/ui/segmented';
  import ModelCombobox from '../canvas/ModelCombobox.svelte';
  import { botBusinessHoursSchema, clockMinutes, defaultBotBusinessHours, type BotBusinessHours } from '$lib/modules/agent-room/contracts/schemas/bot-business-hours.schema.js';
  import { closedBusinessPeriod } from '$lib/modules/agent-room/domain/bot-business-hours.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import { botApi } from './bot-api.js';
  import { getLocale } from '$lib/paraglide/runtime.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, bot, onSaved }: { workspaceId: string; bot: PersonalBotSummary; onSaved: () => void } = $props();
  let saving = $state(false), error = $state(''), now = $state(Date.now());
  // A late Superforms action must never match a newly opened editor, even for the same bot.
  const formInstanceId = crypto.randomUUID();
  const WEEK = [1, 2, 3, 4, 5, 6, 0];
  const browserZone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
  const zones = (() => {
    try { return (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []; } catch { return []; }
  })();

  /** Seven rows, Monday first; a bot that never saved hours starts in this computer's timezone. */
  function normalized(value: unknown, revision: number): BotBusinessHours {
    const parsed = botBusinessHoursSchema.safeParse(value ?? {});
    const settings = parsed.success ? parsed.data : defaultBotBusinessHours();
    const days = [0, 1, 2, 3, 4, 5, 6].map(day => settings.days.find(item => item.day === day) ?? { day, intervals: [] });
    return { ...settings, days, ...(revision === 0 && !settings.enabled ? { timezone: browserZone } : {}) };
  }
  function snapshotHours() { return normalized(structuredClone($state.snapshot(bot.businessHours)), bot.businessHoursRevision ?? 0); }
  let revision = $state(untrack(() => bot.businessHoursRevision ?? 0));
  const form = superForm(defaults(untrack(snapshotHours), zod(botBusinessHoursSchema)), {
    id: `bot-business-hours-${formInstanceId}`, resetForm: false, SPA: true, dataType: 'json', validators: zod(botBusinessHoursSchema),
    async onUpdate({ form: validated }) {
      if (!validated.valid || saving) return;
      saving = true; error = '';
      try {
        const saved = await botApi<PersonalBotSummary>(`/api/agent-room/workspaces/${workspaceId}/bots`, { command: 'business_hours_update', nodeId: bot.id, revision, settings: validated.data });
        const current = normalized(saved.businessHours, saved.businessHoursRevision);
        validated.data = current;
        baseline = structuredClone(current); revision = saved.businessHoursRevision;
        onSaved();
      } catch (failure) {
        const code = failure instanceof Error ? failure.message : '';
        error = code === 'BOT_BUSINESS_HOURS_CONFLICT' ? m['bots.hours_conflict']() : code === 'BOT_PUBLIC_COPY_CONTAINS_SECRET' ? m['bots.hours_secret']() : m['bots.hours_save_failed']();
      } finally { saving = false; }
    },
  });
  const { form: data, enhance, allErrors } = form;
  let baseline = $state.raw(structuredClone(get(data)) as BotBusinessHours);
  const dirty = $derived(JSON.stringify($data) !== JSON.stringify(baseline));
  function adoptCurrent() {
    const current = snapshotHours();
    baseline = structuredClone(current); revision = bot.businessHoursRevision ?? 0; data.set(current);
  }
  // The compare-and-swap revision belongs to this draft: only a pristine form follows remote saves.
  $effect(() => {
    if ((bot.businessHoursRevision ?? 0) <= revision || dirty || saving) return;
    untrack(adoptCurrent);
  });
  function discard() { if (!saving) { error = ''; adoptCurrent(); } }
  onMount(() => { const timer = setInterval(() => { now = Date.now(); }, 60_000); return () => clearInterval(timer); });

  const dayNames = $derived(Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map(day => [day,
    new Intl.DateTimeFormat(getLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 10, 29 + day)))])) as Record<number, string>);
  const zoneOptions = $derived([...new Set(['UTC', ...zones, $data.timezone])].map(zone => ({ value: zone, label: zone.replaceAll('_', ' ') })));
  const status = $derived.by(() => {
    void now;
    if (!$data.enabled) return null;
    try {
      const period = closedBusinessPeriod(botBusinessHoursSchema.parse($data), new Date(now));
      if (!period) return m['bots.hours_now_open']();
      if (!period.opensAt) return m['bots.hours_now_closed_never']();
      const when = new Date(period.opensAt).toLocaleString(getLocale(), { timeZone: $data.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit' });
      return m['bots.hours_now_closed']({ when });
    } catch { return null; }
  });

  function update(day: number, intervals: BotBusinessHours['days'][number]['intervals']) {
    $data.days = $data.days.map(item => item.day === day ? { day, intervals } : item);
  }
  function intervalsOf(day: number) { return $data.days.find(item => item.day === day)?.intervals ?? []; }
  function setTime(day: number, index: number, key: 'open' | 'close', value: string) {
    if (!/^\d{2}:\d{2}$/.test(value)) return;
    // The browser time field stops at 23:59; 00:00 as a closing time means midnight.
    const stored = key === 'close' && value === '00:00' ? '24:00' : value;
    update(day, intervalsOf(day).map((interval, position) => position === index ? { ...interval, [key]: stored } : interval));
  }
  function addInterval(day: number) {
    const current = intervalsOf(day);
    const last = current.at(-1);
    const open = last && clockMinutes(last.close) <= 22 * 60 ? last.close : '09:00';
    const close = last ? (clockMinutes(open) + 60 >= 24 * 60 ? '24:00' : `${String(Math.floor((clockMinutes(open) + 60) / 60)).padStart(2, '0')}:${open.slice(3)}`) : '18:00';
    update(day, [...current, { open, close }]);
  }
  function invalid(day: number, index: number): boolean {
    const intervals = intervalsOf(day), interval = intervals[index];
    if (clockMinutes(interval.open) >= clockMinutes(interval.close)) return true;
    return intervals.some((other, position) => position !== index && clockMinutes(interval.open) < clockMinutes(other.close) && clockMinutes(other.open) < clockMinutes(interval.close));
  }
</script>

<form use:enhance inert={saving} aria-busy={saving} class="bot-section-form" data-testid="bot-business-hours-editor">
  <section class="bot-card" id="bot-business-hours" aria-labelledby="bot-hours-heading">
    <header><h3 id="bot-hours-heading">{m['bots.hours_title']()}</h3><p>{m['bots.hours_hint']()}</p></header>
    <div class="bot-toggle-row">
      <div><label for={`bot-hours-enabled-${formInstanceId}`} class="text-sm font-medium">{m['bots.hours_enabled']()}</label><p>{m['bots.hours_enabled_hint']()}</p></div>
      <Switch id={`bot-hours-enabled-${formInstanceId}`} checked={$data.enabled} onCheckedChange={(value: boolean) => ($data.enabled = value)} aria-label={m['bots.hours_enabled']()} />
    </div>
    {#if $data.enabled}
      <div class="grid gap-2">
        <span class="text-xs font-medium">{m['bots.hours_timezone']()}</span>
        <ModelCombobox value={$data.timezone} options={zoneOptions} defaultLabel={m['bots.hours_timezone']()} searchPlaceholder={m['bots.hours_timezone_search']()}
          emptyLabel={m['bots.hours_timezone_empty']()} ariaLabel={m['bots.hours_timezone']()} onValueChange={value => { if (value) $data.timezone = value; }} />
        {#if status}<p class="now" role="status"><Clock size={13} aria-hidden="true" />{status}</p>{/if}
      </div>
      <div class="week" role="group" aria-labelledby={`bot-hours-week-${formInstanceId}`}>
        <span id={`bot-hours-week-${formInstanceId}`} class="week-title text-xs font-medium">{m['bots.hours_week']()}</span>
        {#each WEEK as day (day)}
          {@const intervals = intervalsOf(day)}
          <div class="day" data-open={intervals.length > 0 || undefined}>
            <div class="day-head">
              <Switch checked={intervals.length > 0} onCheckedChange={(value: boolean) => update(day, value ? [{ open: '09:00', close: '18:00' }] : [])} aria-label={m['bots.hours_day_open']({ day: dayNames[day] })} />
              <span class="day-name">{dayNames[day]}</span>
              {#if !intervals.length}<span class="closed">{m['bots.hours_closed_day']()}</span>{/if}
            </div>
            {#if intervals.length}
              <div class="intervals">
                {#each intervals as interval, index (index)}
                  <div class="interval" data-invalid={invalid(day, index) || undefined}>
                    <label class="time"><span class="sr-only">{m['bots.hours_opens']()} · {dayNames[day]}</span><Input type="time" step={60} value={interval.open} aria-invalid={invalid(day, index)} aria-label={`${m['bots.hours_opens']()} · ${dayNames[day]}`} oninput={(event: Event) => setTime(day, index, 'open', (event.currentTarget as HTMLInputElement).value)} /></label>
                    <span class="dash" aria-hidden="true">–</span>
                    <label class="time"><span class="sr-only">{m['bots.hours_closes']()} · {dayNames[day]}</span><Input type="time" step={60} value={interval.close === '24:00' ? '00:00' : interval.close} aria-invalid={invalid(day, index)} aria-label={`${m['bots.hours_closes']()} · ${dayNames[day]}`} oninput={(event: Event) => setTime(day, index, 'close', (event.currentTarget as HTMLInputElement).value)} /></label>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={m['bots.hours_remove_interval']()} title={m['bots.hours_remove_interval']()} onclick={() => update(day, intervals.filter((_, position) => position !== index))}><X size={13} /></Button>
                  </div>
                {/each}
                {#if intervals.some((_, index) => invalid(day, index))}<p class="hint danger" role="alert">{m['bots.hours_interval_invalid']()}</p>{/if}
                {#if intervals.length < 4}<Button type="button" size="sm" variant="ghost" class="h-7 justify-start gap-1 px-2 text-[12px]" onclick={() => addInterval(day)}><Plus size={13} />{m['bots.hours_add_interval']()}</Button>{/if}
              </div>
            {/if}
          </div>
        {/each}
        <p class="hint">{m['bots.hours_midnight_hint']()}</p>
      </div>
      <div class="grid gap-2">
        <span class="text-xs font-medium">{m['bots.hours_outside']()}</span>
        <SegmentedControl fill label={m['bots.hours_outside']()} value={$data.outsideHours} onValueChange={value => ($data.outsideHours = value)}
          options={[{ value: 'notice', label: m['bots.hours_outside_notice']() }, { value: 'silent', label: m['bots.hours_outside_silent']() }]} />
        <p class="hint">{$data.outsideHours === 'notice' ? m['bots.hours_notice_hint']() : m['bots.hours_silent_hint']()}</p>
      </div>
      {#if $data.outsideHours === 'notice'}
        <label class="grid gap-2 text-sm font-medium">{m['bots.hours_message']()}<Textarea name="closedMessage" bind:value={$data.closedMessage} maxlength={1000} rows={3} placeholder={m['bots.hours_message_placeholder']()} /></label>
      {/if}
    {/if}
  </section>
  {#if $allErrors.length}<p role="alert" class="text-sm text-[var(--app-danger)]">{m['bots.hours_invalid']()}</p>{/if}
  {#if error}<p role="alert" class="flex gap-2 text-sm text-[var(--app-danger)]"><CircleAlert size={16} class="mt-0.5 shrink-0" />{error}</p>{/if}
  <div class="bot-save-bar" data-dirty={dirty || undefined}>
    <span class="bot-save-state" aria-live="polite">{dirty ? m['bots.unsaved']() : ''}</span>
    <Button variant="ghost" type="button" size="sm" disabled={!dirty || saving} onclick={discard}>{m['bots.discard']()}</Button>
    <Button type="submit" size="sm" disabled={saving || !dirty}>{#if saving}<LoaderCircle class="animate-spin" size={15} />{/if}{m['bots.save']()}</Button>
  </div>
</form>

<style>
  .bot-section-form { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 16px; }
  .bot-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); scroll-margin-top: 16px; }
  .bot-card header { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .bot-card h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .bot-card header p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .bot-toggle-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  .bot-toggle-row > div { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 4px; }
  .bot-toggle-row p, .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .hint.danger { color: var(--app-danger); }
  .now { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; color: var(--app-text-soft); }
  .week { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 0; }
  .week-title { margin-bottom: 4px; }
  .day { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 10px 0; border-top: 1px solid var(--app-border); }
  .week-title + .day { border-top: 0; }
  .day-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .day-name { min-width: 0; font-size: 13px; font-weight: 500; text-transform: capitalize; }
  .closed { margin-left: auto; font-size: 12px; color: var(--app-text-muted); }
  .intervals { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding-left: 46px; }
  .interval { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .time { display: block; width: 116px; }
  .dash { color: var(--app-text-muted); font-size: 12px; }
  .bot-save-bar { position: static; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; padding: 10px 0; background: linear-gradient(to bottom, transparent, var(--app-canvas) 30%); }
  .bot-save-state { margin-right: auto; font-size: 12px; color: var(--app-text-soft); }
  .bot-save-bar[data-dirty] { position: sticky; bottom: 0; }
  .bot-save-bar[data-dirty] .bot-save-state::before { content: ''; display: inline-block; width: 7px; height: 7px; margin-right: 8px; border-radius: 999px; background: var(--app-accent); vertical-align: 1px; }
  @media (max-width: 480px) { .intervals { padding-left: 0; } }
</style>
