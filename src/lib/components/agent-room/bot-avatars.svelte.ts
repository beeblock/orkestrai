import { SvelteMap } from 'svelte/reactivity';
import type { BotAvatar } from '$lib/modules/agent-room/domain/bot-avatar.js';

/**
 * Bot faces known to this window, keyed by node ID. Pages that load bots (Bots, Canvas, Chat)
 * record them here, so every `AgentAvatar` for that bot shows the same mascot or picture.
 */
type Entry = { avatar: BotAvatar; workspaceId: string };
const faces = new SvelteMap<string, Entry>();

export function rememberBotAvatar(nodeId: string, workspaceId: string, avatar: BotAvatar | null | undefined) {
  if (!nodeId) return;
  if (!avatar) { if (faces.has(nodeId)) faces.delete(nodeId); return; }
  const current = faces.get(nodeId);
  if (current && current.workspaceId === workspaceId && JSON.stringify(current.avatar) === JSON.stringify(avatar)) return;
  faces.set(nodeId, { avatar, workspaceId });
}

export function botAvatarFor(nodeId: string): Entry | null {
  return faces.get(nodeId) ?? null;
}
