import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const copy = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8'));

test('exports a bot from Settings and imports it into another workspace with agents mapped by title', async ({ page, request }) => {
  const roots = await Promise.all([mkdtemp(join(tmpdir(), 'orkestrai-bot-export-')), mkdtemp(join(tmpdir(), 'orkestrai-bot-import-'))]);
  const [source, target] = await Promise.all(roots.map(async (root, index) =>
    (await (await request.post('/api/agent-room/workspaces', { data: { name: index ? 'Bot import QA' : 'Bot export QA', workingDir: root } })).json()).data));
  const sourceBase = `/api/agent-room/workspaces/${source.id}`, targetBase = `/api/agent-room/workspaces/${target.id}`;
  const agent = async (base: string, title: string) => (await (await request.post(`${base}/nodes`, { data: { type: 'terminal', title,
    payload: { provider: 'codex', command: '/bin/cat', args: [] } } })).json()).data;
  try {
    const [investigate, validate] = [await agent(sourceBase, 'Investigate'), await agent(sourceBase, 'Validate')];
    const bot = (await (await request.post(`${sourceBase}/bots`, { data: { command: 'create', settings: { title: 'Atendente', provider: 'codex', instructions: 'PRIVATE_OWNER_RULES', publicRole: 'Suporte público.' } } })).json()).data;
    const updated = await request.post(`${sourceBase}/bots`, { data: { command: 'update', nodeId: bot.id, settings: { workflows: [{ name: 'Suporte', trigger: '/bug', acknowledgment: 'Recebido.',
      steps: [{ nodeId: investigate.id, instructions: 'Investigue.' }, { nodeId: validate.id, instructions: 'Valide.' }] }] } } });
    expect(updated.ok(), await updated.text()).toBe(true);

    await page.goto(`/bots?workspace=${source.id}&node=${bot.id}&tab=settings`);
    const card = page.getByTestId('bot-export-card');
    await expect(card).toContainText(copy['bots.export_private']);
    const download = page.waitForEvent('download');
    await card.getByRole('button', { name: copy['bots.export_download'] }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('atendente.orkestrai-bot.json');
    const path = join(roots[0], 'downloaded.orkestrai-bot.json');
    await file.saveAs(path);
    const sheet = JSON.parse(await readFile(path, 'utf8'));
    expect(sheet).toMatchObject({ format: 'orkestrai-bot', schemaVersion: 1, title: 'Atendente', instructions: 'PRIVATE_OWNER_RULES' });
    expect(JSON.stringify(sheet)).not.toContain(investigate.id);

    // Only "Investigate" exists in the target workspace: "Validate" needs an explicit choice.
    const reviewer = await agent(targetBase, 'Reviewer');
    await agent(targetBase, 'Investigate');
    await page.goto(`/bots?workspace=${target.id}`);
    await page.getByRole('button', { name: copy['bots.create'], exact: true }).first().click();
    await page.getByTestId('bot-import-input').setInputFiles(path);
    const preview = page.getByTestId('bot-import-preview');
    await expect(preview).toBeVisible();
    await expect(page.getByTestId('bot-import-included')).toContainText(copy['bots.import_private_badge']);
    await preview.getByTestId('bot-import-title').fill('Atendente da turma');
    const create = preview.getByTestId('bot-import-create');
    const flows = page.getByTestId('bot-import-workflows');
    await expect(flows).toContainText(copy['bots.import_agent_missing']);
    await expect(create).toBeDisabled();
    await flows.getByRole('combobox', { name: copy['bots.import_agent_label'].replace('{title}', 'Validate') }).click();
    await page.getByRole('option', { name: 'Reviewer', exact: true }).click();
    await expect(create).toBeEnabled();
    const saved = page.waitForResponse(response => response.url().endsWith(`${targetBase}/bots`) && response.request().method() === 'POST');
    await create.click();
    const response = await saved;
    expect(response.ok(), await response.text()).toBe(true);
    const imported = (await response.json()).data;
    expect(imported).toMatchObject({ title: 'Atendente da turma', instructions: 'PRIVATE_OWNER_RULES', imported: { workflows: 1, omittedWorkflows: 0 } });
    expect(imported.workflows[0].steps[1].nodeId).toBe(reviewer.id);
    await expect(preview).not.toBeVisible();
  } finally {
    await Promise.all([request.delete(sourceBase), request.delete(targetBase)]);
    await Promise.all(roots.map(root => rm(root, { recursive: true, force: true })));
  }
});

test('rejects a file from a newer version and leaves workflows out in a workspace without agents', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-import-empty-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Bot import empty QA', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  const sheet = { format: 'orkestrai-bot', schemaVersion: 1, title: 'Ficha', instructions: 'Ajude.', workflows: [{ trigger: '/go', acknowledgment: 'Ok', steps: [{ agent: 'Worker', instructions: 'Faça.' }] }] };
  try {
    await page.goto(`/bots?workspace=${workspace.id}`);
    await page.getByRole('button', { name: copy['bots.create'], exact: true }).first().click();
    const input = page.getByTestId('bot-import-input');
    await input.setInputFiles({ name: 'newer.orkestrai-bot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...sheet, schemaVersion: 2 })) });
    await expect(page.getByTestId('bot-preset-picker')).toContainText(copy['bots.import_newer_version']);
    await input.setInputFiles({ name: 'sheet.orkestrai-bot.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sheet)) });
    await expect(page.getByTestId('bot-import-no-agents')).toBeVisible();
    const saved = page.waitForResponse(response => response.url().endsWith(`${base}/bots`) && response.request().method() === 'POST');
    await page.getByTestId('bot-import-create').click();
    const imported = (await (await saved).json()).data;
    expect(imported.imported).toEqual({ workflows: 0, omittedWorkflows: 1 });
  } finally { await request.delete(base); await rm(root, { recursive: true, force: true }); }
});
