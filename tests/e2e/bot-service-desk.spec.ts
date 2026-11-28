import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** Requests tab and Usage card: real empty server state first, then deterministic fixtures. */
for (const locale of ['pt-BR', 'en', 'es']) {
  const labels = JSON.parse(await readFile(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as Record<string, string>;
  const text = (key: string, values: Record<string, string | number> = {}) => Object.entries(values).reduce((value, [name, replacement]) => value.replace(`{${name}}`, String(replacement)), labels[key]);
  test(`${locale} bot requests list, filters, detail, live refresh and usage windows`, async ({ page, request }) => {
    test.setTimeout(90_000);
    const root = await mkdtemp(join(tmpdir(), 'bot-service-desk-'));
    const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Service desk UI', workingDir: root } })).json()).data;
    const base = `/api/agent-room/workspaces/${workspace.id}`;
    const original = (await (await request.get('/api/agent-room/settings')).json()).data;
    try {
      expect((await request.put('/api/agent-room/settings', { data: { ...original, uiLanguage: locale } })).ok()).toBe(true);
      const created = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Desk', provider: 'codex', instructions: 'Owner rules', transport: 'structured' } } });
      expect(created.ok(), await created.text()).toBe(true);
      const bot = (await created.json()).data;

      // Real server: the migration exists, the read model answers and the bot starts empty.
      const empty = await request.post(`${base}/bots`, { data: { command: 'service_requests', nodeId: bot.id } });
      expect(empty.ok(), await empty.text()).toBe(true);
      expect((await empty.json()).data).toMatchObject({ items: [], nextCursor: null, redacted: false });
      const usage = await request.post(`${base}/bots`, { data: { command: 'usage', nodeId: bot.id } });
      expect((await usage.json()).data.windows.map((window: { window: string }) => window.window)).toEqual(['24h', '7d', '30d']);
      await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=requests`);
      await expect(page.getByTestId('bot-service-desk')).toContainText(labels['bots.requests_empty']);

      const now = Date.now(), iso = (age: number) => new Date(now - age).toISOString();
      const origin = { kind: 'customer', via: 'whatsapp', bindingId: '01955555-2222-7222-8222-222222222222', chatId: '5511999990000@s.whatsapp.net', sender: 'Maria' };
      const completed = { id: '01955555-0000-7000-8000-000000000001', origin, preview: 'Checkout fails with error 402', truncated: false, attachments: 1,
        workflow: { id: '01955555-0000-7000-8000-0000000000aa', name: 'Support' }, state: 'completed', stage: 2, stages: 2, startedAt: iso(600_000), updatedAt: iso(60_000), finishedAt: iso(60_000),
        result: { text: 'Fixed: the coupon service was down.', truncated: false, at: iso(60_000), delivery: 'sent', files: [{ name: 'report.pdf', path: 'generated/report.pdf', image: false }] }, redacted: false };
      const staged = { ...completed, id: '01955555-0000-7000-8000-000000000002', origin: { kind: 'owner', via: 'app', bindingId: null, chatId: null, sender: null },
        preview: '/bug export fails', attachments: 0, state: 'stage', stage: 1, finishedAt: null, result: null, startedAt: iso(120_000), updatedAt: iso(30_000) };
      const failed = { ...completed, id: '01955555-0000-7000-8000-000000000003', workflow: null, preview: 'Why was I charged twice?', attachments: 0, state: 'failed', stage: null, stages: null, result: null, finishedAt: iso(20_000) };
      let items: Array<Record<string, unknown>> = [completed, staged, failed];
      const detail = { ...staged, body: '/bug export fails', boardNodeId: null, failureNotice: null, answer: null,
        acknowledgment: { text: 'Received. I will investigate.', truncated: false, at: iso(110_000), delivery: 'in_app', files: [] },
        stageList: [
          { index: 1, agentId: '01955555-0000-7000-8000-0000000000b1', agentTitle: 'Investigator', taskId: '01955555-0000-7000-8000-0000000000c1', cardTitle: 'Desk · 1/2', cardStatus: 'doing', archived: false, acceptance: 'working', criteria: 'Reproduce before fixing.' },
          { index: 2, agentId: '01955555-0000-7000-8000-0000000000b2', agentTitle: 'Reviewer', taskId: null, cardTitle: null, cardStatus: null, archived: false, acceptance: 'not_started', criteria: null },
        ] };
      const windows = [
        { window: '24h', since: iso(86_400_000), conversations: 2, messagesIn: 3, messagesOut: 2, turns: 2, failedTurns: 0, reportedTurns: 0, inputTokens: null, outputTokens: null, cachedInputTokens: null, byKind: { owner: 1, public: 1, workflow_ack: 0, workflow: 0, routine: 0, group: 0, other: 0 } },
        { window: '7d', since: iso(7 * 86_400_000), conversations: 3, messagesIn: 9, messagesOut: 7, turns: 6, failedTurns: 1, reportedTurns: 4, inputTokens: 12_345, outputTokens: 678, cachedInputTokens: 9_000, byKind: { owner: 2, public: 2, workflow_ack: 1, workflow: 1, routine: 0, group: 0, other: 0 } },
        { window: '30d', since: iso(30 * 86_400_000), conversations: 3, messagesIn: 9, messagesOut: 7, turns: 6, failedTurns: 1, reportedTurns: 4, inputTokens: 12_345, outputTokens: 678, cachedInputTokens: 9_000, byKind: { owner: 2, public: 2, workflow_ack: 1, workflow: 1, routine: 0, group: 0, other: 0 } },
      ];
      await page.route(`**${base}/bots`, route => {
        const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
        if (body?.command === 'service_requests') return route.fulfill({ json: { data: { items: items.filter(item => body.filter === 'failed' ? item.state === 'failed' : true), nextCursor: null, scanned: items.length, redacted: false } } });
        if (body?.command === 'service_request') return route.fulfill({ json: { data: detail } });
        if (body?.command === 'usage') return route.fulfill({ json: { data: { nodeId: bot.id, generatedAt: iso(0), retentionDays: 90, firstRecordAt: iso(5 * 86_400_000), metered: true, windows } } });
        return route.continue();
      });
      await page.reload();
      const desk = page.getByTestId('bot-service-desk');
      const rows = desk.getByTestId('bot-service-request');
      await expect(rows).toHaveCount(3);
      await expect(rows.nth(0)).toContainText('Maria');
      await expect(rows.nth(0)).toContainText(labels['bots.request_state_completed']);
      await expect(rows.nth(0)).toContainText('Fixed: the coupon service was down.');
      await expect(rows.nth(1)).toContainText(text('bots.request_state_stage', { stage: 1, total: 2 }));
      await expect(rows.nth(1)).toContainText(labels['bots.requests_origin_owner']);
      await expect(rows.nth(2)).toContainText(labels['bots.requests_direct']);

      await desk.getByRole('radio', { name: labels['bots.requests_filter_failed'] }).click();
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAttribute('data-state', 'failed');
      await desk.getByRole('radio', { name: labels['bots.requests_filter_all'] }).click();
      await expect(rows).toHaveCount(3);

      await rows.nth(1).click();
      const sheet = page.getByTestId('bot-service-request-detail');
      await expect(sheet).toContainText('Investigator');
      await expect(sheet).toContainText(labels['bots.stage_working']);
      await expect(sheet).toContainText('Reproduce before fixing.');
      await expect(sheet).toContainText('Received. I will investigate.');
      await expect(sheet).toContainText(labels['bots.request_delivery_in_app']);
      await expect(sheet).toContainText(labels['bots.request_detail_no_answer']);
      await sheet.getByRole('button', { name: labels['bots.request_detail_open_chat'] }).click();
      await expect(page.getByRole('tab', { name: labels['bots.tab_chat'], exact: true })).toHaveAttribute('aria-selected', 'true');

      // Live: a channel frame for this bot refreshes the open list without a reload.
      await page.getByRole('tab', { name: labels['bots.tab_requests'], exact: true }).click();
      items = [{ ...failed, id: '01955555-0000-7000-8000-000000000004', preview: 'A new customer question', state: 'received', finishedAt: null, startedAt: iso(1_000) }, ...items];
      await page.evaluate(channel => window.dispatchEvent(new CustomEvent('orkestrai:channel-message', { detail: { type: 'channelMessage', channel } })), `dm:${bot.id}`);
      await expect(rows).toHaveCount(4);
      await expect(rows.first()).toContainText('A new customer question');

      await page.getByRole('tab', { name: labels['bots.tab_activity'], exact: true }).click();
      const card = page.getByTestId('bot-usage');
      await expect(card).toContainText(labels['bots.usage_title']);
      await expect(card.getByTestId('bot-usage-unknown')).toHaveText(labels['bots.usage_not_reported']);
      await card.getByRole('radio', { name: labels['bots.usage_window_7d'] }).click();
      await expect(card.getByTestId('bot-usage-unknown')).toHaveCount(0);
      await expect(card).toContainText(text('bots.usage_partial', { reported: 4, turns: 6 }));

      for (const width of [1100, 375]) {
        await page.setViewportSize({ width, height: 760 });
        await page.getByRole('tab', { name: labels['bots.tab_requests'], exact: true }).click();
        const fits = await page.locator('.bot-main').evaluate(element => element.scrollWidth <= element.clientWidth + 1);
        expect(fits).toBe(true);
      }
    } finally {
      await page.goto('about:blank');
      await request.put('/api/agent-room/settings', { data: original });
      await request.delete(base); await rm(root, { recursive: true, force: true });
    }
  });
}
