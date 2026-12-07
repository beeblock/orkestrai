<script lang="ts">
  import { agentColor, agentInitials } from './agent-identity.js';
  import { botAvatarFor } from './bot-avatars.svelte.js';
  import BotMascot from './BotMascot.svelte';
  import type { BotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';

  /** Initials tile for agents; bots with a saved face (passed in or remembered for the node) show their mascot. */
  let { nodeId, title, size = 20, avatar = null, workspaceId = '', state: mood = 'idle' }: {
    nodeId: string; title: string; size?: number; avatar?: BotAvatar | null; workspaceId?: string;
    state?: 'idle' | 'working' | 'attention' | 'sleeping';
  } = $props();

  const remembered = $derived(avatar ? null : botAvatarFor(nodeId));
  const face = $derived(avatar ?? remembered?.avatar ?? null);
  const faceWorkspace = $derived(workspaceId || remembered?.workspaceId || '');
  const color = $derived(agentColor(nodeId));
  const initials = $derived(agentInitials(title));
</script>

{#if face}
  <BotMascot avatar={face} {size} state={mood} workspaceId={faceWorkspace} />
{:else}
  <span
    class="agent-avatar"
    aria-hidden="true"
    style={`--avatar-size:${size}px;--avatar-bg:${color.bg};--avatar-ink:${color.ink}`}
  >{initials}</span>
{/if}

<style>
  .agent-avatar {
    width: var(--avatar-size);
    height: var(--avatar-size);
    flex: none;
    display: inline-grid;
    place-items: center;
    border-radius: calc(var(--avatar-size) * 0.3);
    background: var(--avatar-bg);
    color: var(--avatar-ink);
    font-size: max(11px, calc(var(--avatar-size) * 0.4));
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1;
    user-select: none;
  }
</style>
