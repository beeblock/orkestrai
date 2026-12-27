import { describe, expect, it } from 'vitest';
import { useSvelarTest } from '@beeblock/svelar/testing';
import { Connection } from '@beeblock/svelar/database';
import AddSupervisorIndexesToAgentTables from '$lib/database/migrations/20261227095411_add_supervisor_indexes_to_agent_tables.js';

// The supervisor repeats these reads for every open card; each must use its index, never scan the history.
const READS = {
  agent_message_envelopes_from_node_history:
    "SELECT * FROM agent_message_envelopes WHERE from_node_id = 'n' AND state IN ('queued','sent','delivered') AND created_at >= '2026' AND metadata_json LIKE '%ask%'",
  agent_message_envelopes_to_node_kind_history:
    "SELECT * FROM agent_message_envelopes WHERE workspace_id = 'w' AND to_node_id = 'n' AND kind = 'leader_supervision' ORDER BY created_at DESC, id DESC LIMIT 1",
  agent_activity_events_node_task_history:
    "SELECT * FROM agent_activity_events WHERE node_id = 'n' AND task_id = 't' ORDER BY created_at DESC LIMIT 50",
};
// Connection.raw returns no rows for EXPLAIN, so the plan is read from the driver.
const plan = async (sql: string) => JSON.stringify((await Connection.rawClient()).prepare(`EXPLAIN QUERY PLAN ${sql}`).all());

describe('supervisor indexes', () => {
  useSvelarTest({ refreshDatabase: true });

  it('serves each supervisor read from its index and removes them on rollback', async () => {
    const migration = new AddSupervisorIndexesToAgentTables();
    for (const [index, sql] of Object.entries(READS)) expect(await plan(sql)).toContain(index);
    await migration.down();
    for (const [index, sql] of Object.entries(READS)) expect(await plan(sql)).not.toContain(index);
    await migration.up();
    await migration.up();
    for (const [index, sql] of Object.entries(READS)) expect(await plan(sql)).toContain(index);
  });
});
