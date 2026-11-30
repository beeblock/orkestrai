import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const labels = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8')) as Record<string, string>;

test('the ordinary bot conversation keeps the named review reason beside a classified safety failure', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-review-reason-ui-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Review notice UI', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const created = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Review notice', provider: 'codex', instructions: 'UI only; no model calls.' } } });
    expect(created.ok()).toBe(true);
    const bot = (await created.json()).data;
    const message = { id: crypto.randomUUID(), workspaceId: workspace.id, channel: `dm:${bot.id}`, authorKind: 'external', authorNodeId: null,
      body: 'Preciso de ajuda com meu pedido.', replyToId: null, kind: 'chat', createdAt: new Date().toISOString(),
      meta: { modelFailure: 'turn', modelFailureKind: 'safety', modelFailureCode: 'BOT_PUBLIC_OUTPUT_BLOCKED', publicReview: { blocked: true, violation: 'role_rule' } } };
    const url = `${base}/channels/${encodeURIComponent(`dm:${bot.id}`)}/messages`;
    await page.route(`**${url}*`, route => route.fulfill({ json: { data: [message] } }));
    await page.goto(`/bots?workspace=${workspace.id}&bot=${bot.id}`);
    await page.locator('.bot-row').filter({ hasText: bot.title }).click();
    const conversation = page.getByTestId('agent-chat-face');
    await expect(conversation).toContainText(labels['bots.failure_safety']);
    await expect(conversation).toContainText(labels['bots.review_violation_role_rule']);
    // A later connection failure must not reuse a category left by an older review.
    message.meta.modelFailureKind = 'connection';
    message.meta.modelFailureCode = 'ECONNRESET';
    await page.reload();
    await expect(conversation).toContainText(labels['bots.failure_connection']);
    await expect(conversation).not.toContainText(labels['bots.review_violation_role_rule']);
  } finally {
    await request.delete(base);
    await rm(root, { recursive: true, force: true });
  }
});
