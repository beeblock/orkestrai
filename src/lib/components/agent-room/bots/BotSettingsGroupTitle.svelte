<script lang="ts">
  /** Heading that opens a group of Settings cards; the Settings index lists the cards under it. */
  let { id, label, hint = '' }: { id: string; label: string; hint?: string } = $props();
</script>

<div class="group-title" {id} data-settings-group={label}>
  <h2>{label}</h2>
  {#if hint}<p>{hint}</p>{/if}
</div>

<style>
  .group-title { display: grid; grid-template-columns: minmax(0, 1fr); gap: 3px; min-width: 0; padding: 14px 2px 0; scroll-margin-top: 16px; }
  .group-title:first-child { padding-top: 0; }
  h2 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -.015em; color: var(--app-text); }
  p { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
</style>
