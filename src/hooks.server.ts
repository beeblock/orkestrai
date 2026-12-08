import { botWorkflowService } from '$lib/modules/agent-room/application/services/BotWorkflowService.js';
import { modelAccessService } from '$lib/modules/model-access/application/services/ModelAccessService.js';
import { getAgentAdapter } from '$lib/modules/agent-room/application/adapters/registry.js';
import { mobileAccessService } from '$lib/modules/agent-room/application/services/MobileAccessService.js';
/**
 * SvelteKit Server Hooks — Svelar middleware pipeline
 */

import { channelBridgeService } from '$lib/modules/agent-room/application/services/ChannelBridgeService.js';
import { createSvelarApp } from '@beeblock/svelar/hooks';
import { DatabaseSessionStore } from '@beeblock/svelar/session';
import type { Handle, HandleServerError } from '@sveltejs/kit';
import { building } from '$app/environment';

// Import app.ts to trigger database + hashing + auth configuration
import { auth } from './app.js';
import { routineService } from '$lib/modules/agent-room/application/services/RoutineService.js';
import { providerProfileService } from '$lib/modules/agent-room/application/services/ProviderProfileService.js';
import { workspaceRepository } from '$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js';
import { agentRuntimeService } from '$lib/modules/agent-room/application/services/AgentRuntimeService.js';
import { afterDatabaseReady } from '$lib/modules/agent-room/infrastructure/background-startup.js';
import { computerObservationService } from '$lib/modules/agent-room/application/services/ComputerObservationService.js';
import { creativeQueueService } from '$lib/modules/creative-media/application/services/CreativeQueueService.js';
import { agentInboxService } from '$lib/modules/agent-room/application/services/AgentInboxService.js';
import { agentLearningService } from '$lib/modules/agent-room/application/services/AgentLearningService.js';
// Mirrors what the owner types in an agent's terminal into its conversation in Chat.
import '$lib/modules/agent-room/application/services/TerminalMirrorService.js';
import { attentionService } from '$lib/modules/agent-room/application/services/AttentionService.js';
import { startDatabaseMaintenance } from '$lib/modules/agent-room/infrastructure/database-maintenance.js';
import { agentSessionRotationService } from '$lib/modules/agent-room/application/services/AgentSessionRotationService.js';
import { bridgeService } from '$lib/modules/agent-room/application/services/BridgeService.js';
import { workspaceFileForTerminal } from '$lib/modules/agent-room/infrastructure/WslRuntime.js';
import type { TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';
import { ptySessionManager } from '$lib/modules/agent-room/infrastructure/pty/PtySessionManager.js';
import { rejectAmbiguousRequestPath } from '$lib/http/request-path.js';

// Scheduler de rotinas do Agent Room (tick a cada 15s em processo).
const globalRef = globalThis as unknown as {
  __orkestraiRoutineScheduler?: boolean;
  __orkestraiAgentRuntimeSupervisor?: boolean;
  __orkestraiComputerObserver?: boolean;
  __orkestraiProfileAuthenticationKeys?: (providerId: string) => string[];
  __orkestraiValidateNodeProfile?: (workspaceId: string, nodeId: string, provider: string, profileId: string | null) => Promise<boolean>;
  __orkestraiStructuredNodeSession?: (workspaceId: string, nodeId: string) => Promise<string | null>;
  __orkestraiResolveProviderProfileEnv?: (profileId: string, providerId: string, options?: { runtimeHome?: string }) => Promise<Record<string, string>>;
  __orkestraiCanStartWorkspaceSession?: (workspaceId: string) => Promise<boolean>;
  __orkestraiPrepareWorkspaceBridge?: (workspaceId: string, nodeId?: string) => Promise<{ configPath: string } | void>;
};
globalRef.__orkestraiProfileAuthenticationKeys = provider => getAgentAdapter(provider).profileAuthenticationEnvKeys ?? [];
globalRef.__orkestraiValidateNodeProfile = async (workspaceId, nodeId, provider, profileId) => {
  const node = await workspaceRepository.getNode(nodeId);
  const payload = node?.payload as { provider?: string; profileId?: string | null } | undefined;
  return node?.workspaceId === workspaceId && node.type === 'terminal'
    && payload?.provider === provider && (payload.profileId ?? null) === profileId;
};
globalRef.__orkestraiStructuredNodeSession = async (workspaceId, nodeId) => {
  const node = await workspaceRepository.getNode(nodeId);
  if (node?.workspaceId !== workspaceId || node.type !== 'terminal') throw new Error('AGENT_NOT_FOUND');
  if ((node.payload as TerminalNodePayload).agentTransport !== 'structured') return null;
  const { agentSessionService } = await import('$lib/modules/agent-room/application/services/AgentSessionService.js');
  return (await agentSessionService.ensure(workspaceId, nodeId)).sessionId;
};
globalRef.__orkestraiResolveProviderProfileEnv = (profileId, providerId, options) =>
  providerProfileService.resolveEnv(profileId, providerId, options);
globalRef.__orkestraiCanStartWorkspaceSession = async (workspaceId) => {
  const workspace = await workspaceRepository.getWorkspace(workspaceId);
  return Boolean(workspace && !workspace.suspendedAt);
};
globalRef.__orkestraiPrepareWorkspaceBridge = async (workspaceId, nodeId) => {
  const workspace = await workspaceRepository.getWorkspace(workspaceId);
  const node = nodeId ? await workspaceRepository.getNode(nodeId) : null;
  if (!workspace || (nodeId && (!node || node.workspaceId !== workspaceId || node.type !== 'terminal'))) {
    throw new Error('Terminal does not belong to this workspace.');
  }
  await bridgeService.getOrCreateToken(workspaceId);
  return { configPath: workspaceFileForTerminal(workspace, node?.payload as TerminalNodePayload | undefined, '.orkestrai/workspace.json') };
};
if (!building) {
  void afterDatabaseReady(() => {
    creativeQueueService.start();
    void modelAccessService.start().catch(() => {});
    if (!globalRef.__orkestraiComputerObserver) {
      computerObservationService.start();
      globalRef.__orkestraiComputerObserver = true;
    }
    if (!globalRef.__orkestraiRoutineScheduler) {
      routineService.startScheduler();
      globalRef.__orkestraiRoutineScheduler = true;
    }
    if (!globalRef.__orkestraiAgentRuntimeSupervisor) {
      agentRuntimeService.startSupervisor();
      globalRef.__orkestraiAgentRuntimeSupervisor = true;
    }
    channelBridgeService.start();
    botWorkflowService.start();
    void import('$lib/modules/agent-room/application/services/BotMemoryService.js').then(({ botMemoryService }) => botMemoryService.start())
      .catch(() => console.warn('[bot-memory] Memory organizing could not start.'));
    void mobileAccessService.resume();
    void agentSessionRotationService.rotateOversized()
      .then((rotated) => { for (const item of rotated) console.log(`[agent-runtime] Fresh conversation for ${item.title}: previous transcript ${Math.round(item.sizeBytes / 1024 / 1024)} MB.`); })
      .catch(() => console.warn('[agent-runtime] Oversized conversation check failed.'))
      .finally(() => agentInboxService.start());
    void startDatabaseMaintenance().catch(() => console.warn('[database] WAL maintenance could not start.'));
    void agentLearningService.settleAllPending().catch(() => console.warn('[learning] Waiting lessons could not be settled.'));
    void attentionService.resolveOrphaned().catch(() => console.warn('[attention] Items of removed nodes could not be closed.'));
    void attentionService.handTeammateItemsToLeader().catch(() => console.warn('[attention] Teammate requests could not be handed to the leader.'));
  }).catch(() => console.error('[agent-runtime] Background services failed to start.'));
}

const svelar = createSvelarApp({
  auth,
  secret: process.env.APP_KEY,
  sessionStore: new DatabaseSessionStore(),
  // App desktop local: o limite padrao (100/min) e estourado pela propria UI
  // (assets, polling, WS-adjacent). A suite e2e inteira (24+ specs, cada uma
  // com dezenas de chamadas de API) passa de 5000/min — 50000 cobre com folga.
  rateLimit: Number(process.env.ORKESTRAI_RATE_LIMIT ?? 50_000),
  rateLimitStore: process.env.RATE_LIMIT_STORE === 'cache' ? 'cache' : 'memory',
  rateLimitCacheStore: process.env.RATE_LIMIT_CACHE_STORE || process.env.CACHE_DRIVER,
  authThrottleStore: process.env.RATE_LIMIT_STORE === 'cache' ? 'cache' : 'memory',
  authThrottleCacheStore: process.env.RATE_LIMIT_CACHE_STORE || process.env.CACHE_DRIVER,
  csrfExcludePaths: ['/api/webhooks', '/api/internal/', '/api/agent-room'],
});

/**
 * Every bridge response tells an authenticated agent terminal how many inbox
 * items wait for it, so the CLI/MCP can hand them over mid-turn instead of
 * waiting for the next turn boundary.
 */
async function annotateInbox(event: Parameters<Handle>[0]['event'], response: Response): Promise<void> {
  const path = event.url.pathname;
  if (!path.startsWith('/api/agent-room/bridge/') || path.startsWith('/api/agent-room/bridge/inbox')) return;
  const agentToken = event.request.headers.get('x-orkestrai-agent-token');
  const authorization = event.request.headers.get('authorization');
  if (!agentToken || !authorization?.startsWith('Bearer ')) return;
  try {
    const workspace = await bridgeService.resolveWorkspaceByToken(authorization.slice('Bearer '.length).trim());
    const nodeId = ptySessionManager.resolveBridgeAgent(workspace.id, agentToken);
    if (!nodeId) return;
    const pending = await agentInboxService.pendingCount(nodeId);
    if (pending > 0) response.headers.set('x-orkestrai-inbox', String(pending));
  } catch {
    // Advisory only: never fail the bridge call itself.
  }
}

/**
 * App local: localhost/127.0.0.1/[::1] apontando para o MESMO host e porta da
 * requisicao e same-origin na pratica. Normaliza o Origin antes do middleware
 * de origem do Svelar (que exige igualdade exata com event.url.origin).
 */
const normalizeLoopbackOrigin: Handle = async ({ event, resolve }) => {
  const invalidPath = rejectAmbiguousRequestPath(event.url.pathname);
  if (invalidPath) return invalidPath;
  const origin = event.request.headers.get('origin');
  const figmaPluginRoute = /^\/api\/agent-room\/bridge\/designs\/[^/]+\/figma\//.test(event.url.pathname);
  const figmaPluginOrigin = figmaPluginRoute && Boolean(origin) && (origin === 'null' || (() => {
    try {
      const hostname = new URL(origin ?? '').hostname.toLowerCase();
      return hostname === 'figma.com' || hostname === 'www.figma.com';
    } catch {
      return false;
    }
  })());
  if (figmaPluginOrigin && event.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': origin!,
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '600',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      Vary: 'Origin',
    } });
  }
  if (origin && !['GET', 'HEAD', 'OPTIONS'].includes(event.request.method)) {
    let normalizeOrigin = figmaPluginOrigin;
    if (!normalizeOrigin) {
      try {
        const originUrl = new URL(origin);
        const requestHost = event.request.headers.get('host');
        const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname);
        normalizeOrigin = loopback && originUrl.host === requestHost && originUrl.origin !== event.url.origin;
      } catch {
        // origin invalido segue o fluxo normal (sera bloqueado se for cross-site)
      }
    }
    if (normalizeOrigin) {
      const headers = new Headers(event.request.headers);
      headers.set('origin', event.url.origin);
      const request = new Request(event.request, { headers });
      Object.defineProperty(event, 'request', { value: request, writable: true });
    }
  }
  return svelar.handle({
    event,
    resolve: async (requestEvent: typeof event, options?: Parameters<typeof resolve>[1]) => {
      const response = await resolve(requestEvent, options);
      response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
      response.headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
      response.headers.set('Cross-Origin-Resource-Policy', 'same-origin');
      response.headers.set('Origin-Agent-Cluster', '?1');
      await annotateInbox(requestEvent, response);
      if (figmaPluginOrigin) {
        response.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
        response.headers.set('Access-Control-Allow-Origin', origin!);
        response.headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
        response.headers.append('Vary', 'Origin');
      }
      return response;
    },
  });
};

export const handle: Handle = normalizeLoopbackOrigin;

export const handleError: HandleServerError = (input) => {
  // Missing browser resources are ordinary 404 responses, not application
  // failures. Keep the response visible in DevTools without polluting logs.
  if (input.status === 404) return { message: input.message, status: 404 };
  return svelar.handleError(input);
};
