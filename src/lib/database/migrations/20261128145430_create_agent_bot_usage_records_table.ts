import { Migration } from '@beeblock/svelar/database';

/** One compact row per bot model turn. Identifiers and counters only, never message content. */
export default class CreateAgentBotUsageRecordsTable extends Migration {
  async up() {
    await this.schema.createTable('agent_bot_usage_records', (table) => {
      table.uuid('id').primary();
      table.uuid('workspace_id').references('id', 'agent_workspaces').onDelete('cascade');
      table.uuid('node_id');
      table.string('provider', 40);
      // owner | public | workflow_ack | workflow | routine | group | other
      table.string('turn_kind', 20);
      // owner | binding:<id> | group:<id> | routine:<id> | workflow:<id> | peer
      table.string('conversation_key', 120).nullable();
      table.string('outcome', 12).default('completed');
      // Null means the provider did not report the value for this turn.
      table.bigInteger('input_tokens').nullable();
      table.bigInteger('output_tokens').nullable();
      table.bigInteger('cached_input_tokens').nullable();
      table.timestamp('created_at');
      table.index(['workspace_id', 'node_id', 'created_at'], 'agent_bot_usage_window');
      table.index(['created_at'], 'agent_bot_usage_retention');
    });
  }

  async down() {
    await this.schema.dropTable('agent_bot_usage_records');
  }
}
