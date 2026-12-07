<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { NodeToolbar, Position, type NodeProps } from '@xyflow/svelte';
  import { ArrowLeftRight, BadgeCheck, Bot, Check, Clock3, Ellipsis, Focus, MessageSquare, MessagesSquare, Globe2, History, Layers, ListRestart, LoaderCircle, MonitorCog, Paperclip, Play, RotateCcw, Scale, SendHorizontal, SquareTerminal, Star, SwatchBook, UserRound, X } from '@lucide/svelte';
  import { toast } from '@beeblock/svelar/ui';
  import { Button } from '$lib/components/ui/button';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
  import type { AgentRole } from '$lib/modules/agent-room/application/services/RoleService.js';
  import NodeShell from './NodeShell.svelte';
  import NodeEmptyState from './NodeEmptyState.svelte';
  import AgentAvatar from '../AgentAvatar.svelte';
  import { rememberBotAvatar } from '../bot-avatars.svelte.js';
  import { botAvatarOf } from '$lib/modules/agent-room/domain/bot-avatar.js';
  import StatusPill from '../StatusPill.svelte';
  import { agentPause } from '../agent-pause.svelte.js';
  import { useNodes } from '@xyflow/svelte';
  import { getCsrfToken as csrfForHandoff } from '@beeblock/svelar/http';
  import { toast as handoffToast } from '@beeblock/svelar/ui';
  import AgentGlyph from '../AgentGlyph.svelte';
  import NodeAttentionBanner from './NodeAttentionBanner.svelte';
  import AgentChatFace from '../chat/AgentChatFace.svelte';
  import { sendToAgent } from './CanvasComposer.svelte';
  import { agentStatus, statusClock } from '../agent-status.svelte.js';
  import { agentTone, elapsedParts, modelFromArgs } from '../agent-identity.js';
  import { agentStateLabel, elapsedLabel } from '../agent-status-labels.js';
  import TerminalNode from '../TerminalNode.svelte';
  import VoiceConfirmDialog from '../VoiceConfirmDialog.svelte';
  import { appSettingsStore, getAppSettings, updateAppSettings } from '../app-settings.svelte.js';
  import { restoreShellDirectory, shellDirectoryForRuntime } from '../terminal-working-directory.js';
  import { getCsrfToken } from '@beeblock/svelar/http';
  import { voiceModelsReadyForUse } from '../voice-model-status.js';
  import { speakText } from '../voice-speech.js';
  import { terminalThemeLabel } from '../terminal-theme-label.js';
  import { normalizeTerminalTheme, TERMINAL_THEMES, TERMINAL_THEME_ORDER, type TerminalThemeName } from '../terminal-themes.js';
  import type { AgentProviderInfo, ProviderProfile, TerminalNodePayload, WorkspaceExecutionRuntime } from '$lib/modules/agent-room/domain/types.js';
  import { providerIcons } from '$lib/modules/agent-room/domain/provider-icons.js';
  import * as m from '$lib/paraglide/messages.js';
  import AttachmentList from '../AttachmentList.svelte';
  import { ComposerAttachments } from '../composer-attachments.svelte.js';
  import CouncilDialog from '../CouncilDialog.svelte';
  import LeadershipDialog from '../LeadershipDialog.svelte';
  import TerminalRuntimeDialog from './TerminalRuntimeDialog.svelte';
  import TerminalCommandsDialog from './TerminalCommandsDialog.svelte';
  import AgentRuntimeDialog from './AgentRuntimeDialog.svelte';
  import type { AgentRuntimeData } from '$lib/modules/agent-room/contracts/schemas/agent-runtime.schema.js';
  import {
    normalizeSavedTerminalCommands,
    resumeTerminalCommandInput,
    savedTerminalCommandInput,
    terminalCommandFingerprint,
    type SavedTerminalCommand,
  } from '$lib/modules/agent-room/domain/terminal-commands.js';
  import { safeAgentRespawn } from '$lib/modules/agent-room/domain/terminal-session-launch.js';

  export type MentionTarget = { id: string; title: string; type: string };

  export type TerminalNodeData = {
    title: string;
    workingDir: string;
    workspaceRoot: string;
    executionRuntime: WorkspaceExecutionRuntime;
    workspaceRuntime: WorkspaceExecutionRuntime;
    workspaceId: string;
    payload: TerminalNodePayload;
    /** On the ground floor: the floor (worktree) this agent codes in. */
    floorName?: string | null;
    onOpenFloor?: () => void;
    /** Avalia os args de resume exato por session-id NA HORA do respawn. */
    exactResumeArgsFor?: (agentSessionId: string) => string[] | null;
    /** Template que reserva um id novo na CLI e elimina races entre agentes. */
    freshSessionArgsFor?: () => string[] | null;
    sessionStorageFor?: () => string | null;
    onAgentSessionFound?: (id: string, agentSessionId: string) => void;
    /** Promise da pagina: providers carregados (para o respawn nao correr a race). */
    providersReady?: Promise<void>;
    /** Existing sessions can attach immediately; starting one needs fresh node metadata. */
    workspaceReady?: Promise<boolean>;
    providers?: AgentProviderInfo[];
    onProviderChange?: (id: string, provider: string, profileId?: string | null, profileLabel?: string | null) => Promise<void>;
    onRuntimeChange?: (id: string, selection: { mode: 'default' | 'native' | 'wsl'; wslDistribution: string | null; wslWorkingDir: string | null }) => Promise<void>;
    onRoleChange?: (id: string, role: string | null) => void;
    onDelete: (id: string) => void;
    onResize?: (id: string, params: { x: number; y: number; width: number; height: number }) => void;
    onSessionCreated: (id: string, sessionId: string, options: { resumed: boolean }) => void | Promise<void>;
    onToggleMaestro?: (id: string) => void;
    onOpenFile?: (path: string) => void;
    onThemeChange?: (id: string, theme: TerminalThemeName) => void;
    onPayloadChange?: (id: string, partial: Record<string, unknown>) => void | Promise<void>;
    onRename?: (id: string, title: string) => void;
    /** Nome do workspace (notificacao de fim de sessao). */
    workspaceName?: string;
    /** Edge conversando (broadcast da bridge) — vem da pagina do canvas. */
    onTalking?: (payload: { from: string | null; to: string; talking: boolean }) => void;
  };

  let { id, data, selected } = $props<NodeProps & { data: TerminalNodeData }>();
  let terminalNode = $state<{ focus: () => void; write: (input: string) => void } | undefined>();
  let ownsCreatedSession = $state(untrack(() => !data.payload.sessionId));
  let restartGeneration = $state(0);
  let providerMetadataReady = $state(untrack(() => !data.payload.provider));
  const workspaceGate = $derived(data.workspaceReady);
  let workspaceMetadataReady = $state(untrack(() => !data.workspaceReady));
  $effect(() => {
    const gate = workspaceGate;
    if (!gate) { workspaceMetadataReady = true; return; }
    let cancelled = false;
    workspaceMetadataReady = false;
    void gate.then((ready: boolean) => {
      if (cancelled) return;
      // A cached DTO without a session did not create a terminal while gated.
      // Fresh metadata may discover a live PTY: attach instead of creating twice.
      if (ready && data.payload.sessionId && !terminalNode) ownsCreatedSession = false;
      workspaceMetadataReady = ready;
    });
    return () => { cancelled = true; };
  });

  // Quando a sessao morre (restart do app), recria com os args de resume do
  // provider para retomar o contexto da conversa anterior.
  let forceRespawn = $state(false);
  let councilOpen = $state(false);
  let leadershipOpen = $state(false);
  let runtimeOpen = $state(false);
  let agentRuntimeOpen = $state(false);
  let agentRuntimeBusy = $state(false);
  let commandsOpen = $state(false);
  let actionsOpen = $state(false);
  let runtimeProviders = $state<AgentProviderInfo[]>([]);
  let providerRequest = 0;
  const isWindows = typeof navigator !== 'undefined' && navigator.platform.startsWith('Win');
  const isPureShell = $derived(!data.payload.provider);
  // Bots show their face on the Canvas too; other Canvas lists read it from the shared registry.
  $effect(() => { rememberBotAvatar(id, data.workspaceId, data.payload.personalBot ? botAvatarOf(id, data.payload) : null); });
  const shellLaunch = $derived(isPureShell
    ? restoreShellDirectory(data.payload.command ?? '', data.payload.args ?? [], data.workingDir, data.payload.currentWorkingDir, data.executionRuntime, isWindows)
    : { cwd: data.workingDir, args: data.payload.args ?? [] });
  const launchWorkingDir = $derived(shellLaunch.cwd);

  onMount(() => {
    const provider = data.payload.provider;
    const ready = data.providersReady;
    if (!provider || !ready) {
      providerMetadataReady = true;
      return;
    }

    let cancelled = false;
    providerMetadataReady = false;
    void ready.then(() => {
      if (!cancelled) providerMetadataReady = true;
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    if (!actionsOpen) return;
    loadRoles();
    void loadProfiles();
    void getAppSettings();
  });

  function persistWorkingDirectory(cwd: string) {
    if (!isPureShell) return;
    const directory = shellDirectoryForRuntime(cwd, data.executionRuntime);
    if (!directory || directory === data.payload.currentWorkingDir) return;
    data.onPayloadChange?.(id, { currentWorkingDir: directory });
  }

  $effect(() => {
    const runtimeKey = data.executionRuntime.kind === 'wsl'
      ? `wsl:${data.executionRuntime.distribution}:${data.executionRuntime.linuxWorkingDir}`
      : 'native';
    void runtimeKey;
    runtimeProviders = data.providers ?? [];
    if (!(data.payload as TerminalNodePayload).executionRuntime) return;
    const request = ++providerRequest;
    void fetch(`/api/agent-room/status?workspaceId=${encodeURIComponent(data.workspaceId)}&nodeId=${encodeURIComponent(id)}`)
      .then((response) => response.json())
      .then((result) => {
        if (request === providerRequest && Array.isArray(result.data?.providers)) runtimeProviders = result.data.providers;
      })
      .catch(() => undefined);
  });

  async function resolveRespawn() {
    if (data.workspaceReady && !(await data.workspaceReady)) return;
    // Espera os providers carregarem — sem eles o respawn sairia sem os args
    // de resume (race no restart do app: attach falha antes do status voltar).
    await (data.providersReady ?? Promise.resolve());
    ownsCreatedSession = false;
    forceRespawn = true;
    restartGeneration += 1;
  }

  async function persistCreatedSession(sessionId: string) {
    const payload = data.payload as TerminalNodePayload;
    const resumed = forceRespawn || Boolean(payload.agentSessionId) || Boolean(payload.resumeRecovery);
    ownsCreatedSession = true;
    await data.onSessionCreated(id, sessionId, { resumed });
    // Mantem o terminal criador montado ate o payload persistido apontar para
    // a nova sessao; liberar antes reanexaria por um instante ao id antigo.
    forceRespawn = false;
    if (selected) requestAnimationFrame(() => requestAnimationFrame(() => {
      // Startup/persistence may finish after the owner started typing elsewhere.
      // Selection alone is not permission to take that field's cursor away.
      if (!selected || !document.hasFocus()) return;
      const active = document.activeElement;
      const focusedFrame = active instanceof HTMLElement && active.matches('.svelte-flow__node') && active.dataset.id === id;
      if (active !== document.body && active !== document.documentElement && !focusedFrame) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"][data-state="open"]')) return;
      terminalNode?.focus();
    }));
  }

  function terminalCommands(): SavedTerminalCommand[] {
    return normalizeSavedTerminalCommands((data.payload as TerminalNodePayload).savedCommands);
  }

  function globalCommands(): SavedTerminalCommand[] {
    return normalizeSavedTerminalCommands(appSettingsStore.values.terminalGlobalCommands);
  }

  async function openSavedCommands() {
    commandsOpen = true;
    await getAppSettings(true);
  }

  async function saveTerminalCommands(commands: SavedTerminalCommand[]) {
    await data.onPayloadChange?.(id, { savedCommands: normalizeSavedTerminalCommands(commands) });
  }

  async function saveGlobalCommands(commands: SavedTerminalCommand[]) {
    await updateAppSettings({ terminalGlobalCommands: JSON.stringify(normalizeSavedTerminalCommands(commands)) });
  }

  function runSavedCommand(command: SavedTerminalCommand) {
    terminalNode?.write(savedTerminalCommandInput(command.command));
    toast.success(m['term.commands_executed']());
    requestAnimationFrame(() => terminalNode?.focus());
  }

  async function handleSessionReady(sessionId: string) {
    if (!isPureShell || !sessionId || !terminalNode) return;
    if ((data.payload as TerminalNodePayload).shellStartupManaged) return;
    await getAppSettings();
    const input = resumeTerminalCommandInput(
      [...globalCommands(), ...terminalCommands()],
      data.payload.command ?? '',
    );
    if (!input) return;
    const marker = `orkestrai.terminal-autoexec:${id}:${terminalCommandFingerprint(input)}`;
    try {
      if (sessionStorage.getItem(marker)) return;
      sessionStorage.setItem(marker, '1');
    } catch {
      // A sessão do terminal ainda executa; só perde a proteção entre views.
    }
    terminalNode.write(input);
  }

  // -- Recarregar terminal (reinicia a sessao COM o contexto) -------------------
  async function reloadTerminal() {
    await fetch(`/api/agent-room/workspaces/${data.workspaceId}/nodes/${id}/reload`, { method: 'POST' }).catch(() => {});
    // sessionId null no payload -> o no cai no caminho de criacao, que usa o
    // resume exato (agentSessionId permanece no payload).
    ownsCreatedSession = false;
    forceRespawn = true;
    restartGeneration += 1;
    data.onPayloadChange?.(id, { sessionId: null });
  }

  // -- Role do terminal ---------------------------------------------------------
  let roles = $state<AgentRole[]>([]);
  let rolesLoaded = false;

  const currentRole = $derived((data.payload as TerminalNodePayload).role ?? null);
  /** Role exibida no header: curta (o nome completo fica no dropdown/aria). */
  const roleLabel = $derived(currentRole && currentRole.length > 24 ? `${currentRole.slice(0, 23).trimEnd()}…` : currentRole);
  const currentProvider = $derived((data.payload as TerminalNodePayload).provider ?? null);
  // Terminal or conversation face; a per-viewer preference kept in this browser.
  const FACE_KEY = `orkestrai.node.face.${id}`;
  let face = $state<'terminal' | 'chat'>((() => {
    try { return localStorage.getItem(FACE_KEY) === 'chat' ? 'chat' : 'terminal'; } catch { return 'terminal'; }
  })());
  function setFace(next: 'terminal' | 'chat') {
    face = next;
    try { localStorage.setItem(FACE_KEY, next); } catch { /* storage unavailable */ }
  }
  // Owner messages wait in the inbox while the agent finishes its turn and only
  // show in the terminal once typed there, so the wait is shown on the node.
  let queuedMessages = $state<string[]>([]);
  let justDelivered = $state(false);
  let deliveredTimer: ReturnType<typeof setTimeout> | null = null;
  onMount(() => {
    const onChannelMessage = (event: Event) => {
      const message = (event as CustomEvent<{ message?: { id: string; authorKind: string; meta?: Record<string, unknown> } }>).detail?.message;
      const deliverTo = message?.meta?.deliverTo;
      if (!message || message.authorKind !== 'owner' || !Array.isArray(deliverTo) || !deliverTo.includes(id)) return;
      if (!message.meta?.deliveredAt) {
        if (!queuedMessages.includes(message.id)) queuedMessages = [...queuedMessages, message.id];
        return;
      }
      if (!queuedMessages.includes(message.id)) return;
      queuedMessages = queuedMessages.filter((queued) => queued !== message.id);
      justDelivered = true;
      if (deliveredTimer) clearTimeout(deliveredTimer);
      deliveredTimer = setTimeout(() => (justDelivered = false), 4000);
    };
    window.addEventListener('orkestrai:channel-message', onChannelMessage);
    return () => {
      window.removeEventListener('orkestrai:channel-message', onChannelMessage);
      if (deliveredTimer) clearTimeout(deliveredTimer);
    };
  });
  const liveStatus = $derived(agentStatus.agents[id] ?? null);
  // The field talks to an agent through Chat, except while its CLI asks something
  // in the terminal (a permission or a choice): the inbox waits for that turn to end.
  const fieldSendsToChat = $derived(Boolean(currentProvider) && liveStatus?.state !== 'waiting_permission' && liveStatus?.state !== 'waiting_input');
  const statusTone = $derived(liveStatus ? agentTone(liveStatus.sessionAlive ? liveStatus.state : 'disconnected') : 'idle');
  const statusLabel = $derived(agentStateLabel(liveStatus ? (liveStatus.sessionAlive ? liveStatus.state : 'disconnected') : 'idle'));
  const launchModel = $derived(modelFromArgs((data.payload as TerminalNodePayload).args));
  const statusSince = $derived.by(() => {
    if (statusTone !== 'working' && statusTone !== 'attention' && statusTone !== 'blocked') return null;
    const parts = elapsedParts(liveStatus?.stateSince, statusClock.now);
    return parts ? elapsedLabel(parts) : null;
  });
  const agentRuntimeMode = $derived((data.payload as TerminalNodePayload).agentRuntimeMode ?? 'interactive');
  const agentRuntimeSleeping = $derived(Boolean(currentProvider && agentRuntimeMode === 'on_demand' && !data.payload.sessionId && !forceRespawn));
  const currentProfileId = $derived((data.payload as TerminalNodePayload).profileId ?? null);
  const availableProviders = $derived(runtimeProviders.length ? runtimeProviders : (data.providers ?? []));
  const keepsProfileContext = $derived(availableProviders.find((provider: AgentProviderInfo) => provider.id === currentProvider)?.supportsProfileSessionTransfer ?? false);
  const currentProviderStrategy = $derived(availableProviders.find((provider: AgentProviderInfo) => provider.id === currentProvider)?.profileStrategy ?? null);
  const runtimeOverride = $derived((data.payload as TerminalNodePayload).executionRuntime ?? null);
  const runtimeTitle = $derived(
    data.executionRuntime.kind === 'wsl'
      ? `WSL · ${data.executionRuntime.distribution}`
      : m['dlg.runtime_native'](),
  );
  const currentTheme = $derived(normalizeTerminalTheme((data.payload as TerminalNodePayload).theme));
  const createSessionKey = $derived([
    restartGeneration,
    data.payload.command,
    data.payload.provider ?? '',
    currentProfileId ?? '__default__',
    JSON.stringify(data.payload.args ?? []),
    data.executionRuntime.kind === 'wsl'
      ? `${data.executionRuntime.distribution}:${data.executionRuntime.linuxWorkingDir}`
      : 'native',
  ].join(':'));
  let switchingProvider = $state(false);
  let providerError = $state('');

  async function changeProvider(provider: string, profileId: string | null = null, profileLabel: string | null = null) {
    if (!provider || (provider === currentProvider && profileId === currentProfileId) || switchingProvider) return;
    switchingProvider = true;
    providerError = '';
    try {
      forceRespawn = false;
      await data.onProviderChange?.(id, provider, profileId, profileLabel);
    } catch (error) {
      const detail = error instanceof Error ? error.message : '';
      providerError = detail.includes('PROFILE_SESSION_OWNER_DRAFT') ? m['term.profile_context_draft']()
        : detail.includes('PROFILE_SESSION_CONFLICT') ? m['term.profile_context_conflict']()
        : detail.includes('PROFILE_SAVED_CONVERSATION_UNAVAILABLE') ? m['term.profile_context_unavailable']()
          : detail.includes('PROFILE_SESSION_NO_SPACE') ? m['term.profile_context_space']()
            : detail.includes('PROFILE_SESSION_UNSAFE_PATH') ? m['term.profile_context_unsafe']()
              : detail.includes('PROFILE_') ? m['term.profile_context_error']() : m['term.provider_switch_error']();
      setTimeout(() => (providerError = ''), 6_000);
    } finally {
      switchingProvider = false;
    }
  }

  // -- Perfis de multi-conta (por provider) --------------------------------------
  let profiles = $state<ProviderProfile[]>([]);
  let profilesLoadedForProvider: string | null = null;

  async function loadProfiles() {
    if (!currentProvider || profilesLoadedForProvider === currentProvider) return;
    profilesLoadedForProvider = currentProvider;
    try {
      const response = await fetch(`/api/agent-room/provider-profiles?providerId=${encodeURIComponent(currentProvider)}`);
      const payload = await response.json();
      profiles = payload.data ?? [];
    } catch {
      profiles = [];
    }
  }

  async function changeProfile(profileId: string | null) {
    if (!currentProvider) return;
    const profileLabel = profileId ? profiles.find((profile) => profile.id === profileId)?.name ?? null : m['term.profile_default']();
    await changeProvider(currentProvider, profileId, profileLabel);
  }

  async function changeRuntime(selection: { mode: 'default' | 'native' | 'wsl'; wslDistribution: string | null; wslWorkingDir: string | null }) {
    forceRespawn = false;
    await data.onRuntimeChange?.(id, selection);
  }

  async function applyAgentRuntime(runtime: AgentRuntimeData) {
    await data.onPayloadChange?.(id, {
      sessionId: runtime.sessionId ?? undefined,
      agentRuntimeMode: runtime.mode,
      agentRuntimeIdleMinutes: runtime.idleMinutes,
      agentRuntimeConcurrency: runtime.concurrency,
      agentRuntimeUsageLimit: runtime.usageLimit,
      agentRuntimeLastWakeAt: runtime.lastWakeAt,
      agentRuntimeLastSleepAt: runtime.lastSleepAt,
      agentRuntimeLastError: runtime.lastError,
    });
  }

  async function wakeAgent(): Promise<string | null> {
    if (agentRuntimeBusy) return null;
    agentRuntimeBusy = true;
    try {
      const csrf = getCsrfToken();
      const response = await fetch(`/api/agent-room/workspaces/${data.workspaceId}/nodes/${id}/runtime`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
        body: JSON.stringify({ action: 'wake' }),
      });
      const body = await response.json();
      if (!response.ok || body.error) throw new Error(body.error || m['agent_runtime.error']());
      await applyAgentRuntime(body.data);
      return body.data.sessionId ?? null;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m['agent_runtime.error']());
      return null;
    } finally {
      agentRuntimeBusy = false;
    }
  }

  async function loadRoles() {
    if (rolesLoaded) return;
    rolesLoaded = true;
    try {
      const response = await fetch(`/api/agent-room/workspaces/${data.workspaceId}/roles`);
      const payload = await response.json();
      roles = payload.data ?? [];
    } catch {
      roles = [];
    }
  }

  async function assignRole(role: string | null) {
    data.onRoleChange?.(id, role);
    // Se ja tem sessao viva, injeta o prompt da role imediatamente.
    if (role && (data.payload as TerminalNodePayload).sessionId) {
      await fetch(`/api/agent-room/workspaces/${data.workspaceId}/roles/apply`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(getCsrfToken() ? { 'X-CSRF-Token': getCsrfToken()! } : {}),
        },
        body: JSON.stringify({ nodeId: id, mode: 'role' }),
      }).catch(() => {});
    }
  }

  // -- Composer com @mencoes ---------------------------------------------------
  let prompt = $state('');
  let promptSending = $state(false);
  let promptError = $state('');
  let mentionOpen = $state(false);
  let mentionFilter = $state('');
  let mentionTargets = $state<MentionTarget[]>([]);
  let promptInput: HTMLInputElement;
  let chatFaceLayer = $state<HTMLDivElement | null>(null);
  let attachmentInput: HTMLInputElement;
  // Pasted, dropped or picked files wait as chips and travel with the message.
  const staged = new ComposerAttachments(() => data.workspaceId);
  // Removing the node discards the files of a draft that was never sent.
  $effect(() => staged.reset);

  const filteredMentions = $derived(
    mentionTargets.filter((target) => target.title.toLowerCase().includes(mentionFilter.toLowerCase())).slice(0, 8)
  );

  async function loadMentions() {
    if (mentionTargets.length) return;
    try {
      const response = await fetch(`/api/agent-room/workspaces/${data.workspaceId}/nodes`);
      const payload = await response.json();
      mentionTargets = (payload.data ?? [])
        .filter((node: { id: string; type: string }) => node.id !== id && ['terminal', 'note', 'portal'].includes(node.type))
        .map((node: { id: string; type: string; title: string | null }) => ({
          id: node.id,
          title: node.title ?? node.type,
          type: node.type,
        }));
    } catch {
      mentionTargets = [];
    }
  }

  async function handlePromptInput() {
    const match = prompt.match(/@([\w .-]*)$/);
    if (match) {
      mentionFilter = match[1];
      mentionOpen = true;
      await loadMentions();
    } else {
      mentionOpen = false;
    }
  }

  function insertMention(target: MentionTarget) {
    prompt = prompt.replace(/@([\w .-]*)$/, `@${target.title} `);
    mentionOpen = false;
    promptInput?.focus();
  }

  async function sendPrompt() {
    const text = prompt.trim();
    if ((!text && !staged.items.length) || promptSending || staged.busy) return;
    const submission = staged.reserve();
    promptSending = true;
    promptError = '';
    try {
      // An agent gets the text as a direct message, so it and the reply show in
      // Chat too; the inbox wakes a sleeping agent and holds it while one is busy.
      if (fieldSendsToChat) {
        const sent = await sendToAgent(data.workspaceId, id, text, submission.attachments);
        // Stored, the message owns its files and text; only a message never stored stays a draft.
        if (sent.messageId) {
          submission.commit();
          if (prompt.trim() === text) prompt = '';
        }
        if (!sent.delivered) throw new Error('Delivery not confirmed');
        return;
      }
      const sessionId = (data.payload as TerminalNodePayload).sessionId ?? (agentRuntimeSleeping ? await wakeAgent() : null);
      if (!sessionId) throw new Error('Terminal unavailable');
      const response = await fetch(`/api/agent-room/workspaces/${data.workspaceId}/terminals/${id}/write`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(getCsrfToken() ? { 'X-CSRF-Token': getCsrfToken()! } : {}),
        },
        // Typed straight into the terminal, files are named by a path in its own runtime.
        body: JSON.stringify({ data: text, submit: true, attachments: submission.attachments }),
      });
      const result = await response.json();
      if (!response.ok || result.data?.written !== true) throw new Error('Delivery not confirmed');
      submission.commit();
      // Preserve a new draft typed while the previous message was in flight.
      if (prompt.trim() === text) prompt = '';
    } catch {
      submission.release();
      promptError = m['term.prompt_delivery_failed']();
    } finally {
      promptSending = false;
    }
  }

  function handlePromptKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !mentionOpen) {
      event.preventDefault();
      sendPrompt();
      return;
    }
    if (event.key === 'Escape') {
      mentionOpen = false;
      return;
    }
    if (mentionOpen && event.key === 'Tab' && filteredMentions.length) {
      event.preventDefault();
      insertMention(filteredMentions[0]);
    }
  }

  // With the chat face shown, its own field takes the files; the hidden quick field must not.
  const quickFieldShown = $derived(appSettingsStore.values.showTerminalQuickPrompt !== 'false'
    && !(face === 'chat' && Boolean(currentProvider)));

  function handleAttachmentDragOver(event: DragEvent) {
    if (quickFieldShown) staged.dragover(event);
  }

  function handleAttachmentDrop(event: DragEvent) {
    if (!quickFieldShown) return;
    staged.drop(event);
    promptInput?.focus();
  }

  function handleAttachmentFiles(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    void staged.addFiles(files).then(() => promptInput?.focus());
  }

  // -- Voz de volta (TTS pt-BR) ------------------------------------------------
  /** Le respostas de asks destinadas a este no em voz alta (toggle no header). */
  let voiceOn = $state(false);
  let voiceError = $state('');
  let voiceConfirmOpen = $state(false);
  let checkingVoiceModels = false;

  async function toggleVoice() {
    if (voiceOn) {
      voiceOn = false;
      return;
    }
    if (checkingVoiceModels) return;
    checkingVoiceModels = true;
    try {
      if (!(await voiceModelsReadyForUse(await getAppSettings(true)))) {
        voiceConfirmOpen = true;
        return;
      }
      voiceOn = true;
    } catch {
      voiceError = m['voice.model_status_error']();
      setTimeout(() => (voiceError = ''), 6_000);
    } finally {
      checkingVoiceModels = false;
    }
  }

  function handleAgentReply(payload: { to: string; from: string | null; text: string }) {
    if (payload.to !== id || !voiceOn || !payload.text.trim()) return;
    voiceError = '';
    speakText(payload.text, appSettingsStore.values.audioOutputDeviceId).catch((error) => {
      voiceError = error instanceof Error ? error.message : m['term.voice_error']();
      setTimeout(() => (voiceError = ''), 6_000);
    });
  }

  // Resume somente com o session-id real atribuido a este node. Sem id exato,
  // nasce uma conversa limpa: `--last`/`--continue` pode apontar para outro
  // agente ativo no mesmo diretorio.
  const agentEnv = $derived({
    ...((data.payload as TerminalNodePayload).env ?? {}),
    ORKESTRAI_NODE_ID: id,
    ORKESTRAI_AGENT_TITLE: data.title,
  });
  const respawnRequest = $derived.by(() => {
    const payload = data.payload as TerminalNodePayload & { agentSessionId?: string };
    const conversation = safeAgentRespawn(
      shellLaunch.args,
      payload.agentSessionId ?? null,
      data.exactResumeArgsFor,
      data.freshSessionArgsFor?.(),
    );
    return {
      command: data.payload.command ?? '',
      ...conversation,
      agentSessionId: payload.agentSessionId,
      cwd: launchWorkingDir,
      env: agentEnv,
      profileId: currentProfileId,
      runtime: data.executionRuntime,
      workspaceRoot: data.workspaceRoot,
    };
  });

  /**
   * Request de criacao quando NAO ha sessao para attachar. Apos o Descarregar
   * (sessionId removido do payload), agentes com session-id conhecido voltam
   * COM resume — mesmo comportamento do restart do app. Agentes novinhos
   * (sem agentSessionId) e shells continuam nascendo limpos.
   */
  const createRequest = $derived.by(() => {
    const payload = data.payload as TerminalNodePayload & { provider?: string; agentSessionId?: string };
    if (forceRespawn || (payload.provider && (payload.agentSessionId || payload.resumeRecovery))) return respawnRequest;
    return {
      command: payload.command ?? '',
      args: [...shellLaunch.args, ...(payload.initialRoleArgs ?? [])],
      freshSessionArgs: data.freshSessionArgsFor?.() ?? undefined,
      cwd: launchWorkingDir,
      env: agentEnv,
      profileId: currentProfileId,
      runtime: data.executionRuntime,
      workspaceRoot: data.workspaceRoot,
    };
  });

  // "Pass the task to …": the open task moves to another agent with a brief.
  const flowNodes = useNodes();
  const handoffTargets = $derived(flowNodes.current
    .filter((node) => node.id !== id && node.type === 'terminal' && (node.data as { payload?: { provider?: string } }).payload?.provider)
    .map((node) => ({ id: node.id, title: String((node.data as { title?: string }).title ?? '') })));

  async function handoffTo(targetId: string, targetTitle: string) {
    const csrf = csrfForHandoff();
    const response = await fetch(`/api/agent-room/workspaces/${encodeURIComponent(data.workspaceId)}/tasks/handoff`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
      body: JSON.stringify({ fromNodeId: id, toNodeId: targetId }),
    }).catch(() => null);
    const body = await response?.json().catch(() => null) as { data?: { title?: string }; error?: string; message?: string } | null;
    if (response?.ok && body?.data?.title) handoffToast.success(m['term.handoff_done']({ title: body.data.title, name: targetTitle }));
    else handoffToast.error(body?.error ?? body?.message ?? m['term.handoff_failed']());
  }
