import { Migration } from '@beeblock/svelar/database';

/** One row per person a bot remembers: its owner, or a contact in one connected chat. */
export default class CreateAgentBotMemorySubjectsTable extends Migration {
  async up() {
    await this.schema.createTable('agent_bot_memory_subjects', (table) => {
      table.uuid('id').primary();
      table.uuid('workspace_id').references('id', 'agent_workspaces').onDelete('cascade');
      table.uuid('node_id');
      table.string('kind', 12);
      table.string('subject_key', 64);
      table.string('channel', 16);
      table.string('chat_id', 200).default('');
      table.string('sender_id', 200).default('');
      table.string('label', 120).default('');
      table.uuid('binding_id').nullable();
      table.string('status', 16).default('active');
      table.text('pending_json').nullable();
      table.integer('pending_count').default(0);
      table.integer('attempts').default(0);
      table.timestamp('next_attempt_at').nullable();
      table.timestamp('consolidated_at').nullable();
      table.timestamp('first_seen_at');
      table.timestamp('last_seen_at');
      table.timestamp('created_at');
      table.timestamp('updated_at');
      table.uniqueIndex(['workspace_id', 'node_id', 'subject_key']);
      table.index(['workspace_id', 'node_id', 'last_seen_at']);
      table.index(['pending_count']);
    });
  }

  async down() {
    await this.schema.dropTable('agent_bot_memory_subjects');
  }
}
