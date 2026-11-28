import { createHash } from 'node:crypto';
import { Connection } from '@beeblock/svelar/database';
import { uuidv7 } from '@beeblock/svelar/support';
import { directChannel, MAX_CHANNEL_BODY, type ChannelBinding, type ChannelMessage } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { botSafetyService } from './BotSafetyService.js';
import { agentInboxService } from './AgentInboxService.js';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
type HumanReplyStamp = { version: 1; bindingId: string; bindingScope: string; takeoverId: string; bodyDigest: string };

function stamp(value: unknown): HumanReplyStamp | null {
  const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  return item && item.version === 1 && typeof item.bindingId === 'string' && typeof item.bindingScope === 'string'
    && typeof item.takeoverId === 'string' && typeof item.bodyDigest === 'string' ? item as HumanReplyStamp : null;
}

function broadcast(frame: Record<string, unknown>) {
  (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.(frame);
}

/**
 * "Assumir esta conversa": the owner answers one connected chat personally. While
 * active, that chat never starts a model turn or receives an automatic reply;
 * inbound messages keep being stored. The owner's own text goes to that exact
 * chat through the durable outbox, without a model review.
 */
export class BotTakeoverService {
  private async route(workspaceId: string, bindingId: string) {
    const binding = await channelBindingRepository.find(workspaceId, bindingId);
    if (!binding || binding.kind === 'simulator') throw new Error('BOT_BINDING_NOT_FOUND');
    const node = await workspaceRepository.getNode(binding.nodeId);
    if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal' || !(node.payload as TerminalNodePayload).personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
    return { binding, node };
  }

  async set(workspaceId: string, bindingId: string, enabled: boolean, actorNodeId: string | null): Promise<ChannelBinding> {
    const { binding } = await this.route(workspaceId, bindingId);
    const mutate = () => Connection.transaction(async () => {
      const current = await channelBindingRepository.find(workspaceId, binding.id);
      if (!current) throw new Error('BOT_BINDING_NOT_FOUND');
      if (enabled && !current.humanTakeoverAt) await channelBindingRepository.update(current.id, { humanTakeoverAt: new Date().toISOString(), humanTakeoverId: uuidv7() });
      if (!enabled && current.humanTakeoverAt) await channelBindingRepository.update(current.id, { humanTakeoverAt: null, humanTakeoverId: null });
    });
    if (actorNodeId) {
      const { autonomyPolicyService } = await import('./AutonomyPolicyService.js');
      await autonomyPolicyService.execute({ workspaceId, capability: 'agent', operation: 'bot.conversation_takeover', target: binding.id, mutation: true,
        actorType: 'agent', actorId: actorNodeId, input: { bindingId: binding.id, enabled }, certainty: 'semantic' }, mutate);
    } else await mutate();
    const updated = (await channelBindingRepository.find(workspaceId, binding.id))!;
    if (enabled) {
      // Messages kept for the next opening or still queued were for the bot; the owner now answers them.
      await (await import('./BotBusinessHoursService.js')).botBusinessHoursService.dropHeld(workspaceId, updated);
      await agentInboxService.withdrawTakenOver(workspaceId, binding.nodeId, binding.id);
    }
    // Queued customer messages of this chat become obsolete; held workflow results resume on release.
    agentInboxService.kick(workspaceId, binding.nodeId);
    broadcast({ type: 'workspaceChanged', workspaceId });
    return updated;
  }

  async messages(workspaceId: string, bindingId: string, limit = 60) {
    const { binding } = await this.route(workspaceId, bindingId);
    const messages = (await channelRepository.listForBinding(workspaceId, directChannel(binding.nodeId), binding.id, limit)).reverse();
    const deliveries = await botDeliveryRepository.states(messages.filter(message => message.authorKind !== 'external').map(message => message.id));
    return { binding, messages, deliveries };
  }

  async reply(workspaceId: string, bindingId: string, body: string): Promise<ChannelMessage> {
    const text = body.trim();
    if (!text || text.length > MAX_CHANNEL_BODY) throw new Error('BOT_TAKEOVER_REPLY_INVALID');
    const { binding } = await this.route(workspaceId, bindingId);
    const saved = await Connection.transaction(async () => {
      const current = await channelBindingRepository.find(workspaceId, binding.id);
      if (!current?.enabled || current.nodeId !== binding.nodeId || !current.humanTakeoverAt || !current.humanTakeoverId) throw new Error('BOT_TAKEOVER_REQUIRED');
      const message = await channelRepository.save({ workspaceId, channel: directChannel(current.nodeId), authorKind: 'owner', authorNodeId: null, body: text,
        meta: { bindingId: current.id, humanReply: { version: 1, bindingId: current.id, bindingScope: botSafetyService.bindingScope(current),
          takeoverId: current.humanTakeoverId, bodyDigest: sha256(text) } satisfies HumanReplyStamp } });
      await botDeliveryRepository.create(workspaceId, current.nodeId, current.id, message.id);
      return message;
    });
    broadcast({ type: 'channelMessage', workspaceId, channel: saved.channel, message: saved });
    const { botExternalDeliveryService } = await import('./BotExternalDeliveryService.js');
    void botExternalDeliveryService.flush().catch(() => undefined);
    return saved;
  }

  isHumanReply(message: ChannelMessage): boolean {
    return message.authorKind === 'owner' && Boolean(stamp(message.meta.humanReply));
  }

  /**
   * Delivery check for the owner's own words: the exact chat and route scope they
   * were written for, and the unchanged text. Not a model review.
   */
  approvedReply(message: ChannelMessage, binding: ChannelBinding) {
    const value = stamp(message.meta.humanReply);
    if (message.authorKind !== 'owner' || !value || value.bindingId !== binding.id || message.meta.bindingId !== binding.id || !binding.enabled
      || binding.kind === 'simulator' || value.bindingScope !== botSafetyService.bindingScope(binding) || value.bodyDigest !== sha256(message.body)) {
      throw new Error('BOT_PUBLIC_REPLY_UNAPPROVED');
    }
    return { bindingId: binding.id, artifacts: [] };
  }
}

export const botTakeoverService = new BotTakeoverService();
