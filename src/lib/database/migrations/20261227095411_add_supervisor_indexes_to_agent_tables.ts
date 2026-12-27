import { Connection, Migration } from '@beeblock/svelar/database';

/**
 * The supervisor asks these questions for every open card, every 15 seconds.
 * Without an index each one read the whole history and froze the Core.
 *
 * Raw SQL on purpose: the installed Svelar (0.7) silently ignores
 * `table.index()` on a table that already exists.
 */
const INDEXES = {
  agent_message_envelopes_from_node_history: 'agent_message_envelopes (from_node_id, created_at)',
  agent_message_envelopes_to_node_kind_history: 'agent_message_envelopes (to_node_id, kind, created_at)',
  agent_activity_events_node_task_history: 'agent_activity_events (node_id, task_id, created_at)',
};

export default class AddSupervisorIndexesToAgentTables extends Migration {
  async up() {
    for (const [name, target] of Object.entries(INDEXES)) await Connection.raw(`CREATE INDEX IF NOT EXISTS ${name} ON ${target}`);
  }

  async down() {
    for (const name of Object.keys(INDEXES)) await Connection.raw(`DROP INDEX IF EXISTS ${name}`);
  }
}
