import { Migration } from '@beeblock/svelar/database';

/** Facts (semantic), dated summaries (episodic) and owner-taught ways of working (procedural). */
export default class CreateAgentBotMemoriesTable extends Migration {
  async up() {
    await this.schema.createTable('agent_bot_memories', (table) => {
      table.uuid('id').primary();
      table.uuid('workspace_id').references('id', 'agent_workspaces').onDelete('cascade');
      table.uuid('node_id');
      table.uuid('subject_id').references('id', 'agent_bot_memory_subjects').onDelete('cascade');
      table.string('kind', 12);
      table.string('title', 160);
      table.text('content');
      table.text('keywords_json').nullable();
      table.string('origin', 16);
      table.boolean('pinned').default(false);
      table.boolean('with_customers').default(false);
      table.string('status', 12).default('active');
      table.text('source_ids_json').nullable();
      table.integer('revision').default(1);
      table.integer('recall_count').default(0);
      table.timestamp('recalled_at').nullable();
      table.timestamp('occurred_at');
      table.timestamp('created_at');
      table.timestamp('updated_at');
      table.index(['workspace_id', 'node_id', 'status', 'kind']);
      table.index(['subject_id', 'status']);
    });
  }

  async down() {
    await this.schema.dropTable('agent_bot_memories');
  }
}
