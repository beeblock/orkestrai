import { Migration } from '@beeblock/svelar/database';

export default class AddCanvasNotificationsToAgentChannelBindingsTable extends Migration {
  async up() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.boolean('canvas_notifications').default(false);
      table.integer('canvas_notification_revision').default(0);
    });
  }

  async down() {
    await this.schema.table('agent_channel_bindings', (table) => {
      table.dropColumn('canvas_notifications');
      table.dropColumn('canvas_notification_revision');
    });
  }
}
