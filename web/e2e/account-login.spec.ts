import { expect, test } from '@playwright/test';

test('switching from a saved session uses the current login challenge and returns to the original page', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('session-fixture')) {
      localStorage.setItem('valuesee-token', 'previous-test-session');
      localStorage.setItem('valuesee-account-name', '测试账户');
      sessionStorage.setItem('session-fixture', '1');
    }
  });
  let challenges = 0;
  await page.route('**/api/v1/auth/captcha', route => route.fulfill({ json: {
    captcha_id: 'challenge-' + (++challenges), image: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>',
  } }));
  await page.route('**/api/v1/auth/login', route => route.fulfill({ json: {
    user: { display_name: '新账户' }, access_token: 'next-test-session',
  } }));
  await page.goto('/?view=account');
  await page.getByRole('button', { name: /管理登录/ }).click();
  await page.getByRole('button', { name: '切换账户', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?/);
  await expect.poll(() => challenges).toBe(1);
  await page.getByRole('button', { name: '忘记密码' }).click();
  await page.getByRole('button', { name: '返回登录' }).click();
  await expect.poll(() => challenges).toBe(2);
  await page.getByLabel('邮箱', { exact: true }).fill('buyer@example.invalid');
  await page.getByLabel('密码', { exact: true }).fill('fixture-password');
  await page.getByLabel('图形验证码输入').fill('ABCD');
  const submitted = page.waitForRequest(request => request.url().endsWith('/api/v1/auth/login'));
  await page.getByRole('button', { name: '登录', exact: true }).click();
  expect((await submitted).postDataJSON()).toMatchObject({ captcha_id: 'challenge-2', captcha_code: 'ABCD' });
  await expect(page).toHaveURL(/\/\?view=account$/);
});
