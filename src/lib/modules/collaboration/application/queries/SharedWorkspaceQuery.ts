import type { CanvasNode, TerminalNodePayload } from '$lib/modules/agent-room/domain/types.js';
import { boardColumnService } from '$lib/modules/agent-room/application/services/BoardColumnService.js';
import { controlCenterService } from '$lib/modules/agent-room/application/services/ControlCenterService.js';
import { floorService } from '$lib/modules/agent-room/application/services/FloorService.js';
import { reviewCenterService } from '$lib/modules/agent-room/application/services/ReviewCenterService.js';
import { taskBoardService } from '$lib/modules/agent-room/application/services/TaskBoardService.js';
import { workspaceService } from '$lib/modules/agent-room/application/services/WorkspaceService.js';
import { usageService } from '$lib/modules/agent-room/application/services/UsageService.js';
import { designDocumentService } from '$lib/modules/agent-room/application/services/DesignDocumentService.js';
import { designCollaborationService } from '$lib/modules/agent-room/application/services/DesignCollaborationService.js';
import { huddleService } from '$lib/modules/agent-room/application/services/HuddleService.js';
import { attentionService } from '$lib/modules/agent-room/application/services/AttentionService.js';
import { channelService } from '$lib/modules/agent-room/application/services/ChannelService.js';
import { channelRepository } from '$lib/modules/agent-room/infrastructure/repositories/ChannelRepository.js';
import { personalBotGroupRepository } from '$lib/modules/agent-room/infrastructure/repositories/PersonalBotGroupRepository.js';
import { botSafetyService } from '$lib/modules/agent-room/application/services/BotSafetyService.js';
import { botAvatarOf } from '$lib/modules/agent-room/domain/bot-avatar.js';
import { modelFromArgs } from '$lib/modules/agent-room/domain/agent-model.js';
import type { CollaborationScope, SharedBotMemoryDto, SharedBotMemoryItemDto, SharedBotMemorySubjectDto, SharedBotsDto, SharedCanvasNodeDto, SharedChatDto, SharedChatPageDto, SharedWorkspaceDto } from '../../domain/types.js';
import type { BotMemoryItem, BotMemorySubjectSummary } from '$lib/modules/agent-room/contracts/schemas/bot-memory.schema.js';
import { MAX_PLAINTEXT_BYTES } from '@orkestrai/collaboration-protocol';
import { collaborationRepository } from '../../infrastructure/repositories/CollaborationRepository.js';
import { botMemoryVersion } from '$lib/modules/agent-room/application/services/BotMemorySignals.js';
import { assertSharedProjectionSafe, sanitizeSharedText } from '../projections/sanitize-shared-data.js';
import { fitChatPage, fitSharedChat, legacyConversations, projectChatChannel, projectChatMessage } from '../projections/shared-chat.js';

const SHARED_NODE_TYPES = new Set(['terminal', 'tasks', 'group', 'shape', 'controlCenter', 'reviewCenter', 'automation', 'toolWorkshop', 'design']);
export const MAX_SHARED_SNAPSHOT_BYTES = MAX_PLAINTEXT_BYTES - 16 * 1024;
// The conversation gets at least this much of the snapshot; the rest is fitted first.
const CHAT_RESERVE_BYTES = 40 * 1024;
// Messages read per channel for the snapshot: the richest level `fitSharedChat` uses.
const CHAT_SNAPSHOT_MESSAGES = 12;
// A `chat.read` page: whole messages within one frame, beside the event envelope.
const CHAT_PAGE_MESSAGES = 60;
const CHAT_PAGE_BYTES = 140 * 1024;

export function scopeSharedWorkspaceSnapshot(
  snapshot: SharedWorkspaceDto,
  scopes: readonly CollaborationScope[],
): SharedWorkspaceDto {
  const canViewDesign = scopes.includes('design.view');
  const canViewActivity = scopes.includes('activity.view');
  const canMessage = scopes.includes('agents.message') || scopes.includes('leader.message');
  const canUseBots = scopes.includes('bots.use');
  const botIds = new Set([
    ...snapshot.nodes.filter(node => node.visual.personalBot === true).map(node => node.id),
    ...(snapshot.bots?.bots.map(bot => bot.id) ?? []),
  ]);
  const nodes = snapshot.nodes.filter(node => (canViewDesign || node.type !== 'design') && (canUseBots || !botIds.has(node.id)));
  const nodeIds = new Set(nodes.map((node) => node.id));
  return {
    ...snapshot,
    nodes,
    edges: snapshot.edges.filter((edge) => nodeIds.has(edge.sourceNodeId) && nodeIds.has(edge.targetNodeId)),
    designs: canViewDesign ? snapshot.designs : [],
    huddles: scopes.includes('huddles.view') ? snapshot.huddles.filter(huddle => canUseBots || !huddle.participants.some(person => person.kind === 'agent' && botIds.has(person.participantId))) : [],
    agents: snapshot.agents.filter(agent => canUseBots || !botIds.has(agent.id)).map(agent => canViewActivity ? agent : { ...agent, workSummary: null }),
    activity: canViewActivity ? snapshot.activity.filter(item => canUseBots || item.kind !== 'agent' || !botIds.has(item.id.slice(6, 42))) : [],
    // A bot's requests run with the owner's full access once approved: only guests allowed to use bots see them.
    attention: scopes.includes('approvals.view') ? (snapshot.attention ?? []).filter((item) => !item.botId || scopes.includes('bots.use')) : [],
    bots: scopes.includes('bots.use') && scopes.includes('agents.message') ? snapshot.bots : undefined,
    // The owner's conversations go only to guests that may talk to the agents themselves.
    conversations: canMessage ? snapshot.conversations.filter(conversation => canUseBots || !conversation.agentNodeId || !botIds.has(conversation.agentNodeId)) : [],
    chat: scopes.includes('agents.message') ? snapshot.chat : undefined,
  };
}