</script>

{#if currentProvider}
  <NodeToolbar position={Position.Top} offset={10} class="node-quickbar nodrag">
    <a class="quick" href={`/terminal?workspace=${encodeURIComponent(data.workspaceId)}&node=${encodeURIComponent(id)}`} title={m['node_quickbar.focus_hint']()}>
      <Focus size={13} />{m['node_quickbar.focus']()}
    </a>
    <button type="button" class="quick" onclick={() => window.dispatchEvent(new CustomEvent('orkestrai:composer-target', { detail: { nodeId: id } }))}>
      <MessageSquare size={13} />{m['node_quickbar.message']()}
    </button>
    <span class="quick-sep" aria-hidden="true"></span>
    <button type="button" class="quick icon" aria-label={m['term.actions']()} title={m['term.actions']()} onclick={() => (actionsOpen = true)}>
      <Ellipsis size={14} />
    </button>
  </NodeToolbar>
{/if}

<NodeShell
  onDragOver={handleAttachmentDragOver}
  onDragLeave={staged.dragleave}
  onDrop={handleAttachmentDrop}
  {id}
  {selected}
  class="canvas-terminal"
  accent="var(--app-accent)"
  edge={statusTone === 'working' ? 'color-mix(in srgb, var(--app-accent) 52%, transparent)' : statusTone === 'attention' ? 'color-mix(in srgb, var(--app-warning) 60%, transparent)' : statusTone === 'blocked' ? 'color-mix(in srgb, var(--app-danger) 60%, transparent)' : null}
  minWidth={360}
  minHeight={220}
  onResize={data.onResize}
  connections={data.connections ?? []}
  titleText={data.title}
  onRename={data.onRename}
  onJumpToNode={data.onJumpToNode}
  onRemoveConnection={data.onRemoveConnection}
>
  {#snippet icon()}
    {#if currentProvider}
      <span class="terminal-identity">
        <AgentGlyph tone={statusTone} label={statusLabel} />
        <AgentAvatar nodeId={id} title={data.title} />
      </span>
    {:else}
      <SquareTerminal size={13} />
    {/if}
  {/snippet}
  {#snippet title()}{data.title}{/snippet}
  {#snippet actions()}
    {#if currentProvider}
      <span class="terminal-meta" title={[statusLabel, statusSince, launchModel].filter(Boolean).join(' · ')}>
        {#if statusSince}<span class="terminal-since">{statusSince}</span>{/if}
        {#if providerIcons[currentProvider]}
          <span class="terminal-provider-mark app-logo-plate"><img src={providerIcons[currentProvider]} width="12" height="12" alt="" /></span>
        {/if}
        {#if launchModel}<span class="terminal-model">{launchModel}</span>{/if}
      </span>
      {#if agentPause.ids.includes(id)}
        <StatusPill tone="offline" label={m['agent_status.paused']()} />
      {:else}
        <StatusPill tone={statusTone} label={statusLabel} />
      {/if}
    {/if}
    {#if runtimeOverride}
      <span class="terminal-status-chip" role="status" title={runtimeTitle} aria-label={runtimeTitle}>
        <MonitorCog size={12} />
        <span>{data.executionRuntime.kind === 'wsl' ? 'WSL' : 'WIN'}</span>
      </span>
    {/if}
    {#if currentRole}
      <span class="terminal-status-chip" role="status" title={m['term.role_label']({ role: currentRole })} aria-label={m['term.role_label']({ role: currentRole })}>
        <BadgeCheck size={12} />
        <span>{roleLabel}</span>
      </span>
    {/if}
    {#if data.floorName}
      <button type="button" class="terminal-status-chip terminal-floor-chip nodrag" onclick={() => data.onOpenFloor?.()} title={m['term.floor_chip']({ floor: data.floorName })} aria-label={m['term.floor_chip']({ floor: data.floorName })}>
        <Layers size={12} />
        <span>{data.floorName}</span>
      </button>
    {/if}
    {#if data.payload.deputy}
      <span class="terminal-status-chip" title={m['leadership.deputy']()}><Scale size={12}/><span>{m['leadership.deputy']()}</span></span>
    {/if}
    {#if data.payload.maestro}
      <span class="terminal-leader-state" role="img" title={m['term.maestro_active']()} aria-label={m['term.maestro_active']()}>
        <Star size={12} fill="currentColor" />
      </span>
    {/if}
    {#if currentProvider}
      <button
        type="button"
        class="node-action-btn face-toggle nodrag"
        class:active={face === 'chat'}
        aria-pressed={face === 'chat'}
        title={face === 'chat' ? m['term.face_terminal']() : m['term.face_chat']()}
        aria-label={face === 'chat' ? m['term.face_terminal']() : m['term.face_chat']()}
        onclick={() => setFace(face === 'chat' ? 'terminal' : 'chat')}
      >
        {#if face === 'chat'}<SquareTerminal size={14} />{:else}<MessagesSquare size={14} />{/if}
      </button>
    {/if}
    <DropdownMenu.Root bind:open={actionsOpen}>
      <DropdownMenu.Trigger
        class="node-action-btn"
        aria-label={m['term.actions']()}
        title={m['term.actions']()}
        disabled={switchingProvider}
        data-testid="terminal-actions-menu"
      >
        <Ellipsis size={15} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-56">
        <DropdownMenu.Label class="truncate">{data.title}</DropdownMenu.Label>
        <DropdownMenu.Separator />
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <ArrowLeftRight size={14} />
            {m['term.provider_switch']()}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent sideOffset={6} class="w-52">
            {#each availableProviders as provider (provider.id)}
              <DropdownMenu.Item
                disabled={!provider.installed || provider.id === currentProvider}
                onclick={() => changeProvider(provider.id)}
              >
                <span class="provider-state" class:available={provider.installed}></span>
                <span class="min-w-0 flex-1 truncate">{provider.displayName}</span>
                {#if provider.id === currentProvider}<span class="text-ui-xs text-[var(--app-text-muted)]">{m['term.provider_current']()}</span>{/if}
              </DropdownMenu.Item>
            {/each}
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
        {#if currentProviderStrategy && currentProviderStrategy.kind !== 'unsupported'}
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger>
              <UserRound size={14} />
              {m['term.profile_switch']()}
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent sideOffset={6} class="w-64">
              <DropdownMenu.Label class="whitespace-normal text-ui-xs font-normal text-[var(--app-text-muted)]">
                {keepsProfileContext ? m['term.profile_keeps_context']() : m['term.profile_starts_fresh']()}
              </DropdownMenu.Label>
              <DropdownMenu.RadioGroup
                value={currentProfileId ?? '__default__'}
                onValueChange={(value: string) => changeProfile(value === '__default__' ? null : value)}
              >
                <DropdownMenu.RadioItem value="__default__">{m['term.profile_default']()}</DropdownMenu.RadioItem>
                <DropdownMenu.Separator />
                {#each profiles as profile (profile.id)}
                  <DropdownMenu.RadioItem value={profile.id}>
                    <span class="min-w-0 flex-1 truncate">{profile.name}</span>
                  </DropdownMenu.RadioItem>
                {:else}
                  <DropdownMenu.Item disabled>{m['term.profile_empty']()}</DropdownMenu.Item>
                {/each}
              </DropdownMenu.RadioGroup>
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
        {/if}
        {#if isWindows}
          <DropdownMenu.Item onclick={() => (runtimeOpen = true)}>
            <MonitorCog size={14} />
            {m['term.runtime_action']()}
          </DropdownMenu.Item>
        {/if}
        {#if currentProvider}
          <DropdownMenu.Item onclick={() => (agentRuntimeOpen = true)}>
            <Bot size={14} />
            {m['agent_runtime.menu']()}
          </DropdownMenu.Item>
        {/if}
        {#if currentProvider}
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger>
              <ArrowLeftRight size={14} />
              {m['term.handoff']()}
            </DropdownMenu.SubTrigger>
            <DropdownMenu.SubContent sideOffset={6} class="max-h-72 w-56 overflow-y-auto">
              {#each handoffTargets as target (target.id)}
                <DropdownMenu.Item onclick={() => void handoffTo(target.id, target.title)}>
                  <AgentAvatar nodeId={target.id} title={target.title} size={16} />
                  <span class="min-w-0 flex-1 truncate">{target.title}</span>
                </DropdownMenu.Item>
              {:else}
                <DropdownMenu.Item disabled>{m['term.handoff_none']()}</DropdownMenu.Item>
              {/each}
            </DropdownMenu.SubContent>
          </DropdownMenu.Sub>
        {/if}
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <BadgeCheck size={14} />
            {m['term.role_assign']()}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent sideOffset={6} class="max-h-72 w-52">
            <DropdownMenu.RadioGroup
              value={currentRole ?? '__none__'}
              onValueChange={(value: string) => assignRole(value === '__none__' ? null : value)}
            >
              <DropdownMenu.RadioItem value="__none__">{m['term.role_none']()}</DropdownMenu.RadioItem>
              <DropdownMenu.Separator />
              {#each roles as role (role.slug)}
                <DropdownMenu.RadioItem value={role.name}>
                  <span class="role-dot" style:background={role.color}></span>
                  <span class="min-w-0 truncate">{role.name}</span>
                </DropdownMenu.RadioItem>
              {:else}
                <DropdownMenu.Item disabled>{m['term.role_empty']()}</DropdownMenu.Item>
              {/each}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <SwatchBook size={14} />
            {m['term.theme']()}
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent sideOffset={6} class="max-h-80 w-52 overflow-y-auto">
            <DropdownMenu.RadioGroup
              value={currentTheme}
              onValueChange={(value: string) => data.onThemeChange?.(id, value as TerminalThemeName)}
            >
              {#each TERMINAL_THEME_ORDER as theme (theme)}
                <DropdownMenu.RadioItem value={theme}>
                  <span class="theme-swatch" aria-hidden="true">
                    <span style:background={TERMINAL_THEMES[theme].theme.background}></span>
                    <span style:background={TERMINAL_THEMES[theme].theme.blue}></span>
                    <span style:background={TERMINAL_THEMES[theme].theme.green}></span>
                  </span>
                  <span class="min-w-0 truncate">{terminalThemeLabel(theme)}</span>
                </DropdownMenu.RadioItem>
              {/each}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
        <DropdownMenu.Sub>
          <DropdownMenu.SubTrigger>
            <ListRestart size={14} />
            <span class="min-w-0 flex-1">{m['term.commands']()}</span>
            <span class="text-ui-xs tabular-nums text-[var(--app-text-muted)]">{terminalCommands().length + globalCommands().length}</span>
          </DropdownMenu.SubTrigger>
          <DropdownMenu.SubContent sideOffset={6} class="max-h-80 w-64 overflow-y-auto">
            <DropdownMenu.Label>{m['term.commands_scope_terminal']()}</DropdownMenu.Label>
            {#each terminalCommands() as command (command.id)}
              <DropdownMenu.Item onclick={() => runSavedCommand(command)}>
                <SquareTerminal size={13} />
                <span class="min-w-0 flex-1"><span class="block truncate">{command.name}</span><code class="block truncate text-ui-xs text-[var(--app-text-muted)]">{command.command}</code></span>
                {#if command.runOnResume}<History size={12} aria-label={m['term.commands_resume']()} />{/if}
              </DropdownMenu.Item>
            {:else}
              <DropdownMenu.Item disabled>{m['term.commands_empty_terminal']()}</DropdownMenu.Item>
            {/each}
            <DropdownMenu.Separator />
            <DropdownMenu.Label>{m['term.commands_scope_global']()}</DropdownMenu.Label>
            {#each globalCommands() as command (command.id)}
              <DropdownMenu.Item onclick={() => runSavedCommand(command)}>
                <Globe2 size={13} />
                <span class="min-w-0 flex-1"><span class="block truncate">{command.name}</span><code class="block truncate text-ui-xs text-[var(--app-text-muted)]">{command.command}</code></span>
                {#if command.runOnResume}<History size={12} aria-label={m['term.commands_resume']()} />{/if}
              </DropdownMenu.Item>
            {:else}
              <DropdownMenu.Item disabled>{m['term.commands_empty_global']()}</DropdownMenu.Item>
            {/each}
            <DropdownMenu.Separator />
            <DropdownMenu.Item onclick={() => void openSavedCommands()}>
              <ListRestart size={14} />
              {m['term.commands_manage']()}
            </DropdownMenu.Item>
          </DropdownMenu.SubContent>
        </DropdownMenu.Sub>
        <DropdownMenu.Separator />
        {#if data.payload.maestro}
          <DropdownMenu.Item onclick={() => (councilOpen = true)}>
            <Scale size={14} />
            {m['council.ask_perspectives']()}
          </DropdownMenu.Item>
          <DropdownMenu.Separator />
        {/if}
        <DropdownMenu.Item onclick={reloadTerminal}>
          <RotateCcw size={14} />
          {m['term.reload']()}
        </DropdownMenu.Item>
        {#if currentProvider}
          <DropdownMenu.Item onclick={() => (leadershipOpen = true)}>
            <Star size={14} fill={data.payload.maestro ? 'currentColor' : 'none'} />
            {m['leadership.title']()}
          </DropdownMenu.Item>
        {/if}
        <DropdownMenu.Separator />
        <DropdownMenu.Item variant="destructive" onclick={() => data.onDelete(id)}>
          <X size={14} />
          {m['term.remove_terminal']()}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  {/snippet}

  {#if mentionOpen && filteredMentions.length}
    <div class="mention-pop nodrag">
      {#each filteredMentions as target (target.id)}
        <button class="mention-item" onclick={() => insertMention(target)}>
          <span class="mention-type">{target.type}</span>
          {target.title}
        </button>
      {/each}
    </div>
  {/if}

  {#if data.payload.provider}
    <NodeAttentionBanner
      nodeId={id}
      workspaceId={data.workspaceId}
      activity={liveStatus ? (liveStatus.sessionAlive ? liveStatus.state : 'disconnected') : null}
      onRespond={() => (face === 'chat' ? chatFaceLayer?.querySelector<HTMLInputElement>('input')?.focus() : promptInput?.focus())}
      onShowTerminal={() => {
        if (face === 'chat') setFace('terminal');
        requestAnimationFrame(() => terminalNode?.focus());
      }}
    />
  {/if}

  <div
    class="terminal-body nodrag"
    class:attachment-drop-active={staged.dragging}
    role="group"
    aria-label={m['attachment.agent_drop_target']()}
    ondragover={handleAttachmentDragOver}
    ondragleave={staged.dragleave}
    ondrop={handleAttachmentDrop}
  >
    {#if data.payload.sessionId && !forceRespawn && !ownsCreatedSession}
      {#key data.payload.sessionId}
      <TerminalNode
        bind:this={terminalNode}
        sessionId={data.payload.sessionId}
        workspaceId={data.workspaceId}
        nodeId={id}
        sessionLabel={data.title}
        workspaceName={data.workspaceName}
        onOpenPath={(path) => data.onOpenFile?.(path)}
        themeName={currentTheme}
        paintable={face === 'terminal'}
        provider={data.payload.provider}
        sessionStorage={data.sessionStorageFor?.() ?? undefined}
        onRespawn={resolveRespawn}
        onAgentSession={(agentSessionId) => data.onAgentSessionFound?.(id, agentSessionId)}
        onWorkingDirectoryChange={persistWorkingDirectory}
        onTalking={data.onTalking}
        onAgentReply={handleAgentReply}
        onSessionReady={handleSessionReady}
        {voiceOn}
        onToggleVoice={toggleVoice}
      />
      {/key}
    {:else if agentRuntimeSleeping}
      <div class="h-full" role="status">
        <NodeEmptyState icon={Bot} title={m['agent_runtime.sleeping_title']()} description={m['agent_runtime.sleeping_hint']()}>
          {#snippet actions()}
            <Button type="button" size="sm" variant="outline" class="press gap-1.5" disabled={agentRuntimeBusy} onclick={wakeAgent}>
              {#if agentRuntimeBusy}<LoaderCircle size={13} class="animate-spin" />{:else}<Play size={13} />{/if}
              {m['agent_runtime.wake']()}
            </Button>
          {/snippet}
        </NodeEmptyState>
      </div>
    {:else if data.payload.command && providerMetadataReady && workspaceMetadataReady}
      {#key createSessionKey}
        <TerminalNode
          bind:this={terminalNode}
          {createRequest}
          workspaceId={data.workspaceId}
          nodeId={id}
          sessionLabel={data.title}
          workspaceName={data.workspaceName}
          onSessionCreated={persistCreatedSession}
          onRespawn={resolveRespawn}
          onOpenPath={(path) => data.onOpenFile?.(path)}
          themeName={currentTheme}
          paintable={face === 'terminal'}
          provider={data.payload.provider}
          sessionStorage={data.sessionStorageFor?.() ?? undefined}
          onAgentSession={(agentSessionId) => data.onAgentSessionFound?.(id, agentSessionId)}
          onWorkingDirectoryChange={persistWorkingDirectory}
          onTalking={data.onTalking}
          onAgentReply={handleAgentReply}
          onSessionReady={handleSessionReady}
          {voiceOn}
          onToggleVoice={toggleVoice}
        />
      {/key}
    {:else if data.payload.command}
      <div class="grid h-full place-items-center text-ui-sm text-[var(--app-text-muted)]" role="status">
        <span class="inline-flex items-center gap-2 rounded-full bg-[var(--app-hover)] px-3 py-1.5">
          <LoaderCircle size={14} class="animate-spin text-[var(--app-accent)]" />
          {m['term.preparing_agent']()}
        </span>
      </div>
    {:else}
      <NodeEmptyState icon={SquareTerminal} compact title={m['term.no_command']()} />
    {/if}
    {#if face === 'chat' && currentProvider}
      <div class="chat-face-layer" bind:this={chatFaceLayer}>
        <AgentChatFace workspaceId={data.workspaceId} nodeId={id} title={data.title} voice />
      </div>
    {:else if currentProvider && (queuedMessages.length || justDelivered)}
      <div class="inbox-chip" class:delivered={!queuedMessages.length} role="status" data-testid="terminal-inbox-chip">
        {#if queuedMessages.length}
          <Clock3 size={12} aria-hidden="true" />{queuedMessages.length === 1 ? m['term.inbox_queued_one']({ name: data.title }) : m['term.inbox_queued_many']({ count: String(queuedMessages.length), name: data.title })}
        {:else}
          <Check size={12} aria-hidden="true" />{m['term.inbox_delivered']({ name: data.title })}
        {/if}
      </div>
    {/if}
  </div>
  {#if voiceError}
    <p class="voice-error">{voiceError}</p>
  {/if}
  {#if providerError}
    <p class="voice-error">{providerError}</p>
  {/if}
  {#if promptError}
    <p class="voice-error" role="alert">{promptError}</p>
  {/if}
  <VoiceConfirmDialog bind:open={voiceConfirmOpen} onConfirm={() => (voiceOn = true)} onCancel={() => {}} />
  <CouncilDialog bind:open={councilOpen} workspaceId={data.workspaceId} source={{ leaderNodeId: id }} />
  <TerminalRuntimeDialog
    open={runtimeOpen}
    workspaceRoot={data.workspaceRoot}
    workspaceRuntime={data.workspaceRuntime}
    override={runtimeOverride}
    onSave={changeRuntime}
    onClose={() => (runtimeOpen = false)}
  />
  <AgentRuntimeDialog
    open={agentRuntimeOpen}
    workspaceId={data.workspaceId}
    nodeId={id}
    onChanged={applyAgentRuntime}
    onClose={() => (agentRuntimeOpen = false)}
  />
  <TerminalCommandsDialog
    open={commandsOpen}
    terminalTitle={data.title}
    pureShell={isPureShell}
    terminalCommands={terminalCommands()}
    globalCommands={globalCommands()}
    onSaveTerminal={saveTerminalCommands}
    onSaveGlobal={saveGlobalCommands}
    onRun={runSavedCommand}
    onClose={() => (commandsOpen = false)}
  />

  {#if staged.items.length && quickFieldShown}
    <div class="staged-attachments nodrag"><AttachmentList workspaceId={data.workspaceId} attachments={staged.items} compact onRemove={staged.sending ? undefined : staged.remove} /></div>
  {/if}
  {#if quickFieldShown}
  <div
    class="composer nodrag"
    class:hidden-face={face === 'chat' && Boolean(currentProvider)}
    class:attachment-drop-active={staged.dragging}
    role="group"
    aria-label={m['attachment.agent_drop_target']()}
    ondragover={handleAttachmentDragOver}
    ondragleave={staged.dragleave}
    ondrop={handleAttachmentDrop}
  >
    <input bind:this={attachmentInput} type="file" multiple class="attachment-input" onchange={handleAttachmentFiles} />
    <button
      class="composer-attach"
      aria-label={m['attachment.add']()}
      title={m['attachment.add']()}
      disabled={staged.busy}
      onclick={() => attachmentInput.click()}
    >
      {#if staged.busy}<LoaderCircle size={14} class="animate-spin" aria-hidden="true" />{:else}<Paperclip size={14} aria-hidden="true" />{/if}
    </button>
    <input
      bind:this={promptInput}
      bind:value={prompt}
      data-testid="terminal-quick-prompt"
      oninput={handlePromptInput}
      onkeydown={handlePromptKeydown}
      onpaste={staged.paste}
      placeholder={fieldSendsToChat ? m['ph.agent_message']() : m['ph.quick_prompt']()}
      spellcheck="false"
    />
    <button class="composer-send" class:ready={Boolean(prompt.trim()) || staged.items.length > 0} aria-label={m['term.send']()} aria-busy={promptSending} onclick={sendPrompt} disabled={(!prompt.trim() && !staged.items.length) || promptSending || staged.busy}>
      <SendHorizontal size={14} />
    </button>
  </div>
  {#if staged.error}<p class="attachment-error" role="status">{staged.error}</p>{/if}
  {/if}
</NodeShell>

<style>
  :global(.node-quickbar) {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border-radius: 12px;
    background: var(--app-glass);
    -webkit-backdrop-filter: blur(22px) saturate(170%);
    backdrop-filter: blur(22px) saturate(170%);
    border: 1px solid var(--app-glass-line);
    box-shadow: var(--app-glass-shadow);
  }

  :global(.node-quickbar .quick) {
    height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--app-text-soft);
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    white-space: nowrap;
  }

  :global(.node-quickbar .quick:hover) {
    background: var(--app-hover);
    color: var(--app-text);
  }

  :global(.node-quickbar .quick:focus-visible) {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }

  :global(.node-quickbar .quick.icon) {
    width: 28px;
    padding: 0;
    justify-content: center;
  }

  :global(.node-quickbar .quick-sep) {
    width: 1px;
    height: 16px;
    margin: 0 2px;
    background: var(--app-border);
  }

  .terminal-body {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  /* The conversation face covers the live terminal, which keeps running underneath. */
  .chat-face-layer {
    position: absolute;
    inset: 0;
    z-index: 3;
  }

  .composer.hidden-face {
    display: none;
  }

  .inbox-chip {
    position: absolute;
    right: 10px;
    bottom: 10px;
    z-index: 3;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: calc(100% - 20px);
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid color-mix(in srgb, var(--app-warning) 34%, transparent);
    background: color-mix(in srgb, var(--app-warning) 14%, var(--app-surface-raised));
    box-shadow: var(--app-shadow-overlay);
    color: var(--app-text);
    font-size: 11.5px;
    font-weight: 500;
    pointer-events: none;
  }

  .inbox-chip :global(svg) {
    flex: none;
    color: var(--app-warning);
  }

  .inbox-chip.delivered {
    border-color: color-mix(in srgb, var(--app-success) 34%, transparent);
    background: color-mix(in srgb, var(--app-success) 14%, var(--app-surface-raised));
  }

  .inbox-chip.delivered :global(svg) {
    color: var(--app-success);
  }

  :global(.face-toggle.active) {
    color: var(--app-accent);
  }

  .terminal-body.attachment-drop-active,
  .composer.attachment-drop-active {
    box-shadow: inset 0 0 0 2px var(--app-accent);
  }

  .attachment-input {
    display: none;
  }

  .composer-attach {
    display: grid;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    place-items: center;
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: var(--app-text-muted);
    cursor: pointer;
    transition: background-color var(--duration-quick) ease-out, color var(--duration-quick) ease-out, transform var(--duration-quick) var(--ease-smooth-out);
  }

  .composer-attach:hover:not(:disabled) {
    background: var(--app-hover);
    color: var(--app-text);
  }

  .composer-attach:active:not(:disabled) {
    transform: scale(var(--scale-press));
  }

  .composer-attach:focus-visible {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }

  .composer-attach:disabled {
    opacity: 0.45;
  }

  .staged-attachments {
    padding: 5px 8px 0;
    border-top: 1px solid color-mix(in srgb, var(--app-text) 6%, transparent);
    background: color-mix(in srgb, var(--app-surface-raised) 40%, var(--app-surface));
  }

  .staged-attachments + .composer {
    border-top: 0;
  }

  .attachment-error {
    margin: 0;
    padding: 4px 12px 6px;
    color: var(--app-danger);
    font-size: 11px;
  }

  .terminal-empty {
    color: var(--app-text-muted);
    font-size: 12px;
    padding: 12px;
  }

  .voice-error {
    margin: 0;
    padding: 6px 12px;
    font-size: 11.5px;
    line-height: 1.45;
    color: var(--app-warning);
    background: color-mix(in srgb, var(--app-warning) 10%, transparent);
  }

  /* Prompt rapido: barra de 40px; o foco realca a barra inteira. */
  .composer {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 34px;
    padding: 0 6px;
    border-top: 1px solid color-mix(in srgb, var(--app-text) 6%, transparent);
    background: color-mix(in srgb, var(--app-surface-raised) 40%, var(--app-surface));
    transition: background-color var(--duration-quick) ease-out, box-shadow var(--duration-quick) ease-out;
  }

  .composer:focus-within {
    background: var(--app-surface-subtle);
    box-shadow: inset 0 1px 0 color-mix(in srgb, var(--app-accent) 55%, transparent);
  }

  .composer input {
    flex: 1;
    min-width: 0;
    height: 30px;
    border: none;
    outline: none;
    background: transparent;
    color: var(--app-text);
    font-size: 12.5px;
  }

  .composer input::placeholder {
    color: var(--app-text-muted);
  }

  /* Enviar acende quando ha texto: a acao fica obvia sem ruido em repouso. */
  .composer-send {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--app-text-muted);
    cursor: pointer;
    transition: background-color var(--duration-quick) ease-out, color var(--duration-quick) ease-out, transform var(--duration-quick) var(--ease-smooth-out);
  }

  .composer-send.ready {
    background: var(--app-accent);
    color: var(--app-accent-contrast);
  }

  .composer-send.ready:hover {
    background: color-mix(in srgb, var(--app-accent) 88%, var(--app-text));
  }

  .composer-send:active:not(:disabled) {
    transform: scale(var(--scale-press));
  }

  .composer-send:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .provider-state {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 999px;
    background: var(--app-text-muted);
  }

  .provider-state.available {
    background: var(--app-success);
  }

  /* Raio concentrico: menu 10px com 4px de respiro -> itens 6px. */
  .mention-pop {
    position: absolute;
    bottom: 48px;
    left: 8px;
    right: 8px;
    z-index: 30;
    display: grid;
    gap: 1px;
    padding: 4px;
    background: var(--app-surface-raised);
    border-radius: 10px;
    box-shadow: var(--app-shadow-overlay);
    animation: mention-in var(--duration-fast) var(--ease-smooth-out) both;
  }

  @keyframes mention-in {
    from {
      opacity: 0;
      transform: translateY(var(--distance-micro)) scale(var(--scale-dropdown));
    }
  }

  .mention-item {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 30px;
    padding: 0 8px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: var(--app-text-soft);
    font-size: 12.5px;
    cursor: pointer;
    text-align: left;
  }

  .mention-item:hover,
  .mention-item:focus-visible {
    background: var(--app-hover);
    color: var(--app-text);
    outline: none;
  }

  .mention-type {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--app-text-soft);
    background: var(--app-hover);
    border-radius: 4px;
    padding: 1px 5px;
  }

  /* Chips informativos (runtime, papel): neutros; cor fica para estado. */
  .terminal-status-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    max-width: 120px;
    height: 22px;
    padding: 0 3px;
    border-radius: 6px;
    background: transparent;
    color: var(--app-text-muted);
    font-size: 11.5px;
  }

  /* Status, teammate color and initials stay together at the start of the header. */
  .terminal-identity {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .terminal-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: var(--app-text-muted);
    font-family: var(--font-mono);
    font-size: 11px;
    white-space: nowrap;
  }

  .terminal-since {
    color: var(--app-text-soft);
    font-variant-numeric: tabular-nums;
  }

  .terminal-model {
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .terminal-provider-mark {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    border-radius: 5px;
    /* Placa fixa escura de proposito: os SVGs em /images sao preenchidos com
       branco, entao um token de superficie apagaria a marca no tema claro.
       Mesmo valor da Central de Providers (.provider-icon) e do no Usage. */
    background: var(--app-logo-plate);
  }

  .terminal-floor-chip {
    border: 0;
    font: inherit;
    font-size: 11.5px;
    cursor: pointer;
  }

  .terminal-floor-chip:hover {
    background: var(--app-hover);
    color: var(--app-text);
  }

  .terminal-floor-chip:focus-visible {
    outline: 2px solid var(--app-accent);
    outline-offset: 1px;
  }

  .terminal-status-chip span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .terminal-leader-state {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    color: var(--app-accent);
  }

  .theme-swatch {
    display: inline-grid;
    grid-template-columns: repeat(3, 1fr);
    width: 24px;
    height: 14px;
    flex: none;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, currentColor 24%, transparent);
    border-radius: 3px;
  }

  .role-dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    display: inline-block;
    margin-right: 6px;
  }
</style>

{#if leadershipOpen}{#key data.workspaceId}<LeadershipDialog workspaceId={data.workspaceId} onClose={() => (leadershipOpen = false)} />{/key}{/if}
