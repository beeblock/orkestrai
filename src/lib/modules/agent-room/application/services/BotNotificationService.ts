import { Connection } from '@beeblock/svelar/database';
import { createHash } from 'node:crypto';
import { z } from 'zod/v3';
import type { PersonalBotCommandDto } from '../dto/PersonalBotCommandDto.js';
import type { ChannelBinding, ChannelMessage } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { botArtifactLinks, botArtifactSchema } from '../../domain/bot-artifacts.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { taskBoardService } from './TaskBoardService.js';
import { channelService } from './ChannelService.js';
import { botSafetyService } from './BotSafetyService.js';
import { autonomyPolicyService } from './AutonomyPolicyService.js';
import { integrationExecutionService } from './IntegrationExecutionService.js';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stampSchema = z.object({
  senderId: z.string().uuid(), taskId: z.string().uuid().nullable(), requestDigest: z.string().length(64),
  bodyDigest: z.string().length(64), bindingDigest: z.string().length(64), routeRevision: z.number().int().min(0),
  policyRevision: z.number().int(), artifacts: z.array(botArtifactSchema).max(6),
}).strict();

/** Native relay, not another model turn. The owner selects the outbound chats. */
export class BotNotificationService {
  async status(workspaceId: string, actorId: string | null, messageId: string) {
    const saved = await channelRepository.find(workspaceId, messageId);
    const stamp = stampSchema.safeParse(saved?.meta.canvasNotification);
    if (!saved || !stamp.success || actorId && actorId !== stamp.data.senderId && actorId !== saved.authorNodeId) throw new Error('BOT_NOTIFICATION_NOT_FOUND');
    return { messageId: saved.id, nodeId: saved.authorNodeId, bindingId: saved.meta.bindingId, state: (await botDeliveryRepository.find(saved.id))?.state ?? 'queued' };
  }

