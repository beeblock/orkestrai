import { Model } from '@beeblock/svelar/orm';

export class AgentBotMemoryVector extends Model {
  static table = 'agent_bot_memory_vectors';
  static primaryKey = 'memory_id';
  static incrementing = false;
  static timestamps = false;
  static fillable = ['memory_id', 'workspace_id', 'node_id', 'model', 'dimensions', 'vector', 'content_hash', 'created_at'];
  declare memory_id: string;
}
