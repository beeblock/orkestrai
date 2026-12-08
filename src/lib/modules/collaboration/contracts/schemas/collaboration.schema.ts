import { z } from '@beeblock/svelar/validation';
import { BOT_AVATAR_COLORS, BOT_AVATAR_FACES, BOT_AVATAR_SHAPES } from '$lib/modules/agent-room/domain/bot-avatar.js';
import { MAX_CHANNEL_BODY } from '$lib/modules/agent-room/domain/channels.js';
import { BOT_MEMORY } from '$lib/modules/agent-room/domain/bot-memory.js';

export const collaborationRoleSchema = z.enum(['viewer', 'collaborator', 'operator', 'administrator']);

export const createCollaborationShareSchema = z.object({
  defaultRole: collaborationRoleSchema.default('viewer'),
  expiresInMinutes: z.coerce.number().int().min(5).max(24 * 60).default(15),
  maxPeers: z.coerce.number().int().min(1).max(5).default(5),
  relayUrl: z.string().url().max(500),
}).strict();

export const collaborationJoinRequestSchema = z.object({
  deviceId: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  displayName: z.string().trim().min(1).max(80),
  platform: z.enum(['darwin', 'win32', 'linux', 'ios', 'android', 'web']),
  requestedRole: collaborationRoleSchema.default('viewer'),
  guestNonce: z.string().min(40).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  appVersion: z.string().min(1).max(32),
}).strict();

export const approveCollaborationDeviceSchema = z.object({
  approved: z.boolean(),
  role: collaborationRoleSchema.default('viewer'),
  terminalAccess: z.boolean().default(false),
  designAccess: z.enum(['inherited', 'none', 'view', 'comment', 'propose', 'edit']).default('inherited'),
  botAccess: z.boolean().default(false),
}).strict();

const taskCreateCommandSchema = z.object({
  type: z.literal('task.create'),
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(20_000).nullish(),
  status: z.string().trim().min(1).max(80).optional(),
  assigneeNodeId: z.string().uuid().nullish(),
}).strict();

const taskUpdateCommandSchema = z.object({
  type: z.literal('task.update'),
  taskId: z.string().uuid(),
  title: z.string().trim().min(1).max(180).optional(),
  description: z.string().trim().max(20_000).nullish(),
  status: z.string().trim().min(1).max(80).optional(),
  assigneeNodeId: z.string().uuid().nullish(),
}).strict();

const reviewDecisionCommandSchema = z.object({
  type: z.literal('review.decide'),
  reviewId: z.string().uuid(),
  status: z.enum(['approved', 'changes_requested', 'rejected']),
  note: z.string().trim().max(4_000).nullish(),
}).strict();

const leaderMessageCommandSchema = z.object({
  type: z.literal('leader.message'),
  message: z.string().trim().min(1).max(10_000),
}).strict();

const agentMessageCommandSchema = z.object({
  type: z.literal('agent.message'),
  agentNodeId: z.string().uuid(),
  message: z.string().trim().min(1).max(10_000),
}).strict();

const agentInvokeCommandSchema = z.object({
  type: z.literal('agent.invoke'),
  agentNodeId: z.string().uuid(),
}).strict();

const huddleCreateCommandSchema = z.object({
  type: z.literal('huddle.create'),
  title: z.string().trim().min(1).max(160),
  agenda: z.string().trim().max(8_000).nullish(),
  agentNodeIds: z.array(z.string().uuid()).min(1).max(12),
  facilitatorNodeId: z.string().uuid().nullish(),
}).strict();

const huddleTurnCommandSchema = z.object({
  type: z.literal('huddle.turn'),
  huddleId: z.string().uuid(),
  text: z.string().trim().min(1).max(10_000),
  targetNodeIds: z.array(z.string().uuid()).min(1).max(5),
}).strict();

const huddleEndCommandSchema = z.object({
  type: z.literal('huddle.end'),
  huddleId: z.string().uuid(),
}).strict();

const designCommentCreateCommandSchema = z.object({
  type: z.literal('design.comment.create'),
  nodeId: z.string().uuid(),
  pageId: z.string().uuid(),
  elementId: z.string().uuid().nullish(),
  body: z.string().trim().min(1).max(20_000),
}).strict();