  async enqueue(dto: PersonalBotCommandDto) {
    const { workspaceId, actorNodeId, taskId, input } = dto;
    if (input.command !== 'notify' || !actorNodeId) throw new Error('BOT_AGENT_IDENTITY_REQUIRED');
    const [sender, bot, task] = await Promise.all([workspaceRepository.getNode(actorNodeId), workspaceRepository.getNode(input.nodeId), taskId ? taskBoardService.readOptional(workspaceId, taskId) : null]);
    if (sender?.workspaceId !== workspaceId || sender.type !== 'terminal') throw new Error('BOT_AGENT_IDENTITY_REQUIRED');
    if (taskId && (!task || task.assigneeNodeId !== actorNodeId || !['doing', 'done'].includes(task.status))) throw new Error('BOT_ASSIGNED_TASK_REQUIRED');
    if (bot?.workspaceId !== workspaceId || bot.type !== 'terminal' || !(bot.payload as TerminalNodePayload).personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
    const requestDigest = digest({ actorNodeId, taskId, input });
    const previous = await channelRepository.find(workspaceId, input.messageId);
    const reuse = async (saved: ChannelMessage) => {
      const stamp = stampSchema.safeParse(saved.meta.canvasNotification);
      if (!stamp.success || stamp.data.requestDigest !== requestDigest || saved.authorNodeId !== input.nodeId) throw new Error('BOT_NOTIFICATION_ID_CONFLICT');
      return this.status(workspaceId, actorNodeId, saved.id);
    };
    if (previous) return reuse(previous);
    const routes = (await channelBindingRepository.list(workspaceId, input.nodeId)).filter(binding => binding.kind !== 'simulator' && binding.enabled && binding.canvasNotifications && (!input.bindingId || binding.id === input.bindingId));
    if (!routes.length) throw new Error('BOT_NOTIFICATION_DESTINATION_REQUIRED');
    if (routes.length !== 1) throw new Error('BOT_NOTIFICATION_DESTINATION_AMBIGUOUS');
    const binding = routes[0];
    const content = await channelService.artifactBody(workspaceId, sender.payload as TerminalNodePayload, input.body);
    const body = actorNodeId === bot.id ? content : `${(sender.title ?? actorNodeId).replace(/[\r\n]/g, ' ').slice(0, 120)}\n\n${content}`;
    botSafetyService.validateOutboundBody(body);
    const artifacts = [];
    for (const artifact of botArtifactLinks(body)) {
      const bytes = await integrationExecutionService.readBotArtifact(workspaceId, bot.id, artifact.path);
      artifacts.push({ ...artifact, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    const policy = await autonomyPolicyService.get(workspaceId);
    await autonomyPolicyService.execute({ workspaceId, capability: 'agent', operation: 'bot.notify', target: binding.id, mutation: true,
      risk: 'external_publication', actorType: 'agent', actorId: actorNodeId, correlationId: `bot-notify:${input.messageId}`,
      input: { messageId: input.messageId, taskId, nodeId: bot.id, bindingId: binding.id }, auditOutput: () => ({ messageId: input.messageId }) }, async () => {
      await Connection.transaction(async () => {
        const raced = await channelRepository.find(workspaceId, input.messageId);
        if (raced) { await reuse(raced); return; }
        const current = await channelBindingRepository.find(workspaceId, binding.id);
        const currentTask = taskId ? await taskBoardService.readOptional(workspaceId, taskId) : null;
        if (!current?.enabled || !current.canvasNotifications || current.canvasNotificationRevision !== binding.canvasNotificationRevision
          || botSafetyService.bindingScope(current) !== botSafetyService.bindingScope(binding)) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        if (taskId && (currentTask?.assigneeNodeId !== actorNodeId || !['doing', 'done'].includes(currentTask.status))) throw new Error('BOT_ASSIGNED_TASK_REQUIRED');
        await channelRepository.save({ workspaceId, channel: `dm:${bot.id}`, authorKind: 'agent', authorNodeId: bot.id, body,
          meta: { bindingId: binding.id, ...(artifacts.length ? { artifacts } : {}), canvasNotification: {
            senderId: actorNodeId, taskId, requestDigest, bodyDigest: digest(body), bindingDigest: botSafetyService.bindingScope(binding),
            routeRevision: binding.canvasNotificationRevision ?? 0, policyRevision: policy.revision, artifacts,
          } } }, input.messageId);
        await botDeliveryRepository.create(workspaceId, bot.id, binding.id, input.messageId);
      });
    });
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId });
    const { botExternalDeliveryService } = await import('./BotExternalDeliveryService.js');
    void botExternalDeliveryService.flush().catch(() => undefined);
    return this.status(workspaceId, actorNodeId, input.messageId);
  }

  /** Revalidated after restart and immediately before every external dispatch. */
  async approved(message: ChannelMessage, binding: ChannelBinding) {
    const parsed = stampSchema.safeParse(message.meta.canvasNotification);
    const [bot, workspace, policy] = await Promise.all([workspaceRepository.getNode(binding.nodeId), workspaceRepository.getWorkspace(binding.workspaceId), autonomyPolicyService.get(binding.workspaceId)]);
    if (!parsed.success || !binding.enabled || !binding.canvasNotifications || !workspace || workspace.suspendedAt
      || bot?.workspaceId !== workspace.id || bot.type !== 'terminal' || !(bot.payload as TerminalNodePayload).personalBot
      || message.workspaceId !== binding.workspaceId || message.authorKind !== 'agent' || message.authorNodeId !== binding.nodeId
      || message.channel !== `dm:${binding.nodeId}` || message.meta.bindingId !== binding.id
      || parsed.data.bindingDigest !== botSafetyService.bindingScope(binding) || parsed.data.routeRevision !== (binding.canvasNotificationRevision ?? 0)
      || parsed.data.bodyDigest !== digest(message.body) || parsed.data.policyRevision !== policy.revision
      || !(await autonomyPolicyService.runWindow(workspace.id, 'bot_notification')).allowed) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    botSafetyService.validateOutboundBody(message.body);
    return { artifacts: parsed.data.artifacts };
  }
}
export const botNotificationService = new BotNotificationService();
