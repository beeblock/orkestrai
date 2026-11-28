import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const labels = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8')) as Record<string, string>;
const label = (key: string, values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), labels[key]);

async function workspaceWithBot(request: import('@playwright/test').APIRequestContext, name: string) {
  const root = await mkdtemp(join(tmpdir(), 'orkestrai-bot-controls-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name, workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  const created = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Suporte', provider: 'codex', instructions: 'UI test only; no model calls.' } } });
  expect(created.ok()).toBe(true);
  return { root, workspace, base, bot: (await created.json()).data };
}

test('tests a bot as a public customer without sending anything and stops workflows after the acknowledgment', async ({ page, request }) => {
  const f = await workspaceWithBot(request, 'Simulator UI');
  const sends: any[] = [];
  let resets = 0;
  const source = { id: '00000000-0000-7000-8000-0000000000a1', workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, authorKind: 'external', authorNodeId: null, kind: 'text',
    body: 'O checkout dá erro 402.', meta: { via: 'simulator', simulation: true, sender: 'Ana (teste)', bindingId: 'b' }, replyToId: null, answeredAt: null, createdAt: new Date().toISOString() };
  const ack = { ...source, id: '00000000-0000-7000-8000-0000000000a2', authorKind: 'agent', authorNodeId: f.bot.id, body: 'Olá! Vamos investigar o erro 402.', meta: { simulation: true, bindingId: 'b' }, replyToId: source.id };
  try {
    // The real pipeline is covered with SQLite in tests/feature/bot-simulator.test.ts; this checks the sheet.
    await page.route(`**${f.base}/bots`, route => {
      if (route.request().method() !== 'POST') return route.continue();
      const input = route.request().postDataJSON();
      if (input.command === 'simulator_send') { sends.push(input); return route.fulfill({ json: { data: { bindingId: 'b', ignored: input.prefix && !input.body.startsWith(input.prefix) ? 'prefix' : null } } }); }
      if (input.command === 'simulator_reset') { resets++; return route.fulfill({ json: { data: { reset: true } } }); }
      if (input.command !== 'simulator_transcript') return route.continue();
      const messages = resets || !sends.length ? [] : [source, ack];
      return route.fulfill({ json: { data: { bindingId: 'b', prefix: '', closed: null, ready: { structured: true, publicRole: true, publicWorkflows: 1 }, messages,
        runs: messages.length ? { [source.id]: { name: 'Suporte ao checkout', command: null, state: 'completed', simulation: 'dry_run', simulatedStop: true, acknowledged: true,
          stages: [{ index: 1, nodeId: 'n', title: 'Investigador', instructions: 'Investigar o erro relatado.', taskId: null }] } } : {},
        deliveries: messages.length ? { [ack.id]: 'accepted' } : {} } } });
    });
    await page.goto(`/bots?workspace=${f.workspace.id}&node=${f.bot.id}`);
    await page.getByTestId('bot-simulator-open').click();
    const sheet = page.getByTestId('bot-simulator');
    await expect(sheet).toContainText(labels['bots.simulator_badge']);
    await expect(sheet).toContainText(labels['bots.simulator_empty']);
    const composer = sheet.getByRole('textbox', { name: labels['bots.simulator_placeholder'], exact: true });
    await sheet.getByRole('textbox', { name: labels['bots.simulator_prefix'] }).fill('#suporte');
    await composer.fill('sem prefixo');
    await sheet.getByRole('button', { name: labels['bots.simulator_send'], exact: true }).click();
    await expect(sheet).toContainText(label('bots.simulator_ignored', { prefix: '#suporte' }));
    await sheet.getByRole('textbox', { name: labels['bots.simulator_prefix'] }).fill('');
    await composer.fill('O checkout dá erro 402.');
    await composer.press('Enter');
    await expect(sheet).toContainText(labels['bots.simulator_public_badge']);
    await expect(sheet).toContainText(label('bots.simulator_workflow', { name: 'Suporte ao checkout' }));
    await expect(sheet.getByTestId('bot-simulator-run')).toContainText(labels['bots.simulator_dry_run']);
    await expect(sheet.getByTestId('bot-simulator-run')).toContainText('Investigador');
    await expect(sheet).toContainText(labels['bots.simulator_shown_here']);
    expect(sends.at(-1)).toMatchObject({ command: 'simulator_send', nodeId: f.bot.id, runWorkflows: false });
    const run = sheet.getByRole('switch', { name: labels['bots.simulator_run_workflows'], exact: true });
    await run.click();
    await expect(sheet.getByRole('alert')).toContainText(labels['bots.simulator_run_workflows_warning']);
    await sheet.getByRole('button', { name: labels['bots.simulator_reset'], exact: true }).click();
    await expect(sheet).toContainText(labels['bots.simulator_empty']);
    expect(resets).toBe(1);
  } finally { await request.delete(f.base); await rm(f.root, { recursive: true, force: true }); }
});

