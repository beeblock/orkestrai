import { Connection } from '@beeblock/svelar/database';
import { createHash } from 'node:crypto';
import { z } from 'zod/v3';
import type { ChannelBinding, ChannelMessage } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { botArtifactLinks, botArtifactSchema, type BotArtifact } from '../../domain/bot-artifacts.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { channelService } from './ChannelService.js';
import { botSafetyService } from './BotSafetyService.js';
import { botWorkflowService } from './BotWorkflowService.js';
import { autonomyPolicyService } from './AutonomyPolicyService.js';
import { integrationExecutionService } from './IntegrationExecutionService.js';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const PARTICIPANT_HISTORY = 200;
const stampSchema = z.object({
  ownerSourceId: z.string().uuid(), requestDigest: z.string().length(64), bodyDigest: z.string().length(64),
  bindingDigest: z.string().length(64), mentions: z.array(z.string().min(3).max(120)).max(5), artifacts: z.array(botArtifactSchema).max(6),
}).strict();

export type ChatSendInput = { nodeId: string; messageId: string; bindingId: string; body: string; mention: string[] };

/**
 * A new message to one of the bot's own chats, written by the bot because the
 * owner asked for it. Only the owner's current request authorizes it; customers
 * can never trigger it, and only chats the bot already serves are reachable.
 */
