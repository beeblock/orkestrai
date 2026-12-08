import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const labels = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8')) as Record<string, string>;

test('getting started, settings index, field audiences and routine controls stay inside the bot', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'bot-getting-started-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Getting started', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  const original = (await (await request.get('/api/agent-room/settings')).json()).data;
  try {
    expect((await request.put('/api/agent-room/settings', { data: { ...original, uiLanguage: 'pt-BR' } })).ok()).toBe(true);
    const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Guia', provider: 'codex', instructions: 'Owner only.', publicRole: 'Public support role.' } } })).json()).data;
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}`);

    // The checklist counts what is already true and opens the tab of the next missing step.
    const checklist = page.getByTestId('bot-checklist');
    await expect(checklist).toContainText(labels['bots.checklist_progress'].replace('{done}', '1').replace('{total}', '3'));
    await checklist.getByRole('button', { name: new RegExp(`^${labels['bots.checklist_title']} \\d`) }).click();
    await expect(checklist.locator('li[data-done]')).toHaveCount(1);
    await expect(checklist.locator('li').filter({ hasText: labels['bots.checklist_channel'] })).toContainText(labels['bots.checklist_optional']);
    await checklist.getByRole('button', { name: labels['bots.checklist_talk'], exact: true }).click();
    await expect(page.getByRole('tab', { name: labels['bots.tab_chat'], exact: true })).toHaveAttribute('aria-selected', 'true');
    await checklist.locator('li').filter({ hasText: labels['bots.checklist_channel'] }).getByRole('button', { name: labels['bots.checklist_open'], exact: true }).click();
    await expect(page.getByRole('tab', { name: labels['bots.tab_channels'], exact: true })).toHaveAttribute('aria-selected', 'true');

    // Settings: every field names its audience, the index lists the sections, and access tiers are explained.
    await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByText(labels['bots.visibility_owner'], { exact: true })).toHaveCount(1);
    await expect(panel.getByText(labels['bots.visibility_everyone'], { exact: true })).toHaveCount(2);
    const index = page.getByRole('navigation', { name: labels['bots.settings_index'] });
    await expect(index.getByRole('button', { name: labels['bots.settings_public'], exact: true })).toBeVisible();
    await index.getByRole('button', { name: labels['bots.settings_owner'], exact: true }).click();
    await expect(panel.getByText(labels['bots.tier_customers_hint'], { exact: true })).toBeInViewport();

    // Routines: pause, resume and delete without opening Automations.
    const created = await request.post(`${base}/automations`, { data: { name: 'Resumo diário', triggerType: 'schedule', intervalMinutes: 60,
      actionType: 'prompt_agent', targetNodeId: bot.id, prompt: 'Fixture only.', enabled: true } });
    expect(created.ok(), await created.text()).toBe(true);
    await page.getByRole('tab', { name: labels['bots.tab_routines'], exact: true }).click();
    const routines = page.getByTestId('bot-routines');
    const toggle = routines.getByRole('switch', { name: labels['bots.routine_active'].replace('{name}', 'Resumo diário'), exact: true });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(routines.getByText(labels['bots.routine_paused'], { exact: true })).toBeVisible();
    await expect.poll(async () => (await (await request.get(`${base}/routines`)).json()).data.find((item: any) => item.name === 'Resumo diário')?.enabled).toBe(false);
    await toggle.click();
    await expect.poll(async () => (await (await request.get(`${base}/routines`)).json()).data.find((item: any) => item.name === 'Resumo diário')?.enabled).toBe(true);
    await routines.getByRole('button', { name: labels['bots.routine_delete'], exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: labels['bots.routine_delete'], exact: true }).click();
    await expect(routines.getByText('Resumo diário', { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await (await request.get(`${base}/routines`)).json()).data.some((item: any) => item.name === 'Resumo diário')).toBe(false);

    // Dismissing the checklist is remembered for this bot.
    await page.getByRole('tab', { name: labels['bots.tab_chat'], exact: true }).click();
    await checklist.getByRole('button', { name: labels['bots.checklist_dismiss'], exact: true }).click();
    await expect(checklist).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('bot-checklist')).toHaveCount(0);
  } finally {
    await page.goto('about:blank');
    await request.put('/api/agent-room/settings', { data: original });
    await request.delete(base); await rm(root, { recursive: true, force: true });
  }
});

test('bot groups edit their settings in a tab with a draft-bound save bar', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'bot-group-tabs-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Group tabs', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const ids: string[] = [];
    for (const title of ['Vendas', 'Suporte']) ids.push((await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title, provider: 'codex', instructions: 'UI only.' } } })).json()).data.id);
    const group = (await (await request.post(`${base}/bots`, { data: { command: 'group_create', settings: { title: 'Equipe', instructions: '', memberIds: ids, coordinatorId: ids[0] } } })).json()).data;
    await page.goto(`/bots?workspace=${workspace.id}&group=${group.id}`);
    await expect(page.getByTestId('bot-group-chat')).toBeVisible();
    await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
    const form = page.getByTestId('bot-group-form');
    const save = form.getByRole('button', { name: labels['bots.save'], exact: true });
    await expect(save).toBeDisabled();
    await form.locator('input[name=title]').fill('Equipe comercial');
    await expect(form.getByText(labels['bots.unsaved'], { exact: true })).toBeVisible();
    await save.click();
    await expect(form.getByText(labels['bots.unsaved'], { exact: true })).toHaveCount(0);
    await expect(page.locator('.bot-header')).toContainText('Equipe comercial');
    const saved = (await (await request.get(`${base}/bots`)).json()).data.groups.find((item: any) => item.id === group.id);
    expect(saved.title).toBe('Equipe comercial');
    expect(saved.revision).toBe(group.revision + 1);
    // A second save uses the revision returned by the first one, not a stale one.
    await form.locator('input[name=title]').fill('Equipe comercial BR');
    await save.click();
    await expect(page.locator('.bot-header')).toContainText('Equipe comercial BR');
  } finally { await request.delete(base); await rm(root, { recursive: true, force: true }); }
});

test('an untouched group editor follows a remote save and Discard reloads the current revision', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'bot-group-live-draft-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Group live draft', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Support', provider: 'codex', instructions: 'UI fixture.' } } })).json()).data;
    const settings = { title: 'Support team', instructions: 'Initial rules.', memberIds: [bot.id], coordinatorId: bot.id };
    const group = (await (await request.post(`${base}/bots`, { data: { command: 'group_create', settings } })).json()).data;
    await page.goto(`/bots?workspace=${workspace.id}&group=${group.id}`);
    await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
    const form = page.getByTestId('bot-group-form');
    expect((await request.post(`${base}/bots`, { data: { command: 'group_update', groupId: group.id, revision: group.revision, settings: { ...settings, title: 'Updated support team' } } })).ok()).toBe(true);
    await expect(form.locator('input[name=title]')).toHaveValue('Updated support team');
    await form.locator('textarea[name=instructions]').fill('Unsaved local rules.');
    expect((await request.post(`${base}/bots`, { data: { command: 'group_update', groupId: group.id, revision: group.revision + 1, settings: { ...settings, title: 'Newest team', instructions: 'Current shared rules.' } } })).ok()).toBe(true);
    await expect(page.locator('.bot-header')).toContainText('Newest team');
    await form.getByRole('button', { name: labels['bots.discard'], exact: true }).click();
    await expect(form.locator('textarea[name=instructions]')).toHaveValue('Current shared rules.');
    await form.locator('textarea[name=instructions]').fill('Reviewed current rules.');
    const committed = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().postDataJSON()?.command === 'group_update');
    await form.getByRole('button', { name: labels['bots.save'], exact: true }).click();
    expect((await committed).ok()).toBe(true);
  } finally { await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
});

test('the final bot settings index item stays selected at the end of the scroll range', async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const root = await mkdtemp(join(tmpdir(), 'bot-settings-index-end-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Settings index end', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Index support', provider: 'codex', instructions: 'UI fixture.' } } })).json()).data;
    await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=settings`);
    const index = page.getByRole('navigation', { name: labels['bots.settings_index'], exact: true });
    const last = index.getByRole('button', { name: labels['bots.remove'], exact: true });
    await last.click();
    const panel = page.getByRole('tabpanel', { name: labels['bots.tab_settings'], exact: true });
    await expect.poll(() => panel.evaluate(element => Math.abs(element.scrollHeight - element.clientHeight - element.scrollTop))).toBeLessThan(2);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(last).toHaveAttribute('aria-current', 'location');
    await page.getByRole('tab', { name: labels['bots.tab_routines'], exact: true }).click();
    await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
    await expect(last).toHaveAttribute('aria-current', 'location');
  } finally { await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
});
