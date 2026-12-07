<script lang="ts">
  import * as m from '$lib/paraglide/messages.js';
  import { createSettingsSectionSelection } from '../settings-section-navigation.js';

  /**
   * Builds an index from the Settings cards actually rendered (each card is a section labelled by its
   * heading), so new sections appear without wiring a second list, and highlights the visible one.
   */
  let { root }: { root: HTMLElement | null } = $props();
  type Entry = { id: string; label: string; target: HTMLElement };
  let entries = $state<Entry[]>([]), active = $state('');
  let go: (entry: Entry) => void = () => {};

  $effect(() => {
    const container = root;
    if (!container) return;
    const scroller = container.closest<HTMLElement>('.tab-panel') ?? container;
    const selection = createSettingsSectionSelection();
    let current: Entry[] = [], frame = 0;
    const update = () => {
      frame = 0;
      if (!current.length || scroller.clientHeight === 0) return;
      const top = scroller.getBoundingClientRect().top + scroller.clientTop + 24;
      const maximum = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const observed = maximum > 0 && scroller.scrollTop >= maximum - 1 ? current.at(-1)!
        : current.find(entry => entry.target.getBoundingClientRect().bottom > top) ?? current.at(-1)!;
      active = selection.update(scroller.scrollTop, observed.id);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const collect = () => {
      const next: Entry[] = [];
      for (const section of container.querySelectorAll<HTMLElement>('section[aria-labelledby]')) {
        if (section.parentElement?.closest('section[aria-labelledby]')) continue;
        const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
        const label = heading?.textContent?.trim();
        if (label) next.push({ id: section.getAttribute('aria-labelledby')!, label, target: section });
      }
      if (next.length !== current.length || next.some((entry, index) => entry.id !== current[index]?.id || entry.label !== current[index]?.label || entry.target !== current[index]?.target)) {
        current = next; entries = next;
      }
      schedule();
    };
    go = entry => {
      const margin = parseFloat(getComputedStyle(entry.target).scrollMarginTop) || 0;
      const target = Math.min(Math.max(0, scroller.scrollHeight - scroller.clientHeight),
        Math.max(0, scroller.scrollTop + entry.target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop - margin));
      active = selection.select(entry.id, target, scroller.scrollTop);
      scroller.scrollTo({ top: target, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      entry.target.querySelector<HTMLElement>('input:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex="0"]')?.focus({ preventScroll: true });
      schedule();
    };
    collect();
    const mutations = new MutationObserver(() => collect());
    mutations.observe(container, { childList: true, subtree: true, characterData: true });
    scroller.addEventListener('scroll', schedule, { passive: true });
    const resize = new ResizeObserver(schedule); resize.observe(scroller);
    return () => { mutations.disconnect(); resize.disconnect(); scroller.removeEventListener('scroll', schedule); cancelAnimationFrame(frame); go = () => {}; };
  });
</script>

{#if entries.length > 1}
  <nav class="settings-nav" aria-label={m['bots.settings_index']()}>
    <ul>
      {#each entries as entry (entry.id)}
        <li><button type="button" aria-current={active === entry.id ? 'location' : undefined} onclick={() => go(entry)}>{entry.label}</button></li>
      {/each}
    </ul>
  </nav>
{/if}

<style>
  /* The index never grows past its column: long section names wrap instead of covering the settings. */
  .settings-nav { position: sticky; top: 0; align-self: start; min-width: 0; }
  ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 2px; margin: 0; padding: 0; list-style: none; }
  li { min-width: 0; }
  button { display: block; width: 100%; border: 0; border-radius: 8px; padding: 6px 10px; background: transparent; color: var(--app-text-muted); font-size: 12.5px; line-height: 1.35; text-align: left; white-space: normal; overflow-wrap: anywhere; text-wrap: pretty; cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
  button:hover { color: var(--app-text); background: var(--app-hover); }
  button[aria-current='location'] { color: var(--app-text); font-weight: 600; background: color-mix(in srgb, var(--app-text) 6%, transparent); }
  button:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
</style>
