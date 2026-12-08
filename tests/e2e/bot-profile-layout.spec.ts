import { expect, test, type Locator } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

for (const locale of ['pt-BR', 'en', 'es']) {
  const labels = JSON.parse(await readFile(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as Record<string, string>;
  test(`${locale} bot sections fit long account names and groups, and keep drafts across tabs`, async ({ page, request }) => {
    test.setTimeout(90_000);
    await page.clock.install();
    const root = await mkdtemp(join(tmpdir(), 'bot-profile-layout-'));
    const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Profile layout', workingDir: root } })).json()).data;
    const base = `/api/agent-room/workspaces/${workspace.id}`;
    const original = (await (await request.get('/api/agent-room/settings')).json()).data;
    const longAccount = 'ContaDeTrabalhoSemEspacos'.repeat(5);
    const group = '55119999999-123456789012345678901234567890@g.us';
    try {
      const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: {
        title: 'AssistantWithoutSpacesForLayoutTesting', provider: 'codex', instructions: `Keep all controls readable. https://example.com/${'reference'.repeat(70)}`,
      } } })).json()).data;
      await page.route(`**${base}/bots?connections=1`, route => route.fulfill({ json: { data: [{ id: '01955555-1111-7111-8111-111111111111', name: longAccount, enabled: true, state: 'connected', error: null, chats: [] }] } }));
      await page.route(`**${base}/bots?connectionId=*`, route => route.fulfill({ json: { data: { state: 'connected', qr: null, error: null } } }));
      await page.route(`**${base}/channel-bindings?*`, route => route.fulfill({ json: { data: [{ id: '01955555-2222-7222-8222-222222222222', workspaceId: workspace.id,
        nodeId: bot.id, kind: 'whatsapp', externalChatId: group, enabled: true, allowedSenders: [], replyPrefixes: ['#jarvis'], lastError: null, lastInboundAt: null }] } }));
      const workingSince = new Date(Date.now() - 4_000).toISOString();
      await page.route(`**${base}/control-center*`, route => route.fulfill({ json: { data: { workspaceId: workspace.id, counts: { working: 1 }, agents: [{
        nodeId: bot.id, title: bot.title, provider: 'codex', state: 'working', stateSince: workingSince, sessionAlive: true, lastAction: null,
      }] } } }));
      const main = page.locator('.bot-main');
      const tab = (key: string) => page.getByRole('tab', { name: labels[key], exact: true });
      const panel = page.getByRole('tabpanel');
      // Every visible control stays inside the main pane, without horizontal scrolling.
      const fits = async (scope: Locator) => {
        const sizes = await scope.evaluate(element => {
          const pane = element.getBoundingClientRect();
          const controls = [...element.querySelectorAll('button, input, textarea, form, [role=tab], .route-id')].filter(el => el.getClientRects().length);
          return { width: element.clientWidth, scrollWidth: element.scrollWidth, outside: controls.filter(el => {
            const r = el.getBoundingClientRect(); return r.left < pane.left - 1 || r.right > pane.right + 1;
          }).map(el => el.tagName + ':' + el.textContent?.slice(0, 35)) };
        });
        expect(sizes.scrollWidth, JSON.stringify(sizes)).toBeLessThanOrEqual(sizes.width + 1);
        expect(sizes.outside).toEqual([]);
      };
      for (const theme of ['light', 'dark']) {
        expect((await request.put('/api/agent-room/settings', { data: { ...original, uiLanguage: locale, appTheme: `orkestrai-${theme}` } })).ok()).toBe(true);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}`);
        const status = main.getByTestId('agent-profile-status');
        await expect(status).toContainText(labels['control_center.state_working']);
        const previousTime = await status.innerText();
        await page.clock.fastForward(2_000);
        await expect.poll(() => status.innerText(), { timeout: 4_000 }).not.toBe(previousTime);

        await tab('bots.tab_channels').click();
        await expect(page).toHaveURL(/tab=channels/);
        await expect(panel.getByTestId('bot-whatsapp')).toContainText(longAccount);
        await expect(panel.getByTestId('bot-route').locator('.route-id')).toContainText(group);
        await expect(panel.getByTestId('bot-route')).toContainText('#jarvis');
        for (const [width, height] of [[1440, 900], [1100, 800], [960, 600], [375, 600], [320, 600]]) {
          await page.setViewportSize({ width, height });
          await fits(main);
        }
        await tab('bots.tab_memory').click();
        await expect(panel.getByTestId('bot-long-memory')).toBeVisible();
        await fits(main);
        await tab('bots.tab_channels').click();
        await page.setViewportSize({ width: 1100, height: 800 });
        await panel.getByRole('button', { name: labels['bots.edit_route'], exact: true }).click();
        await expect(panel.getByRole('form', { name: labels['bots.edit_route'], exact: true })).toBeVisible();

        await tab('bots.tab_routines').click();
        const sentence = panel.getByRole('textbox', { name: labels['chat.routine_label'], exact: true });
        await sentence.fill('Keep this routine draft');
        await tab('bots.tab_flows').click();
        await expect(panel.getByTestId('bot-workflow-editor')).toBeVisible();
        await tab('bots.tab_settings').click();
        await expect(panel.getByTestId('bot-profile-form')).toBeVisible();
        await expect(panel.getByTestId('bot-safety-editor')).toBeVisible();
        for (const [width, height] of [[1100, 800], [375, 600], [320, 600]]) {
          await page.setViewportSize({ width, height }); await fits(main);
        }
        await page.setViewportSize({ width: 1100, height: 800 });
        await tab('bots.tab_routines').click();
        await expect(sentence).toHaveValue('Keep this routine draft');
        if (theme === 'light') {
          const saved = await request.post(`${base}/automations`, { data: { name: `Hourly fixture ${locale}`, triggerType: 'schedule', intervalMinutes: 60,
            actionType: 'prompt_agent', targetNodeId: bot.id, prompt: 'Fixture only; disabled.', enabled: false } });
          expect(saved.ok(), await saved.text()).toBe(true);
          await expect(panel.getByText(`Hourly fixture ${locale}`, { exact: true })).toBeVisible();
          await panel.getByRole('button', { name: labels['bots.routines_manage'], exact: true }).click();
          const overview = page.getByTestId('automation-workspace');
          await expect(overview.getByText(`Hourly fixture ${locale}`, { exact: true })).toBeVisible();
          const second = await request.post(`${base}/automations`, { data: { name: `Live fixture ${locale}`, triggerType: 'manual',
            actionType: 'prompt_agent', targetNodeId: bot.id, prompt: 'Fixture only; disabled.', enabled: false } });
          expect(second.ok(), await second.text()).toBe(true);
          await expect(overview.getByText(`Live fixture ${locale}`, { exact: true })).toBeVisible();
          // The fake clock installed above holds dialog exit timers, so close it with its button.
          await page.getByTestId('bot-automations-dialog').getByRole('button', { name: labels['ui.close'], exact: true }).click();
          await expect(overview).not.toBeVisible();
          await expect(panel.getByText(`Live fixture ${locale}`, { exact: true })).toBeVisible();
          await expect(sentence).toHaveValue('Keep this routine draft');
        }
        await page.setViewportSize({ width: 375, height: 720 });
        await tab('bots.tab_channels').click();
        await page.screenshot({ path: test.info().outputPath(`channels-${locale}-${theme}.png`) });
      }
    } finally {
      await page.goto('about:blank');
      await request.put('/api/agent-room/settings', { data: original });
      await request.delete(base); await rm(root, { recursive: true, force: true });
    }
  });
}
