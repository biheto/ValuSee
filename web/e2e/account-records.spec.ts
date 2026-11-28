import { expect, test } from '@playwright/test';
import { readCaptcha } from './captcha';
import { register } from './register';

const paths = ['saved-groups', 'monitors', 'purchases', 'extension/captures', 'notifications', 'reports',
  'comparisons', 'profile', 'notification-preferences', 'saved', 'dashboard', 'llm-config'];

test('账户记录分别读取，单项服务恢复后可在原页重试', async ({ page }) => {
  await register(page);
  const received = new Set<string>();
  page.on('response', response => {
    const path = new URL(response.url()).pathname.replace('/api/v1/shopping/', '');
    if (response.ok() && paths.includes(path)) received.add(path);
  });
  await page.goto('/?view=settings');
  await expect.poll(() => received.size).toBe(paths.length);
  await expect(page.locator('.records-warning')).toHaveCount(0);
  const token = await page.evaluate(() => localStorage.getItem('valuesee-token'));

  const route = '**/api/v1/shopping/reports';
  await page.route(route, r => r.fulfill({ status: 503, json: { detail: '服务暂时不可用' } }));
  await page.reload();
  const warning = page.locator('.records-warning');
  await expect(warning).toContainText('报告：服务暂时不可用');
  await expect(warning).not.toContainText('收藏');
  await expect(page.getByLabel('常用预算')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('valuesee-token'))).toBe(token);

  await page.unroute(route);
  await warning.getByRole('button', { name: '重新加载' }).click();
  await expect(warning).toHaveCount(0);
});

test('失效会话只提示重新登录，返回原页并恢复账户数据', async ({ page }) => {
  const email = await register(page);
  const token = await page.evaluate(() => localStorage.getItem('valuesee-token'));
  await page.goto('about:blank');
  await page.clock.install();
  const headers = { Authorization: 'Bearer ' + token };
  const sessions = await page.request.get('/api/v1/auth/sessions', { headers });
  const current = (await sessions.json()).find((s: {current: boolean}) => s.current);
  expect((await page.request.delete('/api/v1/auth/sessions/' + current.session_id, { headers })).ok()).toBeTruthy();
  const queries: string[] = [];
  page.on('request', r => {
    const path = new URL(r.url()).pathname.replace('/api/v1/shopping/', '');
    if (paths.includes(path)) queries.push(path);
  });
  await page.goto('/?view=saved');
  const warning = page.locator('.records-warning');
  await expect(warning).toContainText('登录已过期');
  expect(await page.evaluate(() => localStorage.getItem('valuesee-token'))).toBeNull();
  expect(new Set(queries)).toEqual(new Set(['saved-groups']));
  const probeCount = queries.length;
  await page.clock.fastForward(61_000);
  expect(queries).toHaveLength(probeCount);
  await expect(page.getByText('登录后即可查看这个账户的记录。')).toBeVisible();
  const challenge = page.waitForResponse(r => r.url().endsWith('/auth/captcha'));
  await warning.getByRole('button', { name: '重新登录' }).click();
  await expect(page).toHaveURL(/login\?redirect=.*saved/);
  await page.getByLabel('图形验证码输入').fill((await readCaptcha(page, challenge)).code);
  await page.getByLabel('邮箱', {exact:true}).fill(email);
  await page.getByLabel('密码', {exact:true}).fill('E2e-password-2026');
  await page.getByRole('button', {name:'登录', exact:true}).click();
  await expect(page).toHaveURL(/view=saved$/);
  await expect(page.locator('.records-warning')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('valuesee-token')))).toBe(true);
  await expect.poll(() => new Set(queries).size).toBe(paths.length);
});
