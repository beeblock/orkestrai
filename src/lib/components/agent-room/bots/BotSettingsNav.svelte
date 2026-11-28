<script lang="ts">
  import * as m from '$lib/paraglide/messages.js';

  /**
   * Builds an index from the Settings cards actually rendered (each card is a section labelled by its
   * heading), so new sections appear without wiring a second list, and highlights the visible one.
   */
  let { root }: { root: HTMLElement | null } = $props();
  type Entry = { id: string; label: string; target: HTMLElement };
  let entries = $state<Entry[]>([]), active = $state('');
  let lastKey = '';

  $effect(() => {
    const container = root;
    if (!container) return;
    const scroller = container.closest<HTMLElement>('.tab-panel') ?? undefined;
    let observer: IntersectionObserver | undefined;
    const collect = () => {
      const next: Entry[] = [];
      for (const section of container.querySelectorAll<HTMLElement>('section[aria-labelledby]')) {
        if (section.parentElement?.closest('section[aria-labelledby]')) continue;
        const heading = document.getElementById(section.getAttribute('aria-labelledby') ?? '');
        const label = heading?.textContent?.trim();
        if (label) next.push({ id: section.getAttribute('aria-labelledby')!, label, target: section });
      }
      const key = next.map(entry => entry.id + entry.label).join('|');
      if (key !== lastKey) { lastKey = key; entries = next; }
      observer?.disconnect();
      observer = new IntersectionObserver(items => {
        const visible = items.filter(item => item.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) active = (visible.target as HTMLElement).getAttribute('aria-labelledby') ?? active;
      }, { root: scroller, rootMargin: '0px 0px -60% 0px', threshold: 0 });
      for (const entry of next) observer.observe(entry.target);
    };
    collect();
    const mutations = new MutationObserver(() => collect());
    mutations.observe(container, { childList: true, subtree: true, characterData: true });
    return () => { mutations.disconnect(); observer?.disconnect(); };
  });

  function go(entry: Entry) {
    active = entry.id;
    entry.target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    entry.target.querySelector<HTMLElement>('input, textarea, button, [tabindex]')?.focus({ preventScroll: true });
  }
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
  .settings-nav { position: sticky; top: 0; align-self: start; }
  ul { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
  button { display: block; width: 100%; overflow: hidden; border: 0; border-radius: 8px; padding: 7px 10px; background: transparent; color: var(--app-text-muted); font-size: 12.5px; text-align: left; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; transition: color 120ms ease, background-color 120ms ease; }
  button:hover { color: var(--app-text); background: var(--app-hover); }
  button[aria-current='location'] { color: var(--app-text); font-weight: 600; background: color-mix(in srgb, var(--app-text) 6%, transparent); }
  button:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
</style>
