import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { DOCS_PT } from '../../src/lib/i18n/docs/pt-BR.js';

for (const [locale, platform] of [['pt-BR', 'darwin'], ['en', 'win32'], ['es', 'linux']] as const) {
  test(`opens complete documentation from the top menu (${locale}, ${platform})`, async ({ page, request }) => {
    const labels = JSON.parse(await readFile(new URL(`../../messages/${locale}.json`, import.meta.url), 'utf8')) as Record<string, string>;
    const settings = (await (await request.get('/api/agent-room/settings')).json()).data;
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(platform => Object.assign(window, { orkestraiDesktop: { platform } }), platform);
    try {
      expect((await request.put('/api/agent-room/settings', { data: { ...settings, uiLanguage: locale } })).ok()).toBe(true);
      await page.goto('/bots');
      await page.getByTestId('topbar-more').click();
      await page.getByRole('menuitem', { name: labels['canvas.how_to_use'], exact: true }).click();
      await expect(page).toHaveURL(/\/docs$/);
      await expect(page.getByRole('heading', { name: labels['docs.heading'], exact: true })).toBeVisible();
      await expect(page.locator('#changelog details')).toHaveCount(DOCS_PT.changelog.length);
      await page.reload();
      await expect(page.locator('#changelog details')).toHaveCount(DOCS_PT.changelog.length);
      expect(errors).toEqual([]);
    } finally {
      await request.put('/api/agent-room/settings', { data: settings });
    }
  });
}
