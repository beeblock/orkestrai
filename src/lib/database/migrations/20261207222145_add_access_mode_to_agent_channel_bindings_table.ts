import { Migration } from '@beeblock/svelar/database';

/** Who may use a bot in a chat: everyone as customers, or only people the owner approved (full access). */
export default class AddAccessModeToAgentChannelBindingsTable extends Migration {
  async up() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.string('access_mode').default('customers');
    });
  }

  async down() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.dropColumn('access_mode');
    });
  }
}