test('saves business hours with its own save bar and keeps the draft-bound revision', async ({ page, request }) => {
  const f = await workspaceWithBot(request, 'Business hours UI');
  try {
    await page.goto(`/bots?workspace=${f.workspace.id}&node=${f.bot.id}&tab=settings`);
    const editor = page.getByTestId('bot-business-hours-editor');
    await expect(editor).toContainText(labels['bots.hours_title']);
    await editor.getByRole('switch', { name: labels['bots.hours_enabled'], exact: true }).click();
    await expect(editor).toContainText(labels['bots.unsaved']);
    await editor.getByRole('textbox', { name: labels['bots.hours_message'] }).fill('Estamos fechados agora. Respondemos às 9h.');
    const saved = page.waitForResponse(response => response.url().endsWith(`${f.base}/bots`) && response.request().method() === 'POST'
      && response.request().postDataJSON()?.command === 'business_hours_update');
    await editor.getByRole('button', { name: labels['bots.save'], exact: true }).click();
    const body = (await saved).request().postDataJSON();
    expect(body).toMatchObject({ nodeId: f.bot.id, revision: 0, settings: { enabled: true, outsideHours: 'notice', closedMessage: 'Estamos fechados agora. Respondemos às 9h.' } });
    await expect(editor).not.toContainText(labels['bots.unsaved']);
    const list = (await (await request.get(`${f.base}/bots`)).json()).data;
    expect(list.bots.find((bot: any) => bot.id === f.bot.id)).toMatchObject({ businessHoursRevision: 1, businessHours: { enabled: true } });
  } finally { await request.delete(f.base); await rm(f.root, { recursive: true, force: true }); }
});

test('takes over one conversation, replies personally and hands it back', async ({ page, request }) => {
  const f = await workspaceWithBot(request, 'Takeover UI');
  const binding = { id: '00000000-0000-7000-8000-0000000000b1', workspaceId: f.workspace.id, nodeId: f.bot.id, integrationId: '00000000-0000-7000-8000-0000000000b2',
    kind: 'whatsapp', externalChatId: '5511777777777@s.whatsapp.net', allowedSenders: [], replyPrefixes: [], enabled: true, lastError: null, lastInboundAt: null,
    createdAt: new Date().toISOString(), humanTakeoverAt: null as string | null, humanTakeoverId: null as string | null };
  const replies: string[] = [];
  try {
    await page.route(`**${f.base}/channel-bindings?*`, route => route.fulfill({ json: { data: [binding] } }));
    await page.route(`**${f.base}/bots`, route => {
      if (route.request().method() !== 'POST') return route.continue();
      const input = route.request().postDataJSON();
      if (input.command === 'conversation_takeover') {
        binding.humanTakeoverAt = input.enabled ? new Date().toISOString() : null; binding.humanTakeoverId = input.enabled ? 'take' : null;
        return route.fulfill({ json: { data: binding } });
      }
      if (input.command === 'conversation_reply') { replies.push(input.body); return route.fulfill({ json: { data: { id: 'r' } } }); }
      if (input.command !== 'conversation_messages') return route.continue();
      const base = { workspaceId: f.workspace.id, channel: `dm:${f.bot.id}`, kind: 'text', replyToId: null, answeredAt: null, createdAt: new Date().toISOString() };
      return route.fulfill({ json: { data: { binding, deliveries: replies.length ? { 'owner-1': 'accepted' } : {}, messages: [
        { ...base, id: 'in-1', authorKind: 'external', authorNodeId: null, body: 'Quero falar com uma pessoa', meta: { sender: 'Cliente', bindingId: binding.id } },
        ...replies.map(body => ({ ...base, id: 'owner-1', authorKind: 'owner', authorNodeId: null, body, meta: { bindingId: binding.id, humanReply: { version: 1 } } })),
      ] } } });
    });
    await page.goto(`/bots?workspace=${f.workspace.id}&node=${f.bot.id}&tab=channels`);
    const card = page.getByTestId('bot-route-takeover');
    await card.getByRole('button', { name: labels['bots.takeover_start'], exact: true }).click();
    const view = page.getByTestId('bot-takeover-view');
    await expect(view).toContainText('Quero falar com uma pessoa');
    await expect(view).toContainText(labels['bots.takeover_view_hint']);
    await view.getByRole('textbox', { name: labels['bots.takeover_placeholder'], exact: true }).fill('Olá, aqui é a Ana.');
    await view.getByRole('button', { name: labels['bots.takeover_send'], exact: true }).click();
    await expect(view).toContainText(labels['bots.takeover_sent']);
    expect(replies).toEqual(['Olá, aqui é a Ana.']);
    await page.keyboard.press('Escape');
    await expect(card).toContainText(labels['bots.takeover_active']);
    await card.getByRole('button', { name: labels['bots.takeover_release'], exact: true }).click();
    await expect(card.getByRole('button', { name: labels['bots.takeover_start'], exact: true })).toBeVisible();
  } finally { await request.delete(f.base); await rm(f.root, { recursive: true, force: true }); }
});
