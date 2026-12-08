import { randomUUID } from 'node:crypto';

// A bounded, data-free invalidation token. No memory text or contact identity is
// placed in workspace snapshots or WebSocket events.
const boot = randomUUID();
const generations = new Map<string, number>();
export function botMemoryVersion(workspaceId: string, nodeId: string): string { return `${boot}:${generations.get(`${workspaceId}:${nodeId}`) ?? 0}`; }
export function signalBotMemory(workspaceId: string, nodeId: string): void {
  const key = `${workspaceId}:${nodeId}`;
  generations.set(key, (generations.get(key) ?? 0) + 1);
  while (generations.size > 10_000) generations.delete(generations.keys().next().value!);
  (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'botMemoryChanged', workspaceId, nodeId });
}
