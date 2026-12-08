export type CollaborationRole = 'viewer' | 'collaborator' | 'operator' | 'administrator';

export type CollaborationScope =
  | 'workspace.view'
  | 'activity.view'
  | 'tasks.view'
  | 'tasks.write'
  | 'approvals.view'
  | 'approvals.decide'
  | 'design.view'
  | 'design.comment'
  | 'design.propose'
  | 'design.decide'
  | 'design.edit'
  | 'leader.message'
  | 'voice.transcribe'
  | 'agents.message'
  | 'agents.invoke'
  | 'huddles.view'
  | 'huddles.speak'
  | 'huddles.manage'
  | 'terminal.control'
  /** Personal bots (list, conversations, groups, approvals, main settings): opt-in for administrators. */
  | 'bots.use'
  | 'peers.manage';

export type CollaborationShareStatus = 'active' | 'stopped' | 'expired';

export type CollaborationShareData = {
  id: string;
  workspaceId: string;
  status: CollaborationShareStatus;
  defaultRole: CollaborationRole;
  relayUrl: string;
  relayRegion: string | null;
  maxPeers: number;
  revision: number;
  expiresAt: string;
  startedAt: string;
  stoppedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CollaborationDeviceData = {
  id: string;
  shareId: string;
  workspaceId: string;
  deviceId: string;
  displayName: string;
  platform: 'darwin' | 'win32' | 'linux' | 'ios' | 'android' | 'web';
  fingerprint: string;
  role: CollaborationRole;
  scopes: CollaborationScope[];
  requestedAt: string;
  approvedAt: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
};

export type CollaborationAuditData = {
  id: string;
  workspaceId: string;
  shareId: string | null;
  actorDeviceId: string | null;
  eventType: string;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type SharedCanvasNodeDto = {
  id: string;
  type: 'agent' | 'tasks' | 'group' | 'shape' | 'control' | 'review' | 'automation' | 'design';
  title: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  floorId: string | null;
  visual: Record<string, string | number | boolean | null>;
};

export type SharedWorkspaceDto = {
  shareId: string;
  revision: number;
  workspace: { name: string; icon: string | null };
  nodes: SharedCanvasNodeDto[];
  edges: Array<{ id: string; sourceNodeId: string; targetNodeId: string; style: string }>;
  columns: Array<{ id: string; key: string; name: string | null; color: string; position: number }>;
  tasks: Array<{
    id: string; title: string; description: string | null; status: string;
    assigneeNodeId: string | null; assigneeTitle: string | null; createdAt: string; updatedAt: string;
  }>;
  agents: Array<{
    id: string; title: string; provider: string | null; role: string | null;
    state: string; stateSince: string; currentTask: { id: string; title: string; status: string } | null;
    workSummary: {
      focus: string | null;
      lastActiveAt: string;
      recentActivity: Array<{
        id: string;
        category: string;
        verb: string;
        objectTitle: string | null;
        state: string;
        severity: 'info' | 'success' | 'warning' | 'error';
        occurredAt: string;
      }>;
      coordination: {
        sent: number;
        received: number;
        replied: number;
        failed: number;
        lastPeerTitle: string | null;
        lastDirection: 'sent' | 'received' | null;
        lastState: 'queued' | 'sent' | 'delivered' | 'acknowledged' | 'replied' | 'failed' | null;
        lastAt: string | null;
      };
    } | null;
  }>;
  conversations: Array<{
    messageId: string;
    agentNodeId: string;
    agentTitle: string;
    state: 'queued' | 'sent' | 'delivered' | 'acknowledged' | 'replied' | 'failed';
    message: string;
    reply: string | null;
    error: string | null;
    createdAt: string;
    updatedAt: string;
  }>;
  huddles: Array<{
    id: string;
    title: string;
    agenda: string | null;
    status: 'active' | 'ended';
    facilitatorNodeId: string | null;
    linkedTaskId: string | null;
    participants: Array<{ kind: 'user' | 'remote' | 'agent'; participantId: string; displayName: string; role: 'facilitator' | 'member' | 'guest' }>;
    turns: Array<{
      id: string; sequence: number; speakerKind: 'user' | 'remote' | 'agent'; speakerName: string;
      addressedNodeId: string | null; text: string; state: 'pending' | 'completed' | 'failed'; errorCode: string | null; createdAt: string;
    }>;
    startedAt: string;
    endedAt: string | null;
    updatedAt: string;
  }>;
  floors: Array<{ id: string; name: string; status: string; activeTasks: number; activeAgents: number }>;
  roles: Array<{ name: string; agentCount: number }>;
  reviews: Array<{
    id: string; title: string; summary: string | null; status: string; taskTitle: string | null;
    assigneeTitle: string | null; evidenceCount: number; testCount: number; riskCount: number;
    decidedAt: string | null; createdAt: string; updatedAt: string;
  }>;
  designs: Array<{
    nodeId: string;
    name: string;
    revision: number;
    pages: Array<{ id: string; name: string }>;
    elements: Array<{
      id: string; pageId: string; name: string; type: string;
      x: number; y: number; width: number; height: number; opacity: number; fill: string;
    }>;
    pageCount: number;
    elementCount: number;
    presences: Array<{ participantId: string; name: string; color: string; pageId: string; elementCount: number }>;
    comments: Array<{
      id: string; pageId: string; pageName: string; elementId: string | null; elementName: string | null;
      status: 'open' | 'resolved'; authorName: string; body: string; replyCount: number; updatedAt: string;
    }>;
    proposals: Array<{
      id: string; title: string; description: string; authorName: string;
      status: 'pending' | 'approved' | 'rejected'; operationCount: number;
      floorId: string | null; councilId: string | null; updatedAt: string;
    }>;
  }>;
  usage: Array<{
    provider: string;
    plan: string | null;
    windows: Array<{ kind: '5h' | 'weekly' | 'monthly'; usedPercent: number; resetsAt: string | null }>;
    available: boolean;
    diagnostic?: 'provider_cli_only' | 'admin_api_required' | 'enterprise_api_required' | 'model_provider_managed' | null;
    fetchedAt: string;
  }>;
  /** Requests waiting for the owner; absent in snapshots from older hosts. */
  attention?: Array<{
    id: string;
    title: string;
    body: string | null;
    nodeTitle: string | null;
    severity: 'info' | 'success' | 'warning' | 'error';
    decision: 'gate' | 'flow' | 'tool' | 'learning' | 'review' | null;
    options: string[];
    question: boolean;
    /** The personal bot this request belongs to; such requests need the `bots.use` scope. */
    botId?: string | null;
    createdAt: string;
  }>;
  /**
   * The workspace's Conversa: the team channel and one direct channel per
   * agent, with their recent messages. Absent in snapshots from older hosts
   * and for guests that may not message agents.
   */
  chat?: SharedChatDto;
  /** Personal bots and bot groups; only for guests with the `bots.use` scope, absent from older hosts. */
  bots?: SharedBotsDto;
  activity: Array<{
    id: string;
    kind: 'agent' | 'task' | 'review';
    title: string;
    detail: string | null;
    state: string;
    occurredAt: string;
  }>;
  generatedAt: string;
};

/** A personal bot as the remote Bots area shows it; its conversation is the `dm:<id>` channel. */
export type SharedBotDto = {
  /** Data-free invalidation for the separate encrypted memory view. */
  memoryVersion?: string;
  id: string;
  title: string;
  /** The mascot, or a picture (shown as its shape only: pictures stay on the host). */
  avatar: { kind: 'mascot'; shape: string; color: string; face: string } | { kind: 'image'; shape: string };
  /** Agent activity state (`idle`, `working`, `waiting_input`…), or `sleeping` for an on-demand bot that is off. */
  state: string;
  provider: string | null;
  model: string | null;
  /** Whether the bot asks the owner for what customer service cannot do. */
  ownerApprovals: boolean;
  /** Owner decisions this bot is waiting for. */
  pending: number;
  lastAt: string | null;
};

/** A group of personal bots; its conversation is the `botgroup:<id>` channel. */
export type SharedBotGroupDto = { id: string; title: string; memberIds: string[]; coordinatorId: string | null; lastAt: string | null };

export type SharedBotsDto = { bots: SharedBotDto[]; groups: SharedBotGroupDto[] };

export type SharedChatChannelDto = {
  /** `team` or `dm:<agent node id>`. */
  id: string;
  kind: 'team' | 'dm';
  nodeId: string | null;
  title: string;
  leader: boolean;
  /** Questions waiting for the owner (not the ones the leader decides). */
  openQuestions: number;
  lastAt: string | null;
};

export type SharedChatMessageDto = {
  id: string;
  channel: string;
  authorKind: 'owner' | 'agent' | 'system' | 'external';
  authorNodeId: string | null;
  /** Who wrote it when the node title is not enough: an external sender, or who closed a question. */
  authorName: string | null;
  kind: 'text' | 'question' | 'answer' | 'event';
  body: string;
  /** The body was shortened to fit the snapshot; `chat.read` returns it whole. */
  clipped: boolean;
  replyToId: string | null;
  answeredAt: string | null;
  createdAt: string;
  /** Owner messages: still queued for a busy agent, or already in its terminal. */
  delivery: 'queued' | 'delivered' | null;
  /** Where it was written when that was not the Conversa itself. */
  via: 'terminal' | 'remote' | 'telegram' | 'slack' | 'whatsapp' | null;
  options: string[];
  /** Questions: the leader decides, or it waits for the owner (with the leader's reason). */
  awaiting: 'leader' | 'owner' | null;
  note: string | null;
  /** Answers closed by an agent: the leader decided, or the agent that asked withdrew it. */
  closedBy: 'leader' | 'asker' | null;
  /** Team events: what happened, and the agent it is about (a finished task's assignee). */
  event: 'task_done' | null;
  eventNodeId: string | null;
};

/**
 * The channels with their most recent messages (possibly clipped). A guest
 * reads whole messages and older history with the `chat.read` command.
 */
export type SharedChatDto = {
  channels: SharedChatChannelDto[];
  /** Oldest first. */
  messages: SharedChatMessageDto[];
};

/** The answer to `chat.read`, sent to the requesting guest as an `event`. */
export type SharedChatPageDto = {
  kind: 'chat.page';
  requestId: string;
  channel: string;
  before: string | null;
  /** Oldest first, with whole bodies unless one alone exceeds the frame. */
  messages: SharedChatMessageDto[];
  hasOlder: boolean;
};

/** One memory of a personal bot as a remote administrator with `bots.use` sees it. */
export type SharedBotMemoryItemDto = {
  id: string;
  subjectId: string;
  kind: 'fact' | 'episode' | 'procedure';
  title: string;
  content: string;
  origin: 'conversation' | 'owner' | 'bot';
  pinned: boolean;
  /** Procedures only: also followed in customer chats. */
  withCustomers: boolean;
  /** Optimistic revision for `bot.memory.update`. */
  revision: number;
  occurredAt: string;
  updatedAt: string;
};
/** The owner, or one contact in one chat. Never carries phone numbers or chat identities. */
export type SharedBotMemorySubjectDto = {
  id: string;
  kind: 'owner' | 'contact';
  /** whatsapp, telegram, slack, simulator, app or group. */
  channel: string;
  label: string;
  status: 'active' | 'opted_out';
  firstSeenAt: string;
  lastSeenAt: string;
  /** Exchanges waiting to be organized into memory. */
  pending: number;
  facts: number;
  episodes: number;
};
/** Local meaning-based search shared by every bot on the host. */
export type SharedBotMemorySemanticDto = {
  state: 'off' | 'downloading' | 'ready' | 'failed';
  /** 0-100 while downloading. */
  progress: number;
  /** Download size, for the activation prompt. */
  sizeBytes: number;
};
/** The answer to `bot.memory.read`, sent to the requesting guest as an `event`. */
export type SharedBotMemoryDto = {
  kind: 'bot.memory';
  requestId: string;
  botId: string;
  settings: { enabled: boolean; customers: boolean; retentionDays: 90 | 180 | 365 | 730 | 0 };
  semantic: SharedBotMemorySemanticDto;
  totals: { facts: number; episodes: number; procedures: number; contacts: number; pending: number };
  owner: SharedBotMemorySubjectDto | null;
  /** The owner's facts and earlier conversations, newest first (bounded). */
  ownerMemories: SharedBotMemoryItemDto[];
  procedures: SharedBotMemoryItemDto[];
  /** Most recently seen first (bounded). */
  contacts: SharedBotMemorySubjectDto[];
  /** Present when the read named a person. */
  subject: { subject: SharedBotMemorySubjectDto; memories: SharedBotMemoryItemDto[] } | null;
  /** Present when the read carried a search query. */
  hits: Array<SharedBotMemoryItemDto & { subjectLabel: string; subjectKind: 'owner' | 'contact' }> | null;
  /** True when lists were shortened to fit one frame. */
  truncated: boolean;
};

export type CollaborationCommand =
  | { type: 'task.create'; title: string; description?: string | null; status?: string; assigneeNodeId?: string | null }
  | { type: 'task.update'; taskId: string; title?: string; description?: string | null; status?: string; assigneeNodeId?: string | null }
  | { type: 'review.decide'; reviewId: string; status: 'approved' | 'changes_requested' | 'rejected'; note?: string | null }
  | { type: 'design.comment.create'; nodeId: string; pageId: string; elementId?: string | null; body: string }
  | { type: 'design.comment.reply'; nodeId: string; commentId: string; body: string }
  | { type: 'design.comment.resolve'; nodeId: string; commentId: string; status: 'open' | 'resolved' }
  | { type: 'design.proposal.create'; nodeId: string; elementId: string; title: string; description?: string | null; changes: { x: number; y: number; width: number; height: number; opacity: number; fill: string } }
  | { type: 'design.proposal.decide'; nodeId: string; proposalId: string; status: 'approved' | 'rejected'; note?: string | null }
  | { type: 'design.element.update'; nodeId: string; elementId: string; changes: { x: number; y: number; width: number; height: number; opacity: number; fill: string } }
  | { type: 'leader.message'; message: string }
  | { type: 'agent.message'; agentNodeId: string; message: string }
  | { type: 'agent.invoke'; agentNodeId: string }
  | { type: 'huddle.create'; title: string; agenda?: string | null; agentNodeIds: string[]; facilitatorNodeId?: string | null }
  | { type: 'huddle.turn'; huddleId: string; text: string; targetNodeIds: string[] }
  | { type: 'huddle.end'; huddleId: string }
  | { type: 'attention.decide'; itemId: string; decision: 'approve' | 'reject' }
  | { type: 'attention.answer'; itemId: string; text: string }
  | { type: 'chat.post'; channel: string; body: string; replyToId?: string | null }
  | { type: 'bot.update'; botId: string; avatar?: Extract<import('$lib/modules/agent-room/domain/bot-avatar.js').BotAvatar, { kind: 'mascot' }>; ownerApprovals?: boolean }
  | { type: 'bot.memory.settings'; botId: string; enabled?: boolean; customers?: boolean; retentionDays?: 90 | 180 | 365 | 730 | 0 }
  | { type: 'bot.memory.create'; botId: string; subjectId?: string | null; kind: 'fact' | 'procedure'; title: string; content: string; pinned?: boolean; withCustomers?: boolean }
  | { type: 'bot.memory.update'; botId: string; memoryId: string; memoryRevision: number; title?: string; content?: string; pinned?: boolean; withCustomers?: boolean }
  | { type: 'bot.memory.delete'; botId: string; memoryId: string }
  | { type: 'bot.memory.forget'; botId: string; subjectId: string }
  | { type: 'bot.memory.semantic'; enable: boolean };

/**
 * A read a guest sends in a `command` frame. The session answers it directly
 * (an `event` with the data, then the result) without a share revision, since
 * it changes nothing on the host.
 */
export type CollaborationReadCommand =
  | { type: 'chat.read'; channel: string; before?: string | null; beforeId?: string | null }
  | { type: 'bot.memory.read'; botId: string; subjectId?: string | null; query?: string | null };

export type CollaborationCommandResult = {
  commandId: string;
  accepted: boolean;
  revision: number;
  result: Record<string, unknown> | null;
  errorCode: string | null;
};
