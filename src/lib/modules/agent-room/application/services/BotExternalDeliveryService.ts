import { botWorkflowRepository } from '../../infrastructure/repositories/BotWorkflowRepository.js';
import { botDeliveryRepository, type BotDelivery } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { channelTextChunks, botArtifactText, botArtifactSchema, hasUnresolvedBotArtifacts, type BotArtifact } from '../../domain/bot-artifacts.js';
import { integrationExecutionService } from './IntegrationExecutionService.js';
import type { ChannelBinding, ChannelMessage } from '../../domain/channels.js';

/** Durable, exact-address external output. A retry reuses every provider idempotency key. */
export class BotExternalDeliveryService {
  private active = new Set<string>();
  private flushing = false;
  async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      let afterId: string | undefined;
      const blockedGroups = new Set<string>();
      while (true) {
        const pending = await botDeliveryRepository.pending(50, afterId);
        if (!pending.length) break;
        const origins = await channelRepository.replyOrigins(pending.map(item => item.id));
        const workflowSources = await botWorkflowRepository.sourceIds([...new Set(origins.values())].filter(Boolean));
        const key = (item: BotDelivery) => `${item.bindingId}:${workflowSources.has(origins.get(item.id) ?? '') ? origins.get(item.id) : item.id}`;
        const groups = new Map<string, BotDelivery[]>();
        for (const item of pending) if (!blockedGroups.has(key(item))) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
        const pool = [...groups.values()];
        await Promise.all(Array.from({ length: Math.min(4, pool.length) }, async () => {
          while (pool.length) {
            for (const item of pool.shift()!) {
              await this.deliver(item).catch(() => undefined);
              const state = (await botDeliveryRepository.find(item.id))?.state;
              // Order only replies of one workflow request. An unrelated request
              // or chat must not wait behind its failed acknowledgment.
              if (state === 'queued' || state === 'sending') { blockedGroups.add(key(item)); break; }
            }
          }
        }));
        afterId = pending[pending.length - 1].id;
        if (pending.length < 50) break;
      }
    } finally { this.flushing = false; }
  }
  private async routineAllowed(delivery: BotDelivery, message: ChannelMessage, binding: ChannelBinding): Promise<boolean> {
    if (typeof message.meta.botRoutineId !== 'string') return true;
    const { routineService } = await import('./RoutineService.js');
    const { AgentRoutineRun } = await import('../../domain/models/AgentRoutineRun.js');
    const { botRoutineOriginSchema } = await import('../../contracts/schemas/bridge-automation.schema.js');
    const routine = await routineService.get(message.meta.botRoutineId);
    const run = typeof message.meta.botRoutineRunId === 'string' ? await AgentRoutineRun.find(message.meta.botRoutineRunId) : null;
    const origin = botRoutineOriginSchema.safeParse(routine?.actionConfig.botOrigin);
    if (!routine?.enabled || routine.workspaceId !== delivery.workspaceId || routine.authorAgentId !== delivery.nodeId || routine.targetNodeId !== delivery.nodeId
      || routine.revision !== message.meta.botRoutineRevision || !run || run.getAttribute('routine_id') !== routine.id
      || run.getAttribute('cancel_requested_at') || run.getAttribute('status') === 'cancelled'
      || !origin.success || !origin.data.send || origin.data.bindingId !== binding.id || origin.data.sourceMessageId !== message.replyToId) {
      return false;
    }

    return true;
  }
  private async deliver(candidate: BotDelivery) {
    if (this.active.has(candidate.id)) return;
    this.active.add(candidate.id);
    let delivery: BotDelivery | null = null;
    let dispatchStarted = false;
    try {
      delivery = await botDeliveryRepository.claim(candidate);
      if (!delivery) return;
      const binding = await channelBindingRepository.find(delivery.workspaceId, delivery.bindingId);
      const message = await channelRepository.find(delivery.workspaceId, delivery.id);
      const { botTakeoverService } = await import('./BotTakeoverService.js');
      // The owner's own words typed in a taken-over conversation; never model output.
      const humanReply = Boolean(message && botTakeoverService.isHumanReply(message));
      if (!message || !binding?.enabled || binding.nodeId !== delivery.nodeId || (humanReply ? message.authorNodeId !== null : message.authorNodeId !== delivery.nodeId)
        || message.meta.bindingId !== binding.id) {
        await botDeliveryRepository.settle(delivery, 'cancelled'); return;
      }
      // While the owner attends this chat, nothing the bot authored is sent there.
      if (!humanReply && binding.humanTakeoverAt) { await botDeliveryRepository.settle(delivery, 'cancelled'); return; }
      const notificationGuard = humanReply ? async () => {
        const current = await channelBindingRepository.find(delivery!.workspaceId, binding.id);
        if (!current) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        botTakeoverService.approvedReply(message, current);
      } : message.meta.canvasNotification ? async () => {
        const current = await channelBindingRepository.find(delivery!.workspaceId, binding.id);
        if (!current) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        await (await import('./BotNotificationService.js')).botNotificationService.approved(message, current);
      } : message.meta.ownerSend ? async () => {
        const current = await channelBindingRepository.find(delivery!.workspaceId, binding.id);
        if (!current) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        await (await import('./BotOwnerSendService.js')).botOwnerSendService.approved(message, current);
      } : typeof (message.meta.publicBotApproval as { workflowId?: unknown } | undefined)?.workflowId === 'string' ? async () => {
        if (!message.replyToId) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        await (await import('./BotSafetyService.js')).botSafetyService.approved(delivery!.workspaceId, delivery!.nodeId, message.replyToId, message.body, message.id);
      } : undefined;
      if (!await this.routineAllowed(delivery, message, binding)) {
        await botDeliveryRepository.settle(delivery, 'cancelled'); return;
      }
      let approvedArtifacts: BotArtifact[] = [];
      let mentions: string[] = [];
      try {
        const { botSafetyService } = await import('./BotSafetyService.js');
        const approval = humanReply ? botTakeoverService.approvedReply(message, binding) : message.meta.canvasNotification
          ? await (await import('./BotNotificationService.js')).botNotificationService.approved(message, binding)
          : message.meta.ownerSend ? await (await import('./BotOwnerSendService.js')).botOwnerSendService.approved(message, binding)
          : message.replyToId ? await botSafetyService.approved(delivery.workspaceId, delivery.nodeId, message.replyToId, message.body, message.id)
          : (() => { throw new Error('BOT_PUBLIC_REPLY_UNAPPROVED'); })();
        approvedArtifacts = Array.isArray(approval.artifacts) ? approval.artifacts as BotArtifact[] : [];
        mentions = 'mentions' in approval && Array.isArray(approval.mentions) ? approval.mentions : [];
      } catch (error) {
        // A temporary SQLite/read failure is not a security rejection and must
        // not discard an already reviewed customer reply.
        if (!(error instanceof Error) || !/^BOT_PUBLIC_(?:REPLY_UNAPPROVED|GRANT_REVOKED)$/.test(error.message)) throw error;
        await botDeliveryRepository.settle(delivery, 'cancelled');
        await channelBindingRepository.update(binding.id, { lastError: 'BOT_PUBLIC_REPLY_UNAPPROVED' });
        return;
      }
      if (binding.kind === 'whatsapp' && candidate.state === 'sending') {
        await botDeliveryRepository.settle(delivery, 'uncertain');
        await channelBindingRepository.update(binding.id, { lastError: 'BOT_DELIVERY_UNCERTAIN' });
        return;
      }
      const artifacts: BotArtifact[] = [];
      for (const raw of Array.isArray(message.meta.artifacts) ? message.meta.artifacts.slice(0, 6) : []) {
        const parsed = botArtifactSchema.safeParse(raw);
        if (!parsed.success || !parsed.data.sha256) throw new Error('BOT_ARTIFACT_INVALID');
        if (!approvedArtifacts.some(file => file.path === parsed.data.path && file.sha256 === parsed.data.sha256)) {
          await botDeliveryRepository.settle(delivery, 'cancelled');
          await channelBindingRepository.update(binding.id, { lastError: 'BOT_PUBLIC_ARTIFACT_DENIED' });
          return;
        }
        artifacts.push(parsed.data);
      }
      // Approval and artifact verification may wait on secure storage or I/O.
      // Recheck a pause/revision immediately before the external effect.
      if (!await this.routineAllowed(delivery, message, binding)) {
        await botDeliveryRepository.settle(delivery, 'cancelled'); return;
      }
      if (!humanReply && hasUnresolvedBotArtifacts(message.body)) {
        await botDeliveryRepository.settle(delivery, 'cancelled');
        await channelBindingRepository.update(binding.id, { lastError: 'BOT_ATTACHMENT_OUTPUT_UNAVAILABLE' });
        if (message.replyToId) await (await import('./BotStatusService.js')).botStatusService.failed(delivery.workspaceId, message.replyToId, 'BOT_ATTACHMENT_OUTPUT_UNAVAILABLE');
        return;
      }
      if (binding.kind === 'simulator') {
        // "Testar como cliente": the reviewed reply passed every check above and is
        // already in the in-app transcript. Nothing leaves Orkestrai.
        await botDeliveryRepository.settle(delivery, 'accepted'); return;
      }
      if (binding.kind === 'whatsapp') {
        const { whatsappBotService } = await import('./WhatsAppBotService.js');
        dispatchStarted = true;
        const source = message.replyToId ? await channelRepository.find(delivery.workspaceId, message.replyToId) : null;
        const args = [delivery.workspaceId, delivery.nodeId, binding.id, message.body, delivery.id, artifacts, source ?? undefined] as const;
        if (humanReply) await whatsappBotService.send(...args, notificationGuard, 'user');
        else await whatsappBotService.send(...args, notificationGuard, 'agent', mentions);
      } else if (binding.kind === 'telegram' || binding.kind === 'slack') {
        let index = 0;
        for (const part of channelTextChunks(botArtifactText(message.body, artifacts))) {
          await integrationExecutionService.execute(delivery.workspaceId, {
            integrationId: binding.integrationId, action: `${binding.kind}.send_message`,
            input: binding.kind === 'telegram' ? { chatId: binding.externalChatId, text: part } : { channel: binding.externalChatId, text: part },
            idempotencyKey: `bot-reply:${delivery.id}:text:${index++}`,
          }, { ...(humanReply ? { actorType: 'user' as const, actorId: null } : { actorType: 'agent' as const, actorId: delivery.nodeId }), ...(notificationGuard ? { beforeDispatch: notificationGuard } : {}) });
        }
        index = 0;
        for (const artifact of artifacts) {
          const action = binding.kind === 'telegram' ? artifact.image ? 'telegram.send_photo' : 'telegram.send_document' : 'slack.send_file';
          await integrationExecutionService.execute(delivery.workspaceId, { integrationId: binding.integrationId, action,
            input: { ...(binding.kind === 'telegram' ? { chatId: binding.externalChatId } : { channel: binding.externalChatId }), path: artifact.path, filename: artifact.name, sha256: artifact.sha256 },
            idempotencyKey: `bot-reply:${delivery.id}:file:${index++}`,
          }, { actorType: 'agent', actorId: delivery.nodeId, ...(notificationGuard ? { beforeDispatch: notificationGuard } : {}) });
        }
      } else {
        await botDeliveryRepository.settle(delivery, 'cancelled'); return;
      }
      await botDeliveryRepository.settle(delivery, 'accepted');
      await channelBindingRepository.update(binding.id, { lastError: null });
    } catch (error) {
      if (delivery) {
        const message = error instanceof Error ? error.message : '';
        if (message === 'BOT_PUBLIC_GRANT_REVOKED') {
          await botDeliveryRepository.settle(delivery, 'cancelled'); return;
        }
        const binding = await channelBindingRepository.find(delivery.workspaceId, delivery.bindingId).catch(() => null);
        const beforeWhatsAppDispatch = ['WHATSAPP_NOT_CONNECTED', 'BOT_ARTIFACT_CHANGED', 'BOT_ARTIFACT_INVALID', 'BOT_CONNECTION_UNAVAILABLE'].includes(message);
        const uncertain = binding?.kind === 'whatsapp' && dispatchStarted && !beforeWhatsAppDispatch || /uncertain|in progress|another.*key/i.test(message);
        await botDeliveryRepository.settle(delivery, uncertain ? 'uncertain' : 'queued');
        await channelBindingRepository.update(delivery.bindingId, { lastError: uncertain ? 'BOT_DELIVERY_UNCERTAIN' : 'BOT_DELIVERY_PENDING' });
      }
    } finally {
      this.active.delete(candidate.id);
      if (delivery) (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void })
        .__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId: delivery.workspaceId });
    }
  }
}
export const botExternalDeliveryService = new BotExternalDeliveryService();
