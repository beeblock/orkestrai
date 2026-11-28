import { Migration } from '@beeblock/svelar/database';

export default class AddBusinessHoursStateToAgentChannelBindingsTable extends Migration {
  async up() {
    await this.schema.table('agent_channel_bindings', (table) => {
      // The closed period (its next opening instant) that already received the fixed notice.
      table.string('closed_notice_period', 64).nullable();
      // Oldest message held for the next opening; null when nothing waits.
      table.timestamp('business_hours_held_since').nullable();
    });
  }

  async down() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.dropColumn('closed_notice_period');
      table.dropColumn('business_hours_held_since');
    });
  }
}
