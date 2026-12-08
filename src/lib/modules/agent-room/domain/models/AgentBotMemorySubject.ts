import { Model } from '@beeblock/svelar/orm';

export class AgentBotMemorySubject extends Model {
  static table = 'agent_bot_memory_subjects';
  static primaryKey = 'id';
  static incrementing = false;
  static timestamps = false;
  static fillable = ['id', 'workspace_id', 'node_id', 'kind', 'subject_key', 'channel', 'chat_id', 'sender_id', 'label', 'binding_id',
    'status', 'pending_json', 'pending_count', 'attempts', 'next_attempt_at', 'consolidated_at', 'first_seen_at', 'last_seen_at', 'created_at', 'updated_at'];
  declare id: string;
}
