<script lang="ts">
  import { ImageUp, LoaderCircle, Shuffle, Undo2 } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import * as ToggleGroup from '$lib/components/ui/toggle-group';
  import BotMascot, { MASCOT_COLORS } from '../BotMascot.svelte';
  import { uploadWorkspaceAttachment } from '../workspace-attachments.js';
  import { BOT_AVATAR_COLORS, BOT_AVATAR_FACES, BOT_AVATAR_SHAPES, botAvatarSchema, randomBotAvatar,
    type BotAvatar, type BotAvatarColor, type BotAvatarFace, type BotAvatarShape } from '$lib/modules/agent-room/domain/bot-avatar.js';
  import * as m from '$lib/paraglide/messages.js';

  /**
   * Picks a bot's face: shape, color and expression of the mascot, or a picture cropped to the shape.
   * Every choice applies at once to `value`; saving stays with the surrounding form.
   */
  let { value = $bindable(), workspaceId, onChange = () => {} }: { value: BotAvatar; workspaceId: string; onChange?: (avatar: BotAvatar) => void } = $props();
  const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
  const uid = $props.id();
  let uploading = $state(false), photoError = $state(''), fileInput = $state<HTMLInputElement | null>(null);
  // The last mascot is kept while a picture is shown, so "Back to the mascot" restores it.
  let lastMascot = $state<Extract<BotAvatar, { kind: 'mascot' }>>(value.kind === 'mascot' ? value : { kind: 'mascot', shape: value.shape, color: 'violet', face: 'dots' });
  $effect(() => { if (value.kind === 'mascot') lastMascot = value; });
  const mascot = $derived(value.kind === 'mascot' ? value : lastMascot);

  const shapeNames: Record<BotAvatarShape, () => string> = { circle: m['bots.avatar_shape_circle'], squircle: m['bots.avatar_shape_squircle'], diamond: m['bots.avatar_shape_diamond'],
    hexagon: m['bots.avatar_shape_hexagon'], blob: m['bots.avatar_shape_blob'], shield: m['bots.avatar_shape_shield'] };
  const colorNames: Record<BotAvatarColor, () => string> = { violet: m['bots.avatar_color_violet'], blue: m['bots.avatar_color_blue'], teal: m['bots.avatar_color_teal'],
    green: m['bots.avatar_color_green'], lime: m['bots.avatar_color_lime'], amber: m['bots.avatar_color_amber'], orange: m['bots.avatar_color_orange'],
    coral: m['bots.avatar_color_coral'], pink: m['bots.avatar_color_pink'], slate: m['bots.avatar_color_slate'] };
  const faceNames: Record<BotAvatarFace, () => string> = { dots: m['bots.avatar_face_dots'], ovals: m['bots.avatar_face_ovals'], happy: m['bots.avatar_face_happy'],
    sleepy: m['bots.avatar_face_sleepy'], wink: m['bots.avatar_face_wink'], visor: m['bots.avatar_face_visor'] };

  function set(next: BotAvatar) { value = next; photoError = ''; onChange(next); }
  function setShape(shape: string) {
    if (!BOT_AVATAR_SHAPES.includes(shape as BotAvatarShape)) return;
    set({ ...value, shape: shape as BotAvatarShape });
  }
  function setMascot(change: Partial<Pick<Extract<BotAvatar, { kind: 'mascot' }>, 'color' | 'face'>>) { set({ ...mascot, shape: value.shape, ...change }); }
  function shuffle() {
    let next = randomBotAvatar();
    for (let attempt = 0; attempt < 4 && JSON.stringify(next) === JSON.stringify(value); attempt++) next = randomBotAvatar();
    set(next);
  }
  async function choosePhoto(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > MAX_PHOTO_BYTES) { photoError = m['bots.avatar_photo_error'](); return; }
    uploading = true; photoError = '';
    try {
      const attachment = await uploadWorkspaceAttachment(workspaceId, file);
      const next = botAvatarSchema.safeParse({ kind: 'image', shape: value.shape, path: attachment.path ?? '' });
      if (!next.success) throw new Error('invalid');
      set(next.data);
    } catch { photoError = m['bots.avatar_photo_error'](); }
    finally { uploading = false; }
  }
</script>

