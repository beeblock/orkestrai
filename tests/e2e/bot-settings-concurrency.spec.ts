import { expect, test } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const labels = JSON.parse(await readFile(new URL('../../messages/pt-BR.json', import.meta.url), 'utf8'));

for (const dirty of [true, false]) {
  test(`a ${dirty ? 'dirty' : 'clean'} settings page preserves a phone-control revocation from another editor`, async ({ page, request }) => {
    const root = await mkdtemp(join(tmpdir(), 'bot-policy-concurrency-'));
    const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Policy concurrency', workingDir: root } })).json()).data;
    const base = `/api/agent-room/workspaces/${workspace.id}`;
    try {
      const response = await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Concurrent support', provider: 'codex', instructions: 'Private owner rules.' } } });
      expect(response.ok(), await response.text()).toBe(true);
      const bot = (await response.json()).data;
      await page.route(`**${base}/bots?providerId=*`, route => route.fulfill({ json: { data: { installed: true, models: [], efforts: [] } } }));
      await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=settings`);
      const form = page.getByTestId('bot-safety-editor');
      const phone = form.getByRole('switch', { name: labels['bots.owner_phone_access'], exact: true });
      await expect(phone).toBeChecked();
      if (dirty) await form.locator('textarea[name=publicKnowledge]').fill('Unsaved local reference.');
      const refreshed = page.waitForResponse(async result => {
        if (!result.url().endsWith(`${base}/bots`) || result.request().method() !== 'GET') return false;
        const json = await result.json();
        return json.data?.bots?.some((item: any) => item.id === bot.id && item.safetyRevision === 1);
      });
      const revoked = await request.post(`${base}/bots`, { data: { command: 'safety_update', nodeId: bot.id, revision: bot.safetyRevision,
        settings: { ...bot.safety, ownerMessages: false, publicKnowledge: 'Newer shared reference.' } } });
      expect(revoked.ok(), await revoked.text()).toBe(true); await refreshed;
      if (dirty) {
        const failed = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST' && result.request().postDataJSON()?.command === 'safety_update');
        await form.getByRole('button', { name: labels['bots.save'], exact: true }).click();
        const rejected = await failed;
        expect(rejected.ok(), 'A stale policy draft must not borrow the fresh revision and undo a revocation.').toBe(false);
        await expect(form.getByRole('alert').filter({ hasText: labels['bots.safety_conflict'] })).toBeVisible();
        await expect(form.locator('textarea[name=publicKnowledge]')).toHaveValue('Unsaved local reference.');
        await form.getByRole('button', { name: labels['bots.discard'], exact: true }).click();
      }
      await expect(phone).not.toBeChecked();
      await expect(form.locator('textarea[name=publicKnowledge]')).toHaveValue('Newer shared reference.');
      await form.locator('textarea[name=publicKnowledge]').fill('Reviewed shared reference.');
      const saved = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST' && result.request().postDataJSON()?.command === 'safety_update');
      await form.getByRole('button', { name: labels['bots.save'], exact: true }).click();
      expect((await saved).ok()).toBe(true);
      const current = (await (await request.get(`${base}/bots`)).json()).data.bots.find((item: any) => item.id === bot.id);
      expect(current.safety.ownerMessages).toBe(false);
      expect(current.safety.publicKnowledge).toBe('Reviewed shared reference.');
    } finally { await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
  });
}

test('a mounted model form adopts the native execution required by a workflow saved in another tab', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'bot-workflow-settings-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Workflow settings', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const worker = (await (await request.post(`${base}/nodes`, { data: { type: 'terminal', title: 'Reviewer', payload: { provider: 'codex', command: '/bin/cat' } } })).json()).data;
    const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Legacy terminal bot', provider: 'codex', instructions: 'Owner rules.', transport: 'terminal' } } })).json()).data;
    await page.route(`**${base}/bots?providerId=*`, route => route.fulfill({ json: { data: { installed: true, models: [], efforts: [] } } }));
    await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=settings`);
    const profile = page.getByTestId('bot-profile-form');
    await expect(profile.getByRole('radio', { name: labels['bots.terminal'], exact: true })).toHaveAttribute('aria-checked', 'true');
    await profile.locator('textarea[name=instructions]').fill('Keep these unsaved owner rules.');
    await page.getByRole('tab', { name: labels['bots.tab_flows'], exact: true }).click();
    const flows = page.getByTestId('bot-flows-form');
    await flows.getByRole('button', { name: labels['bots.flows_support_start'], exact: true }).click();
    const updated = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST');
    await flows.getByRole('button', { name: labels['bots.save'], exact: true }).click();
    expect((await updated).ok()).toBe(true);
    await expect(flows.getByText(labels['bots.unsaved'], { exact: true })).toHaveCount(0);
    await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
    await expect(profile.getByRole('radio', { name: 'Codex App Server', exact: true })).toHaveAttribute('aria-checked', 'true');
    await expect(profile.getByRole('radio', { name: labels['bots.terminal'], exact: true })).toBeDisabled();
    await expect(profile.locator('textarea[name=instructions]')).toHaveValue('Keep these unsaved owner rules.');
    const submitted = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST' && result.request().postDataJSON()?.command === 'update');
    await profile.getByRole('button', { name: labels['bots.save'], exact: true }).click();
    const committed = await submitted; expect(committed.ok()).toBe(true);
    expect(committed.request().postDataJSON().settings).toEqual({ instructions: 'Keep these unsaved owner rules.' });
    const saved = (await (await request.get(`${base}/bots`)).json()).data.bots.find((item: any) => item.id === bot.id);
    expect(saved.instructions).toBe('Keep these unsaved owner rules.');
    expect(saved.workflows[0].steps[0].nodeId).toBe(worker.id);
  } finally { await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
});

for (const kind of ['profile', 'safety']) {
  test(`${kind} fields preserve submitted text while a save is still pending`, async ({ page, request }) => {
    const root = await mkdtemp(join(tmpdir(), 'bot-pending-save-'));
    const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Pending bot save', workingDir: root } })).json()).data;
    const base = `/api/agent-room/workspaces/${workspace.id}`;
    let release = () => {};
    try {
      const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Pending save', provider: 'codex', instructions: 'Initial instructions.' } } })).json()).data;
      await page.route(`**${base}/bots?providerId=*`, route => route.fulfill({ json: { data: { installed: true, models: [], efforts: [] } } }));
      await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=settings`);
      const form = page.getByTestId(kind === 'profile' ? 'bot-profile-form' : 'bot-safety-editor');
      const input = form.locator(`textarea[name=${kind === 'profile' ? 'instructions' : 'publicKnowledge'}]`);
      await input.fill('Keep this submitted text.');
      const command = kind === 'profile' ? 'update' : 'safety_update';
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route(`**${base}/bots`, async route => {
        if (route.request().method() === 'POST' && route.request().postDataJSON()?.command === command) await gate;
        await route.continue();
      });
      const received = page.waitForRequest(result => result.url().endsWith(`${base}/bots`) && result.method() === 'POST' && result.postDataJSON()?.command === command);
      const completed = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST' && result.request().postDataJSON()?.command === command);
      await form.getByRole('button', { name: labels['bots.save'], exact: true }).click(); await received;
      // Either keep the submitted fields stable or preserve a newer draft.
      // An enabled editor must never accept text and then silently discard it.
      let expected = 'Keep this submitted text.';
      const blocked = await input.isDisabled() || await input.evaluate(element => Boolean(element.closest('[inert]')));
      if (!blocked) { expected = 'Later unsaved correction.'; await input.fill(expected); }
      release(); expect((await completed).ok()).toBe(true);
      if (expected === 'Keep this submitted text.') await expect(form.getByText(labels['bots.unsaved'], { exact: true })).toHaveCount(0);
      await expect.poll(() => input.evaluate(element => Boolean(element.closest('[inert]')))).toBe(false);
      await expect(input).toBeEnabled(); await expect(input).toHaveValue(expected);
    } finally { release(); await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
  });
}

for (const kind of ['profile', 'safety']) for (const returnToOriginal of [false, true]) {
  test(`a delayed ${kind} save preserves a newer draft ${returnToOriginal ? 'after returning to the same bot' : 'in another bot'}`, async ({ page, request }) => {
    const root = await mkdtemp(join(tmpdir(), 'bot-switch-save-'));
    const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Switch during save', workingDir: root } })).json()).data;
    const base = `/api/agent-room/workspaces/${workspace.id}`;
    let release = () => {};
    try {
      const bots = [];
      for (const title of ['First support', 'Second support']) bots.push((await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title, provider: 'codex', instructions: 'UI fixture.' } } })).json()).data);
      await page.route(`**${base}/bots?providerId=*`, route => route.fulfill({ json: { data: { installed: true, models: [], efforts: [] } } }));
      await page.goto(`/bots?workspace=${workspace.id}&node=${bots[0].id}&tab=settings`);
      const form = page.getByTestId(kind === 'profile' ? 'bot-profile-form' : 'bot-safety-editor');
      const input = form.locator(`textarea[name=${kind === 'profile' ? 'instructions' : 'publicKnowledge'}]`);
      const command = kind === 'profile' ? 'update' : 'safety_update';
      await input.fill('First submitted settings.');
      const gate = new Promise<void>(resolve => { release = resolve; });
      await page.route(`**${base}/bots`, async route => {
        if (route.request().method() === 'POST' && route.request().postDataJSON()?.command === command) await gate;
        await route.continue();
      });
      const received = page.waitForRequest(result => result.url().endsWith(`${base}/bots`) && result.method() === 'POST' && result.postDataJSON()?.command === command);
      const completed = page.waitForResponse(result => result.url().endsWith(`${base}/bots`) && result.request().method() === 'POST' && result.request().postDataJSON()?.command === command);
      await form.getByRole('button', { name: labels['bots.save'], exact: true }).click(); await received;
      await page.locator('.bot-list button').filter({ hasText: 'Second support' }).click();
      if (returnToOriginal) await page.locator('.bot-list button').filter({ hasText: 'First support' }).click();
      await page.getByRole('tab', { name: labels['bots.tab_settings'], exact: true }).click();
      await input.fill('Newer unsaved settings draft.');
      const refreshed = page.waitForResponse(async result => {
        if (!result.url().endsWith(`${base}/bots`) || result.request().method() !== 'GET') return false;
        return (await result.json()).data?.bots?.some((item: any) => item.id === bots[0].id && (kind === 'profile' ? item.instructions === 'First submitted settings.' : item.safetyRevision === 1));
      });
      release(); expect((await completed).ok()).toBe(true); await refreshed;
      // Let the awaited refresh commit its keyed DOM update before checking the draft.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(input).toHaveValue('Newer unsaved settings draft.');
      await expect(form.getByText(labels['bots.unsaved'], { exact: true })).toBeVisible();
    } finally { release(); await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
  });
}

test('a failed routines fetch offers retry without claiming that the bot has no routines', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'bot-routines-retry-'));
  const workspace = (await (await request.post('/api/agent-room/workspaces', { data: { name: 'Routine recovery', workingDir: root } })).json()).data;
  const base = `/api/agent-room/workspaces/${workspace.id}`;
  try {
    const bot = (await (await request.post(`${base}/bots`, { data: { command: 'create', settings: { title: 'Routine recovery', provider: 'codex', instructions: 'UI fixture.' } } })).json()).data;
    expect((await request.post(`${base}/automations`, { data: { name: 'Existing daily report', triggerType: 'manual', actionType: 'prompt_agent', targetNodeId: bot.id, prompt: 'Disabled fixture.', enabled: false } })).ok()).toBe(true);
    let unavailable = true;
    await page.route(`**${base}/routines`, route => unavailable ? route.fulfill({ status: 500, json: { error: 'Fixture unavailable' } }) : route.continue());
    await page.goto(`/bots?workspace=${workspace.id}&node=${bot.id}&tab=routines`);
    const panel = page.getByTestId('bot-routines');
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(panel.getByText(labels['chat.profile_routines_empty'], { exact: true })).toHaveCount(0);
    unavailable = false;
    await panel.getByRole('button', { name: labels['chat.load_retry'], exact: true }).click();
    await expect(panel.getByText('Existing daily report', { exact: true })).toBeVisible();
    await expect(panel.getByRole('alert')).toHaveCount(0);
  } finally { await page.goto('about:blank'); await request.delete(base); await rm(root, { recursive: true, force: true }); }
});
