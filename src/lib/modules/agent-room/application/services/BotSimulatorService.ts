import { Connection } from '@beeblock/svelar/database';
import { uuidv7 } from '@beeblock/svelar/support';
import { channelPrefixAllowed, directChannel, type ChannelBinding } from '../../domain/channels.js';
import type { TerminalNodePayload } from '../../domain/types.js';
import { botWorkflows } from '../../domain/bot-workflows.js';
import { channelBindingRepository } from '../../infrastructure/repositories/ChannelBindingRepository.js';
import { channelRepository } from '../../infrastructure/repositories/ChannelRepository.js';
import { botDeliveryRepository } from '../../infrastructure/repositories/BotDeliveryRepository.js';
import { botWorkflowRepository } from '../../infrastructure/repositories/BotWorkflowRepository.js';
import { workspaceRepository } from '../../infrastructure/repositories/WorkspaceRepository.js';
import { botSafetyService } from './BotSafetyService.js';
import { botBusinessHoursService } from './BotBusinessHoursService.js';
import { channelService } from './ChannelService.js';
import { agentInboxService } from './AgentInboxService.js';

export const SIMULATOR_CHAT_ID = 'simulator';

/**
 * "Testar como cliente": an in-app chat that behaves exactly like an external
 * customer conversation. Messages enter the same inbound path as WhatsApp,
 * Telegram and Slack (public role and reference data, isolated public worker,
 * workflow selection and acknowledgment, tool-free output review, file
 * approvals, business hours), but the route is a local `simulator` binding:
 * it is never an owner or trusted sender and its outbox sink sends nothing
 * outside Orkestrai. Workflow stages stop after the acknowledgment unless the
 * owner explicitly asks to run them.
 */
export class BotSimulatorService {
  private async bot(workspaceId: string, nodeId: string) {
    const node = await workspaceRepository.getNode(nodeId);
    if (!node || node.workspaceId !== workspaceId || node.type !== 'terminal' || !(node.payload as TerminalNodePayload).personalBot) throw new Error('PERSONAL_BOT_NOT_FOUND');
    return node;
  }

  private async current(workspaceId: string, nodeId: string): Promise<ChannelBinding | null> {
    return (await channelBindingRepository.list(workspaceId, nodeId)).find(binding => binding.kind === 'simulator') ?? null;
  }

  private async session(workspaceId: string, nodeId: string): Promise<ChannelBinding> {
    return (await this.current(workspaceId, nodeId)) ?? Connection.transaction(async () => (await this.current(workspaceId, nodeId))
      ?? channelBindingRepository.create({ workspaceId, nodeId, integrationId: uuidv7(), kind: 'simulator', externalChatId: SIMULATOR_CHAT_ID, allowedSenders: [], replyPrefixes: [] }));
  }

  async send(workspaceId: string, nodeId: string, input: { body: string; senderName: string; prefix: string; runWorkflows: boolean }) {
    const node = await this.bot(workspaceId, nodeId);
    if ((node.payload as TerminalNodePayload).agentTransport !== 'structured') throw new Error('BOT_PUBLIC_STRUCTURED_REQUIRED');
    let binding = await this.session(workspaceId, nodeId);
    const prefixes = input.prefix ? [input.prefix] : [];
    if (JSON.stringify(binding.replyPrefixes ?? []) !== JSON.stringify(prefixes)) {
      // Same literal rule as a real route; changing it starts a new isolated scope.
      await channelBindingRepository.update(binding.id, { replyPrefixes: prefixes });
      binding = (await channelBindingRepository.find(workspaceId, binding.id))!;
    }
    // A real chat ignores a message without the leading command; so does the test chat.
    if (!channelPrefixAllowed(binding, input.body)) return { bindingId: binding.id, ignored: 'prefix' as const, message: null };
    const message = await channelService.postExternal(workspaceId, nodeId, { body: input.body, via: 'simulator', bindingId: binding.id,
      expectedBindingScope: botSafetyService.bindingScope(binding), sender: input.senderName || 'Test customer',
      senderId: `simulator:${binding.integrationId}`, externalId: uuidv7(), simulation: { runWorkflows: input.runWorkflows } });
    return { bindingId: binding.id, ignored: null, message };
  }

  async transcript(workspaceId: string, nodeId: string) {
    const node = await this.bot(workspaceId, nodeId);
    const payload = node.payload as TerminalNodePayload;
    const policy = botSafetyService.settings(payload.botSafety);
    const ready = { structured: payload.agentTransport === 'structured', publicRole: Boolean(policy.publicInstructions),
      publicWorkflows: botWorkflows(payload, node.id).filter(plan => plan.publicChat).length };
    const closed = botBusinessHoursService.closed(payload);
    const binding = await this.current(workspaceId, nodeId);
    if (!binding) return { bindingId: null, prefix: '', ready, closed, messages: [], runs: {}, deliveries: {} };
    const messages = (await channelRepository.listForBinding(workspaceId, directChannel(nodeId), binding.id, 100)).reverse();
    const titles = new Map((await workspaceRepository.listTerminalNodes(workspaceId)).map(item => [item.id, item.title ?? '']));
    const runs: Record<string, unknown> = {};
    for (const message of messages) {
      if (message.authorKind !== 'external') continue;
      const run = await botWorkflowRepository.find(message.id);
      if (!run || run.nodeId !== nodeId) continue;
      runs[message.id] = { workflowId: run.plan.id ?? null, name: run.plan.name ?? run.plan.trigger, command: run.plan.trigger || null,
        state: run.state, simulation: run.simulation ?? null, simulatedStop: run.simulatedStop === true, acknowledged: run.acknowledged === true,
        stages: run.plan.steps.map((step, index) => ({ index: index + 1, nodeId: step.nodeId, title: titles.get(step.nodeId) ?? '',
          instructions: step.instructions.slice(0, 400), taskId: run.steps[index]?.taskId ?? null })) };
    }
    const deliveries = await botDeliveryRepository.states(messages.filter(message => message.authorKind === 'agent').map(message => message.id));
    return { bindingId: binding.id, prefix: binding.replyPrefixes?.[0] ?? '', ready, closed, messages, runs, deliveries };
  }

  /** Starts a fresh test conversation: earlier test history no longer informs the bot. */
  async reset(workspaceId: string, nodeId: string) {
    await this.bot(workspaceId, nodeId);
    const binding = await this.current(workspaceId, nodeId);
    if (!binding) return { reset: true };
    const channel = directChannel(nodeId);
    const { botWorkflowService } = await import('./BotWorkflowService.js');
    // Withdraw unfinished test workflows first, so nothing keeps retrying for a removed route.
    for (const message of await channelRepository.listForBinding(workspaceId, channel, binding.id, 200)) {
      if (message.authorKind !== 'external') continue;
      const run = await botWorkflowRepository.find(message.id);
      if (run && ['queued', 'running', 'waiting'].includes(run.state)) await botWorkflowService.cancel(workspaceId, nodeId, message.id).catch(() => undefined);
    }
    await Connection.transaction(async () => {
      await channelRepository.hideBinding(workspaceId, channel, binding.id);
      await channelBindingRepository.delete(workspaceId, binding.id);
    });
    // Queued test messages become obsolete; pending test replies are cancelled with their route.
    agentInboxService.kick(workspaceId, nodeId);
    (globalThis as { __orkestraiBroadcast?: (frame: Record<string, unknown>) => void }).__orkestraiBroadcast?.({ type: 'workspaceChanged', workspaceId });
    return { reset: true };
  }
}

export const botSimulatorService = new BotSimulatorService();
