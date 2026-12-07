<script lang="ts" module>
  import type { BotAvatar, BotAvatarColor, BotAvatarShape } from '$lib/modules/agent-room/domain/bot-avatar.js';

  /** Rounded silhouettes in a 100×100 box; every face sits around the same eye line. */
  export const MASCOT_SHAPES: Record<BotAvatarShape, string> = {
    circle: 'M50 8a42 42 0 1 1 0 84a42 42 0 1 1 0-84Z',
    squircle: 'M50 8C82 8 92 18 92 50S82 92 50 92 8 82 8 50 18 8 50 8Z',
    diamond: 'M50 6Q56 6 60 10L90 40Q94 44 94 50T90 60L60 90Q56 94 50 94T40 90L10 60Q6 56 6 50T10 40L40 10Q44 6 50 6Z',
    hexagon: 'M45.5 8.6Q50 6 54.5 8.6L85.5 26.4Q90 29 90 34.2V65.8Q90 71 85.5 73.6L54.5 91.4Q50 94 45.5 91.4L14.5 73.6Q10 71 10 65.8V34.2Q10 29 14.5 26.4Z',
    blob: 'M53 7C74 6 93 21 93 45S84 91 56 93 8 82 7 57 27 8 53 7Z',
    shield: 'M47 7.2Q50 6 53 7.2L85 18.6Q90 20.4 90 25.6V50Q90 77 53 93.4Q50 94.6 47 93.4Q10 77 10 50V25.6Q10 20.4 15 18.6Z',
  };
  /** Vivid swatches readable on light and dark surfaces: body, highlight and shade. */
  export const MASCOT_COLORS: Record<BotAvatarColor, { body: string; light: string; shade: string }> = {
    violet: { body: '#8b6cf6', light: '#b9a6fb', shade: '#6a49d8' },
    blue: { body: '#4a8df6', light: '#97c0fb', shade: '#2f6ad4' },
    teal: { body: '#1fb5a6', light: '#7fdcd1', shade: '#128a7e' },
    green: { body: '#3fbf6a', light: '#8fe0a8', shade: '#2a9550' },
    lime: { body: '#93c83a', light: '#c6e68d', shade: '#6f9d22' },
    amber: { body: '#f2b02c', light: '#f8d585', shade: '#cf8b10' },
    orange: { body: '#f6823a', light: '#fab98e', shade: '#d45f1b' },
    coral: { body: '#f2647a', light: '#f8a4b1', shade: '#cf4258' },
    pink: { body: '#e75fb3', light: '#f2a3d4', shade: '#c33f90' },
    slate: { body: '#6f7d93', light: '#aab4c4', shade: '#4f5b6e' },
  };
</script>

<script lang="ts">
  /**
   * An animated bot face. It blinks on its own, bounces while the bot works, and (when `track`
   * is on) its eyes follow the pointer. Reduced-motion users get a still face.
   */
  let { avatar, size = 32, state: mood = 'idle', track = false, workspaceId = '', label = '' }: {
    avatar: BotAvatar; size?: number; state?: 'idle' | 'working' | 'attention' | 'sleeping'; track?: boolean; workspaceId?: string; label?: string;
  } = $props();
  const uid = $props.id();
  const shape = $derived(MASCOT_SHAPES[avatar.shape]);
  const palette = $derived(avatar.kind === 'mascot' ? MASCOT_COLORS[avatar.color] : MASCOT_COLORS.slate);
  // Each mascot blinks on its own rhythm, so a list of bots never blinks in unison.
  const blinkDelay = $derived(`${(uid.split('').reduce((sum, char) => sum + char.charCodeAt(0), 0) % 40) / 10}s`);
  let host = $state<SVGSVGElement | null>(null), look = $state({ x: 0, y: 0 });
  $effect(() => {
    if (!track || !host || matchMedia('(prefers-reduced-motion: reduce)').matches) { look = { x: 0, y: 0 }; return; }
    const element = host;
    const move = (event: PointerEvent) => {
      const box = element.getBoundingClientRect();
      const dx = event.clientX - (box.left + box.width / 2), dy = event.clientY - (box.top + box.height / 2);
      const distance = Math.hypot(dx, dy) || 1, reach = Math.min(1, distance / 240);
      look = { x: (dx / distance) * 4 * reach, y: (dy / distance) * 3 * reach };
    };
    window.addEventListener('pointermove', move);
    return () => window.removeEventListener('pointermove', move);
  });
  const imageSrc = $derived(avatar.kind === 'image' && workspaceId ? `/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/fs/raw?path=${encodeURIComponent(avatar.path)}` : '');
  // A picture that cannot load (removed file, other workspace) falls back to the plain shape.
  let brokenSrc = $state('');
</script>

