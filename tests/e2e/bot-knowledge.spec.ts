import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const copy = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8'));
const text = (key: string, values: Record<string, string> = {}) => Object.entries(values).reduce((value, [name, replacement]) => value.replace(`{${name}}`, replacement), copy[key] as string);
const FAQ = '# Acme FAQ\n\n## Garantia\nA garantia dura dois anos.\n\n## Trocas\nTrocas em até 30 dias com a nota fiscal.\n';

test('uploads, explains statuses, reprocesses and removes knowledge base files from Settings', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-knowledge-ui-'));
  const created = await request.post('/api/agent-room/workspaces', { data: { name: 'Bot knowledge UI', workingDir: root } });
  expect(created.ok()).toBe(true);
  const workspace = (await created.json()).data, base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const create = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Acme support', provider: 'codex', instructions: 'PRIVATE_OWNER_RULES', transport: 'structured' } } });
    expect(create.ok(), await create.text()).toBe(true);
    const bot = (await create.json()).data;
    await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=settings`);
    const card = page.getByTestId('bot-knowledge');
    await expect(card).toBeVisible();
    await expect(card.getByRole('heading', { name: copy['bots.knowledge_title'], exact: true })).toBeVisible();
    await expect(card.getByText(copy['bots.knowledge_privacy'], { exact: true })).toBeVisible();
    await expect(card.getByText(copy['bots.knowledge_empty'], { exact: true })).toBeVisible();

    const input = card.getByTestId('bot-knowledge-input');
    await input.setInputFiles([
      { name: 'FAQ.md', mimeType: 'text/markdown', buffer: Buffer.from(FAQ) },
      { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
      { name: 'chaves.txt', mimeType: 'text/plain', buffer: Buffer.from('api_key = sk-proj-abcdefghijklmnopqrstuvwxyz123456') },
    ]);
    await expect(card.getByRole('alert').filter({ hasText: text('bots.knowledge_error_type', { name: 'setup.exe' }) })).toBeVisible();
    const files = card.getByTestId('bot-knowledge-files');
    const faq = files.getByRole('listitem').filter({ hasText: 'FAQ.md' });
    await expect(faq.getByText(copy['bots.knowledge_status_ready'], { exact: true })).toBeVisible({ timeout: 20_000 });
    const keys = files.getByRole('listitem').filter({ hasText: 'chaves.txt' });
    await expect(keys.getByText(copy['bots.knowledge_status_failed'], { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(keys.getByText(copy['bots.knowledge_failure_secret'], { exact: true })).toBeVisible();
    await expect(keys.getByRole('button', { name: text('bots.knowledge_reprocess_named', { name: 'chaves.txt' }) })).toBeVisible();
    await expect(faq.getByRole('button', { name: text('bots.knowledge_reprocess_named', { name: 'FAQ.md' }) })).toHaveCount(0);
    await card.getByRole('button', { name: copy['bots.knowledge_dismiss'] }).click();
    await expect(card.getByRole('alert')).toHaveCount(0);

    // Drag and drop uses the same validated upload.
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(['# Horários\nSegunda a sexta, das 9h às 18h.'], 'horarios.md', { type: 'text/markdown' }));
      return transfer;
    });
    await card.getByTestId('bot-knowledge-drop').dispatchEvent('dragenter', { dataTransfer });
    await expect(card.getByText(copy['bots.knowledge_drop_active'], { exact: true })).toBeVisible();
    await card.getByTestId('bot-knowledge-drop').dispatchEvent('drop', { dataTransfer });
    await expect(files.getByRole('listitem').filter({ hasText: 'horarios.md' }).getByText(copy['bots.knowledge_status_ready'], { exact: true })).toBeVisible({ timeout: 20_000 });

    const search = await request.post(`${base}/bots`, { data: { command: 'knowledge_search', nodeId: bot.id, query: 'garantia' } });
    expect((await search.json()).data.results[0]).toMatchObject({ file: 'FAQ.md', section: 'Garantia' });

    await faq.getByRole('button', { name: text('bots.knowledge_remove_named', { name: 'FAQ.md' }) }).click();
    await expect(page.getByRole('alertdialog')).toContainText(text('bots.knowledge_remove_title', { name: 'FAQ.md' }));
    await page.getByRole('alertdialog').getByRole('button', { name: copy['bots.knowledge_remove'], exact: true }).click();
    await expect(files.getByRole('listitem').filter({ hasText: 'FAQ.md' })).toHaveCount(0);
    const listed = (await (await request.post(`${base}/bots`, { data: { command: 'knowledge_list', nodeId: bot.id } })).json()).data;
    expect(listed.files.map((file: { name: string }) => file.name).sort()).toEqual(['chaves.txt', 'horarios.md']);
    expect((await (await request.post(`${base}/bots`, { data: { command: 'knowledge_search', nodeId: bot.id, query: 'garantia' } })).json()).data.results).toEqual([]);
    await page.screenshot({ path: test.info().outputPath('bot-knowledge-settings.png') });
  } finally { await request.delete(base); await rm(root, { recursive: true, force: true }); }
});
