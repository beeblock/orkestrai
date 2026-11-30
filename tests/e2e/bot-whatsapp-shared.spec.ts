import { expect, test } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const labels = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8')) as Record<string, string>;

test('selects another workspace WhatsApp account without pairing, preserves its owner controls and refreshes revocation', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-wa-shared-ui-'));
  let workspaceId: string | undefined;
  let originId: string | undefined;
  const accountId = '00000000-0000-7000-8000-000000000010';
  const ownId = '00000000-0000-7000-8000-000000000011';
  let ownerName = 'Workspace de origem';
  const group = '55119999999-12345@g.us';
  let phase: 'connected' | 'paused' | 'offline' = 'connected';
  const commands: Record<string, any>[] = [];
  const originalSettings = (await (await request.get('/api/agent-room/settings')).json()).data;
  try {
    await mkdir(join(root, 'origin'));
    const origin = await request.post('/api/agent-room/workspaces', { data: { name: ownerName, workingDir: join(root, 'origin') } });
    expect(origin.ok()).toBe(true);
    originId = (await origin.json()).data.id;
    const created = await request.post('/api/agent-room/workspaces', { data: { name: 'Shared WhatsApp UI', workingDir: root } });
    expect(created.ok()).toBe(true);
    workspaceId = (await created.json()).data.id;
    const base = `/api/agent-room/workspaces/${workspaceId}`;
    const bot = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Studio', provider: 'codex', instructions: 'UI only; do not run models.' } } });
    expect(bot.ok()).toBe(true);
    const nodeId = (await bot.json()).data.id;
    await page.route(`**${base}/bots?connections=1`, route => route.fulfill({ json: { data: [
      { id: ownId, name: 'Conta local', state: 'connected', enabled: true, error: null, shared: false, ownerWorkspaceName: 'Shared WhatsApp UI', account: '5511888888888', usedBy: [{ workspaceId: 'another', workspaceName: 'Outro workspace' }], chats: [] },
      { id: accountId, name: 'Conta da equipe', state: phase, enabled: phase !== 'offline', error: phase === 'offline' ? 'WHATSAPP_RELINK_REQUIRED' : null, shared: true, ownerWorkspaceName: ownerName, account: '5511999999999', usedBy: [], chats: [{ id: group, name: 'Equipe' }] },
    ] } }));
    await page.route(`**${base}/bots?connectionId=*`, route => {
      const shared = new URL(route.request().url()).searchParams.get('connectionId') === accountId;
      return route.fulfill({ json: { data: { state: shared ? phase : 'connected', qr: null, error: shared && phase === 'offline' ? 'WHATSAPP_RELINK_REQUIRED' : null, shared } } });
    });
    await page.route(`**${base}/bots`, route => {
      if (route.request().method() !== 'POST') return route.continue();
      const input = route.request().postDataJSON(); commands.push(input);
      if (input.command === 'connect') return route.fulfill({ json: { data: { ...input.binding, id: crypto.randomUUID(), workspaceId, kind: 'whatsapp', enabled: true } } });
      return route.abort();
    });

    await page.goto(`/bots?workspace=${workspaceId}&bot=${nodeId}&tab=channels`);
    await page.locator('.bot-row').filter({ hasText: 'Studio' }).click();
    const whatsapp = page.getByTestId('bot-whatsapp');
    const selector = whatsapp.getByRole('combobox', { name: labels['bots.whatsapp_account'] });
    await selector.click();
    await expect(page.getByText(labels['bots.whatsapp_other_workspaces'], { exact: true })).toBeVisible();
    await page.getByRole('option').filter({ hasText: 'Conta da equipe' }).click();
    await expect(selector).toContainText('5511999999999');
    await expect(whatsapp.getByTestId('bot-whatsapp-shared')).toContainText(ownerName);
    await expect(whatsapp.getByRole('button', { name: labels['bots.disconnect'], exact: true })).toHaveCount(0);
    await expect(whatsapp.getByRole('img')).toHaveCount(0);
    if (process.env.BOT_UI_QA_OUTPUT) {
      const output = process.env.BOT_UI_QA_OUTPUT;
      await mkdir(output, { recursive: true });
      for (const dark of [true, false]) {
        const theme = dark ? 'orkestrai-dark' : 'orkestrai-light';
        expect((await request.put('/api/agent-room/settings', { data: { ...originalSettings, appTheme: theme } })).ok()).toBe(true);
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(page.locator('html')).toHaveAttribute('data-app-theme', theme);
        await selector.click();
        await page.screenshot({ path: join(output, `shared-accounts-${dark ? 'dark' : 'light'}.png`), fullPage: true });
        await page.keyboard.press('Escape');
      }
      await page.setViewportSize({ width: 390, height: 844 });
      const dimensions = await whatsapp.evaluate(element => ({ scroll: element.scrollWidth, client: element.clientWidth }));
      expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
      await page.screenshot({ path: join(output, 'shared-accounts-narrow.png'), fullPage: true });
      await page.setViewportSize({ width: 1280, height: 800 });
    }
    await whatsapp.getByRole('button', { name: labels['bots.whatsapp_add_chat'], exact: true }).click();
    await whatsapp.getByRole('textbox', { name: labels['bots.whatsapp_chat_id'], exact: true }).fill(group);
    await whatsapp.getByRole('textbox', { name: labels['bots.prefixes'], exact: true }).fill('#studio');
    ownerName = 'Origem da equipe';
    expect((await request.patch(`/api/agent-room/workspaces/${originId}`, { data: { name: ownerName } })).ok()).toBe(true);
    await expect(whatsapp.getByTestId('bot-whatsapp-shared')).toContainText(ownerName);
    await expect(whatsapp.getByRole('textbox', { name: labels['bots.whatsapp_chat_id'], exact: true })).toHaveValue(group);
    await expect(whatsapp.getByRole('textbox', { name: labels['bots.prefixes'], exact: true })).toHaveValue('#studio');
    await whatsapp.getByRole('button', { name: labels['bots.connect'], exact: true }).click();
    await expect.poll(() => commands.length).toBe(1);
    expect(commands[0]).toMatchObject({ command: 'connect', binding: { nodeId, integrationId: accountId, externalChatId: group, replyPrefixes: ['#studio'] } });

    phase = 'paused';
    expect((await request.post(`/api/agent-room/workspaces/${originId}/unload`)).ok()).toBe(true);
    await expect(whatsapp.getByRole('status')).toHaveText(labels['bots.whatsapp_paused']);
    await expect(whatsapp.getByRole('button', { name: labels['bots.whatsapp_add_chat'], exact: true })).toHaveCount(0);
    phase = 'connected';
    expect((await request.post(`/api/agent-room/workspaces/${originId}/load`)).ok()).toBe(true);
    await expect(whatsapp.getByRole('status')).toHaveText(labels['bots.connected']);
    phase = 'offline';
    ownerName = 'Origem atualizada';
    expect((await request.patch(`/api/agent-room/workspaces/${originId}`, { data: { name: ownerName } })).ok()).toBe(true);
    await expect(whatsapp.getByRole('alert')).toContainText(ownerName);
    await expect(whatsapp.getByRole('button', { name: labels['chat.profile_memory_retry'], exact: true })).toHaveCount(0);
    await expect(whatsapp.getByRole('img')).toHaveCount(0);
    expect(commands.map(command => command.command)).toEqual(['connect']);
    expect(new URL(page.url()).searchParams.get('workspace')).toBe(workspaceId);
  } finally {
    await request.put('/api/agent-room/settings', { data: originalSettings });
    if (workspaceId) await request.delete(`/api/agent-room/workspaces/${workspaceId}`);
    if (originId) await request.delete(`/api/agent-room/workspaces/${originId}`);
    await rm(root, { recursive: true, force: true });
  }
});
