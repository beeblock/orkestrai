/** Refresh linked-account metadata without broadcasting private data or reloading a Canvas. */
export function broadcastBotConnectionsChanged(): void {
  (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'botConnectionsChanged' });
}
