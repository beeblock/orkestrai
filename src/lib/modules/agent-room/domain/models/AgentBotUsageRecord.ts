import { Model } from '@beeblock/svelar/orm';

/** Per-turn bot usage counters. Never holds prompts, replies or other message content. */
export class AgentBotUsageRecord extends Model {
  static table = 'agent_bot_usage_records';
  static primaryKey = 'id';
  static incrementing = false;
  static timestamps = false;
  static fillable = ['id', 'workspace_id', 'node_id', 'provider', 'turn_kind', 'conversation_key', 'outcome',
    'input_tokens', 'output_tokens', 'cached_input_tokens', 'created_at'];
  declare id: string;
  declare workspace_id: string;
  declare node_id: string;
  declare provider: string;
  declare turn_kind: string;
  declare conversation_key: string | null;
  declare outcome: string;
  declare input_tokens: number | null;
  declare output_tokens: number | null;
  declare cached_input_tokens: number | null;
}
