<script lang="ts">
  import { Button } from '$lib/components/ui/button';
  import { subscribeKnowledge } from '../knowledge-live.js';
  import type { AgentLesson } from '$lib/modules/agent-room/domain/agent-learning.js';
  import type { WorkspaceMemoryEntry } from '$lib/modules/agent-room/domain/types.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, nodeId }: { workspaceId: string; nodeId: string } = $props();
  type Entry = { id: string; title: string; content: string; updatedAt: string; lesson: boolean };
  let entries = $state<Entry[]>([]), loading = $state(true), failed = $state(false);
  let retry = () => {};

  $effect(() => {
    const id = nodeId, workspace = workspaceId;
    const controller = new AbortController();
    const root = `/api/agent-room/workspaces/${encodeURIComponent(workspace)}`;
    let generation = 0, timer: ReturnType<typeof setTimeout> | undefined;
    entries = []; loading = true; failed = false;
    async function load() {
      const ticket = ++generation;
      try {
        const responses = await Promise.all([
          fetch(`${root}/memory?limit=12&nodeId=${encodeURIComponent(id)}`, { signal: controller.signal }),
          fetch(`${root}/learning?status=active&limit=12&nodeId=${encodeURIComponent(id)}`, { signal: controller.signal }),
        ]);
        if (responses.some(response => !response.ok)) throw new Error('memory_load_failed');
        const [facts, lessons] = await Promise.all(responses.map(response => response.json())) as [
          { data: WorkspaceMemoryEntry[] },
          { data: { agents: Array<{ id: string; mode: string }>; entries: AgentLesson[] } },
        ];
        if (controller.signal.aborted || ticket !== generation) return;
        const learning = lessons.data.agents.find(agent => agent.id === id)?.mode === 'off' ? [] : lessons.data.entries;
        entries = [
          ...facts.data.filter(entry => entry.createdByNodeId === id && entry.status === 'active').map(entry => ({ id: `memory:${entry.id}`, title: entry.title, content: entry.content, updatedAt: entry.updatedAt, lesson: false })),
          ...learning.filter(entry => entry.nodeId === id && entry.status === 'active').map(entry => ({ id: `learning:${entry.id}`, title: entry.title, content: entry.correction, updatedAt: entry.updatedAt, lesson: true })),
        ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)).slice(0, 12);
        failed = false;
      } catch {
        if (!controller.signal.aborted && ticket === generation) failed = true;
      } finally {
        if (!controller.signal.aborted && ticket === generation) loading = false;
      }
    }
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void load(), 180); };
    retry = () => { loading = true; void load(); };
    const release = subscribeKnowledge(workspace, schedule, () => {}, ['memoryChanged']);
    void load();
    return () => { controller.abort(); clearTimeout(timer); release(); retry = () => {}; };
  });
</script>

{#if loading}
  <p class="hint" role="status">{m['chat.profile_memory_loading']()}</p>
{:else if failed}
  <p class="hint" role="alert">{m['chat.profile_memory_error']()}</p>
  <Button size="sm" variant="outline" onclick={() => retry()}>{m['chat.profile_memory_retry']()}</Button>
{:else if entries.length}
  <ul>
    {#each entries as entry (entry.id)}
      <li><span class="head"><b>{entry.title}</b>{#if entry.lesson}<span class="tag">{m['learning.active']()}</span>{/if}</span><span class="body">{entry.content}</span></li>
    {/each}
  </ul>
{:else}
  <p class="hint">{m['chat.profile_memory_empty']()}</p>
{/if}

<style>
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); }
  ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; background: var(--app-surface); }
  .head { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .head b { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .tag { flex: none; padding: 1px 7px; border-radius: 999px; background: var(--app-accent-soft); font-size: 11px; }
  .body { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); }
</style>
