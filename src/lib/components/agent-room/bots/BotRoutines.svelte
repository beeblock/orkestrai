<script lang="ts">
  import { getCsrfToken } from '@beeblock/svelar/http';
  import { toast } from '@beeblock/svelar/ui';
  import { CalendarClock, LoaderCircle, Pencil, Play, Settings2, Trash2 } from '@lucide/svelte';
  import { Switch } from '$lib/components/ui/switch';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import { Button } from '$lib/components/ui/button';
  import { Input } from '$lib/components/ui/input';
  import { subscribeKnowledge } from '../knowledge-live.js';
  import { routineCadence, routineNextRun } from '../chat/routine-labels.js';
  import type { Routine } from '$lib/modules/agent-room/domain/types.js';
  import * as m from '$lib/paraglide/messages.js';

  let { workspaceId, nodeId, title, onAutomations, onCount }: {
    workspaceId: string; nodeId: string; title: string; onAutomations: () => void; onCount?: (count: number) => void;
  } = $props();
  let routines = $state<Routine[]>([]), loading = $state(true), failed = $state(false);
  let retry = () => {};
  let draft = $state(''), sending = $state(false);
  let busyId = $state(''), confirm = $state<{ kind: 'run' | 'delete'; routine: Routine } | null>(null);
  const routineBase = $derived(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/routines`);

  // Inline actions reuse the existing routine endpoints; the server keeps revision/occurrence rules.
  async function routineRequest(routine: Routine, path: string, method: string, body?: unknown) {
    if (busyId) return false;
    busyId = routine.id;
    const csrf = getCsrfToken();
    try {
      const response = await fetch(`${routineBase}/${encodeURIComponent(routine.id)}${path}`, {
        method, headers: { 'content-type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) throw new Error('routine_action_failed');
      return true;
    } catch { toast.error(m['bots.routine_action_failed']()); return false; }
    finally { busyId = ''; }
  }
  async function setEnabled(routine: Routine, enabled: boolean) {
    const previous = routine.enabled;
    routines = routines.map(item => item.id === routine.id ? { ...item, enabled } : item);
    if (!await routineRequest(routine, '', 'PATCH', { enabled })) routines = routines.map(item => item.id === routine.id ? { ...item, enabled: previous } : item);
  }
  async function confirmAction() {
    const current = confirm;
    confirm = null;
    if (!current) return;
    if (current.kind === 'run') { if (await routineRequest(current.routine, '/run', 'POST')) toast.success(m['bots.routine_ran']({ name: current.routine.name })); }
    else if (await routineRequest(current.routine, '', 'DELETE')) routines = routines.filter(item => item.id !== current.routine.id);
  }

  $effect(() => {
    const id = nodeId, workspace = workspaceId;
    const controller = new AbortController();
    const root = `/api/agent-room/workspaces/${encodeURIComponent(workspace)}`;
    let ticket = 0, timer: ReturnType<typeof setTimeout> | undefined;
    routines = []; loading = true; failed = false;
    const load = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const current = ++ticket;
        try {
          const response = await fetch(`${root}/routines`, { signal: controller.signal });
          if (!response.ok) throw new Error('routine_load_failed');
          const body = await response.json() as { data?: Routine[] };
          if (controller.signal.aborted || current !== ticket) return;
          routines = (body.data ?? []).filter(routine => routine.targetNodeId === id);
          failed = false;
          onCount?.(routines.length);
        } catch { if (!controller.signal.aborted && current === ticket) failed = true; }
        finally { if (!controller.signal.aborted && current === ticket) loading = false; }
      }, 150);
    };
    const release = subscribeKnowledge(workspace, load, () => {}, ['routinesChanged']);
    retry = () => { loading = true; load(); };
    load();
    return () => { controller.abort(); clearTimeout(timer); release(); retry = () => {}; };
  });

  // The bot turns the sentence into a native routine with its own tools and confirms in the conversation.
  async function ask() {
    const sentence = draft.trim();
    if (!sentence || sending) return;
    sending = true;
    const csrf = getCsrfToken();
    const response = await fetch(`/api/agent-room/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(`dm:${nodeId}`)}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: JSON.stringify({ body: m['chat.routine_request']({ sentence }) }),
    }).catch(() => null);
    sending = false;
    if (response?.ok) { draft = ''; toast.success(m['chat.routine_sent']({ name: title })); }
    else toast.error(m['chat.send_failed']());
  }
</script>

