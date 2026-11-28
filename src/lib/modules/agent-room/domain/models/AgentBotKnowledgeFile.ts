import { Model } from '@beeblock/svelar/orm';

export class AgentBotKnowledgeFile extends Model {
  static table = 'agent_bot_knowledge_files';
  static primaryKey = 'id';
  static incrementing = false;
  static timestamps = false;
  static fillable = ['id', 'workspace_id', 'node_id', 'name', 'extension', 'mime_type', 'size', 'sha256', 'path', 'status',
    'failure', 'pages', 'characters', 'partial', 'chunks_json', 'created_at', 'updated_at'];
  declare id: string;
}