<div class="picker" data-testid="bot-avatar-picker">
  <div class="row">
    <span class="row-label" id={`${uid}-shape`}>{m['bots.avatar_shape']()}</span>
    <ToggleGroup.Root type="single" variant="outline" size="sm" spacing={1} class="flex-wrap justify-start" value={value.shape}
      onValueChange={(next: string) => next && setShape(next)} aria-labelledby={`${uid}-shape`}>
      {#each BOT_AVATAR_SHAPES as shape (shape)}
        <ToggleGroup.Item value={shape} class="option" aria-label={shapeNames[shape]()} title={shapeNames[shape]()}>
          <BotMascot avatar={{ ...mascot, shape }} size={24} />
        </ToggleGroup.Item>
      {/each}
    </ToggleGroup.Root>
  </div>
  {#if value.kind === 'mascot'}
    <div class="row">
      <span class="row-label" id={`${uid}-color`}>{m['bots.avatar_color']()}</span>
      <ToggleGroup.Root type="single" variant="outline" size="sm" spacing={1} class="flex-wrap justify-start" value={value.color}
        onValueChange={(next: string) => next && BOT_AVATAR_COLORS.includes(next as BotAvatarColor) && setMascot({ color: next as BotAvatarColor })} aria-labelledby={`${uid}-color`}>
        {#each BOT_AVATAR_COLORS as color (color)}
          <ToggleGroup.Item value={color} class="option" aria-label={colorNames[color]()} title={colorNames[color]()}>
            <span class="swatch" style:--swatch={MASCOT_COLORS[color].body} style:--swatch-light={MASCOT_COLORS[color].light}></span>
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
    </div>
    <div class="row">
      <span class="row-label" id={`${uid}-face`}>{m['bots.avatar_face']()}</span>
      <ToggleGroup.Root type="single" variant="outline" size="sm" spacing={1} class="flex-wrap justify-start" value={value.face}
        onValueChange={(next: string) => next && BOT_AVATAR_FACES.includes(next as BotAvatarFace) && setMascot({ face: next as BotAvatarFace })} aria-labelledby={`${uid}-face`}>
        {#each BOT_AVATAR_FACES as face (face)}
          <ToggleGroup.Item value={face} class="option" aria-label={faceNames[face]()} title={faceNames[face]()}>
            <BotMascot avatar={{ ...mascot, shape: 'circle', face }} size={24} />
          </ToggleGroup.Item>
        {/each}
      </ToggleGroup.Root>
    </div>
  {/if}
  <div class="actions">
    {#if value.kind === 'mascot'}<Button type="button" variant="outline" size="sm" onclick={shuffle}><Shuffle size={14} />{m['bots.avatar_shuffle']()}</Button>{/if}
    <Button type="button" variant="outline" size="sm" disabled={uploading || !workspaceId} onclick={() => fileInput?.click()}>
      {#if uploading}<LoaderCircle class="animate-spin" size={14} />{:else}<ImageUp size={14} />{/if}
      {value.kind === 'image' ? m['bots.avatar_photo_change']() : m['bots.avatar_photo']()}
    </Button>
    {#if value.kind === 'image'}<Button type="button" variant="ghost" size="sm" onclick={() => set({ ...lastMascot, shape: value.shape })}><Undo2 size={14} />{m['bots.avatar_photo_remove']()}</Button>{/if}
    <input bind:this={fileInput} class="sr-only" type="file" accept="image/png,image/jpeg,image/webp,image/gif" tabindex="-1" aria-hidden="true" onchange={choosePhoto} />
  </div>
  <p class="status" aria-live="polite">{#if uploading}{m['bots.avatar_photo_uploading']()}{:else if photoError}<span class="error">{photoError}</span>{/if}</p>
</div>

<style>
  .picker { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; min-width: 0; }
  .row { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; min-width: 0; }
  .row-label { font-size: 12px; font-weight: 500; color: var(--app-text-soft); }
  .picker :global(.option) { width: 36px; height: 36px; min-width: 36px; padding: 0 !important; display: inline-grid; place-items: center; border-radius: 10px !important; }
  .picker :global(.option[data-state='on']) { border-color: var(--app-accent) !important; box-shadow: 0 0 0 1px var(--app-accent); background: var(--app-accent-soft) !important; }
  .swatch { width: 20px; height: 20px; border-radius: 999px; background: radial-gradient(circle at 34% 28%, var(--swatch-light), var(--swatch) 62%); box-shadow: inset 0 0 0 1px rgba(0, 0, 0, .12); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .status { min-height: 0; margin: 0; font-size: 12px; color: var(--app-text-muted); }
  .status:empty { display: none; }
  .error { color: var(--app-danger); }
</style>
