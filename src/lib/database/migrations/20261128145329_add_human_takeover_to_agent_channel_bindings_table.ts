import { Migration } from '@beeblock/svelar/database';

export default class AddHumanTakeoverToAgentChannelBindingsTable extends Migration {
  async up() {
    await this.schema.table('agent_channel_bindings', (table) => {
      // While set, the owner answers this chat personally: no model turn, no automatic reply.
      table.timestamp('human_takeover_at').nullable();
      table.uuid('human_takeover_id').nullable();
    });
  }

  async down() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.dropColumn('human_takeover_at');
      table.dropColumn('human_takeover_id');
    });
  }
}
