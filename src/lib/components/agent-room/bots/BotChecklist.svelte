<script lang="ts">
  import { Check, ChevronDown, X } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { subscribeKnowledge } from '../knowledge-live.js';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { Routine } from '$lib/modules/agent-room/domain/types.js';
  import * as m from '$lib/paraglide/messages.js';

  type Target = 'chat' | 'channels' | 'flows' | 'settings';
  let { workspaceId, bot, bindingCount, onOpen }: {
    workspaceId: string; bot: PersonalBotSummary; bindingCount: number; onOpen: (tab: Target, anchor?: string) => void;
  } = $props();

  const storageKey = $derived(`orkestrai.bots.checklist.${bot.id}`);
  let dismissed = $state(false), expanded = $state(false), talked = $state(false), routineCount = $state(0);

  $effect(() => {
    const key = storageKey;
    try { dismissed = localStorage.getItem(key) === 'dismissed'; } catch { dismissed = false; }
  });
  // Read-only probes: one message is enough to know the owner already talked to the bot.
  $effect(() => {
    const workspace = workspaceId, id = bot.id;
    const controller = new AbortController();
    const root = `/api/agent-room/workspaces/${encodeURIComponent(workspace)}`;
    talked = false; routineCount = 0;
    const probeMessages = () => fetch(`${root}/channels/${encodeURIComponent(`dm:${id}`)}/messages?limit=1`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((body: { data?: unknown[] } | null) => { if (!controller.signal.aborted && body) talked = (body.data?.length ?? 0) > 0; })
      .catch(() => {});
    const probeRoutines = () => fetch(`${root}/routines`, { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((body: { data?: Routine[] } | null) => { if (!controller.signal.aborted && body) routineCount = (body.data ?? []).filter(routine => routine.targetNodeId === id).length; })
      .catch(() => {});
    void probeMessages(); void probeRoutines();
    const onMessage = (event: Event) => {
      const detail = (event as CustomEvent<{ channel?: string }>).detail;
      if (detail?.channel === `dm:${id}`) talked = true;
    };
    window.addEventListener('orkestrai:channel-message', onMessage);
    const release = subscribeKnowledge(workspace, () => void probeRoutines(), () => {}, ['routinesChanged']);
    return () => { controller.abort(); window.removeEventListener('orkestrai:channel-message', onMessage); release(); };
  });

  const workflowCount = $derived((bot.workflows ?? (bot.workflow ? [bot.workflow] : [])).length);
  const steps = $derived([
    { id: 'talk', label: m['bots.checklist_talk'](), hint: m['bots.checklist_talk_hint'](), done: talked, tab: 'chat' as Target },
    // Optional: a bot works fully inside Orkestrai; a channel only takes it outside.
    { id: 'channel', label: m['bots.checklist_channel'](), hint: m['bots.checklist_channel_hint'](), done: bindingCount > 0, tab: 'channels' as Target, optional: true },
    { id: 'replies', label: m['bots.checklist_replies'](), hint: m['bots.checklist_replies_hint'](), done: Boolean(bot.safety.publicInstructions?.trim()), tab: 'settings' as Target, anchor: 'bot-public-settings' },
    { id: 'automate', label: m['bots.checklist_automate'](), hint: m['bots.checklist_automate_hint'](), done: workflowCount > 0 || routineCount > 0, tab: 'flows' as Target },
  ]);
  const required = $derived(steps.filter(step => !('optional' in step && step.optional)));
  const doneCount = $derived(required.filter(step => step.done).length);
  const next = $derived(required.find(step => !step.done) ?? null);
  function dismiss() {
    dismissed = true;
    try { localStorage.setItem(storageKey, 'dismissed'); } catch { /* Per-viewer convenience only. */ }
  }
</script>

{#if !dismissed && next}
  <section class="checklist" aria-labelledby={`bot-checklist-${bot.id}`} data-testid="bot-checklist">
    <div class="bar">
      <button type="button" class="summary" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
        <span class="ring" style={`--progress:${doneCount / required.length}`} aria-hidden="true"></span>
        <span class="text"><span id={`bot-checklist-${bot.id}`} class="title">{m['bots.checklist_title']()}</span><span class="count">{m['bots.checklist_progress']({ done: doneCount, total: required.length })}</span></span>
        <ChevronDown size={14} class="chevron" aria-hidden="true" />
      </button>
      <Button size="sm" variant="outline" class="next" onclick={() => onOpen(next.tab, next.anchor)}>{next.label}</Button>
      <Button size="icon-sm" variant="ghost" aria-label={m['bots.checklist_dismiss']()} title={m['bots.checklist_dismiss']()} onclick={dismiss}><X size={14} /></Button>
    </div>
    {#if expanded}
      <ol class="steps">
        {#each steps as step (step.id)}
          <li data-done={step.done || undefined}>
            <span class="mark" aria-hidden="true">{#if step.done}<Check size={12} strokeWidth={2.6} />{/if}</span>
            <span class="step-text"><span class="step-label">{step.label}{#if 'optional' in step && step.optional}<span class="optional">{m['bots.checklist_optional']()}</span>{/if}<span class="sr-only">{step.done ? ` — ${m['bots.checklist_done']()}` : ''}</span></span><span class="step-hint">{step.hint}</span></span>
            {#if !step.done}<Button size="sm" variant="ghost" onclick={() => onOpen(step.tab, step.anchor)}>{m['bots.checklist_open']()}</Button>{/if}
          </li>
        {/each}
      </ol>
    {/if}
  </section>
{/if}

<style>
  .checklist { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 8px 18px 0; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); overflow: hidden; }
  .bar { display: flex; min-width: 0; align-items: center; gap: 8px; padding: 8px 10px 8px 8px; }
  .summary { display: flex; flex: 1; min-width: 0; align-items: center; gap: 10px; border: 0; padding: 4px; border-radius: 8px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
  .summary:hover { background: var(--app-hover); }
  .summary:focus-visible { outline: 2px solid var(--app-accent); outline-offset: 0; }
  .summary :global(.chevron) { flex: none; color: var(--app-text-muted); transition: transform 150ms ease; }
  .summary[aria-expanded='true'] :global(.chevron) { transform: rotate(180deg); }
  .ring { flex: none; width: 22px; height: 22px; border-radius: 999px; background: conic-gradient(var(--app-accent) calc(var(--progress) * 360deg), var(--app-hover) 0); -webkit-mask: radial-gradient(circle, transparent 6.5px, #000 7px); mask: radial-gradient(circle, transparent 6.5px, #000 7px); }
  .text { display: flex; min-width: 0; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; }
  .title { font-size: 13px; font-weight: 600; }
  .count { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--app-text-muted); }
  .bar :global(.next) { flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; }
  .steps { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; margin: 0; padding: 4px 10px 10px; border-top: 1px solid var(--app-border); list-style: none; }
  li { display: flex; min-width: 0; align-items: center; gap: 10px; padding: 8px 4px; }
  .mark { display: grid; flex: none; place-items: center; width: 18px; height: 18px; border: 1px solid var(--app-border); border-radius: 999px; color: var(--app-canvas); }
  li[data-done] .mark { border-color: var(--app-success); background: var(--app-success); }
  li[data-done] .step-label { color: var(--app-text-muted); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--app-text-muted) 60%, transparent); }
  .step-text { display: grid; flex: 1; min-width: 0; gap: 2px; }
  .step-label { font-size: 13px; font-weight: 500; }
  .step-hint { font-size: 12px; line-height: 1.45; color: var(--app-text-muted); }
  @media (max-width: 640px) { .checklist { margin: 6px 8px 0; } .bar :global(.next) { display: none; } }
</style>
