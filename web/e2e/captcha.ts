import { expect, test, type Page, type Response } from '@playwright/test';

// All browser projects share the local API's per-IP, one-minute captcha allowance.
export async function readCaptcha(page: Page, pending: Promise<Response>) {
  let response = await pending;
  if (response.status() === 429) {
    const wait = Number(response.headers()['retry-after']) || 60;
    test.setTimeout(test.info().timeout + (wait + 2) * 1000);
    await page.waitForTimeout((wait + 1) * 1000);
    const retry = page.waitForResponse(r => r.url().endsWith('/auth/captcha'));
    await page.getByRole('button', {name: '刷新验证码'}).click();
    response = await retry;
  }
  expect(response.ok()).toBeTruthy();
  return await response.json() as { code: string };
}
