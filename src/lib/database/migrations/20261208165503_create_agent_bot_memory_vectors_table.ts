import { Migration } from '@beeblock/svelar/database';

/** Meaning vectors of bot memories for local semantic search; recomputed when a memory's text changes. */
export default class CreateAgentBotMemoryVectorsTable extends Migration {
  async up() {
    await this.schema.createTable('agent_bot_memory_vectors', (table) => {
      table.uuid('memory_id').primary().references('id', 'agent_bot_memories').onDelete('cascade');
      table.uuid('workspace_id').references('id', 'agent_workspaces').onDelete('cascade');
      table.uuid('node_id');
      table.string('model', 80);
      table.integer('dimensions');
      table.blob('vector');
      table.string('content_hash', 64);
      table.timestamp('created_at');
      table.index(['workspace_id', 'node_id', 'model']);
    });
  }

  async down() {
    await this.schema.dropTable('agent_bot_memory_vectors');
  }
}