<div class="routines" data-testid="bot-routines">
  <form class="ask" onsubmit={(event) => { event.preventDefault(); void ask(); }}>
    <label for="bot-routine-sentence">{m['chat.routine_label']()}</label>
    <div class="ask-row">
      <Input id="bot-routine-sentence" bind:value={draft} placeholder={m['chat.routine_placeholder']()} />
      <Button type="submit" disabled={!draft.trim() || sending}>{#if sending}<LoaderCircle size={14} class="animate-spin" />{/if}{m['chat.routine_create']()}</Button>
    </div>
    <p class="hint">{m['bots.routines_hint']()}</p>
  </form>

  <section aria-labelledby="bot-routines-heading" class="list">
    <div class="list-head">
      <h3 id="bot-routines-heading">{m['chat.profile_routines']()}</h3>
      <Button variant="ghost" size="sm" onclick={onAutomations}><Settings2 size={14} />{m['bots.routines_manage']()}</Button>
    </div>
    {#if loading}
      <p class="hint" role="status"><LoaderCircle size={14} class="mr-1 inline animate-spin" />{m['bots.loading']()}</p>
    {:else}
      {#if failed}<div class="grid justify-items-start gap-2"><p class="hint" role="alert">{m['bots.routines_load_failed']()}</p><Button type="button" size="sm" variant="outline" onclick={() => retry()}>{m['chat.load_retry']()}</Button></div>{/if}
      {#if routines.length}
      <ul>
        {#each routines as routine (routine.id)}
          <li class:off={!routine.enabled}>
            <span class="icon" aria-hidden="true"><CalendarClock size={15} /></span>
            <span class="text"><b>{routine.name}</b><span>{[routineCadence(routine), routineNextRun(routine), routine.runCount ? m['chat.routine_runs']({ count: routine.runCount }) : null].filter(Boolean).join(' · ')}</span></span>
            {#if !routine.enabled}<span class="paused">{m['bots.routine_paused']()}</span>{/if}
            <span class="actions">
              <Switch checked={routine.enabled} disabled={busyId === routine.id} onCheckedChange={(value: boolean) => void setEnabled(routine, value)} aria-label={m['bots.routine_active']({ name: routine.name })} title={m['bots.routine_active']({ name: routine.name })} />
              <Button size="icon-sm" variant="ghost" disabled={busyId === routine.id || !routine.enabled} aria-label={m['bots.routine_run_now']()} title={m['bots.routine_run_now']()} onclick={() => (confirm = { kind: 'run', routine })}><Play size={14} /></Button>
              <Button size="icon-sm" variant="ghost" aria-label={m['bots.routine_edit']()} title={m['bots.routine_edit']()} onclick={onAutomations}><Pencil size={14} /></Button>
              <Button size="icon-sm" variant="ghost" disabled={busyId === routine.id} aria-label={m['bots.routine_delete']()} title={m['bots.routine_delete']()} onclick={() => (confirm = { kind: 'delete', routine })}><Trash2 size={14} /></Button>
            </span>
          </li>
        {/each}
      </ul>
    {:else if !failed}
      <p class="empty">{m['chat.profile_routines_empty']()}</p>
      {/if}
    {/if}
  </section>
</div>
<AlertDialog.Root open={Boolean(confirm)} onOpenChange={open => { if (!open) confirm = null; }}>
  <AlertDialog.Content>
    <AlertDialog.Header>
      <AlertDialog.Title>{confirm?.kind === 'run' ? m['bots.routine_run_title']({ name: confirm.routine.name }) : m['bots.routine_delete_title']({ name: confirm?.routine.name ?? '' })}</AlertDialog.Title>
      <AlertDialog.Description>{confirm?.kind === 'run' ? m['bots.routine_run_hint']() : m['bots.routine_delete_hint']()}</AlertDialog.Description>
    </AlertDialog.Header>
    <AlertDialog.Footer><AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel><AlertDialog.Action onclick={() => void confirmAction()}>{confirm?.kind === 'run' ? m['bots.routine_run_now']() : m['bots.routine_delete']()}</AlertDialog.Action></AlertDialog.Footer>
  </AlertDialog.Content>
</AlertDialog.Root>

<style>
  .routines { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 22px; }
  .ask { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .ask label { font-size: 14px; font-weight: 600; }
  .ask-row { display: flex; min-width: 0; gap: 8px; }
  .ask-row :global(input) { flex: 1; min-width: 0; }
  .hint { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .list-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .list-head h3 { margin: 0; font-size: 14px; font-weight: 600; }
  ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 0; list-style: none; }
  li { display: flex; flex-wrap: wrap; min-width: 0; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; background: var(--app-surface); }
  li.off .text { opacity: .6; }
  .icon { display: grid; grid-template-columns: minmax(0, 1fr); flex: none; place-items: center; width: 28px; height: 28px; border-radius: 8px; background: var(--app-hover); color: var(--app-text-soft); }
  .text { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1 1 180px; min-width: 0; gap: 2px; }
  .text b { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .text span { font-size: 12px; color: var(--app-text-muted); overflow-wrap: anywhere; }
  .actions { display: flex; flex: none; align-items: center; gap: 2px; }
  .actions :global([data-slot='switch']) { margin-right: 6px; }
  .paused { flex: none; padding: 1px 8px; border-radius: 999px; background: var(--app-hover); font-size: 11px; color: var(--app-text-soft); }
  .empty { margin: 0; padding: 18px; border: 1px dashed var(--app-border); border-radius: 12px; font-size: 13px; color: var(--app-text-muted); }
</style>
