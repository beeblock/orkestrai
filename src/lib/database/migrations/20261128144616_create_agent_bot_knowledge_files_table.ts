import { Migration } from '@beeblock/svelar/database';

export default class CreateAgentBotKnowledgeFilesTable extends Migration {
  async up() {
    await this.schema.createTable('agent_bot_knowledge_files', (table) => {
      table.uuid('id').primary();
      table.uuid('workspace_id').references('id', 'agent_workspaces').onDelete('cascade');
      table.uuid('node_id');
      table.string('name', 180);
      table.string('extension', 8);
      table.string('mime_type', 120);
      table.integer('size');
      table.string('sha256', 64);
      table.string('path', 300);
      table.string('status', 20).default('processing');
      table.string('failure', 40).nullable();
      table.integer('pages').nullable();
      table.integer('characters').default(0);
      table.boolean('partial').default(false);
      table.text('chunks_json').nullable();
      table.timestamp('created_at');
      table.timestamp('updated_at');
      table.uniqueIndex(['workspace_id', 'node_id', 'sha256']);
      table.index(['workspace_id', 'node_id', 'status']);
    });
  }

  async down() {
    await this.schema.dropTable('agent_bot_knowledge_files');
  }
}
