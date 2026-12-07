import { Model } from '@beeblock/svelar/orm';

export class AgentChannelBinding extends Model {
  static table = 'agent_channel_bindings';
  static primaryKey = 'id';
  static incrementing = false;
  static timestamps = false;
  static fillable = [
    'id', 'workspace_id', 'node_id', 'integration_id', 'kind', 'external_chat_id', 'allowed_senders_json',
    'reply_prefixes_json', 'access_mode', 'canvas_notifications', 'canvas_notification_revision', 'cursor', 'enabled', 'last_error', 'last_inbound_at', 'created_at', 'updated_at',
    'human_takeover_at', 'human_takeover_id', 'closed_notice_period', 'business_hours_held_since',
  ];

  static casts = {
    enabled: 'boolean' as const,
    canvas_notifications: 'boolean' as const,
    last_inbound_at: 'date' as const,
    human_takeover_at: 'date' as const,
    business_hours_held_since: 'date' as const,
    created_at: 'date' as const,
    updated_at: 'date' as const,
  };

  declare id: string;
  declare workspace_id: string;
  declare node_id: string;
  declare integration_id: string;
  declare kind: string;
  declare external_chat_id: string;
  declare allowed_senders_json: string | null;
  declare reply_prefixes_json: string | null;
  declare cursor: string | null;
  declare enabled: boolean;
  declare canvas_notifications: boolean;
  declare access_mode: string;
  declare canvas_notification_revision: number;
  declare last_error: string | null;
  declare last_inbound_at: Date | null;
  declare human_takeover_at: Date | null;
  declare human_takeover_id: string | null;
  declare closed_notice_period: string | null;
  declare business_hours_held_since: Date | null;
  declare created_at: Date;
  declare updated_at: Date;
}
