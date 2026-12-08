import { Model } from '@beeblock/svelar/orm';

export class AgentBotMemory extends Model {
  static table = 'agent_bot_memories';
  static primaryKey = 'id';
  static incrementing = false;
  static timestamps = false;
  static fillable = ['id', 'workspace_id', 'node_id', 'subject_id', 'kind', 'title', 'content', 'keywords_json', 'origin', 'pinned',
    'with_customers', 'status', 'source_ids_json', 'revision', 'recall_count', 'recalled_at', 'occurred_at', 'created_at', 'updated_at'];
  declare id: string;
}
