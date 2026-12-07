<script lang="ts">
  import { MessagesSquare, Link2 } from '@lucide/svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import { Button } from '$lib/components/ui/button';
  import BotMascot, { MASCOT_COLORS } from '../BotMascot.svelte';
  import type { PersonalBotSummary } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import * as m from '$lib/paraglide/messages.js';

  /** Greets a newly created bot: it already works in the app; channels are an optional next step. */
  let { bot, workspaceId, onChat, onChannels }: { bot: PersonalBotSummary; workspaceId: string; onChat: () => void; onChannels: () => void } = $props();
  let mood = $state<'working' | 'idle'>('working');
  $effect(() => { const timer = setTimeout(() => (mood = 'idle'), 1400); return () => clearTimeout(timer); });
  const tint = $derived(bot.avatar.kind === 'mascot' ? MASCOT_COLORS[bot.avatar.color].body : 'var(--app-accent)');
  const sparks = Array.from({ length: 12 }, (_, index) => index);
</script>

<Dialog.Root open onOpenChange={open => !open && onChat()}>
  <Dialog.Content class="overflow-hidden p-0 sm:max-w-[440px]" data-testid="bot-welcome">
    <div class="welcome" style:--tint={tint}>
      <div class="stage" aria-hidden="true">
        {#each sparks as spark (spark)}<span class="spark" style:--a={`${spark * 30}deg`} style:--d={`${(spark % 3) * 60}ms`}></span>{/each}
        <span class="hero"><BotMascot avatar={bot.avatar} size={104} state={mood} track {workspaceId} /></span>
      </div>
      <Dialog.Header class="items-center text-center">
        <Dialog.Title class="text-xl">{m['bots.welcome_title']({ name: bot.title })}</Dialog.Title>
        <Dialog.Description class="text-pretty">{m['bots.welcome_body']()}</Dialog.Description>
      </Dialog.Header>
      <div class="actions">
        <Button onclick={onChat}><MessagesSquare size={15} />{m['bots.welcome_chat']()}</Button>
        <Button variant="outline" onclick={onChannels}><Link2 size={15} />{m['bots.welcome_channel']()}</Button>
      </div>
    </div>
  </Dialog.Content>
</Dialog.Root>

<style>
  .welcome { display: grid; gap: 18px; padding: 28px 24px 24px; background: radial-gradient(90% 70% at 50% 0%, color-mix(in srgb, var(--tint) 20%, transparent), transparent 70%); }
  .stage { position: relative; display: grid; place-items: center; height: 132px; }
  .hero { display: inline-grid; animation: welcome-pop 620ms cubic-bezier(.2, .9, .3, 1.35) both; }
  .spark { position: absolute; left: 50%; top: 50%; width: 7px; height: 7px; margin: -3.5px; border-radius: 999px; background: var(--tint);
    opacity: 0; animation: welcome-spark 900ms cubic-bezier(.15, .7, .3, 1) both; animation-delay: calc(180ms + var(--d)); }
  .spark:nth-child(3n) { width: 5px; height: 5px; background: color-mix(in srgb, var(--tint) 55%, white); }
  .actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
  @keyframes welcome-pop { 0% { transform: scale(.3) translateY(24px); opacity: 0; } 60% { transform: scale(1.08) translateY(-4px); opacity: 1; } 100% { transform: none; opacity: 1; } }
  @keyframes welcome-spark { 0% { transform: rotate(var(--a)) translateX(0) scale(.4); opacity: 0; } 25% { opacity: 1; } 100% { transform: rotate(var(--a)) translateX(84px) scale(1); opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .hero, .spark { animation: none; } .spark { display: none; } }
</style>
