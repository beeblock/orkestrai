import type { ChannelBinding } from '../../domain/channels.js';
import type { CreateChannelBindingInput, UpdateChannelBindingInput } from '../../contracts/schemas/channel.schema.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { channelBridgeService } from './ChannelBridgeService.js';
import { integrationExecutionService } from './IntegrationExecutionService.js';
import { botConnectionRepository } from '../../infrastructure/repositories/BotConnectionRepository.js';
import { Connection } from '@beeblock/svelar/database';
import { validatedWhatsAppRouteSenders, whatsAppRoutesOverlap } from '../../domain/whatsapp-routing.js';

/** Owner-managed links between an agent and an external chat. */
export class ChannelBindingService {
  /** External conversations only; the in-app test chat is managed by BotSimulatorService. */
  async list(workspaceId: string, nodeId?: string): Promise<ChannelBinding[]> {
    return (await channelBindingRepository.list(workspaceId, nodeId)).filter(binding => binding.kind !== 'simulator');
  }

  private async ownerActive(workspaceId: string) {
    const owner = await workspaceRepository.getWorkspace(workspaceId);
    return Boolean(owner && !owner.suspendedAt);
  }

  async create(workspaceId: string, input: CreateChannelBindingInput): Promise<ChannelBinding> {
    const node = await workspaceRepository.getNode(input.nodeId);
    if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal' || !(node.payload as { provider?: string }).provider) {
      throw new Error('Agente não encontrado neste workspace.');
    }
    // A WhatsApp account linked in any workspace may serve bots here without a new QR code.
    const linked = await botConnectionRepository.findById(input.integrationId);
    if (linked) {
      if (!linked.enabled || !await this.ownerActive(linked.workspaceId) || !(node.payload as { personalBot?: boolean }).personalBot
        || !/^\d{5,22}(?:-\d{1,22})?@(?:s\.whatsapp\.net|g\.us|lid)$/.test(input.externalChatId)) throw new Error('BOT_CONNECTION_UNAVAILABLE');
      const route = { ...input, allowedSenders: validatedWhatsAppRouteSenders(input.allowedSenders) };
      // Serialize validation and insertion, including simultaneous bot setup.
      // One linked device can serve several bots, but one incoming message
      // must not accidentally spend multiple model turns.
      return Connection.transaction(async () => {
        const currentConnection = await botConnectionRepository.findById(linked.id);
        const currentNode = await workspaceRepository.getNode(input.nodeId);
        if (!currentConnection?.enabled || currentConnection.workspaceId !== linked.workspaceId || currentNode?.workspaceId !== workspaceId || currentNode.type !== 'terminal'
          || !(currentNode.payload as { personalBot?: boolean }).personalBot) throw new Error('BOT_CONNECTION_UNAVAILABLE');
        // Rules are checked across every workspace that shares the account: one incoming
        // message must never start turns for bots in two workspaces.
        const existing = (await channelBindingRepository.listByIntegration(linked.id, 'whatsapp'))
          .filter(binding => binding.externalChatId === input.externalChatId);
        if (existing.some(binding => binding.nodeId === input.nodeId)) throw new Error('BOT_CHAT_ALREADY_CONNECTED');
        if (existing.some(binding => binding.enabled && whatsAppRoutesOverlap(binding, route))) throw new Error('BOT_ROUTE_CONFLICT');
        return channelBindingRepository.create({ workspaceId, nodeId: input.nodeId, integrationId: linked.id,
          kind: 'whatsapp', externalChatId: input.externalChatId, allowedSenders: route.allowedSenders, replyPrefixes: input.replyPrefixes, accessMode: input.accessMode });
      });
    }
    const integration = await integrationExecutionService.get(workspaceId, input.integrationId);
    if (integration.type !== 'telegram' && integration.type !== 'slack') throw new Error('Use uma integração do Telegram ou do Slack.');
    const read = integration.type === 'telegram' ? 'telegram.read_updates' : 'slack.read_messages';
    const send = integration.type === 'telegram' ? 'telegram.send_message' : 'slack.send_message';
    if (!integration.permissions.includes(read) || !integration.permissions.includes(send)) {
      throw new Error('Permita ler e enviar mensagens nesta integração antes de conectar um agente.');
    }
    const existing = await channelBindingRepository.list(workspaceId, input.nodeId);
    if (existing.some((binding) => binding.integrationId === input.integrationId && binding.externalChatId === input.externalChatId)) {
      throw new Error('Este agente já está conectado a esse chat.');
    }
    const binding = await channelBindingRepository.create({
      workspaceId,
      nodeId: input.nodeId,
      integrationId: input.integrationId,
      kind: integration.type,
      externalChatId: input.externalChatId,
      allowedSenders: [...new Set(input.allowedSenders.map((sender) => sender.trim()).filter(Boolean))],
      replyPrefixes: input.replyPrefixes,
      accessMode: input.accessMode,
    });
    await channelBridgeService.refresh();
    return binding;
  }

  async setEnabled(workspaceId: string, id: string, enabled: boolean | undefined, rules: Pick<UpdateChannelBindingInput, 'allowedSenders' | 'replyPrefixes' | 'canvasNotifications' | 'accessMode'> = {}): Promise<ChannelBinding> {
    await Connection.transaction(async () => {
      const binding = await channelBindingRepository.find(workspaceId, id);
      if (!binding || binding.kind === 'simulator') throw new Error('Conexão não encontrada.');
      const changes = {
        ...(rules.canvasNotifications !== undefined && rules.canvasNotifications !== Boolean(binding.canvasNotifications)
          ? { canvasNotifications: rules.canvasNotifications, canvasNotificationRevision: (binding.canvasNotificationRevision ?? 0) + 1 } : {}),
        ...(rules.allowedSenders !== undefined ? { allowedSenders: binding.kind === 'whatsapp'
          ? validatedWhatsAppRouteSenders(rules.allowedSenders) : [...new Set(rules.allowedSenders.map(value => value.trim()))] } : {}),
        ...(rules.replyPrefixes !== undefined ? { replyPrefixes: rules.replyPrefixes } : {}),
        ...(rules.accessMode !== undefined ? { accessMode: rules.accessMode } : {}),
      };
      const route = { ...binding, ...changes };
      const nextEnabled = enabled ?? binding.enabled;
      if (nextEnabled && binding.kind === 'whatsapp') {
        const existing = await channelBindingRepository.listByIntegration(binding.integrationId, 'whatsapp');
        if (existing.some(other => other.id !== id && other.enabled && other.externalChatId === binding.externalChatId
          && whatsAppRoutesOverlap(other, route))) throw new Error('BOT_ROUTE_CONFLICT');
      }
      await channelBindingRepository.update(id, { enabled: nextEnabled, ...changes, lastError: null });
    });
    // An outbound-only grant does not reconnect a phone or read its vault.
    if (enabled !== undefined || rules.allowedSenders !== undefined || rules.replyPrefixes !== undefined) await channelBridgeService.refresh();
    const updated = (await channelBindingRepository.find(workspaceId, id))!;
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId });
    return updated;
  }

  async remove(workspaceId: string, id: string): Promise<boolean> {
    if ((await channelBindingRepository.find(workspaceId, id))?.kind === 'simulator') return false;
    const removed = await channelBindingRepository.delete(workspaceId, id);
    await channelBridgeService.refresh();
    return removed;
  }
}

export const channelBindingService = new ChannelBindingService();
