<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { Blocks, Sparkles, Plus } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import { botApi } from './bot-api.js';
  import * as m from '$lib/paraglide/messages.js';

  /**
   * Apps (MCP servers) and skills belong to the workspace. The bot uses them in the owner's own
   * conversations, like the Canvas agents; customer chats never reach them, by design.
   */
  let { workspaceId }: { workspaceId: string } = $props();
  type Server = { name: string; url?: string; builtin?: boolean };
  type Skill = { skillId: string; name: string; description?: string };
  let apps = $state<Server[]>([]), skills = $state<Skill[]>([]), loaded = $state(false);
  onMount(() => {
    const controller = new AbortController();
    void Promise.all([
      botApi<Server[]>(`/api/agent-room/workspaces/${workspaceId}/mcps`, undefined, controller.signal).catch(() => [] as Server[]),
      botApi<Skill[]>(`/api/agent-room/workspaces/${workspaceId}/skills`, undefined, controller.signal).catch(() => [] as Skill[]),
    ]).then(([servers, installed]) => { if (controller.signal.aborted) return; apps = servers.filter(server => server.name !== 'orkestrai'); skills = installed.filter(skill => skill.skillId !== 'orkestrai'); loaded = true; });
    return () => controller.abort();
  });
  const open = (tab: 'mcps' | 'skills') => void goto(`/skills?workspace=${encodeURIComponent(workspaceId)}&tab=${tab}`);
</script>

<section class="bot-card" id="bot-apps-settings" aria-labelledby="bot-apps-heading" data-testid="bot-apps-skills">
  <header><h3 id="bot-apps-heading">{m['bots.apps_title']()}</h3><p>{m['bots.apps_hint']()}</p></header>
  <div class="group">
    <div class="group-head"><span class="label"><Blocks size={14} aria-hidden="true" />{m['bots.apps_mcp']()}</span><Button type="button" variant="outline" size="sm" onclick={() => open('mcps')}><Plus size={14} />{m['bots.apps_add_app']()}</Button></div>
    {#if apps.length}<ul>{#each apps as app (app.name)}<li><span class="name">{app.name}</span>{#if app.url}<span class="meta">{app.url}</span>{/if}</li>{/each}</ul>
    {:else if loaded}<p class="empty">{m['bots.apps_none']()}</p>{/if}
  </div>
  <div class="group">
    <div class="group-head"><span class="label"><Sparkles size={14} aria-hidden="true" />{m['bots.apps_skills']()}</span><Button type="button" variant="outline" size="sm" onclick={() => open('skills')}><Plus size={14} />{m['bots.apps_add_skill']()}</Button></div>
    {#if skills.length}<ul>{#each skills as skill (skill.skillId)}<li><span class="name">{skill.name}</span>{#if skill.description}<span class="meta">{skill.description}</span>{/if}</li>{/each}</ul>
    {:else if loaded}<p class="empty">{m['bots.skills_none']()}</p>{/if}
  </div>
  <p class="note">{m['bots.apps_customers_note']()}</p>
</section>

<style>
  .bot-card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); scroll-margin-top: 16px; }
  header { display: grid; gap: 4px; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  header p, .note { margin: 0; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .group-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; }
  ul { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
  li { display: grid; gap: 2px; min-width: 0; padding: 8px 10px; border: 1px solid var(--app-border); border-radius: 8px; }
  .name { font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
  .meta { font-size: 11.5px; color: var(--app-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .empty { margin: 0; font-size: 12px; color: var(--app-text-muted); }
</style>