<svg bind:this={host} class="mascot size-fixed" data-state={mood} width={size} height={size} viewBox="0 0 100 100"
  role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'} style:--blink-delay={blinkDelay}>
  <defs>
    <clipPath id={`${uid}-clip`}><path d={shape} /></clipPath>
    <radialGradient id={`${uid}-shine`} cx="34%" cy="26%" r="78%">
      <stop offset="0%" stop-color={palette.light} />
      <stop offset="55%" stop-color={palette.body} />
      <stop offset="100%" stop-color={palette.shade} />
    </radialGradient>
  </defs>
  <g class="body">
    {#if avatar.kind === 'image' && imageSrc && brokenSrc !== imageSrc}
      <path d={shape} fill={palette.shade} />
      <image href={imageSrc} x="0" y="0" width="100" height="100" preserveAspectRatio="xMidYMid slice" clip-path={`url(#${uid}-clip)`} onerror={() => (brokenSrc = imageSrc)} />
      <path d={shape} fill="none" stroke="rgba(0,0,0,.14)" stroke-width="2" />
    {:else}
      <path d={shape} fill={`url(#${uid}-shine)`} />
      <path d={shape} fill="none" stroke="rgba(0,0,0,.12)" stroke-width="1.6" />
      <ellipse cx="36" cy="26" rx="12" ry="6" fill="#fff" opacity=".28" transform="rotate(-24 36 26)" />
      {#if avatar.kind === 'mascot'}
        <g class="face" transform={`translate(${look.x} ${look.y})`}>
          {#if avatar.face === 'dots'}
            <g class="eyes"><circle cx="38" cy="52" r="6.5" fill="#141822" /><circle cx="62" cy="52" r="6.5" fill="#141822" /><circle cx="40" cy="49.5" r="2" fill="#fff" /><circle cx="64" cy="49.5" r="2" fill="#fff" /></g>
          {:else if avatar.face === 'ovals'}
            <g class="eyes"><ellipse cx="38" cy="51" rx="8" ry="11" fill="#fff" /><ellipse cx="62" cy="51" rx="8" ry="11" fill="#fff" />
              <ellipse cx={39 + look.x * 0.4} cy={54 + look.y * 0.4} rx="4.5" ry="6" fill="#141822" /><ellipse cx={63 + look.x * 0.4} cy={54 + look.y * 0.4} rx="4.5" ry="6" fill="#141822" /></g>
          {:else if avatar.face === 'happy'}
            <g fill="none" stroke="#141822" stroke-width="4.5" stroke-linecap="round"><path d="M31 54q7-9 14 0" /><path d="M55 54q7-9 14 0" /></g>
            <path d="M43 66q7 6 14 0" fill="none" stroke="#141822" stroke-width="3.5" stroke-linecap="round" />
          {:else if avatar.face === 'sleepy'}
            <g fill="none" stroke="#141822" stroke-width="4.5" stroke-linecap="round"><path d="M31 54q7 5 14 0" /><path d="M55 54q7 5 14 0" /></g>
          {:else if avatar.face === 'wink'}
            <g class="eyes"><circle cx="38" cy="52" r="6.5" fill="#141822" /><circle cx="40" cy="49.5" r="2" fill="#fff" /></g>
            <path d="M55 53q7-7 14 0" fill="none" stroke="#141822" stroke-width="4.5" stroke-linecap="round" />
          {:else}
            <rect x="24" y="42" width="52" height="20" rx="10" fill="#141822" />
            <g class="eyes"><circle cx="40" cy="52" r="4.5" fill={palette.light} /><circle cx="60" cy="52" r="4.5" fill={palette.light} /></g>
          {/if}
        </g>
      {/if}
    {/if}
  </g>
</svg>

<style>
  /* `size-fixed` opts out of the 16px icon rule that buttons apply to child SVGs. */
  .mascot { flex: none; overflow: visible; }
  .body { transform-origin: 50% 90%; transform-box: view-box; }
  .eyes { transform-origin: 50% 52%; transform-box: view-box; animation: mascot-blink 5.2s ease-in-out infinite; animation-delay: var(--blink-delay, 0s); }
  .mascot[data-state='working'] .body { animation: mascot-bounce 1.1s ease-in-out infinite; }
  .mascot[data-state='attention'] .body { animation: mascot-nudge 2.4s ease-in-out infinite; }
  .mascot[data-state='sleeping'] .eyes { animation: none; transform: scaleY(.18); }
  .face { transition: transform 160ms ease-out; }
  @keyframes mascot-blink { 0%, 92%, 100% { transform: scaleY(1); } 95% { transform: scaleY(.1); } }
  @keyframes mascot-bounce { 0%, 100% { transform: translateY(0) scale(1, 1); } 40% { transform: translateY(-5%) scale(.98, 1.02); } 60% { transform: translateY(0) scale(1.03, .97); } }
  @keyframes mascot-nudge { 0%, 80%, 100% { transform: rotate(0); } 85% { transform: rotate(-6deg); } 92% { transform: rotate(6deg); } }
  @media (prefers-reduced-motion: reduce) {
    .eyes, .mascot[data-state='working'] .body, .mascot[data-state='attention'] .body { animation: none; }
    .face { transition: none; }
  }
</style>
