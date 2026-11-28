import { AgentChannelMessage } from '../../domain/models/AgentChannelMessage.js';
import { AgentBotWorkflowRun } from '../../domain/models/AgentBotWorkflowRun.js';
import { AgentBotDelivery } from '../../domain/models/AgentBotDelivery.js';
import { AgentBoardTask } from '../../domain/models/AgentBoardTask.js';
import { AgentCanvasNode } from '../../domain/models/AgentCanvasNode.js';
import type { WorkflowRun } from './BotWorkflowRepository.js';
import { HUMAN_REPLY_SQL, OPERATIONAL_FAILURE_SQL, REPLY_SOURCE_SQL } from './channel-message-projections.js';

/** A channel message projected for the service desk: the body arrives already clipped. */
export type ServiceMessageRow = {
  id: string;
  authorKind: string;
  authorNodeId: string | null;
  replyToId: string | null;
  preview: string;
  length: number;
  meta: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};
export type ServiceCursor = { createdAt: string; id: string };

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString();
function meta(value: unknown): Record<string, unknown> {
  if (!value) return {};
  try { const parsed = JSON.parse(String(value)); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}; } catch { return {}; }
}
function clip(previewLength: number) {
  // Bounded projection: the database returns at most `previewLength` characters
  // of each body, so a page never reads whole conversations or long replies.
  const size = Math.max(1, Math.min(8_000, Math.trunc(previewLength)));
  return [`substr(body, 1, ${size}) AS body_preview`, 'length(body) AS body_length'];
}
function row(model: AgentChannelMessage): ServiceMessageRow {
  return {
    id: String(model.getAttribute('id')), authorKind: String(model.getAttribute('author_kind')),
    authorNodeId: model.getAttribute('author_node_id') ? String(model.getAttribute('author_node_id')) : null,
    replyToId: model.getAttribute('reply_to_id') ? String(model.getAttribute('reply_to_id')) : null,
    preview: String(model.getAttribute('body_preview') ?? ''), length: Number(model.getAttribute('body_length') ?? 0),
    meta: meta(model.getAttribute('meta_json')), createdAt: iso(model.getAttribute('created_at')), updatedAt: iso(model.getAttribute('updated_at') ?? model.getAttribute('created_at')),
  };
}
function projected(previewLength: number) {
  const query = AgentChannelMessage.query().select('id', 'author_kind', 'author_node_id', 'reply_to_id', 'meta_json', 'created_at', 'updated_at');
  for (const expression of clip(previewLength)) query.selectRaw(expression);
  return query;
}

export class BotServiceDeskRepository {
  /** Inbound requests of one bot conversation, newest first, strictly after `before`. */
  async sources(workspaceId: string, channel: string, before: ServiceCursor | null, limit: number, previewLength: number): Promise<ServiceMessageRow[]> {
    const query = projected(previewLength).where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at')
      .whereIn('author_kind', ['owner', 'external']).whereRaw(`${HUMAN_REPLY_SQL} = 0`);
    if (before) query.whereNested(older => older.where('created_at', '<', before.createdAt)
      .orWhereNested(same => same.where('created_at', before.createdAt).where('id', '<', before.id)));
    const rows = await query.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(Math.max(1, Math.min(50, limit))).get();
    return rows.map(row);
  }

  async source(workspaceId: string, channel: string, id: string, previewLength: number): Promise<ServiceMessageRow | null> {
    const found = await projected(previewLength).where('id', id).where('workspace_id', workspaceId).where('channel', channel)
      .whereNull('hidden_at').whereIn('author_kind', ['owner', 'external']).whereRaw(`${HUMAN_REPLY_SQL} = 0`).first();
    return found ? row(found) : null;
  }

  /** At most one final answer and failure per source, regardless of unrelated chat traffic. */
  async replies(workspaceId: string, channel: string, nodeId: string, sources: Array<{ id: string; createdAt: string }>, previewLength: number): Promise<ServiceMessageRow[]> {
    const found = await Promise.all(sources.slice(0, 50).flatMap(source => [false, true].map(async failure => {
      const match = await projected(previewLength).where('workspace_id', workspaceId).where('channel', channel)
        .whereNull('hidden_at').where('author_kind', 'agent').where('author_node_id', nodeId).where('created_at', '>=', source.createdAt)
        .whereRaw(`${REPLY_SOURCE_SQL} = ?`, [source.id]).whereRaw(`${OPERATIONAL_FAILURE_SQL} = ?`, [failure ? 1 : 0])
        .orderBy('created_at', 'desc').orderBy('id', 'desc').first();
      return match ? row(match) : null;
    })));
    return found.filter((item): item is ServiceMessageRow => item !== null);
  }

  async messages(workspaceId: string, channel: string, ids: string[], previewLength: number): Promise<ServiceMessageRow[]> {
    if (!ids.length) return [];
    const rows = await projected(previewLength).where('workspace_id', workspaceId).where('channel', channel).whereNull('hidden_at').whereIn('id', ids.slice(0, 200)).get();
    return rows.map(row);
  }

  async runs(ids: string[]): Promise<Map<string, WorkflowRun & { updatedAt: string }>> {
    if (!ids.length) return new Map();
    const rows = await AgentBotWorkflowRun.query().whereIn('id', ids.slice(0, 50)).get();
    return new Map(rows.map(model => {
      const run = { ...JSON.parse(String(model.getAttribute('run_json'))), id: String(model.getAttribute('id')), workspaceId: String(model.getAttribute('workspace_id')),
        nodeId: String(model.getAttribute('node_id')), state: model.getAttribute('state'), updatedAt: iso(model.getAttribute('updated_at') ?? model.getAttribute('created_at')) };
      return [run.id, run];
    }));
  }

  async deliveries(ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await AgentBotDelivery.query().select('id', 'state').whereIn('id', ids.slice(0, 200)).get();
    return new Map(rows.map(model => [String(model.getAttribute('id')), String(model.getAttribute('state'))]));
  }

  async tasks(workspaceId: string, ids: string[]): Promise<Map<string, { title: string; status: string; archived: boolean; assigneeNodeId: string | null }>> {
    if (!ids.length) return new Map();
    const rows = await AgentBoardTask.query().select('id', 'title', 'status', 'archived_at', 'assignee_node_id')
      .where('workspace_id', workspaceId).whereIn('id', ids.slice(0, 8)).get();
    return new Map(rows.map(model => [String(model.getAttribute('id')), { title: String(model.getAttribute('title') ?? '').slice(0, 200),
      status: String(model.getAttribute('status') ?? ''), archived: Boolean(model.getAttribute('archived_at')),
      assigneeNodeId: model.getAttribute('assignee_node_id') ? String(model.getAttribute('assignee_node_id')) : null }]));
  }

  async boardNodeId(workspaceId: string): Promise<string | null> {
    const board = await AgentCanvasNode.query().select('id').where('workspace_id', workspaceId).where('type', 'tasks').whereNull('archived_at').orderBy('created_at', 'asc').first();
    return board ? String(board.getAttribute('id')) : null;
  }
}
export const botServiceDeskRepository = new BotServiceDeskRepository();
