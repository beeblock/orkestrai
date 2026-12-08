import { expect, test } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('memory CRUD and live changes in two tabs without starting a provider', async ({ page, context, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-memory-e2e-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Memory QA', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  const command = async (body: Record<string, unknown>) => {
    const response = await request.post(`${base}/bots`, { data: body });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).data;
  };
  const peer = await context.newPage();
  try {
    const bot = await command({ command: 'create', settings: { title: 'Memory QA', provider: 'codex', instructions: 'Help the owner.' } });
    for (const tab of [page, peer]) {
      await tab.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=memory`);
      await expect(tab.getByTestId('bot-long-memory')).toBeVisible();
      await expect(tab.getByTestId('bot-memory-stats')).toContainText('0 fatos');
    }
    const item = await command({ command: 'memory_create', nodeId: bot.id, kind: 'fact', title: 'Horário da loja', content: 'Abre às nove.' });
    for (const tab of [page, peer]) await expect(tab.getByTestId('bot-memory-item')).toContainText('Abre às nove.');
    await command({ command: 'memory_update', nodeId: bot.id, id: item.id, revision: item.revision, content: 'Abre às dez.' });
    for (const tab of [page, peer]) await expect(tab.getByTestId('bot-memory-item')).toContainText('Abre às dez.');
    await command({ command: 'memory_settings', nodeId: bot.id, settings: { enabled: false } });
    for (const tab of [page, peer]) await expect(tab.getByRole('switch', { name: 'Lembrar das conversas', exact: true })).toHaveAttribute('aria-checked', 'false');
    await command({ command: 'memory_settings', nodeId: bot.id, settings: { retentionDays: 90 } });
    expect((await command({ command: 'memory_overview', nodeId: bot.id })).settings).toEqual({ enabled: false, customers: true, retentionDays: 90 });
    await command({ command: 'memory_delete', nodeId: bot.id, id: item.id });
    for (const tab of [page, peer]) await expect(tab.getByTestId('bot-memory-item')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await peer.close(); await request.delete(base); await rm(root, { recursive: true, force: true }); }
});