function snapshotBytes(snapshot: SharedWorkspaceDto): number {
  return Buffer.byteLength(JSON.stringify(snapshot));
}

/** The snapshot without its conversation at the richest level within `budget` bytes, or null. */
function fitWorkspaceWithin(snapshot: SharedWorkspaceDto, budget: number): SharedWorkspaceDto | null {
  const fit = (taskLimit: number, descriptionLimit: number, nodeLimit: number, agentLimit: number): SharedWorkspaceDto => {
    const nodes = snapshot.nodes.slice(0, nodeLimit);
    const nodeIds = new Set(nodes.map((node) => node.id));
    return {
      ...snapshot,
      nodes,
      edges: snapshot.edges.filter((edge) => nodeIds.has(edge.sourceNodeId) && nodeIds.has(edge.targetNodeId)).slice(0, nodeLimit * 2),
      columns: snapshot.columns.slice(0, 30),
      tasks: snapshot.tasks.slice(0, taskLimit).map((task) => ({
        ...task,
        title: task.title.slice(0, 180),
        description: task.description?.slice(0, descriptionLimit) ?? null,
      })),
      agents: snapshot.agents.slice(0, agentLimit).map((agent) => ({
        ...agent,
        workSummary: agent.workSummary ? {
          ...agent.workSummary,
          recentActivity: agent.workSummary.recentActivity.slice(0, 6),
        } : null,
      })),
      conversations: snapshot.conversations.slice(0, 80).map((conversation) => ({
        ...conversation,
        message: conversation.message.slice(0, descriptionLimit),
        reply: conversation.reply?.slice(0, descriptionLimit) ?? null,
        error: conversation.error?.slice(0, 240) ?? null,
      })),
      huddles: snapshot.huddles.slice(0, 20).map((huddle) => ({
        ...huddle,
        title: huddle.title.slice(0, 160),
        agenda: huddle.agenda?.slice(0, descriptionLimit) ?? null,
        participants: huddle.participants.slice(0, 12),
        turns: huddle.turns.slice(-Math.max(20, Math.min(120, nodeLimit))).map((turn) => ({ ...turn, text: turn.text.slice(0, descriptionLimit) })),
      })),
      floors: snapshot.floors.slice(0, 50),
      roles: snapshot.roles.slice(0, 100),
      reviews: snapshot.reviews.slice(0, 100).map((review) => ({ ...review, summary: review.summary?.slice(0, descriptionLimit) ?? null })),
      designs: (snapshot.designs ?? []).slice(0, 50).map((design) => ({
        ...design,
        pages: design.pages.slice(0, 100),
        elements: design.elements.slice(0, Math.max(20, nodeLimit)),
        presences: design.presences.slice(0, 20),
        comments: design.comments.slice(0, 80).map((comment) => ({ ...comment, body: comment.body.slice(0, descriptionLimit) })),
        proposals: design.proposals.slice(0, 80).map((proposal) => ({ ...proposal, description: proposal.description.slice(0, descriptionLimit) })),
      })),
      usage: snapshot.usage.slice(0, 8),
      activity: snapshot.activity.slice(0, 40),
      attention: (snapshot.attention ?? []).slice(0, 30).map((item) => ({ ...item, body: item.body?.slice(0, descriptionLimit) ?? null })),
      ...(snapshot.bots ? { bots: { bots: snapshot.bots.bots.slice(0, 50), groups: snapshot.bots.groups.slice(0, 30) } } : {}),
    };
  };
  for (const limits of [[150, 1_200, 300, 150], [100, 600, 220, 120], [60, 300, 150, 80], [30, 160, 100, 50]] as const) {
    const candidate = fit(limits[0], limits[1], limits[2], limits[3]);
    if (snapshotBytes(candidate) <= budget) return candidate;
  }
  return null;
}

