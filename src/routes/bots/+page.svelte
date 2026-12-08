<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { replaceState } from '$app/navigation';
  import { CircleAlert, UsersRound, Plus, RadioTower, Blocks, LoaderCircle, Trash2, MessagesSquare, Link2, Workflow, CalendarClock, Activity, SlidersHorizontal, Inbox, Brain } from '@lucide/svelte';
  import { Button } from '$lib/components/ui/button';
  import * as Tabs from '$lib/components/ui/tabs';
  import BotEditor from '$lib/components/agent-room/bots/BotEditor.svelte';
  import BotSafetyEditor from '$lib/components/agent-room/bots/BotSafetyEditor.svelte';
  import BotKnowledge from '$lib/components/agent-room/bots/BotKnowledge.svelte';
  import BotAppsSkills from '$lib/components/agent-room/bots/BotAppsSkills.svelte';
  import { botStarters } from '$lib/components/agent-room/bots/bot-starters.js';
  import BotGroupEditor from '$lib/components/agent-room/bots/BotGroupEditor.svelte';
  import BotRoutines from '$lib/components/agent-room/bots/BotRoutines.svelte';
  import BotMemory from '$lib/components/agent-room/bots/BotMemory.svelte';
  import BotLongMemory from '$lib/components/agent-room/bots/BotLongMemory.svelte';
  import BotChecklist from '$lib/components/agent-room/bots/BotChecklist.svelte';
  import BotSettingsNav from '$lib/components/agent-room/bots/BotSettingsNav.svelte';
  import BotSettingsGroupTitle from '$lib/components/agent-room/bots/BotSettingsGroupTitle.svelte';
  import BotExportCard from '$lib/components/agent-room/bots/BotExportCard.svelte';
  import BotServiceDesk from '$lib/components/agent-room/bots/BotServiceDesk.svelte';
  import BotUsage from '$lib/components/agent-room/bots/BotUsage.svelte';
  import BotSimulator from '$lib/components/agent-room/bots/BotSimulator.svelte';
  import BotBusinessHoursEditor from '$lib/components/agent-room/bots/BotBusinessHoursEditor.svelte';
  import { botApi, type BotProviderOption } from '$lib/components/agent-room/bots/bot-api.js';
  import AgentChatFace from '$lib/components/agent-room/chat/AgentChatFace.svelte';
  import AgentAlwaysOnPanel from '$lib/components/agent-room/chat/AgentAlwaysOnPanel.svelte';
  import AgentAvatar from '$lib/components/agent-room/AgentAvatar.svelte';
  import BotMascot from '$lib/components/agent-room/BotMascot.svelte';
  import BotWelcome from '$lib/components/agent-room/bots/BotWelcome.svelte';
  import { rememberBotAvatar } from '$lib/components/agent-room/bot-avatars.svelte.js';
  import { PRESET_AVATARS } from '$lib/modules/agent-room/domain/bot-avatar.js';
  import AgentGlyph from '$lib/components/agent-room/AgentGlyph.svelte';
  import WhatsAppConnections from '$lib/components/agent-room/bots/WhatsAppConnections.svelte';
  import BotGroupChat from '$lib/components/agent-room/bots/BotGroupChat.svelte';
  import AutomationWorkspace from '$lib/components/agent-room/AutomationWorkspace.svelte';
  import IntegrationCenterPanel from '$lib/components/agent-room/IntegrationCenterPanel.svelte';
  import * as Dialog from '$lib/components/ui/dialog';
  import * as AlertDialog from '$lib/components/ui/alert-dialog';
  import AgentRuntimeDialog from '$lib/components/agent-room/canvas/AgentRuntimeDialog.svelte';
  import { retainAgentStatus, agentStatus, statusClock } from '$lib/components/agent-room/agent-status.svelte.js';
  import { agentStateLabel, elapsedLabel } from '$lib/components/agent-room/agent-status-labels.js';
  import { agentTone, elapsedParts } from '$lib/components/agent-room/agent-identity.js';
  import { clearWorkspaceContext, publishWorkspaceContext, registerWorkspaceSelector } from '$lib/components/agent-room/workspace-context.svelte.js';
  import type { PersonalBotSummary, PersonalBotGroup } from '$lib/modules/agent-room/contracts/schemas/personal-bot.schema.js';
  import type { TerminalNodePayload, Workspace } from '$lib/modules/agent-room/domain/types.js';
  import type { ChannelMessage } from '$lib/modules/agent-room/domain/channels.js';
  import * as m from '$lib/paraglide/messages.js';

  const TABS = ['chat', 'channels', 'flows', 'requests', 'routines', 'memory', 'activity', 'settings'] as const;
  type BotTab = typeof TABS[number];
  const isTab = (value: string | null): value is BotTab => TABS.includes(value as BotTab);

  let workspaces = $state<Workspace[]>([]), workspaceId = $state('');
  let bots = $state<PersonalBotSummary[]>([]), groups = $state<PersonalBotGroup[]>([]), providers = $state<BotProviderOption[]>([]);
  let selectedId = $state(''), groupId = $state(''), loading = $state(true), failed = $state(false), connected = $state(false);
  let creating = $state(false), groupEditor = $state(false), runtimeOpen = $state(false);
  let welcomeBot = $state<PersonalBotSummary | null>(null);
  let tab = $state<BotTab>('chat');
  let visited = $state<BotTab[]>(['chat']);
  let chatNames = $state<Record<string, string>>({});
  let settingsColumn = $state<HTMLElement | null>(null);
  let groupTab = $state<'chat' | 'settings'>('chat');
  let generation = 0;
  let automationOpen = $state(false), groupEditing = $state<PersonalBotGroup | null>(null), confirmRemove = $state(false);
  let viewportWidth = $state(1200);
  let channelSetup = $state<{ provider: 'telegram' | 'slack'; workspaceId: string; nodeId: string } | null>(null);
  const selected = $derived(bots.find(bot => bot.id === selectedId) ?? null);
  const group = $derived(groups.find(item => item.id === groupId) ?? null);
  const selectedPayload = $derived(selected ? ({ provider: selected.provider, model: selected.model, effort: selected.effort,
    profileId: selected.profileId, personalBot: true, agentTransport: selected.transport, agentRuntimeMode: selected.runtimeMode }) as TerminalNodePayload : null);
  // Only the open bot header needs a per-second clock; the shared Canvas clock stays at its slower cadence.
  let headerNow = $state(Date.now());
  const selectedSince = $derived.by(() => {
    if (!selected || selected.usageBlock || botActivity(selected) === 'idle' && selected.runtimeMode === 'on_demand' && !agentStatus.agents[selected.id]?.sessionAlive) return null;
    const status = agentStatus.agents[selected.id];
    const parts = status ? elapsedParts(status.stateSince, Math.max(statusClock.now, headerNow)) : null;
    return parts ? elapsedLabel(parts) : null;
  });
  const flowCount = $derived(selected ? (selected.workflows ?? (selected.workflow ? [selected.workflow] : [])).length : 0);

  async function refresh() {
    if (!workspaceId) return;
    const id = workspaceId, ticket = ++generation;
    try {
      const result = await botApi<{ bots: PersonalBotSummary[]; groups: PersonalBotGroup[]; providers: BotProviderOption[] }>(`/api/agent-room/workspaces/${id}/bots`);
      if (id !== workspaceId || ticket !== generation) return;
      const previous = new Map(bots.map(bot => [bot.id, bot]));
      bots = result.bots.map(bot => { const old = previous.get(bot.id); return old && Object.keys(bot).every(key => old[key as keyof PersonalBotSummary] === bot[key as keyof PersonalBotSummary]) ? old : bot; });
      groups = result.groups; providers = result.providers; failed = false;
      for (const bot of result.bots) rememberBotAvatar(bot.id, id, bot.avatar);
      if (!selectedId && !groupId) selectedId = bots[0]?.id ?? '';
      if (selectedId && !bots.some(bot => bot.id === selectedId)) selectedId = bots[0]?.id ?? '';
      if (groupId && !groups.some(item => item.id === groupId)) groupId = '';
    } catch { if (id === workspaceId) failed = true; }
    finally { if (id === workspaceId) loading = false; }
  }
  $effect(() => { publishWorkspaceContext('bots', workspaceId || null, selectedId || null); });
  $effect(() => {
    if (!workspaceId) return;
    const url = new URL(location.href);
    url.searchParams.set('workspace', workspaceId);
    if (selectedId) url.searchParams.set('node', selectedId); else url.searchParams.delete('node');
    if (groupId) url.searchParams.set('group', groupId); else url.searchParams.delete('group');
    if (selectedId && tab !== 'chat') url.searchParams.set('tab', tab); else url.searchParams.delete('tab');
    untrack(() => replaceState(url, {}));
  });
  $effect(() => {
    const id = workspaceId;
    if (!id) return;
    return untrack(() => { void refresh(); return retainAgentStatus(id); });
  });
  // Each bot starts with its conversation mounted; other sections mount on first visit and keep their drafts.
  $effect(() => { void selectedId; untrack(() => { visited = [tab]; chatNames = {}; }); });

  onMount(() => {
    const clock = setInterval(() => { if (document.visibilityState === 'visible') headerNow = Date.now(); }, 1_000);
    const params = new URLSearchParams(location.search);
    const requestedTab = params.get('tab');
    if (isTab(requestedTab)) { tab = requestedTab; visited = [requestedTab]; }
    void botApi<Workspace[]>('/api/agent-room/workspaces').then(list => {
      workspaces = list;
      const preferred = params.get('workspace') ?? localStorage.getItem('orkestrai.activeWorkspaceId');
      workspaceId = list.find(item => item.id === preferred)?.id ?? list[0]?.id ?? '';
      selectedId = params.get('node') ?? '';
      groupId = params.get('group') ?? '';
      if (!workspaceId) loading = false;
    }).catch(() => { failed = true; loading = false; });
    const unregister = registerWorkspaceSelector(id => { workspaceId = id; selectedId = ''; groupId = ''; loading = true; });
    let stopped = false, socket: WebSocket | null = null, retry: ReturnType<typeof setTimeout> | undefined;
    let refreshTimer: ReturnType<typeof setTimeout> | undefined, connectionTimer: ReturnType<typeof setTimeout> | undefined, lastFrame = Date.now();
    const schedule = () => {
      if (refreshTimer) return;
      refreshTimer = setTimeout(() => { refreshTimer = undefined; void refresh(); }, 300);
    };
    function connect() {
      if (stopped) return;
      const live = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/agent-room/pty`);
      socket = live;
      live.onopen = () => {
        connected = true; lastFrame = Date.now();
        live.send(JSON.stringify({ type: 'subscribe', events: ['channelMessage', 'channelHistoryChanged', 'workspaceChanged', 'messageDelivery', 'botConnectionsChanged'] }));
        schedule(); window.dispatchEvent(new CustomEvent('orkestrai:bots-changed')); window.dispatchEvent(new CustomEvent('orkestrai:bots-reconnected'));
      };
      live.onmessage = event => {
        lastFrame = Date.now();
        let frame: { type?: string; workspaceId?: string; channel?: string; message?: ChannelMessage };
        try { frame = JSON.parse(String(event.data)); } catch { return; }
        if (frame.type === 'botConnectionsChanged') {
          // Accounts may belong to another workspace. Refresh only account metadata,
          // coalescing bursts; never reload its Canvas or switch the active workspace.
          if (!connectionTimer) connectionTimer = setTimeout(() => {
            connectionTimer = undefined;
            window.dispatchEvent(new CustomEvent('orkestrai:bots-changed'));
          }, 100);
          return;
        }
        if (frame.workspaceId && frame.workspaceId !== workspaceId) return;
        if (frame.type === 'channelMessage' && frame.message) {
          window.dispatchEvent(new CustomEvent('orkestrai:channel-message', { detail: frame }));
        } else if (frame.type === 'channelHistoryChanged') {
          window.dispatchEvent(new CustomEvent('orkestrai:channel-history', { detail: frame }));
        } else if (frame.type === 'workspaceChanged') { window.dispatchEvent(new CustomEvent('orkestrai:bots-changed')); schedule(); }
      };
      live.onclose = () => { connected = false; if (!stopped) retry = setTimeout(connect, 2_000); };
      live.onerror = () => live.close();
    }
    connect();
    const heartbeat = setInterval(() => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      if (Date.now() - lastFrame > 30_000) { socket.close(); return; }
      socket.send(JSON.stringify({ type: 'ping' }));
    }, 10_000);
    return () => { stopped = true; generation++; clearInterval(clock); unregister(); clearWorkspaceContext('bots'); clearInterval(heartbeat); clearTimeout(retry); clearTimeout(refreshTimer); clearTimeout(connectionTimer); socket?.close(); };
  });

  function selectTab(value: string) {
    if (!isTab(value)) return;
    tab = value;
    if (!visited.includes(value)) visited = [...visited, value];
  }
  async function openSection(value: BotTab, anchor?: string) {
    selectTab(value);
    if (!anchor) return;
    await tick();
    document.getElementById(anchor)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  async function removeSelected() {
    try {
      await botApi(`/api/agent-room/workspaces/${workspaceId}/bots`, selected ? { command: 'remove', nodeId: selected.id } : { command: 'group_archive', groupId: group!.id, revision: group!.revision });
      confirmRemove = false; await refresh();
    } catch { failed = true; }
  }
  // A new bot opens on its conversation: it already works in the app, and channels stay an optional next step.
  function created(bot: PersonalBotSummary) { selectedId = bot.id; groupId = ''; creating = false; tab = 'chat'; visited = ['chat']; welcomeBot = bot; void refresh(); }
  function mascotState(bot: PersonalBotSummary) {
    const tone = agentTone(botActivity(bot));
    return tone === 'working' ? 'working' as const : tone === 'attention' || tone === 'blocked' ? 'attention' as const : botActivity(bot) === 'idle' && bot.runtimeMode === 'on_demand' && !agentStatus.agents[bot.id]?.sessionAlive ? 'sleeping' as const : 'idle' as const;
  }
  function applySaved(bot: PersonalBotSummary) { if (bot?.id) bots = bots.map(item => item.id === bot.id ? bot : item); }
  async function profileSaved(bot: PersonalBotSummary) { applySaved(bot); await refresh(); }
  async function flowsSaved(bot: PersonalBotSummary) { applySaved(bot); await refresh(); }
  function botActivity(bot: PersonalBotSummary) {
    const status = agentStatus.agents[bot.id];
    if (bot.usageBlock) return 'blocked';
    const sleeping = bot.runtimeMode === 'on_demand' && !status?.sessionAlive && (!status || status.state === 'disconnected' || status.state === 'idle');
    return sleeping ? 'idle' : status ? (status.sessionAlive ? status.state : 'disconnected') : 'idle';
  }
  function botStatus(bot: PersonalBotSummary) {
    if (bot.usageBlock) return m['bots.quota_paused']();
    const status = agentStatus.agents[bot.id];
    return bot.runtimeMode === 'on_demand' && !status?.sessionAlive && (!status || status.state === 'disconnected' || status.state === 'idle')
      ? m['agent_runtime.sleeping']() : agentStateLabel(status?.state ?? 'idle');
  }
  function providerName(bot: PersonalBotSummary) {
    const name = providers.find(item => item.id === bot.provider)?.displayName ?? bot.provider;
    return bot.model ? `${name} · ${bot.model}` : name;
  }
  const tabItems = $derived([
    { value: 'chat' as const, label: m['bots.tab_chat'](), icon: MessagesSquare },
    { value: 'channels' as const, label: m['bots.tab_channels'](), icon: Link2 },
    { value: 'flows' as const, label: m['bots.tab_flows'](), icon: Workflow, count: flowCount },
    { value: 'requests' as const, label: m['bots.tab_requests'](), icon: Inbox },
    { value: 'routines' as const, label: m['bots.tab_routines'](), icon: CalendarClock },
    { value: 'memory' as const, label: m['bots.tab_memory'](), icon: Brain },
    { value: 'activity' as const, label: m['bots.tab_activity'](), icon: Activity },
    { value: 'settings' as const, label: m['bots.tab_settings'](), icon: SlidersHorizontal },
  ]);
</script>

{#snippet groupFace(item: PersonalBotGroup, size: number)}
  {@const members = item.memberIds.map(id => bots.find(bot => bot.id === id)).filter((bot): bot is PersonalBotSummary => Boolean(bot)).slice(0, 3)}
  {#if members.length}
    <!-- Up to three member faces, overlapped like a small crew. -->
    <span class="group-face" data-count={members.length} style:--size={`${size}px`} aria-hidden="true">
      {#each members as member (member.id)}<span><BotMascot avatar={member.avatar} size={Math.round(size * (members.length === 1 ? 1 : .62))} {workspaceId} /></span>{/each}
    </span>
  {:else}
    <span class="group-avatar" class:large={size > 30} aria-hidden="true"><UsersRound size={size > 30 ? 18 : 16} /></span>
  {/if}
{/snippet}

<svelte:window bind:innerWidth={viewportWidth} />
<div class="bots-mode" data-testid="bots-mode">
  <aside class="bot-sidebar" aria-label={m['bots.title']()}>
    <div class="sidebar-heading">
      <h1>{m['bots.title']()}</h1>
      <Button size="sm" variant="outline" class="h-7 gap-1 px-2" aria-label={m['bots.create']()} title={m['bots.create']()} disabled={!workspaceId} onclick={() => (creating = true)}><Plus size={14} /><span class="new-bot-label">{m['bots.new']()}</span></Button>
    </div>
    <nav class="bot-list" aria-label={m['bots.list_label']()}>
      {#each bots as bot (bot.id)}
        <button class="bot-row" title={bot.title} aria-label={`${bot.title}, ${botStatus(bot)}`} aria-current={selectedId === bot.id && !groupId ? 'page' : undefined} onclick={() => { selectedId = bot.id; groupId = ''; }}>
          <AgentAvatar nodeId={bot.id} title={bot.title} size={30} avatar={bot.avatar} {workspaceId} state={mascotState(bot)} />
          <span class="bot-info"><strong>{bot.title}</strong><small><AgentGlyph tone={agentTone(botActivity(bot))} label={botStatus(bot)} size={10} />{botStatus(bot)}</small></span>
        </button>
      {/each}
      <div class="group-heading"><span>{m['bots.groups']()}</span><Button size="icon-sm" variant="ghost" aria-label={m['bots.create_group']()} title={m['bots.create_group']()} disabled={!bots.length} onclick={() => { groupEditing = null; groupEditor = true; }}><Plus size={14} /></Button></div>
      {#each groups as item (item.id)}<button class="bot-row" title={item.title} aria-label={item.title} aria-current={groupId === item.id ? 'page' : undefined} onclick={() => { groupId = item.id; selectedId = ''; }}>{@render groupFace(item, 30)}<span class="bot-info"><strong>{item.title}</strong><small>{item.memberIds.length} · {m['bots.members']()}</small></span></button>{/each}
      {#if !groups.length && bots.length}<p class="group-empty">{m['bots.no_groups']()}</p>{/if}
    </nav>
    <a class="apps-link" href={workspaceId ? `/skills?workspace=${encodeURIComponent(workspaceId)}&tab=mcps` : '/skills'} title={m['bots.apps_title']()}><Blocks size={14} aria-hidden="true" /><span class="apps-link-label">{m['bots.apps_title']()}</span></a>
    <div class="connection-state" class:online={connected} role="status"><RadioTower size={13} aria-hidden="true" /><span class="connection-label">{connected ? m['bots.connected']() : m['bots.reconnecting']()}</span></div>
  </aside>

  <main class="bot-main">
    {#if loading}<div class="bot-empty"><LoaderCircle class="animate-spin" size={24} /><p>{m['bots.loading']()}</p></div>
    {:else if selected && selectedPayload}
      <header class="bot-header">
        <AgentAvatar nodeId={selected.id} title={selected.title} size={40} avatar={selected.avatar} {workspaceId} state={mascotState(selected)} />
        <div class="bot-identity">
          <h2>{selected.title}</h2>
          <p data-testid="agent-profile-status"><AgentGlyph tone={agentTone(botActivity(selected))} label={botStatus(selected)} size={10} /><span>{botStatus(selected)}{#if selectedSince}{` · ${selectedSince}`}{/if}</span><span aria-hidden="true">·</span><span class="truncate">{providerName(selected)}</span></p>
        </div>
        <div class="heading-actions"><BotSimulator {workspaceId} bot={selected} /></div>
      </header>
      {#if selected.usageBlock}
        <div class="notice" role="status" data-testid="bot-quota-notice">
          <CircleAlert size={18} aria-hidden="true" class="shrink-0" />
          <div class="min-w-0 flex-1"><strong>{m['bots.quota_paused']()}</strong><p>{m['bots.quota_notice']({ provider: providers.find(item => item.id === selected?.provider)?.displayName ?? selected.provider, used: selected.usageBlock.usedPercent, limit: selected.usageBlock.limit })}</p></div>
          <div class="flex flex-wrap gap-2"><Button size="sm" variant="outline" onclick={() => void openSection('settings', 'bot-model-heading')}>{m['bots.quota_change_account']()}</Button><Button size="sm" variant="ghost" onclick={() => (runtimeOpen = true)}>{m['bots.quota_limits']()}</Button></div>
        </div>
      {/if}
      {#if !selected.safety.publicInstructions}
        <div class="notice subtle" role="status"><span class="min-w-0 flex-1">{m['bots.safety_setup_required']()}</span><Button size="sm" variant="outline" onclick={() => void openSection('settings', 'bot-public-settings')}>{m['bots.setup_replies']()}</Button></div>
      {/if}
      {#if failed}<p class="bot-error" role="alert">{m['bots.error']()}</p>{/if}
      {#key `${workspaceId}:${selected.id}`}
      <Tabs.Root value={tab} onValueChange={selectTab} class="bot-tabs">
        <Tabs.List variant="line" class="bot-tab-list" aria-label={m['bots.tabs_label']()}>
          {#each tabItems as item (item.value)}
            {@const Icon = item.icon}
            <Tabs.Trigger value={item.value} class="bot-tab" aria-label={item.label} title={item.label}><Icon size={14} aria-hidden="true" /><span>{item.label}</span>{#if item.count}<span class="tab-count">{item.count}</span>{/if}</Tabs.Trigger>
          {/each}
        </Tabs.List>
        <AgentAlwaysOnPanel {workspaceId} nodeId={selected.id} payload={selectedPayload} botEvents botTitle={selected.title} {chatNames} onSetupChannel={provider => (channelSetup = { provider, workspaceId, nodeId: selected!.id })}>
          {#snippet children({ runtime, activity, accounts, routes, bindingCount })}
            <Tabs.Content value="chat" class="tab-panel chat-panel">
              <BotChecklist {workspaceId} bot={selected!} {bindingCount} onOpen={(target, anchor) => void openSection(target, anchor)} />
              <div class="bot-conversation"><AgentChatFace {workspaceId} nodeId={selected!.id} title={selected!.title} voice personalBot starters={botStarters(selected!.presetId ?? null)} avatar={selected!.avatar} /></div>
            </Tabs.Content>
            <Tabs.Content value="channels" class="tab-panel">
              {#if visited.includes('channels')}
                <div class="panel-inner channels-grid">
                  <section class="card" aria-labelledby="bot-accounts-heading">
                    <header class="card-head"><h3 id="bot-accounts-heading">{m['bots.channels_accounts']()}</h3><p>{m['bots.channels_accounts_hint']()}</p></header>
                    <WhatsAppConnections {workspaceId} title={selected!.title} nodeId={selected!.id} onChats={list => (chatNames = Object.fromEntries(list.map(chat => [chat.id, chat.name])))} onChanged={() => window.dispatchEvent(new CustomEvent('orkestrai:bots-changed'))} />
                    <div class="divider"></div>
                    {@render accounts()}
                  </section>
                  <section class="routes-col" aria-labelledby="bot-routes-heading">
                    <header class="card-head"><h3 id="bot-routes-heading">{m['bots.channels_routes']()}</h3><p>{m['bots.channels_routes_hint']()}</p><p><strong class="font-medium text-[var(--app-text-soft)]">{m['bots.route_canvas']()}:</strong> {m['bots.canvas_notifications_hint']()}</p></header>
                    {@render routes()}
                  </section>
                </div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="flows" class="tab-panel">
              {#if visited.includes('flows')}
                <div class="panel-inner wide">
                  <BotEditor layout="section" part="workflows" bot={selected} {workspaceId} {providers} onSaved={bot => void flowsSaved(bot)} />
                </div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="requests" class="tab-panel">
              {#if visited.includes('requests')}
                <div class="panel-inner wide"><BotServiceDesk {workspaceId} nodeId={selected!.id} {chatNames} onOpenChat={() => selectTab('chat')} /></div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="routines" class="tab-panel">
              {#if visited.includes('routines')}
                <div class="panel-inner"><BotRoutines {workspaceId} nodeId={selected!.id} title={selected!.title} onAutomations={() => (automationOpen = true)} /></div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="memory" class="tab-panel">
              {#if visited.includes('memory')}
                <div class="panel-inner"><BotLongMemory {workspaceId} bot={selected!} active={tab === 'memory'} /></div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="activity" class="tab-panel">
              {#if visited.includes('activity')}
                <div class="panel-inner activity-grid">
                  <section class="card" aria-labelledby="bot-recent-heading"><header class="card-head"><h3 id="bot-recent-heading">{m['always_on.recent']()}</h3></header>{@render activity(false)}</section>
                  <section class="card" aria-labelledby="bot-memory-heading"><header class="card-head"><h3 id="bot-memory-heading">{m['bots.activity_memory']()}</h3><p>{m['bots.activity_memory_hint']()}</p></header><BotMemory {workspaceId} nodeId={selected!.id} /></section>
                  <BotUsage {workspaceId} nodeId={selected!.id} />
                </div>
              {/if}
            </Tabs.Content>
            <Tabs.Content value="settings" class="tab-panel">
              {#if visited.includes('settings')}
                <div class="panel-inner settings-layout">
                <BotSettingsNav root={settingsColumn} />
                <div class="settings-col" bind:this={settingsColumn}>
                  <BotSettingsGroupTitle id="bot-group-profile" label={m['bots.settings_group_profile']()} hint={m['bots.settings_group_profile_hint']()} />
                  <BotEditor layout="section" part="profile" bot={selected} {workspaceId} {providers} onSaved={bot => void profileSaved(bot)} />
                  <BotSettingsGroupTitle id="bot-group-tools" label={m['bots.settings_group_tools']()} hint={m['bots.settings_group_tools_hint']()} />
                  <BotAppsSkills {workspaceId} />
                  <BotSettingsGroupTitle id="bot-group-knowledge" label={m['bots.settings_group_knowledge']()} hint={m['bots.settings_group_knowledge_hint']()} />
                  <BotKnowledge bot={selected!} {workspaceId} />
                  <BotSafetyEditor layout="section" bot={selected!} {workspaceId} onSaved={() => void refresh()} />
                  <BotBusinessHoursEditor bot={selected!} {workspaceId} onSaved={() => void refresh()} />
                  <BotSettingsGroupTitle id="bot-group-advanced" label={m['bots.settings_group_advanced']()} hint={m['bots.settings_group_advanced_hint']()} />
                  <section class="card" aria-labelledby="bot-runtime-heading">
                    <header class="card-head"><h3 id="bot-runtime-heading">{m['bots.runtime_controls']()}</h3><p>{m['bots.settings_runtime_hint']()}</p></header>
                    {@render runtime(false)}
                  </section>
                  <BotExportCard {workspaceId} bot={selected!} />
                  <section class="card danger" aria-labelledby="bot-remove-heading">
                    <div class="min-w-0 flex-1"><h3 id="bot-remove-heading">{m['bots.remove']()}</h3><p>{m['bots.settings_remove_hint']()}</p></div>
                    <Button variant="outline" size="sm" class="text-[var(--app-danger)]" onclick={() => (confirmRemove = true)}><Trash2 size={14} />{m['bots.remove']()}</Button>
                  </section>
                </div>
                </div>
              {/if}
            </Tabs.Content>
          {/snippet}
        </AgentAlwaysOnPanel>
      </Tabs.Root>
      {/key}
    {:else if group}
      <header class="bot-header">
        {@render groupFace(group, 40)}
        <div class="bot-identity"><h2>{group.title}</h2><p><span>{m['bots.group_hint']()}</span></p></div>
      </header>
      {#if failed}<p class="bot-error" role="alert">{m['bots.error']()}</p>{/if}
      {#key `${workspaceId}:${group.id}`}
      <Tabs.Root value={groupTab} onValueChange={value => (groupTab = value === 'settings' ? 'settings' : 'chat')} class="bot-tabs">
        <Tabs.List variant="line" class="bot-tab-list" aria-label={m['bots.tabs_label']()}>
          <Tabs.Trigger value="chat" class="bot-tab" aria-label={m['bots.tab_chat']()} title={m['bots.tab_chat']()}><MessagesSquare size={14} aria-hidden="true" /><span>{m['bots.tab_chat']()}</span></Tabs.Trigger>
          <Tabs.Trigger value="settings" class="bot-tab" aria-label={m['bots.tab_settings']()} title={m['bots.tab_settings']()}><SlidersHorizontal size={14} aria-hidden="true" /><span>{m['bots.tab_settings']()}</span></Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="chat" class="tab-panel chat-panel"><BotGroupChat {workspaceId} {group} {bots} /></Tabs.Content>
        <Tabs.Content value="settings" class="tab-panel">
          <div class="panel-inner settings-col">
            <BotGroupEditor layout="section" {workspaceId} {bots} {group} onSaved={() => void refresh()} />
            <section class="card danger" aria-labelledby="bot-group-archive-heading">
              <div class="min-w-0 flex-1"><h3 id="bot-group-archive-heading">{m['bots.archive_group']()}</h3><p>{m['bots.group_archive_hint']()}</p></div>
              <Button variant="outline" size="sm" class="text-[var(--app-danger)]" onclick={() => (confirmRemove = true)}>{m['bots.archive_group']()}</Button>
            </section>
          </div>
        </Tabs.Content>
      </Tabs.Root>
      {/key}
    {:else}<div class="bot-empty"><span class="empty-crew" aria-hidden="true"><BotMascot avatar={PRESET_AVATARS.support} size={52} /><BotMascot avatar={PRESET_AVATARS.assistant} size={72} state="working" /><BotMascot avatar={PRESET_AVATARS.creative} size={52} /></span><h2>{m['bots.empty']()}</h2><p>{failed ? m['bots.error']() : m['bots.empty_hint']()}</p><Button disabled={!workspaceId} onclick={() => (creating = true)}><Plus size={16} />{m['bots.create']()}</Button></div>{/if}
  </main>
</div>
{#if creating}<BotEditor {workspaceId} {providers} bot={null} onSaved={created} onClose={() => (creating = false)} />{/if}
{#if welcomeBot}<BotWelcome bot={welcomeBot} {workspaceId} onChat={() => { welcomeBot = null; selectTab('chat'); }} onChannels={() => { welcomeBot = null; selectTab('channels'); }} />{/if}
{#if groupEditor}<BotGroupEditor {workspaceId} {bots} group={groupEditing} onSaved={item => { groupId = item.id; selectedId = ''; groupEditor = false; void refresh(); }} onClose={() => (groupEditor = false)} />{/if}
{#if selected}<AgentRuntimeDialog open={runtimeOpen} {workspaceId} nodeId={selected.id} onChanged={() => void refresh()} onClose={() => (runtimeOpen = false)} />{/if}

<style>
  .bots-mode { display: flex; height: 100%; min-height: 0; color: var(--app-text); background: var(--app-canvas); }
  .apps-link { display: flex; align-items: center; gap: 8px; margin-top: auto; padding: 7px 10px; border-radius: 8px; color: var(--app-text-soft); font-size: 12.5px; text-decoration: none; }
  .apps-link:hover { color: var(--app-text); background: var(--app-hover); }
  .apps-link:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
  .bot-sidebar { display: flex; width: 248px; min-width: 200px; flex-direction: column; gap: 12px; border-right: 1px solid var(--app-border); padding: 16px 10px 12px; background: var(--app-sidebar); }
  .sidebar-heading { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 6px; }
  h1, h2, h3, p { margin: 0; }
  h1 { font-size: 15px; font-weight: 650; letter-spacing: -.01em; }
  .bot-list { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 2px; overflow-y: auto; }
  .bot-row { display: flex; width: 100%; gap: 10px; align-items: center; border: 0; border-radius: 8px; padding: 7px 8px; text-align: left; color: inherit; background: transparent; cursor: pointer; transition: background-color 120ms ease; }
  .bot-row:hover { background: var(--app-hover); }
  .bot-row[aria-current='page'] { background: color-mix(in srgb, var(--app-text) 8%, transparent); }
  .bot-row:focus-visible { outline: 2px solid var(--app-accent); outline-offset: -2px; }
  .bot-info { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 2px; }
  .bot-info strong { overflow: hidden; font-size: 13px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .bot-info small { display: flex; align-items: center; gap: 6px; overflow: hidden; font-size: 11px; color: var(--app-text-muted); white-space: nowrap; }
  .group-avatar { display: grid; grid-template-columns: minmax(0, 1fr); flex: none; place-items: center; width: 30px; height: 30px; border-radius: 9px; background: var(--app-hover); color: var(--app-text-soft); }
  .group-avatar.large { width: 36px; height: 36px; border-radius: 11px; }
  .group-face { position: relative; flex: none; width: var(--size); height: var(--size); }
  .group-face > span { position: absolute; display: inline-grid; }
  .group-face[data-count='2'] > span:nth-child(1) { left: 0; top: 0; }
  .group-face[data-count='2'] > span:nth-child(2) { right: 0; bottom: 0; }
  .group-face[data-count='3'] > span:nth-child(1) { left: 19%; top: 0; }
  .group-face[data-count='3'] > span:nth-child(2) { left: 0; bottom: 0; }
  .group-face[data-count='3'] > span:nth-child(3) { right: 0; bottom: 0; }
  .group-heading { display: flex; align-items: center; justify-content: space-between; margin: 16px 6px 4px 8px; color: var(--app-text-muted); font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
  .group-empty { padding: 2px 8px; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); }
  .connection-state { display: flex; gap: 7px; align-items: center; padding: 0 6px; color: var(--app-text-muted); font-size: 11px; } .connection-state.online { color: var(--app-success); }

  .bot-main { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; background: var(--app-canvas); }
  .bot-header { display: flex; flex-shrink: 0; align-items: center; gap: 12px; padding: 14px 24px 10px; }
  .bot-identity { display: grid; grid-template-columns: minmax(0, 1fr); flex: 1; min-width: 0; gap: 3px; }
  .bot-identity h2 { overflow: hidden; font-size: 16px; font-weight: 650; letter-spacing: -.015em; text-overflow: ellipsis; white-space: nowrap; }
  .bot-identity p { display: flex; min-width: 0; align-items: center; gap: 6px; font-size: 12px; color: var(--app-text-muted); }
  .heading-actions { display: flex; flex-wrap: wrap; gap: 4px; }
  .notice { display: flex; flex-shrink: 0; flex-wrap: wrap; align-items: center; gap: 12px; margin: 0 24px 10px; padding: 12px 14px; border: 1px solid var(--app-border); border-radius: 10px; background: var(--app-accent-soft); color: var(--app-text); }
  .notice.subtle { background: var(--app-surface); font-size: 13px; color: var(--app-text-soft); }
  .notice strong { font-size: 13px; font-weight: 600; } .notice p { margin-top: 4px; font-size: 12px; line-height: 1.5; color: var(--app-text-soft); overflow-wrap: anywhere; }
  .bot-error { padding: 0 24px 10px; color: var(--app-danger); font-size: 13px; }

  :global(.bot-tabs) { display: flex; flex: 1; min-height: 0; flex-direction: column; gap: 0; container-type: inline-size; container-name: bot-tabs; }
  /* Keep labels while they fit; compact panes retain icons with accessible names. */
  @container bot-tabs (max-width: 920px) { :global(.bot-tab) span:not(.tab-count) { display: none; } :global(.bot-tab) { padding: 0 9px !important; } }
  :global(.bot-tab-list) { flex-shrink: 0; width: 100% !important; justify-content: flex-start !important; gap: 2px !important; padding: 0 18px !important; border-bottom: 1px solid var(--app-border); overflow-x: auto; scrollbar-width: none; height: 40px !important; border-radius: 0 !important; }
  :global(.bot-tab) { flex: none !important; gap: 6px !important; height: 100% !important; padding: 0 10px !important; font-size: 13px !important; color: var(--app-text-muted) !important; }
  :global(.bot-tab[data-state='active']), :global(.bot-tab[data-active]), :global(.bot-tab:hover) { color: var(--app-text) !important; }
  :global(.bot-tab)::after { bottom: -1px !important; height: 2px !important; background: var(--app-accent) !important; }
  :global(.bot-tab[data-state='active'])::after { opacity: 1 !important; }
  .tab-count { min-width: 18px; padding: 0 5px; border-radius: 999px; background: var(--app-hover); font-size: 11px; font-variant-numeric: tabular-nums; line-height: 18px; text-align: center; color: var(--app-text-soft); }
  :global(.tab-panel) { min-height: 0; overflow-y: auto; }
  :global(.tab-panel[hidden]) { display: none; }
  :global(.chat-panel) { display: flex; flex-direction: column; overflow: hidden; }
  .bot-conversation { flex: 1; min-height: 0; padding: 8px 18px 12px; }
  .panel-inner { width: 100%; max-width: 820px; margin: 0 auto; padding: 24px 24px 40px; }
  .panel-inner.wide { max-width: 1120px; }
  .settings-col { display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; min-width: 0; }
  .settings-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; max-width: 1040px; }
  .settings-layout > :global(.settings-nav) { display: none; }
  @media (min-width: 1180px) { .settings-layout { grid-template-columns: 180px minmax(0, 1fr); } .settings-layout > :global(.settings-nav) { display: block; top: 24px; } }
  .channels-grid { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 1120px; gap: 20px; align-items: start; }
  @media (min-width: 1180px) { .channels-grid { grid-template-columns: minmax(0, 440px) minmax(0, 1fr); } }
  .activity-grid { display: grid; grid-template-columns: minmax(0, 1fr); max-width: 1120px; gap: 16px; align-items: start; }
  @media (min-width: 1100px) { .activity-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .card { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; padding: 18px; border: 1px solid var(--app-border); border-radius: 12px; background: var(--app-surface); }
  .card.danger { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
  .card.danger p { margin-top: 4px; font-size: 12px; line-height: 1.5; color: var(--app-text-muted); }
  .card h3, .card-head h3 { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
  .card-head { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; }
  .card-head p { font-size: 12px; line-height: 1.5; color: var(--app-text-muted); text-wrap: pretty; }
  .routes-col { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; gap: 14px; }
  .divider { height: 1px; background: var(--app-border); }

  .empty-crew { display: flex; align-items: flex-end; gap: 4px; }
  .bot-empty { display: flex; flex: 1; gap: 16px; flex-direction: column; align-items: center; justify-content: center; padding: 32px; text-align: center; } .bot-empty h2 { font-size: 22px; letter-spacing: -.025em; font-weight: 600; } .bot-empty p { max-width: 390px; color: var(--app-text-muted); font-size: 14px; line-height: 1.65; text-wrap: pretty; }
  .bot-automations-body > :global([data-testid="automation-workspace"]) { width: 100%; border-left: 0; }
  @media (max-width: 760px) { .bot-sidebar { width: 180px; min-width: 160px; } .bot-header { padding: 12px 14px 8px; } .notice { margin: 0 14px 10px; } .panel-inner { padding: 16px 12px 32px; } :global(.bot-tab-list) { padding: 0 4px !important; } :global(.bot-tab) { padding: 0 8px !important; } :global(.bot-tab) span:not(.tab-count) { display: none; } }
  /* Phones: the bot list collapses to avatars so the open bot keeps most of the width. */
  @media (max-width: 640px) {
    .bot-sidebar { width: 60px; min-width: 60px; padding: 12px 6px; align-items: center; }
    .sidebar-heading { padding: 0; } .sidebar-heading h1, .bot-info, .group-heading span, .group-empty, :global(.new-bot-label) { display: none; }
    .connection-label, .apps-link-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .group-heading { justify-content: center; margin: 12px 0 4px; }
    .bot-row { justify-content: center; padding: 6px; }
    .connection-state { justify-content: center; padding: 0; }
    .bot-conversation { padding: 4px 6px 8px; }
  }
  @container bot-tabs (max-width: 360px) {
    :global(.bot-tab-list) { display: grid !important; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 0 !important; padding-inline: 4px !important; }
    :global(.bot-tab) { min-width: 0; padding-inline: 0 !important; }
    :global(.bot-tab .tab-count) { display: none; }
  }
</style>

<Dialog.Root bind:open={automationOpen}>
  <Dialog.Content class="flex h-[85dvh] max-h-[900px] w-[94vw] max-w-[1100px] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1100px]" data-testid="bot-automations-dialog">
    <Dialog.Header class="shrink-0 px-5 pt-5 pb-4 pr-12">
      <Dialog.Title>{m['bots.automations']()}</Dialog.Title>
      <Dialog.Description>{m['bots.automations_hint']()}</Dialog.Description>
    </Dialog.Header>
    <div class="bot-automations-body min-h-0 min-w-0 flex-1 overflow-hidden">
      <AutomationWorkspace {workspaceId} terminals={bots.map(bot => ({ id: bot.id, title: bot.title }))} compact={viewportWidth < 760} />
    </div>
  </Dialog.Content>
</Dialog.Root>
<AlertDialog.Root bind:open={confirmRemove}><AlertDialog.Content><AlertDialog.Header><AlertDialog.Title>{group ? m['bots.archive_group']() : m['bots.remove']()}</AlertDialog.Title><AlertDialog.Description>{m['bots.confirm_remove']()}</AlertDialog.Description></AlertDialog.Header><AlertDialog.Footer><AlertDialog.Cancel>{m['bots.cancel']()}</AlertDialog.Cancel><AlertDialog.Action onclick={() => void removeSelected()}>{group ? m['bots.archive_group']() : m['bots.remove']()}</AlertDialog.Action></AlertDialog.Footer></AlertDialog.Content></AlertDialog.Root>

{#if channelSetup}
  <IntegrationCenterPanel workspaceId={channelSetup.workspaceId} setupProvider={channelSetup.provider} onCloseSetup={() => (channelSetup = null)} onConnected={integration => {
    const context = channelSetup;
    channelSetup = null;
    if (context) window.dispatchEvent(new CustomEvent('orkestrai:bot-integration-ready', { detail: { nodeId: context.nodeId, integrationId: integration.id } }));
    window.dispatchEvent(new CustomEvent('orkestrai:bots-changed'));
  }} />
{/if}