export class BotOwnerSendService {
  private async ownerRequest(workspaceId: string, nodeId: string) {
    const bot = await workspaceRepository.getNode(nodeId);
    if (bot?.workspaceId !== workspaceId || bot.type !== 'terminal' || !(bot.payload as TerminalNodePayload).personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
    const current = await botWorkflowService.currentOwnerRequest(workspaceId, nodeId);
    if (!current) throw new Error('BOT_OWNER_REQUEST_REQUIRED');
    return { bot, source: current.source };
  }

  private async routes(workspaceId: string, nodeId: string) {
    return (await channelBindingRepository.list(workspaceId, nodeId)).filter(binding => binding.enabled && binding.kind !== 'simulator');
  }

  /** People who wrote in this chat, newest first, by the identity WhatsApp uses to mention them. */
  private async participants(binding: ChannelBinding) {
    const people = new Map<string, string>();
    const history = await channelRepository.listForBinding(binding.workspaceId, `dm:${binding.nodeId}`, binding.id, PARTICIPANT_HISTORY);
    for (const message of history) {
      const id = message.meta.senderId;
      if (message.authorKind !== 'external' || typeof id !== 'string' || people.has(id)) continue;
      people.set(id, typeof message.meta.sender === 'string' ? message.meta.sender.slice(0, 120) : id);
    }
    return [...people].map(([senderId, name]) => ({ senderId, name }));
  }

  async targets(workspaceId: string, nodeId: string) {
    await this.ownerRequest(workspaceId, nodeId);
    const { whatsappBotService } = await import('./WhatsAppBotService.js');
    const connections = await whatsappBotService.list(workspaceId).catch(() => []);
    const names = new Map(connections.flatMap(connection => (connection.chats ?? []).map(chat => [`${connection.id}:${chat.id}`, chat.name] as const)));
    return Promise.all((await this.routes(workspaceId, nodeId)).map(async binding => ({
      bindingId: binding.id, kind: binding.kind, chatId: binding.externalChatId,
      name: names.get(`${binding.integrationId}:${binding.externalChatId}`) ?? binding.externalChatId,
      group: binding.kind === 'whatsapp' && binding.externalChatId.endsWith('@g.us'),
      ownerAnswering: Boolean(binding.humanTakeoverAt), participants: await this.participants(binding),
    })));
  }

  async status(workspaceId: string, messageId: string) {
    const saved = await channelRepository.find(workspaceId, messageId);
    if (!saved || !stampSchema.safeParse(saved.meta.ownerSend).success) throw new Error('BOT_CHAT_SEND_NOT_FOUND');
    return { messageId: saved.id, bindingId: saved.meta.bindingId, body: saved.body, state: (await botDeliveryRepository.find(saved.id))?.state ?? 'queued' };
  }

  async enqueue(workspaceId: string, input: ChatSendInput) {
    const { bot, source } = await this.ownerRequest(workspaceId, input.nodeId);
    const requestDigest = digest({ ownerSourceId: source.id, input });
    const previous = await channelRepository.find(workspaceId, input.messageId);
    const reuse = async (saved: ChannelMessage) => {
      const stamp = stampSchema.safeParse(saved.meta.ownerSend);
      if (!stamp.success || stamp.data.requestDigest !== requestDigest || saved.authorNodeId !== bot.id) throw new Error('BOT_CHAT_SEND_ID_CONFLICT');
      return this.status(workspaceId, saved.id);
    };
    if (previous) return reuse(previous);
    const binding = (await this.routes(workspaceId, bot.id)).find(route => route.id === input.bindingId);
    if (!binding) throw new Error('BOT_CHAT_NOT_FOUND');
    if (binding.humanTakeoverAt) throw new Error('BOT_TAKEOVER_ACTIVE');
    const mentions = [...new Set(input.mention)];
    if (mentions.length) {
      if (binding.kind !== 'whatsapp' || !binding.externalChatId.endsWith('@g.us')) throw new Error('BOT_CHAT_MENTION_UNSUPPORTED');
      const known = new Set((await this.participants(binding)).map(person => person.senderId));
      if (mentions.some(id => !known.has(id))) throw new Error('BOT_CHAT_MENTION_UNKNOWN');
    }
    const content = await channelService.artifactBody(workspaceId, bot.payload as TerminalNodePayload, input.body);
    // WhatsApp shows a mention only for an @number written in the text itself.
    const tags = mentions.map(id => `@${id.split('@')[0]}`).filter(tag => !content.includes(tag));
    const body = [tags.join(' '), content].filter(Boolean).join(' ');
    botSafetyService.validateOutboundBody(body);
    const artifacts: BotArtifact[] = [];
    for (const artifact of botArtifactLinks(body)) {
      const bytes = await integrationExecutionService.readBotArtifact(workspaceId, bot.id, artifact.path);
      artifacts.push({ ...artifact, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    await autonomyPolicyService.execute({ workspaceId, capability: 'agent', operation: 'bot.owner_send', target: binding.id, mutation: true,
      risk: 'external_publication', actorType: 'agent', actorId: bot.id, correlationId: `bot-owner-send:${input.messageId}`,
      input: { messageId: input.messageId, nodeId: bot.id, bindingId: binding.id, ownerSourceId: source.id }, auditOutput: () => ({ messageId: input.messageId }) }, async () => {
      await Connection.transaction(async () => {
        const raced = await channelRepository.find(workspaceId, input.messageId);
        if (raced) { await reuse(raced); return; }
        const current = await channelBindingRepository.find(workspaceId, binding.id);
        if (!current?.enabled || current.humanTakeoverAt || botSafetyService.bindingScope(current) !== botSafetyService.bindingScope(binding)) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
        await channelRepository.save({ workspaceId, channel: `dm:${bot.id}`, authorKind: 'agent', authorNodeId: bot.id, body,
          meta: { bindingId: binding.id, ...(artifacts.length ? { artifacts } : {}), ownerSend: {
            ownerSourceId: source.id, requestDigest, bodyDigest: digest(body), bindingDigest: botSafetyService.bindingScope(binding), mentions, artifacts,
          } } }, input.messageId);
        await botDeliveryRepository.create(workspaceId, bot.id, binding.id, input.messageId);
      });
    });
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId });
    const { botExternalDeliveryService } = await import('./BotExternalDeliveryService.js');
    void botExternalDeliveryService.flush().catch(() => undefined);
    return this.status(workspaceId, input.messageId);
  }

  /** Revalidated after a restart and immediately before every external dispatch. */
  async approved(message: ChannelMessage, binding: ChannelBinding) {
    const parsed = stampSchema.safeParse(message.meta.ownerSend);
    const [bot, workspace] = await Promise.all([workspaceRepository.getNode(binding.nodeId), workspaceRepository.getWorkspace(binding.workspaceId)]);
    const source = parsed.success ? await channelRepository.find(binding.workspaceId, parsed.data.ownerSourceId) : null;
    if (!parsed.success || !binding.enabled || binding.humanTakeoverAt || !workspace || workspace.suspendedAt
      || bot?.workspaceId !== workspace.id || bot.type !== 'terminal' || !(bot.payload as TerminalNodePayload).personalBot
      || message.workspaceId !== binding.workspaceId || message.authorKind !== 'agent' || message.authorNodeId !== binding.nodeId
      || message.channel !== `dm:${binding.nodeId}` || message.meta.bindingId !== binding.id
      || parsed.data.bindingDigest !== botSafetyService.bindingScope(binding) || parsed.data.bodyDigest !== digest(message.body)
      || !source || !await botWorkflowService.ownerAuthored(binding.workspaceId, binding.nodeId, source)) throw new Error('BOT_PUBLIC_GRANT_REVOKED');
    botSafetyService.validateOutboundBody(message.body);
    return { artifacts: parsed.data.artifacts, mentions: parsed.data.mentions };
  }
}
export const botOwnerSendService = new BotOwnerSendService();