const designCommentReplyCommandSchema = z.object({
  type: z.literal('design.comment.reply'),
  nodeId: z.string().uuid(),
  commentId: z.string().uuid(),
  body: z.string().trim().min(1).max(20_000),
}).strict();

const designCommentResolveCommandSchema = z.object({
  type: z.literal('design.comment.resolve'),
  nodeId: z.string().uuid(),
  commentId: z.string().uuid(),
  status: z.enum(['open', 'resolved']),
}).strict();

const designProposalDecisionCommandSchema = z.object({
  type: z.literal('design.proposal.decide'),
  nodeId: z.string().uuid(),
  proposalId: z.string().uuid(),
  status: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(4_000).nullish(),
}).strict();

const remoteDesignChangesSchema = z.object({
  x: z.number().finite().min(-1_000_000).max(1_000_000),
  y: z.number().finite().min(-1_000_000).max(1_000_000),
  width: z.number().finite().min(1).max(1_000_000),
  height: z.number().finite().min(1).max(1_000_000),
  opacity: z.number().finite().min(0).max(1),
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/),
}).strict();

const designProposalCreateCommandSchema = z.object({
  type: z.literal('design.proposal.create'),
  nodeId: z.string().uuid(),
  elementId: z.string().uuid(),
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(4_000).nullish(),
  changes: remoteDesignChangesSchema,
}).strict();

const designElementUpdateCommandSchema = z.object({
  type: z.literal('design.element.update'),
  nodeId: z.string().uuid(),
  elementId: z.string().uuid(),
  changes: remoteDesignChangesSchema,
}).strict();

