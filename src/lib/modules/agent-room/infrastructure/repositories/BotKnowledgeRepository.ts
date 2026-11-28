import { AgentBotKnowledgeFile } from '../../domain/models/AgentBotKnowledgeFile.js';
import type { BotKnowledgeChunk, BotKnowledgeExtension, BotKnowledgeFailure, BotKnowledgeFileSummary, BotKnowledgeStatus } from '../../domain/bot-knowledge.js';

const text = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : String(value);
const date = (value: unknown) => value instanceof Date ? value.toISOString() : text(value);

function map(row: AgentBotKnowledgeFile): BotKnowledgeFileSummary {
  const pages = row.getAttribute('pages');
  return {
    id: text(row.getAttribute('id')), nodeId: text(row.getAttribute('node_id')), name: text(row.getAttribute('name')),
    extension: text(row.getAttribute('extension')) as BotKnowledgeExtension, mimeType: text(row.getAttribute('mime_type')),
    size: Number(row.getAttribute('size') ?? 0), sha256: text(row.getAttribute('sha256')), path: text(row.getAttribute('path')),
    status: text(row.getAttribute('status')) as BotKnowledgeStatus, failure: (row.getAttribute('failure') ?? null) as BotKnowledgeFailure | null,
    pages: pages == null ? null : Number(pages), characters: Number(row.getAttribute('characters') ?? 0),
    partial: Boolean(Number(row.getAttribute('partial') ?? 0)), createdAt: date(row.getAttribute('created_at')), updatedAt: date(row.getAttribute('updated_at')),
  };
}

/** Our own column, but parsed defensively: a corrupt cache yields no passages, not a crash. */
function chunks(value: unknown): BotKnowledgeChunk[] {
  try {
    const parsed = JSON.parse(text(value) || '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap(item => item && typeof item.locator === 'string' && typeof item.text === 'string'
      ? [{ locator: item.locator, text: item.text, ...(typeof item.page === 'number' ? { page: item.page } : {}), ...(typeof item.section === 'string' ? { section: item.section } : {}) }] : []);
  } catch { return []; }
}

export type NewBotKnowledgeFile = Omit<BotKnowledgeFileSummary, 'createdAt' | 'updatedAt' | 'status' | 'failure' | 'pages' | 'characters' | 'partial'> & { workspaceId: string };
export type BotKnowledgeResult = { status: BotKnowledgeStatus; failure: BotKnowledgeFailure | null; pages: number | null; characters: number; partial: boolean; chunks: BotKnowledgeChunk[] | null };

export class BotKnowledgeRepository {
  private query(workspaceId: string, nodeId: string) {
    return AgentBotKnowledgeFile.query().where('workspace_id', workspaceId).where('node_id', nodeId);
  }

  async list(workspaceId: string, nodeId: string): Promise<BotKnowledgeFileSummary[]> {
    const rows = await this.query(workspaceId, nodeId).select('id', 'node_id', 'name', 'extension', 'mime_type', 'size', 'sha256', 'path', 'status', 'failure', 'pages', 'characters', 'partial', 'created_at', 'updated_at')
      .orderBy('created_at').orderBy('id').limit(200).get();
    return rows.map(map);
  }

  async find(workspaceId: string, nodeId: string, id: string): Promise<BotKnowledgeFileSummary | null> {
    const row = await this.query(workspaceId, nodeId).where('id', id).first();
    return row ? map(row) : null;
  }

  async findByHash(workspaceId: string, nodeId: string, sha256: string): Promise<BotKnowledgeFileSummary | null> {
    const row = await this.query(workspaceId, nodeId).where('sha256', sha256).first();
    return row ? map(row) : null;
  }

  async create(file: NewBotKnowledgeFile): Promise<BotKnowledgeFileSummary> {
    const now = new Date().toISOString();
    return map(await AgentBotKnowledgeFile.create({ id: file.id, workspace_id: file.workspaceId, node_id: file.nodeId, name: file.name,
      extension: file.extension, mime_type: file.mimeType, size: file.size, sha256: file.sha256, path: file.path,
      status: 'processing', failure: null, pages: null, characters: 0, partial: false, chunks_json: null, created_at: now, updated_at: now }));
  }

  async markProcessing(workspaceId: string, nodeId: string, id: string): Promise<void> {
    await this.query(workspaceId, nodeId).where('id', id).update({ status: 'processing', failure: null, updated_at: new Date().toISOString() });
  }

  /** Writes a finished extraction only onto the exact still-pending upload. */
  async complete(workspaceId: string, nodeId: string, id: string, sha256: string, result: BotKnowledgeResult): Promise<boolean> {
    const row = await this.query(workspaceId, nodeId).where('id', id).where('sha256', sha256).where('status', 'processing').first();
    if (!row) return false;
    await row.update({ status: result.status, failure: result.failure, pages: result.pages, characters: result.characters,
      partial: result.partial, chunks_json: result.chunks ? JSON.stringify(result.chunks) : null, updated_at: new Date().toISOString() });
    return true;
  }

  async remove(workspaceId: string, nodeId: string, id: string): Promise<void> {
    await this.query(workspaceId, nodeId).where('id', id).delete();
  }

  async removeAll(workspaceId: string, nodeId: string): Promise<void> {
    await this.query(workspaceId, nodeId).delete();
  }

  async searchable(workspaceId: string, nodeId: string): Promise<boolean> {
    return Boolean(await this.query(workspaceId, nodeId).where('status', 'ready').where('characters', '>', 0).select('id').first());
  }

  async readyCharacters(workspaceId: string, nodeId: string, exceptId: string): Promise<number> {
    const rows = await this.query(workspaceId, nodeId).where('status', 'ready').select('id', 'characters').get();
    return rows.reduce((sum, row) => sum + (row.getAttribute('id') === exceptId ? 0 : Number(row.getAttribute('characters') ?? 0)), 0);
  }

  async readyChunks(workspaceId: string, nodeId: string): Promise<Array<{ id: string; name: string; chunks: BotKnowledgeChunk[] }>> {
    const rows = await this.query(workspaceId, nodeId).where('status', 'ready').select('id', 'name', 'chunks_json').orderBy('created_at').orderBy('id').limit(200).get();
    return rows.map(row => ({ id: text(row.getAttribute('id')), name: text(row.getAttribute('name')), chunks: chunks(row.getAttribute('chunks_json')) }));
  }
}
export const botKnowledgeRepository = new BotKnowledgeRepository();
