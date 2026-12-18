import { expect, test } from '@playwright/test';

test('admin GEO console displays site readiness and runs visibility probes', async ({ page, request }) => {
  const apiBase = `http://127.0.0.1:${process.env.E2E_API_PORT || 8101}`;

  const robotsResp = await request.get(`${apiBase}/robots.txt`);
  expect(robotsResp.status()).toBe(200);
  expect(await robotsResp.text()).toContain('OAI-SearchBot');

  const llmsResp = await request.get(`${apiBase}/llms.txt`);
  expect(llmsResp.status()).toBe(200);
  expect(llmsResp.headers()['content-type']).toContain('text/markdown');
  expect(await llmsResp.text()).toContain('# ValuSee 见值');

  const sitemapResp = await request.get(`${apiBase}/sitemap.xml`);
  expect(sitemapResp.status()).toBe(200);
  expect(await sitemapResp.text()).toContain('<urlset');

  await page.goto('/admin');
  await expect(page.getByRole('button', { name: 'GEO 优化' })).toBeVisible();
  await page.getByRole('button', { name: 'GEO 优化' }).click();

  await expect(page.getByText('站点 GEO 基础设施检查')).toBeVisible();
  await expect(page.getByText('内容与网页 GEO 可引用度体检（Princeton GEO 6 维评分）')).toBeVisible();
  await expect(page.getByText('多引擎 GEO 可见度、PAWC 与信源缺口监测')).toBeVisible();

  const uniquePrompt = `27英寸 4K USB-C 显示器同款比价 ${Date.now()}`;
  await page.getByPlaceholder(/买前真实提问 Prompt/).fill(uniquePrompt);
  const savePromise = page.waitForResponse((res) => res.url().includes('/api/v1/admin/geo/targets') && res.request().method() === 'POST');
  await page.getByTitle('新增监测 Prompt').click();
  expect((await savePromise).status()).toBe(200);

  const row = page.locator('.admin-row', { hasText: uniquePrompt }).first();
  await expect(row).toBeVisible();

  const probePromise = page.waitForResponse((res) => res.url().includes('/probe') && res.request().method() === 'POST');
  await row.getByTitle('立即执行可见度探测').click();
  expect((await probePromise).status()).toBe(200);

  await expect(page.getByText('分引擎执行结果')).toBeVisible();
  await expect(page.getByText(/valuesee_site · ok/)).toBeVisible();
});

test('storefront shows release update notification, expands highlights, and persists dismissal', async ({ page }) => {
  await page.goto('/');
  const notice = page.getByLabel('版本更新通知');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('导购与分享体验升级');

  await notice.getByRole('button', { name: '更新详情' }).click();
  await expect(notice).toContainText('小值导购回答补充了更清晰的来源核验信息');
  await expect(notice).not.toContainText('llms.txt');
  await expect(notice).not.toContainText('sitemap.xml');
  await expect(notice).not.toContainText('JSON-LD');

  await notice.getByRole('button', { name: '关闭更新通知' }).click();
  await expect(notice).toHaveCount(0);

  await page.reload();
  await expect(page.getByLabel('版本更新通知')).toHaveCount(0);
});