/**
 * Fits the snapshot into one encrypted frame. The workspace is fitted first,
 * leaving the conversation at least `CHAT_RESERVE_BYTES` when it can; the
 * conversation then takes the room that is left, down to its channel list.
 */
export function fitSharedWorkspaceSnapshot(snapshot: SharedWorkspaceDto): SharedWorkspaceDto {
  const { chat, ...workspace } = snapshot;
  const base = (chat ? fitWorkspaceWithin(workspace, MAX_SHARED_SNAPSHOT_BYTES - CHAT_RESERVE_BYTES) : null)
    ?? fitWorkspaceWithin(workspace, MAX_SHARED_SNAPSHOT_BYTES);
  if (!base) throw new Error('COLLABORATION_SNAPSHOT_TOO_LARGE');
  if (!chat) return base;
  // `{...base, chat}` adds `,"chat":` and the conversation itself.
  const fitted = fitSharedChat(chat, MAX_SHARED_SNAPSHOT_BYTES - snapshotBytes(base) - 8);
  return fitted ? { ...base, chat: fitted } : base;
}

function sharedNodeType(type: CanvasNode['type']): SharedCanvasNodeDto['type'] | null {
  return ({
    terminal: 'agent', tasks: 'tasks', group: 'group', shape: 'shape',
    controlCenter: 'control', reviewCenter: 'review', automation: 'automation', toolWorkshop: 'automation',
    design: 'design',
  } as Partial<Record<CanvasNode['type'], SharedCanvasNodeDto['type']>>)[type] ?? null;
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function projectNode(node: CanvasNode): SharedCanvasNodeDto | null {
  if (!SHARED_NODE_TYPES.has(node.type)) return null;
  const type = sharedNodeType(node.type);
  if (!type) return null;
  const payload = node.payload as Record<string, unknown>;
  const visual: Record<string, string | number | boolean | null> = {};
  if (node.type === 'terminal') {
    if (payload.personalBot === true) visual.personalBot = true;
    visual.provider = typeof payload.provider === 'string' ? sanitizeSharedText(payload.provider) : null;
    visual.role = typeof payload.role === 'string' ? sanitizeSharedText(payload.role) : null;
    visual.maestro = payload.maestro === true;
  } else if (node.type === 'shape') {
    for (const key of ['shape', 'fill', 'stroke', 'strokeWidth', 'opacity']) {
      const value = payload[key];
      if (typeof value === 'string') visual[key] = sanitizeSharedText(value).slice(0, 100);
      else if (typeof value === 'number' || typeof value === 'boolean') visual[key] = value;
    }
  }
  return {
    id: node.id,
    type,
    title: node.title ? sanitizeSharedText(node.title).slice(0, 160) : null,
    x: finite(node.x, 0), y: finite(node.y, 0),
    width: Math.max(80, Math.min(2_000, finite(node.width, 320))),
    height: Math.max(60, Math.min(2_000, finite(node.height, 220))),
    zIndex: Math.max(-1_000, Math.min(1_000, finite(node.zIndex, 0))),
    floorId: node.floorId,
    visual,
  };
}

export class SharedWorkspaceQuery {
  async snapshot(shareId: string): Promise<SharedWorkspaceDto> {
    const share = await collaborationRepository.findShare(shareId);
    if (!share || share.status !== 'active' || new Date(share.expiresAt).getTime() <= Date.now()) {
      throw new Error('COLLABORATION_SHARE_UNAVAILABLE');
    }
    const workspace = await workspaceService.get(share.workspaceId);
    const [rawNodes, rawEdges, columns, tasks, control, floors, reviews, huddleSnapshot] = await Promise.all([
      workspaceService.listNodes(share.workspaceId),
      workspaceService.listEdges(share.workspaceId),
      boardColumnService.list(share.workspaceId),
      taskBoardService.list(share.workspaceId),
      controlCenterService.snapshot(share.workspaceId, true),
      floorService.list(share.workspaceId),
      reviewCenterService.snapshot(share.workspaceId).catch(() => ({ reviews: [] } as unknown as Awaited<ReturnType<typeof reviewCenterService.snapshot>>)),
      huddleService.snapshot(share.workspaceId).catch(() => ({ huddles: [], selected: null, activeHuddleId: null })),
    ]);
    const attentionItems = await attentionService.list({ workspaceId: share.workspaceId, limit: 100 }).catch(() => []);
    const chat = await this.chat(share.workspaceId, rawNodes);
    const botIds = new Set(rawNodes.filter((node) => node.type === 'terminal' && (node.payload as TerminalNodePayload).personalBot).map((node) => node.id));
    const botOf = (channel: unknown) => typeof channel === 'string' && channel.startsWith('dm:') && botIds.has(channel.slice(3)) ? channel.slice(3) : null;
    const nodes = rawNodes.map(projectNode).filter((node): node is SharedCanvasNodeDto => Boolean(node));
    const designDocuments = await Promise.all(rawNodes.filter((node) => node.type === 'design').map(async (node) => {
      const document = await designDocumentService.get(share.workspaceId, node.id);
      const live = designCollaborationService.snapshot(share.workspaceId, node.id, null, document);
      return { node, document, live };
    }));
    const sharedNodeIds = new Set(nodes.map((node) => node.id));
    const roleCounts = new Map<string, number>();
    for (const agent of control.agents) {
      if (agent.role) roleCounts.set(agent.role, (roleCounts.get(agent.role) ?? 0) + 1);
    }
    const projectedTasks = tasks.map((task) => ({
      id: task.id,
      title: sanitizeSharedText(task.title),
      description: task.description ? sanitizeSharedText(task.description) : null,
      status: sanitizeSharedText(task.status),
      assigneeNodeId: task.assigneeNodeId,
      assigneeTitle: task.assigneeTitle ? sanitizeSharedText(task.assigneeTitle) : null,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    }));
    const activityByAgent = new Map<string, typeof control.activity>();
    for (const event of control.activity) {
      const events = activityByAgent.get(event.nodeId) ?? [];
      if (events.length < 6) events.push(event);
      activityByAgent.set(event.nodeId, events);
    }
    const coordinationByAgent = new Map<string, NonNullable<SharedWorkspaceDto['agents'][number]['workSummary']>['coordination']>();
    for (const thread of control.communications) {
      for (const [nodeId, direction] of [[thread.fromNodeId, 'sent'], [thread.toNodeId, 'received']] as const) {
        if (!nodeId) continue;
        const previous = coordinationByAgent.get(nodeId) ?? {
          sent: 0, received: 0, replied: 0, failed: 0,
          lastPeerTitle: null, lastDirection: null, lastState: null, lastAt: null,
        };
        previous[direction] += 1;
        if (thread.state === 'replied') previous.replied += 1;
        if (thread.state === 'failed') previous.failed += 1;
        if (!previous.lastAt || thread.updatedAt > previous.lastAt) {
          const peerTitle = direction === 'sent' ? thread.toTitle : thread.fromTitle;
          previous.lastPeerTitle = peerTitle ? sanitizeSharedText(peerTitle).slice(0, 120) : null;
          previous.lastDirection = direction;
          previous.lastState = thread.state;
          previous.lastAt = thread.updatedAt;
        }
        coordinationByAgent.set(nodeId, previous);
      }
    }
    const projection: SharedWorkspaceDto = {
      shareId: share.id,
      revision: share.revision,
      workspace: {
        name: sanitizeSharedText(workspace.name),
        icon: workspace.icon && sanitizeSharedText(workspace.icon) === workspace.icon ? workspace.icon.slice(0, 200) : null,
      },
      nodes,
      edges: rawEdges.filter((edge) => sharedNodeIds.has(edge.sourceNodeId) && sharedNodeIds.has(edge.targetNodeId)).map((edge) => ({
        id: edge.id, sourceNodeId: edge.sourceNodeId, targetNodeId: edge.targetNodeId, style: edge.style,
      })),
      columns: columns.map((column) => ({
        id: column.id, key: sanitizeSharedText(column.key), name: column.name ? sanitizeSharedText(column.name) : null,
        color: column.color, position: column.position,
      })),
      tasks: projectedTasks,
      agents: control.agents.map((agent) => {
        const recent = activityByAgent.get(agent.nodeId) ?? [];
        return {
          id: agent.nodeId,
          title: sanitizeSharedText(agent.title),
          provider: agent.provider ? sanitizeSharedText(agent.provider) : null,
          role: agent.role ? sanitizeSharedText(agent.role) : null,
          state: agent.state,
          stateSince: agent.stateSince,
          currentTask: agent.currentTask ? {
            id: agent.currentTask.id,
            title: sanitizeSharedText(agent.currentTask.title),
            status: sanitizeSharedText(agent.currentTask.status),
          } : null,
          workSummary: {
            focus: agent.currentTask?.title
              ? sanitizeSharedText(agent.currentTask.title).slice(0, 180)
              : recent[0]?.objectTitle
                ? sanitizeSharedText(recent[0].objectTitle).slice(0, 180)
                : null,
            lastActiveAt: recent[0]?.createdAt ?? agent.stateSince,
            recentActivity: recent.map((event) => ({
              id: event.id,
              category: event.category,
              verb: sanitizeSharedText(event.verb).slice(0, 80),
              objectTitle: event.objectTitle ? sanitizeSharedText(event.objectTitle).slice(0, 180) : null,
              state: event.state,
              severity: event.severity,
              occurredAt: event.createdAt,
            })),
            coordination: coordinationByAgent.get(agent.nodeId) ?? {
              sent: 0, received: 0, replied: 0, failed: 0,
              lastPeerTitle: null, lastDirection: null, lastState: null, lastAt: null,
            },
          },
        };
      }),
      // Guests built before the shared Conversa read the owner's direct conversations here,
      // together with the threads such guests started through the agents' bridge.
      conversations: legacyConversations(chat, control.communications
        .filter((thread) => thread.events.some((event) => event.metadata.remoteShareId === share.id))
        .map((thread) => ({
          messageId: thread.messageId,
          agentNodeId: thread.toNodeId,
          agentTitle: sanitizeSharedText(thread.toTitle),
          state: thread.state,
          message: sanitizeSharedText(thread.content),
          reply: thread.reply ? sanitizeSharedText(thread.reply) : null,
          error: thread.error ? sanitizeSharedText(thread.error) : null,
          createdAt: thread.createdAt,
          updatedAt: thread.updatedAt,
        }))),
      chat,
      bots: await this.bots(share.workspaceId, rawNodes, control.agents, attentionItems.filter((item) => item.status === 'open' || item.status === 'read').map((item) => botOf(item.action?.channel))),
      huddles: (await Promise.all(huddleSnapshot.huddles.map(async (summary) => {
        const item = await huddleService.snapshot(share.workspaceId, summary.id).then((value) => value.selected).catch(() => null);
        if (!item) return null;
        return {
          id: item.id,
          title: sanitizeSharedText(item.title).slice(0, 160),
          agenda: item.agenda ? sanitizeSharedText(item.agenda) : null,
          status: item.status,
          facilitatorNodeId: item.facilitatorNodeId,
          linkedTaskId: item.linkedTaskId,
          participants: item.participants.filter((participant) => !participant.leftAt).map((participant) => ({
            kind: participant.kind, participantId: participant.participantId,
            displayName: sanitizeSharedText(participant.displayName).slice(0, 120), role: participant.role,
          })),
          turns: item.turns.map((turn) => ({
            id: turn.id, sequence: turn.sequence, speakerKind: turn.speakerKind,
            speakerName: sanitizeSharedText(turn.speakerName).slice(0, 120), addressedNodeId: turn.addressedNodeId,
            text: sanitizeSharedText(turn.text), state: turn.state, errorCode: turn.errorCode,
            createdAt: turn.createdAt,
          })),
          startedAt: item.startedAt, endedAt: item.endedAt, updatedAt: item.updatedAt,
        };
      }))).filter((item): item is NonNullable<typeof item> => Boolean(item)),
      floors: floors.map((floor) => {
        const floorAgentIds = new Set(rawNodes.filter((node) => node.floorId === floor.id && node.type === 'terminal').map((node) => node.id));
        return {
          id: floor.id,
          name: sanitizeSharedText(floor.name),
          status: floor.status,
          activeTasks: projectedTasks.filter((task) => task.assigneeNodeId && floorAgentIds.has(task.assigneeNodeId) && task.status !== 'done').length,
          activeAgents: control.agents.filter((agent) => floorAgentIds.has(agent.nodeId) && agent.state !== 'disconnected').length,
        };
      }),
      roles: [...roleCounts.entries()].map(([name, agentCount]) => ({ name: sanitizeSharedText(name), agentCount })),
      reviews: reviews.reviews.map((review) => ({
        id: review.id,
        title: sanitizeSharedText(review.title),
        summary: review.summary ? sanitizeSharedText(review.summary) : null,
        status: review.status,
        taskTitle: review.taskTitle ? sanitizeSharedText(review.taskTitle) : null,
        assigneeTitle: review.assigneeTitle ? sanitizeSharedText(review.assigneeTitle) : null,
        evidenceCount: review.evidence.length,
        testCount: review.tests.length,
        riskCount: review.risks.length,
        decidedAt: review.decidedAt,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt,
      })),
      designs: designDocuments.map(({ node, document, live }) => ({
        nodeId: node.id,
        name: sanitizeSharedText(document.name),
        revision: document.revision,
        pages: document.pages.map((page) => ({ id: page.id, name: sanitizeSharedText(page.name).slice(0, 120) })),
        elements: document.elements.map((element) => {
          const solid = element.fills.find((paint) => paint.type === 'solid');
          return {
            id: element.id,
            pageId: element.pageId,
            name: sanitizeSharedText(element.name).slice(0, 120),
            type: element.type,
            x: finite(element.x, 0),
            y: finite(element.y, 0),
            width: Math.max(1, finite(element.width, 1)),
            height: Math.max(1, finite(element.height, 1)),
            opacity: Math.max(0, Math.min(1, finite(element.opacity, 1))),
            fill: solid?.type === 'solid' && /^#[0-9a-f]{6}$/i.test(solid.color) ? solid.color : '#ffffff',
          };
        }),
        pageCount: document.pages.length,
        elementCount: document.elements.length,
        presences: live.presences.map((presence) => ({
          participantId: presence.participant.id,
          name: sanitizeSharedText(presence.participant.name).slice(0, 120),
          color: presence.participant.color,
          pageId: presence.pageId,
          elementCount: presence.elementIds.length,
        })),
        comments: document.comments.map((comment) => {
          const first = comment.messages[0];
          return {
            id: comment.id,
            pageId: comment.pageId,
            pageName: sanitizeSharedText(document.pages.find((page) => page.id === comment.pageId)?.name ?? ''),
            elementId: comment.elementId,
            elementName: comment.elementId ? sanitizeSharedText(document.elements.find((element) => element.id === comment.elementId)?.name ?? '') || null : null,
            status: comment.status,
            authorName: sanitizeSharedText(first.author.name).slice(0, 120),
            body: sanitizeSharedText(first.body),
            replyCount: Math.max(0, comment.messages.length - 1),
            updatedAt: comment.updatedAt,
          };
        }),
        proposals: document.proposals.map((proposal) => ({
          id: proposal.id,
          title: sanitizeSharedText(proposal.title),
          description: sanitizeSharedText(proposal.description),
          authorName: sanitizeSharedText(proposal.author.name).slice(0, 120),
          status: proposal.status,
          operationCount: proposal.operations.length,
          floorId: proposal.floorId,
          councilId: proposal.councilId,
          updatedAt: proposal.updatedAt,
        })),
      })),
      usage: usageService.cached().map((usage) => ({
        provider: usage.provider,
        plan: usage.plan ? sanitizeSharedText(usage.plan).slice(0, 80) : null,
        windows: usage.windows.map((window) => ({
          kind: window.kind,
          usedPercent: window.usedPercent,
          resetsAt: window.resetsAt,
        })),
        available: !usage.error && usage.windows.length > 0,
        diagnostic: usage.diagnostic ?? null,
        fetchedAt: usage.fetchedAt,
      })),
      attention: attentionItems
        .filter((item) => item.status === 'open' || item.status === 'read' || (item.status === 'snoozed' && new Date(item.snoozedUntil ?? 0).getTime() <= Date.now()))
        .map((item) => {
          const decision = typeof item.action?.decision === 'string' && ['gate', 'flow', 'tool', 'learning', 'review'].includes(item.action.decision)
            ? item.action.decision as 'gate' | 'flow' | 'tool' | 'learning' | 'review'
            : null;
          const options = item.sourceType === 'owner_question' && Array.isArray(item.action?.options)
            ? (item.action.options as unknown[]).filter((option): option is string => typeof option === 'string').slice(0, 6).map((option) => sanitizeSharedText(option))
            : [];
          return {
            id: item.id,
            title: sanitizeSharedText(item.title),
            body: item.body ? sanitizeSharedText(item.body) : null,
            nodeTitle: item.nodeTitle ? sanitizeSharedText(item.nodeTitle) : null,
            severity: item.severity,
            decision,
            options,
            question: item.sourceType === 'owner_question',
            botId: botOf(item.action?.channel),
            createdAt: item.createdAt,
          };
        }),
      activity: [
        ...control.agents.map((agent) => ({
          id: `agent_${agent.nodeId}_${agent.stateSince}`,
          kind: 'agent' as const,
          title: sanitizeSharedText(agent.title),
          detail: agent.currentTask ? sanitizeSharedText(agent.currentTask.title) : null,
          state: agent.state,
          occurredAt: agent.stateSince,
        })),
        ...projectedTasks.map((task) => ({
          id: `task_${task.id}_${task.updatedAt}`,
          kind: 'task' as const,
          title: task.title,
          detail: task.assigneeTitle,
          state: task.status,
          occurredAt: task.updatedAt,
        })),
        ...reviews.reviews.map((review) => ({
          id: `review_${review.id}_${review.updatedAt}`,
          kind: 'review' as const,
          title: sanitizeSharedText(review.title),
          detail: review.assigneeTitle ? sanitizeSharedText(review.assigneeTitle) : null,
          state: review.status,
          occurredAt: review.updatedAt,
        })),
      ].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 40),
      generatedAt: new Date().toISOString(),
    };
    const fitted = fitSharedWorkspaceSnapshot(projection);
    assertSharedProjectionSafe(fitted);
    return fitted;
  }

  /** Whether the channel is a personal bot's conversation or a bot group (read and written only with `bots.use`). */
  async botChannel(workspaceId: string, channel: string): Promise<'bot' | 'botgroup' | null> {
    if (channel.startsWith('botgroup:')) {
      const group = await personalBotGroupRepository.find(workspaceId, channel.slice('botgroup:'.length)).catch(() => null);
      return group && !group.archived ? 'botgroup' : null;
    }
    if (!channel.startsWith('dm:')) return null;
    const node = await workspaceService.listNodes(workspaceId).then((nodes) => nodes.find((item) => item.id === channel.slice(3))).catch(() => null);
    return node?.type === 'terminal' && (node.payload as TerminalNodePayload).personalBot ? 'bot' : null;
  }

  /**
   * A page of whole messages of one channel for `chat.read`, newest first
   * from `before` and returned oldest first, within one encrypted frame.
   * With `beforeId` the page continues exactly past the guest's oldest
   * message. Without it (an older companion), the page includes that whole
   * instant again: the guest drops what it holds, and nothing written in the
   * same millisecond is skipped.
   */
  async chatPage(shareId: string, channel: string, before: string | null, beforeId: string | null = null): Promise<Omit<SharedChatPageDto, 'requestId'>> {
    const share = await collaborationRepository.findShare(shareId);
    if (!share || share.status !== 'active' || new Date(share.expiresAt).getTime() <= Date.now()) {
      throw new Error('COLLABORATION_SHARE_UNAVAILABLE');
    }
    const botChannel = await this.botChannel(share.workspaceId, channel);
    if (!botChannel) {
      const { channels } = await channelService.listChannels(share.workspaceId);
      if (!channels.some((entry) => entry.id === channel)) throw new Error('CHAT_CHANNEL_NOT_FOUND');
    }
    // A bot's in-app test chat stays on the host, as in the app's own conversation view.
    const stored = await channelRepository.list(share.workspaceId, channel, { before, beforeId, includeInstant: true, limit: CHAT_PAGE_MESSAGES + 1, ...(botChannel ? { excludeSimulation: true } : {}) });
    const { messages, complete } = fitChatPage(stored.slice(0, CHAT_PAGE_MESSAGES).map(projectChatMessage), CHAT_PAGE_BYTES);
    const page = { kind: 'chat.page' as const, channel, before, messages, hasOlder: stored.length > CHAT_PAGE_MESSAGES || !complete };
    assertSharedProjectionSafe(page);
    return page;
  }

  /**
   * One bot's long-term memory for a remote administrator with `bots.use`: the same data as the app's
   * Memory tab, without phone numbers, chat identities, keywords or source messages, bounded to one frame.
   */
  async botMemory(shareId: string, botId: string, subjectId: string | null, query: string | null): Promise<Omit<SharedBotMemoryDto, 'requestId'>> {
    const share = await collaborationRepository.findShare(shareId);
    if (!share || share.status !== 'active' || new Date(share.expiresAt).getTime() <= Date.now()) throw new Error('COLLABORATION_SHARE_UNAVAILABLE');
    const { workspaceRepository } = await import('$lib/modules/agent-room/infrastructure/repositories/WorkspaceRepository.js');
    const node = await workspaceRepository.getNode(botId).catch(() => null);
    if (!node || node.workspaceId !== share.workspaceId || !(node.payload as TerminalNodePayload | undefined)?.personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
    const { botMemoryService } = await import('$lib/modules/agent-room/application/services/BotMemoryService.js');
    const { botMemorySemanticService } = await import('$lib/modules/agent-room/application/services/BotMemorySemanticService.js');
    const workspaceId = share.workspaceId;
    const overview = await botMemoryService.overview(workspaceId, botId);
    const ownerDetail = overview.owner ? await botMemoryService.subjectDetail(workspaceId, botId, overview.owner.id) : null;
    const detail = subjectId ? await botMemoryService.subjectDetail(workspaceId, botId, subjectId) : null;
    const hits = query?.trim() ? await botMemoryService.search(workspaceId, botId, { query: query.trim(), limit: 12 }) : null;
    const item = (memory: BotMemoryItem): SharedBotMemoryItemDto => ({ id: memory.id, subjectId: memory.subjectId, kind: memory.kind, title: sanitizeSharedText(memory.title),
      content: sanitizeSharedText(memory.content), origin: memory.origin, pinned: memory.pinned, withCustomers: memory.withCustomers, revision: memory.revision,
      occurredAt: memory.occurredAt, updatedAt: memory.updatedAt });
    const person = (subject: BotMemorySubjectSummary): SharedBotMemorySubjectDto => ({ id: subject.id, kind: subject.kind, channel: subject.channel,
      label: sanitizeSharedText(subject.label), status: subject.status, firstSeenAt: subject.firstSeenAt, lastSeenAt: subject.lastSeenAt, pending: subject.pending,
      facts: subject.facts, episodes: subject.episodes });
    const semantic = botMemorySemanticService.status();
    let limit = 200, truncated = [overview.contacts, overview.procedures, ownerDetail?.memories ?? [], detail?.memories ?? []].some(items => items.length > 200);
    const build = (): Omit<SharedBotMemoryDto, 'requestId'> => ({ kind: 'bot.memory', botId, settings: overview.settings,
      semantic: { state: semantic.state, progress: semantic.progress, sizeBytes: semantic.sizeBytes }, totals: overview.totals,
      owner: overview.owner ? person(overview.owner) : null, ownerMemories: (ownerDetail?.memories ?? []).slice(0, limit).map(item),
      procedures: overview.procedures.slice(0, limit).map(item), contacts: overview.contacts.slice(0, limit).map(person),
      subject: detail ? { subject: person(detail.subject), memories: detail.memories.slice(0, limit).map(item) } : null,
      hits: hits ? hits.map(hit => ({ ...item(hit), subjectLabel: sanitizeSharedText(hit.subjectLabel), subjectKind: hit.subjectKind })) : null, truncated });
    let page = build();
    // Shorter lists, never a broken frame: the guest is told the view was shortened.
    while (Buffer.byteLength(JSON.stringify(page)) > MAX_PLAINTEXT_BYTES - 16 * 1024 && limit > 5) { limit = Math.floor(limit / 2); truncated = true; page = build(); }
    assertSharedProjectionSafe(page);
    return page;
  }

  /**
   * Personal bots and their groups for the remote Bots area. Only display data: no instructions,
   * knowledge, routes, credentials or picture paths; conversations are read with `chat.read`.
   */
  private async bots(workspaceId: string, nodes: CanvasNode[], agents: Array<{ nodeId: string; state: string; sessionAlive?: boolean }>, pendingFor: Array<string | null>): Promise<SharedBotsDto | undefined> {
    const bots = nodes.filter((node) => node.type === 'terminal' && (node.payload as TerminalNodePayload).personalBot);
    if (!bots.length) return undefined;
    const [groups, latest] = await Promise.all([
      personalBotGroupRepository.list(workspaceId).catch(() => []),
      channelRepository.latestByChannel(workspaceId).catch(() => new Map()),
    ]);
    const { botMemorySemanticService } = await import('$lib/modules/agent-room/application/services/BotMemorySemanticService.js');
    const semanticVersion = botMemorySemanticService.status().state;
    const states = new Map(agents.map((agent) => [agent.nodeId, agent]));
    return {
      bots: bots.map((node) => {
        const payload = node.payload as TerminalNodePayload;
        const avatar = botAvatarOf(node.id, payload);
        const agent = states.get(node.id);
        const sleeping = payload.agentRuntimeMode === 'on_demand' && (!agent || agent.state === 'disconnected' || agent.state === 'idle') && !agent?.sessionAlive;
        return {
          id: node.id,
          title: sanitizeSharedText(node.title ?? 'Bot').slice(0, 80),
          avatar: avatar.kind === 'mascot' ? { kind: 'mascot' as const, shape: avatar.shape, color: avatar.color, face: avatar.face } : { kind: 'image' as const, shape: avatar.shape },
          state: sleeping ? 'sleeping' : agent?.state ?? 'idle',
          provider: payload.provider ?? null,
          model: (payload.model ?? modelFromArgs(payload.args)) ? sanitizeSharedText(String(payload.model ?? modelFromArgs(payload.args))).slice(0, 80) : null,
          memoryVersion: `${botMemoryVersion(workspaceId, node.id)}:${semanticVersion}`,
          ownerApprovals: botSafetyService.settings(payload.botSafety).ownerApprovals,
          pending: pendingFor.filter((id) => id === node.id).length,
          lastAt: latest.get(`dm:${node.id}`)?.createdAt ?? null,
        };
      }),
      groups: groups.filter((group) => !group.archived).map((group) => ({
        id: group.id,
        title: sanitizeSharedText(group.title).slice(0, 80),
        memberIds: group.memberIds.filter((id) => bots.some((node) => node.id === id)),
        coordinatorId: group.coordinatorId ?? null,
        lastAt: latest.get(`botgroup:${group.id}`)?.createdAt ?? null,
      })),
    };
  }

  /**
   * The Conversa as the app shows it, minus the agents' messages to each
   * other: the team channel keeps the posts, questions and events, and each
   * direct channel keeps the owner's conversation with that agent.
   */
  private async chat(workspaceId: string, nodes: CanvasNode[]): Promise<SharedChatDto> {
    const leader = nodes.find((node) => node.type === 'terminal' && (node.payload as TerminalNodePayload).maestro && (node.payload as TerminalNodePayload).provider) ?? null;
    const { channels } = await channelService.listChannels(workspaceId).catch(() => ({ channels: [] }));
    const recent = await Promise.all(channels.map((channel) => channelRepository.list(workspaceId, channel.id, { limit: CHAT_SNAPSHOT_MESSAGES }).catch(() => [])));
    return {
      channels: channels.map((channel) => projectChatChannel(channel, leader?.id ?? null)),
      messages: recent.flat().map(projectChatMessage).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)),
    };
  }
}

export const sharedWorkspaceQuery = new SharedWorkspaceQuery();
