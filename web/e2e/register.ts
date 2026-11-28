import { expect, type Page } from '@playwright/test';
import { readCaptcha } from './captcha';

export async function register(page: Page, fromGuide = false) {
  const email = `e2e-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`;
  const captchaResponsePromise = page.waitForResponse((response) => response.url().includes('/api/v1/auth/captcha'));
  if (fromGuide) await page.getByRole('button', { name: '创建账户' }).click();
  else await page.goto('/register');
  const captcha = await readCaptcha(page, captchaResponsePromise);
  await page.getByLabel('昵称').fill('端到端测试用户');
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByRole('button', { name: '获取验证码' }).click();
  await expect(page.getByLabel('邮箱验证码')).toHaveValue(/^\d{6}$/);
  await page.getByLabel('图形验证码输入').fill(captcha.code);
  await page.getByLabel('密码', { exact: true }).fill('E2e-password-2026');
  await page.getByLabel('确认密码').fill('E2e-password-2026');
  await page.getByRole('button', { name: '注册并登录' }).click();
  await expect(page).toHaveURL(fromGuide ? /view=copilot/ : /\/$/);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('valuesee-token'))).not.toBeNull();
  return email;
}