// `botgroup:<id>` is a group of personal bots; reading or posting there needs the `bots.use` scope.
const chatChannelSchema = z.string().regex(/^(?:team|(?:dm|botgroup):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);

/** A message in the Conversa: to the team channel or an agent's direct channel, or an answer to a question there. */
const chatPostCommandSchema = z.object({
  type: z.literal('chat.post'),
  channel: chatChannelSchema,
  body: z.string().trim().min(1).max(MAX_CHANNEL_BODY),
  replyToId: z.string().uuid().nullable().optional(),
}).strict();

const attentionDecisionCommandSchema = z.object({
  type: z.literal('attention.decide'),
  itemId: z.string().uuid(),
  decision: z.enum(['approve', 'reject']),
}).strict();

const attentionAnswerCommandSchema = z.object({
  type: z.literal('attention.answer'),
  itemId: z.string().uuid(),
  text: z.string().trim().min(1).max(4_000),
}).strict();

/** A bot's main settings from the remote: its mascot face and whether it asks the owner for approvals. */
const botUpdateCommandSchema = z.object({
  type: z.literal('bot.update'),
  botId: z.string().uuid(),
  avatar: z.object({ kind: z.literal('mascot'), shape: z.enum(BOT_AVATAR_SHAPES), color: z.enum(BOT_AVATAR_COLORS), face: z.enum(BOT_AVATAR_FACES) }).strict().optional(),
  ownerApprovals: z.boolean().optional(),
}).strict();

/** A bot's long-term memory from the remote; the same rules as the app's Memory tab apply on the host. */
const memoryTitle = z.string().trim().min(1).max(BOT_MEMORY.maxTitleCharacters);
const memoryContent = z.string().trim().min(1).max(BOT_MEMORY.maxContentCharacters);
const botMemorySettingsCommandSchema = z.object({
  type: z.literal('bot.memory.settings'), botId: z.string().uuid(), enabled: z.boolean().optional(), customers: z.boolean().optional(),
  retentionDays: z.union([z.literal(90), z.literal(180), z.literal(365), z.literal(730), z.literal(0)]).optional(),
}).strict();
const botMemoryCreateCommandSchema = z.object({
  type: z.literal('bot.memory.create'), botId: z.string().uuid(), subjectId: z.string().uuid().nullish(), kind: z.enum(['fact', 'procedure']),
  title: memoryTitle, content: memoryContent, pinned: z.boolean().optional(), withCustomers: z.boolean().optional(),
}).strict();
const botMemoryUpdateCommandSchema = z.object({
  type: z.literal('bot.memory.update'), botId: z.string().uuid(), memoryId: z.string().uuid(), memoryRevision: z.number().int().min(1),
  title: memoryTitle.optional(), content: memoryContent.optional(), pinned: z.boolean().optional(), withCustomers: z.boolean().optional(),
}).strict();
const botMemoryDeleteCommandSchema = z.object({ type: z.literal('bot.memory.delete'), botId: z.string().uuid(), memoryId: z.string().uuid() }).strict();
const botMemoryForgetCommandSchema = z.object({ type: z.literal('bot.memory.forget'), botId: z.string().uuid(), subjectId: z.string().uuid() }).strict();
const botMemorySemanticCommandSchema = z.object({ type: z.literal('bot.memory.semantic'), enable: z.boolean() }).strict();

export const collaborationCommandSchema = z.discriminatedUnion('type', [
  chatPostCommandSchema,
  botUpdateCommandSchema,
  botMemorySettingsCommandSchema,
  botMemoryCreateCommandSchema,
  botMemoryUpdateCommandSchema,
  botMemoryDeleteCommandSchema,
  botMemoryForgetCommandSchema,
  botMemorySemanticCommandSchema,
  attentionDecisionCommandSchema,
  attentionAnswerCommandSchema,
  taskCreateCommandSchema,
  taskUpdateCommandSchema,
  reviewDecisionCommandSchema,
  leaderMessageCommandSchema,
  agentMessageCommandSchema,
  agentInvokeCommandSchema,
  huddleCreateCommandSchema,
  huddleTurnCommandSchema,
  huddleEndCommandSchema,
  designCommentCreateCommandSchema,
  designCommentReplyCommandSchema,
  designCommentResolveCommandSchema,
  designProposalCreateCommandSchema,
  designProposalDecisionCommandSchema,
  designElementUpdateCommandSchema,
]);

/**
 * A page of one Conversa channel, newest first from `before`; the session
 * answers it, not the command bus. `beforeId`, the oldest message the guest
 * holds, continues exactly past others written in the same instant.
 */
export const chatReadCommandSchema = z.object({
  type: z.literal('chat.read'),
  channel: chatChannelSchema,
  before: z.string().datetime().nullish(),
  beforeId: z.string().uuid().nullish(),
}).strict();

/** One bot's memory overview, a person's memories (`subjectId`) and search hits (`query`); answered by the session. */
export const botMemoryReadCommandSchema = z.object({
  type: z.literal('bot.memory.read'),
  botId: z.string().uuid(),
  subjectId: z.string().uuid().nullish(),
  query: z.string().trim().max(BOT_MEMORY.maxQueryCharacters).nullish(),
}).strict();

export const executeCollaborationCommandSchema = z.object({
  commandId: z.string().min(8).max(128).regex(/^[a-zA-Z0-9_-]+$/),
  revision: z.number().int().nonnegative(),
  command: collaborationCommandSchema,
}).strict();

export const joinRemoteCollaborationSchema = z.object({
  inviteUri: z.string().trim().min(60).max(1_000).regex(/^orkestrai:\/\/join\/[a-zA-Z0-9_-]+#[a-zA-Z0-9_-]{43}$/),
  relayUrl: z.string().url().max(500),
  displayName: z.string().trim().min(1).max(80),
  platform: z.enum(['darwin', 'win32', 'linux', 'ios', 'android', 'web']),
}).strict();

export const sendRemoteCollaborationCommandSchema = collaborationCommandSchema;

export type CreateCollaborationShareInput = z.infer<typeof createCollaborationShareSchema>;
export type CollaborationJoinRequestInput = z.infer<typeof collaborationJoinRequestSchema>;
export type ApproveCollaborationDeviceInput = z.infer<typeof approveCollaborationDeviceSchema>;
export type ExecuteCollaborationCommandInput = z.infer<typeof executeCollaborationCommandSchema>;
export type JoinRemoteCollaborationInput = z.infer<typeof joinRemoteCollaborationSchema>;
export type SendRemoteCollaborationCommandInput = z.infer<typeof sendRemoteCollaborationCommandSchema>;
