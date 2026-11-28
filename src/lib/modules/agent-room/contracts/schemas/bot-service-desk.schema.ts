import { z } from 'zod/v3';

/** Owner-facing read model of the requests one bot handled, and its usage. */
export const BOT_SERVICE_FILTERS = ['all', 'in_progress', 'completed', 'failed'] as const;
export type BotServiceFilter = typeof BOT_SERVICE_FILTERS[number];
export const BOT_SERVICE_PAGE_MAX = 50;
/** Opaque to clients: `<created_at ISO>|<message UUID>` of the last request read. */
export const botServiceCursorSchema = z.string().max(80).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z\|[0-9a-f-]{36}$/i);

export const botServiceRequestsCommandSchema = z.object({
  command: z.literal('service_requests'),
  nodeId: z.string().uuid(),
  filter: z.enum(BOT_SERVICE_FILTERS).default('all'),
  limit: z.number().int().min(1).max(BOT_SERVICE_PAGE_MAX).default(20),
  cursor: botServiceCursorSchema.optional(),
}).strict();
export const botServiceRequestCommandSchema = z.object({ command: z.literal('service_request'), nodeId: z.string().uuid(), requestId: z.string().uuid() }).strict();
export const botUsageCommandSchema = z.object({ command: z.literal('usage'), nodeId: z.string().uuid() }).strict();

export type BotServiceState = 'received' | 'acknowledged' | 'stage' | 'finalizing' | 'completed' | 'failed' | 'cancelled' | 'stopped' | 'unanswered';
/** pending: queued or being sent; sent: accepted by the chat service; in_app: owner conversation, nothing leaves the app. */
export type BotServiceDelivery = 'pending' | 'sent' | 'uncertain' | 'cancelled' | 'in_app';
export type BotServiceVia = 'app' | 'whatsapp' | 'telegram' | 'slack' | 'other';
export type BotServiceOrigin = {
  kind: 'owner' | 'trusted' | 'customer';
  via: BotServiceVia;
  bindingId: string | null;
  /** External chat identity, resolved to a readable name by the owner UI. */
  chatId: string | null;
  sender: string | null;
};
export type BotServiceFile = { name: string; path: string; image: boolean };
export type BotServiceReply = { text: string | null; truncated: boolean; at: string; delivery: BotServiceDelivery; files: BotServiceFile[] };
export type BotServiceRequest = {
  id: string;
  origin: BotServiceOrigin;
  preview: string | null;
  truncated: boolean;
  attachments: number;
  workflow: { id: string; name: string } | null;
  state: BotServiceState;
  /** 1-based stage for `stage`/`finalizing`, with the plan's stage count. */
  stage: number | null;
  stages: number | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  result: BotServiceReply | null;
  /** Agent (bridge) readers never receive message text, senders or chat identities. */
  redacted: boolean;
};
export type BotServiceRequestPage = { items: BotServiceRequest[]; nextCursor: string | null; scanned: number; redacted: boolean };
export type BotServiceStageAcceptance = 'accepted' | 'working' | 'waiting' | 'not_started' | 'failed' | 'withdrawn';
export type BotServiceStage = {
  index: number;
  agentId: string;
  agentTitle: string | null;
  taskId: string | null;
  cardTitle: string | null;
  cardStatus: string | null;
  archived: boolean;
  acceptance: BotServiceStageAcceptance;
  /** Owner-written acceptance criteria for the stage. */
  criteria: string | null;
};
export type BotServiceRequestDetail = BotServiceRequest & {
  body: string | null;
  acknowledgment: BotServiceReply | null;
  answer: BotServiceReply | null;
  failureNotice: { text: string | null; at: string } | null;
  stageList: BotServiceStage[];
  /** Kanban board on the Canvas, when the workspace has one. */
  boardNodeId: string | null;
};

export const BOT_TURN_KINDS = ['owner', 'public', 'workflow_ack', 'workflow', 'routine', 'group', 'other'] as const;
export type BotTurnKind = typeof BOT_TURN_KINDS[number];
export const BOT_USAGE_WINDOWS = [
  { id: '24h', hours: 24 },
  { id: '7d', hours: 24 * 7 },
  { id: '30d', hours: 24 * 30 },
] as const;
export type BotUsageWindowId = typeof BOT_USAGE_WINDOWS[number]['id'];
export const BOT_USAGE_RETENTION_DAYS = 90;
export type BotUsageWindow = {
  window: BotUsageWindowId;
  since: string;
  conversations: number;
  messagesIn: number;
  messagesOut: number;
  turns: number;
  failedTurns: number;
  /** Turns whose provider reported token counts; totals are null when none did. */
  reportedTurns: number;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  byKind: Record<BotTurnKind, number>;
};
export type BotUsageSummary = {
  nodeId: string; generatedAt: string; retentionDays: number; firstRecordAt: string | null;
  /** Turns and tokens are metered only on the native (structured) transport. */
  metered: boolean;
  windows: BotUsageWindow[];
};
