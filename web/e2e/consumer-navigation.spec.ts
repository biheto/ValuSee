import { readCaptcha } from './captcha';
import { expect, test, type Page } from '@playwright/test';

async function register(page: Page, fromGuide = false) {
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

test('password reset email opens a validated double-entry reset flow', async ({ page }) => {
  const email = await register(page);

  await page.goto('/?view=account');
  await page.getByRole('button', { name: /管理登录/ }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/' && !url.search);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('valuesee-token'))).toBeNull();
  await page.goto('/?view=account');
  await page.getByRole('button', { name: /登录 \/ 注册/ }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('button', { name: '忘记密码' }).click();
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  const responsePromise = page.waitForResponse((response) => response.url().includes('/auth/password/reset/request'));
  await page.getByRole('button', { name: '发送重置邮件' }).click();
  const response = await responsePromise;
  expect(response.ok()).toBeTruthy();
  const { reset_token: resetToken } = await response.json();
  expect(resetToken).toBeTruthy();
  await expect(page.getByText('本地预览的重置链接已生成。')).toBeVisible();

  await page.getByRole('link', {name:'打开本地重置链接'}).click();
  await expect(page.getByRole('heading', { name: '重置密码' })).toBeVisible();
  await page.getByLabel('新密码', { exact: true }).fill('New-password-2026');
  await page.getByLabel('确认密码').fill('not-the-same');
  await page.getByRole('button', { name: '更新密码' }).click();
  await expect(page.getByText('两次输入的密码不一致')).toBeVisible();
  await page.getByLabel('确认密码').fill('New-password-2026');
  const loginChallenge = page.waitForResponse(response => response.url().endsWith('/auth/captcha'));
  await page.getByRole('button', { name: '更新密码' }).click();
  await expect(page.getByText('密码已更新，请使用新密码登录。')).toBeVisible();
  const captcha = await readCaptcha(page, loginChallenge);
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByLabel('密码', { exact: true }).fill('New-password-2026');
  await page.getByLabel('图形验证码输入').fill(captcha.code);
  const loggedIn = page.waitForResponse(response => response.url().endsWith('/auth/login'));
  await page.getByRole('button', { name: '登录', exact: true }).click();
  expect((await loggedIn).status()).toBe(200);
  await page.waitForURL(url => url.pathname === '/' && !url.searchParams.has('reset_token'));
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('valuesee-token')))).toBe(true);
});

test.describe('consumer account navigation', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'desktop account navigation suite');
    await register(page);
  });

  test('account KPI cards and explicit back actions open usable pages', async ({ page }) => {
    await page.getByRole('button', { name: '我的', exact: true }).first().click();

    const journeys = [
      ['累计记录节省', '省钱中心'],
      ['决策报告', '报告与清单'],
      ['收藏商品', '收藏与足迹'],
      ['购买记录', '订单与售后'],
    ] as const;

    for (const [card, heading] of journeys) {
      await page.getByRole('button', { name: new RegExp(`打开.*${card}`) }).click();
      await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      await page.getByRole('button', { name: '返回我的' }).click();
      await expect(page.getByRole('heading', { name: '端到端测试用户' })).toBeVisible();
    }
  });

  test('primary routes remain usable after refresh and browser history', async ({ page }) => {
    await page.getByRole('button', { name: '收藏足迹', exact: true }).click();
    await expect(page.getByRole('heading', { name: '收藏与足迹' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { name: '收藏与足迹' })).toBeVisible();

    await page.getByRole('button', { name: '发现', exact: true }).click();
    await expect(page.getByText('最近看过')).toBeVisible();
    await expect(page.locator('[role="alert"]')).toHaveCount(0);
  });

  test('membership clearly shows paid services are unavailable', async ({ page }) => {
    await page.getByRole('button', { name: '我的', exact: true }).first().click();
    await page.getByRole('button', { name: /会员权益/ }).click();
    await expect(page.getByRole('heading', { name: '会员权益' })).toBeVisible();
    await expect(page.getByText('付费服务暂未开放，当前不会创建订单、扣款或激活付费会员。')).toBeVisible();
    const unavailable = page.getByRole('button', { name: '暂未开放' });
    await expect(unavailable).toBeDisabled();
    await expect(page.getByRole('button', { name: '创建月付订单' })).toHaveCount(0);
  });

  test('authorized commerce search displays sourced products and adds one to comparison', async ({ page }) => {
    await page.route('**/api/v1/shopping/search', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          query: '降噪耳机',
          sources: [{ provider: 'pdd', status: 'ok', count: 1 }],
          message: '结果来自已授权平台接口，价格和优惠可能变化，下单前请回到原平台核验。',
          results: [{
            provider: 'pdd',
            kind: 'official_affiliate',
            product: {
              title: '测试降噪耳机', platform: '拼多多', url: 'https://mobile.yangkeduo.com/goods.html?goods_id=123456',
              brand: 'TestAudio', model: '', sku: 'goods-sign-1', specs: { 类目: '耳机' }, price: 1599,
              coupon: 100, platform_discount: 0, member_discount: 0, subsidy: 0, pay_discount: 0,
              shipping: 0, gift_value: 0, condition: '新品', official_store: false, return_days: 7,
              warranty_months: 0, store_name: '测试官方旗舰店', image_url: '', notes: '官方接口测试商品',
            },
          }],
        }),
      });
    });

    await page.getByPlaceholder('搜索商品，例如：降噪耳机、27 英寸显示器').fill('降噪耳机');
    await page.getByRole('button', { name: '搜索商品' }).click();
    await expect(page.getByRole('heading', { name: '测试降噪耳机' })).toBeVisible();
    await expect(page.getByText('拼多多 · 测试官方旗舰店')).toBeVisible();
    await page.getByRole('button', { name: '查看测试降噪耳机详情' }).click();
    await expect(page.locator('.product-detail h2')).toHaveText('测试降噪耳机');
    await expect(page).toHaveURL(/product\/prd_/);
    await page.keyboard.press('Escape');
    await expect(page.locator('.product-detail')).toHaveCount(0);
    const drafts = await page.evaluate(() => Object.keys(localStorage)
      .filter(key => key.startsWith('valuesee-shopping-draft:'))
      .flatMap(key => JSON.parse(localStorage.getItem(key) || '{}').products || []));
    expect(drafts).toHaveLength(0);
    await page.getByRole('button', { name: '加入对比' }).click();
    await expect(page.getByText(/商品已加入候选清单/)).toBeVisible();
    await page.getByRole('button', { name: '智能对比', exact: true }).click();
    await expect.poll(() => page.locator('input').evaluateAll((inputs) => inputs.some((input) => input.value === '测试降噪耳机'))).toBe(true);
  });
});

test('mobile bottom navigation exposes all core consumer journeys', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only navigation assertion');
  await register(page);
  const nav = page.locator('.mobile-nav');
  await expect(nav).toBeVisible();
  for (const [button, heading] of [
    ['省钱', '省钱中心'],
    ['消息', '消息'],
    ['我的', '端到端测试用户'],
  ] as const) {
    await nav.getByRole('button', { name: button, exact: true }).click();
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  }
});

test('product acquisition exposes working link, extension, and screenshot paths', async ({ page }, testInfo) => {
  await page.goto('/');
  if (testInfo.project.name.includes('mobile')) {
    await page.locator('.mobile-nav').getByRole('button', { name: '对比', exact: true }).click();
  } else {
    await page.getByRole('button', { name: '智能对比', exact: true }).click();
  }
  await page.getByRole('tab', { name: '商品录入' }).click();
  await expect(page.getByRole('heading', { name: '把你正在纠结的商品交给 ValuSee' })).toBeVisible();

  await page.getByRole('button', { name: /粘贴商品链接/ }).click();
  await expect(page.getByRole('textbox', { name: '粘贴淘宝、京东、拼多多商品链接' })).toBeFocused();
  await expect(page.getByRole('link', { name: /安装浏览器扩展/ })).toHaveAttribute('href', '/api/v1/downloads/browser-extension');

  const chooserPromise = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /上传商品截图/ }).click();
  const chooser = await chooserPromise;
  expect(chooser.isMultiple()).toBe(false);
});

test('smart comparison requires a tested personal LLM key', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'covered once on desktop');
  await page.goto('/?view=analyze');
  await expect(page.getByRole('button', { name: '配置个人 Key' })).toBeVisible();
  await expect(page.getByText('智能对比只使用你的个人 LLM Key')).toBeVisible();
  await page.getByRole('button', { name: '配置个人 Key' }).click();
  await expect(page.getByRole('heading', { name: '登录 ValuSee' })).toBeVisible();
});

test('shopping candidates survive refresh and report markdown renders as document structure', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'covered once on desktop');
  const product = {
    title: '刷新后仍保留的显示器', platform: '京东', url: 'https://item.jd.com/10001.html', brand: 'Example', model: 'M27', sku: 'M27-4K',
    specs: { 分辨率: '3840x2160' }, price: 1999, coupon: 100, platform_discount: 0, member_discount: 0, subsidy: 0, pay_discount: 0,
    shipping: 0, gift_value: 0, condition: 'new', official_store: true, return_days: 7, warranty_months: 36, notes: '',
  };
  await page.addInitScript(({ draftProduct }) => {
    localStorage.setItem('valuesee-shopping-draft:guest', JSON.stringify({ version: 1, goal: '比较 4K 显示器', budget: 2500, products: [draftProduct], updated_at: new Date().toISOString() }));
    sessionStorage.setItem('valuesee-last-report:guest', JSON.stringify({ input: JSON.stringify(["比较 4K 显示器", 2500, [draftProduct]]), response: {
      task_id: 'task-markdown', status: 'completed', events: [], result: {
        best_index: 0, recommendation: 'buy', recommendation_reason: '规格适合当前需求。', summary: '建议购买候选 1',
        comparison_rows: [{ index: 0, title: draftProduct.title, platform: draftProduct.platform, model: draftProduct.model, same_item_relation: 'same', same_item_confidence: 1, final_price: 1899, value_score: 90, risk_level: 'low', suitable_for_user: true }],
        price_breakdowns: [{ final_price: 1899 }], risk_reports: [{ overall_risk: 'low', reasons: [] }],
        report_markdown: '## 购买建议\n\n- **到手价**：1899 元\n- 支持 4K\n\n> 下单前核对当前 SKU。',
      },
    } }));
  }, { draftProduct: product });

  await page.goto('/?view=analyze');
  await page.getByRole('tab', { name: '分析报告' }).click();
  await expect(page.locator('.title-input')).toHaveValue('刷新后仍保留的显示器');
  await page.reload();
  await page.getByRole('tab', { name: '分析报告' }).click();
  await expect(page.locator('.title-input')).toHaveValue('刷新后仍保留的显示器');
  await page.getByText('查看完整决策报告').click();
  await expect(page.locator('.report-markdown').getByRole('heading', { name: '购买建议' })).toBeVisible();
  await expect(page.locator('.report-markdown').getByText('到手价')).toBeVisible();
  await page.getByRole('tab', { name: '需求概览' }).click();
  await page.getByLabel('购物需求').fill('比较办公用小尺寸显示器');
  await page.getByRole('tab', { name: '分析报告' }).click();
  await expect(page.getByText('查看完整决策报告')).toHaveCount(0);

});

test('an unreadable commerce page shows recovery actions instead of an empty candidate', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'covered once on desktop');
  let requestCount = 0;
  await page.route('**/api/v1/shopping/product-link-aggregate', async (route) => {
    requestCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 150));
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        product: {
          title: '来自 淘宝 的商品（待确认）', platform: '淘宝', url: 'https://item.taobao.com/item.htm?id=778899',
          brand: '', model: '', sku: '', specs: { 商品ID: '778899' }, price: 0, coupon: 0,
          platform_discount: 0, member_discount: 0, subsidy: 0, pay_discount: 0, shipping: 0,
          gift_value: 0, official_store: false,
        },
        message: '公开页面未返回完整商品信息，请使用浏览器扩展、截图 OCR 或手动补充。',
        fetch_status: 'blocked', fallback_actions: ['browser_extension', 'screenshot_ocr', 'manual_confirmation'],
      }),
    });
  });
  await page.goto('/?view=analyze');
  await page.getByRole('tab', { name: '商品录入' }).click();
  const input = page.getByPlaceholder('粘贴淘宝、京东、拼多多商品链接');
  await input.fill('https://item.taobao.com/item.htm?id=778899');
  await page.getByRole('button', { name: '读取链接' }).click({ clickCount: 2 });

  await expect(page.getByText('淘宝公开页面没有返回可确认的商品信息')).toBeVisible();
  await expect(page.locator('.product-editor')).toHaveCount(0);
  expect(requestCount).toBe(1);
  await expect(page.getByRole('link', { name: '安装扩展采集' })).toBeVisible();
  await page.getByRole('button', { name: '手动补充' }).click();
  await expect(page.locator('.product-editor')).toHaveCount(1);
});

test('refresh reconnects to the current analysis without submitting it again', async ({ page }) => {
  let submitted = 0;
  await page.addInitScript(() => {
    sessionStorage.setItem('valuesee-pending-analysis:guest', 'task-reconnect');
  });
  await page.route('**/api/v1/shopping/analyses', route => {
    submitted++;
    return route.abort();
  });
  await page.route('**/api/v1/shopping/analyses/task-reconnect', route => route.fulfill({
    json: { status: 'running', events: [{ content: '正在核对候选规格' }] },
  }));
  await page.goto('/?view=analyze');
  await expect(page.getByText('正在核对候选规格')).toBeVisible();
  await page.reload();
  await expect(page.getByText('正在核对候选规格')).toBeVisible();
  await expect(page.locator('.decision-box button[type=submit]')).toBeDisabled();
  expect(submitted).toBe(0);
});

test('market questions reach the editable guide composer and the comparison entrance opens the table', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '问导购', exact: true }).click();
  await page.getByRole('textbox', { name: '购物问题' }).fill('通勤半小时，应该优先考虑降噪还是舒适度？');
  await page.getByRole('button', { name: '去提问' }).click();
  const composer = page.locator('.copilot-composer textarea');
  await expect(composer).toHaveValue('通勤半小时，应该优先考虑降噪还是舒适度？');
  await expect(composer).toBeInViewport();
  await page.goto('/');
  await page.getByRole('button', { name: '我的对比清单' }).click();
  await expect(page.getByRole('tab', { name: '对比表' })).toHaveAttribute('aria-selected', 'true');
});

test('manual comparison, price watches and budget edits survive navigation', async ({ page }) => {
  test.setTimeout(90000);
  await register(page);
  await page.goto('/?view=monitors');
  await page.getByRole('button', { name: '去录入商品' }).click();
  await page.getByRole('button', { name: '手动添加' }).click();
  const title = page.getByRole('textbox', { name: '商品名称' });
  await title.fill('');
  await title.pressSequentially('Travel A');
  await expect(title).toBeFocused();
  await expect(title).toHaveValue('Travel A');
  await page.getByLabel('页面价格').fill('119.95');
  await page.getByRole('button', { name: '手动添加' }).click();
  await title.nth(1).fill('Travel B');
  await page.getByLabel('页面价格').nth(1).fill('125');
  await page.getByRole('tab', { name: '对比表' }).click();
  await page.getByRole('button', { name: '仅看差异' }).click();
  await expect(page.locator('.dimension-row').filter({ hasText: '页面价格' })).toContainText('¥119.95');

  await page.getByRole('tab', { name: '商品录入' }).click();
  await page.getByRole('button', { name: '返回价格监控' }).click();
  await page.getByLabel('目标到手价（元）').fill('88.80');
  await page.getByRole('button', { name: '开始监控' }).click();
  const monitor = page.locator('.monitor-line').filter({ hasText: 'Travel A' });
  await expect(monitor).toContainText('¥88.8');
  await monitor.getByRole('button', { name: '暂停' }).click();
  await expect(monitor).toContainText('已暂停');
  await monitor.getByRole('button', { name: '改目标价' }).click();
  await monitor.getByLabel('新目标价').fill('66.45');
  await monitor.getByRole('button', { name: '保存目标价' }).click();
  await expect(monitor).toContainText('¥66.45');

  await page.getByRole('button', { name: '购物预算', exact: true }).click();
  await page.getByLabel('名称', { exact: true }).fill('出行');
  await page.getByLabel('目标金额（元）').fill('580.55');
  await page.getByRole('button', { name: '保存预算' }).click();
  await page.getByRole('button', { name: '调整预算' }).click();
  await page.getByLabel('已用金额（元）').fill('19.95');
  await page.getByRole('button', { name: '保存预算' }).click();
  await page.reload();
  await page.getByRole('button', { name: '购物预算', exact: true }).click();
  await expect(page.locator('.budget-line')).toContainText('¥19.95 / ¥580.55');
});

test('zero-paid purchase, attachments, calendar, refunds and support use saved records', async ({ page }) => {
  test.setTimeout(90000);
  await register(page);
  await page.goto('/?view=purchases');
  await page.getByRole('button', { name: '去录入商品' }).click();
  await page.getByRole('button', { name: '手动添加' }).click();
  await page.getByRole('textbox', { name: '商品名称' }).fill('旅行杯');
  await page.getByLabel('页面价格').fill('39.95');
  await page.getByRole('button', { name: '返回购买记录' }).click();
  await page.getByLabel('实际支付（元）').fill('0');
  await page.getByRole('button', { name: '保存购买' }).click();
  const order = page.locator('.order-line').filter({ hasText: '旅行杯' });
  await expect(order.locator('.order-product b')).toHaveText('¥0');
  await order.getByRole('button', { name: '查看购买凭证' }).click();
  await expect(order.locator('input[type=file]')).toBeEnabled();
  await order.locator('input[type=file]').setInputFiles({ name: 'receipt.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nexample receipt\n%%EOF') });
  await expect(order.getByRole('button', { name: /receipt.pdf/ })).toBeVisible();
  await page.reload();
  await order.getByRole('button', { name: '查看购买凭证' }).click();
  const download = page.waitForEvent('download');
  await order.getByRole('button', { name: /receipt.pdf/ }).click();
  expect((await download).suggestedFilename()).toBe('receipt.pdf');
  const calendar = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出提醒日历' }).click();
  expect((await calendar).suggestedFilename()).toBe('valuesee-shopping.ics');

  await order.getByRole('button', { name: '联系客服' }).click();
  await order.getByLabel('问题标题').fill('核对保价期限');
  await order.getByLabel('问题描述').fill('想确认保价登记。');
  await order.getByRole('button', { name: '提交工单' }).click();
  const thread = page.locator('.ticket-thread');
  await expect(thread).toContainText('想确认保价登记。');
  await thread.getByLabel('回复客服').fill('已补充凭证');
  await thread.getByRole('button', { name: '发送回复' }).click();
  await expect(thread).toContainText('已补充凭证');
  await thread.getByRole('button', { name: '关闭工单', exact: true }).click();
  await expect(thread.getByRole('button', { name: '重新打开' })).toBeVisible();
  await page.getByRole('button', { name: /购买记录 1/ }).click();
  // A second purchase has an actual payment and can receive a real refund.
  await page.getByLabel('实际支付（元）').fill('35.95');
  await page.getByRole('button', { name: '保存购买' }).click();
  const paid = page.locator('.order-line').filter({ has: page.getByText('¥35.95', { exact: true }) });
  await paid.getByRole('button', { name: '记录保价退款' }).click();
  await paid.getByLabel('平台实际退款（元）').fill('2.55');
  await paid.getByRole('button', { name: '保存退款' }).click();
  await expect(page.getByRole('status').filter({ hasText: '记入节省明细账' })).toBeVisible();
  await page.goto('/?view=monitors');
  await page.getByRole('button', { name: '节省明细', exact: true }).click();
  await expect(page.locator('.ledger-line').filter({ hasText: '保价节省' })).toContainText('+¥2.55');
  await page.goto('/?view=account');
  await expect(page.getByRole('button', { name: '打开累计记录节省' })).toContainText('¥46.5');
});

test('收藏分组、品牌和足迹可以从详情往返，筛选不会误删隐藏商品', async ({ page }) => {
  test.setTimeout(90000);
  await register(page);
  const token = await page.evaluate(() => localStorage.getItem('valuesee-token'));
  const headers = { Authorization: 'Bearer ' + token };
  const primary = { title: '验收耳机 A', brand: 'StudioAudio', model: 'A', sku: 'A1', price: 199.95, coupon: 10, shipping: 2, gift_value: 20 };
  const saved = await page.request.post('/api/v1/shopping/saved', { headers, data: { item_type: 'favorite', reference_key: 'StudioAudio:A:A1', label: primary.title, product: primary } });
  expect(saved.ok()).toBeTruthy();
  const { product_ref: ref } = await saved.json();
  const secondary = { ...primary, title: '验收耳机 B', sku: 'B1', model: 'B' };
  expect((await page.request.post('/api/v1/shopping/saved', { headers, data: { item_type:'favorite', reference_key:'StudioAudio:B:B1', label:secondary.title, product:secondary } })).ok()).toBeTruthy();
  await page.goto('/?view=saved');
  await page.getByRole('button', { name: '新建分组' }).click();
  await page.getByLabel('分组名称').fill('通勤装备');
  await page.getByRole('button', { name: '保存分组' }).click();
  await page.getByRole('button', { name: '批量管理' }).click();
  await page.getByRole('checkbox', { name: '选择 验收耳机 A' }).check();
  await page.getByLabel('移动到分组').selectOption({label:'通勤装备'});
  await page.getByRole('button', { name:'移动', exact:true }).click();
  const card = page.locator('.collection-card').filter({hasText:'验收耳机 A'});
  await expect(card.locator('footer')).toContainText('通勤装备');
  await page.getByRole('checkbox', { name: '选择 验收耳机 A' }).check();
  await page.getByLabel('搜索收藏、品牌或型号').fill('耳机 B');
  await expect(page.getByRole('button', {name:'删除所选'})).toBeDisabled();
  await page.getByLabel('搜索收藏、品牌或型号').fill('');
  await page.getByRole('button', {name:'完成管理'}).click();
  await card.locator('.collection-open').click();
  await expect(page).toHaveURL(new RegExp('/product/'+ref+'$'));
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('heading', {name:primary.title})).toBeVisible();
  await expect(detail.locator('.item-price > strong')).toHaveText('¥191.95');
  await detail.getByRole('button', {name:'价格明细'}).click();
  await expect(detail.locator('dd').filter({hasText:'¥171.95'})).toBeVisible();
  await detail.getByRole('button', {name:'关注品牌',exact:true}).click();
  await expect(detail.getByRole('button',{name:'已关注品牌'})).toHaveAttribute('aria-pressed','true');
  await page.reload();
  await page.getByRole('button',{name:'关闭商品详情'}).click();
  await expect(page).toHaveURL(/view=saved/);
  await page.getByRole('button',{name:/关注品牌 1/}).click();
  await page.locator('.collection-open').filter({hasText:'StudioAudio'}).click();
  await expect(page.locator('.collection-card')).toHaveCount(2);
  await page.getByRole('button',{name:/浏览足迹 1/}).click();
  await page.locator('.collection-open').click();
  await page.getByRole('dialog').getByRole('button',{name:'加入对比'}).click();
  await expect(page.locator('.comparison-order')).toContainText(primary.title);
  await page.goto('/product/'+ref);
  await expect(page.getByRole('dialog').getByRole('heading', {name: primary.title})).toBeVisible();
  await page.getByRole('button', { name:'关联报价' }).click();
  await page.getByRole('button', { name:'与当前商品对比' }).click();
  await expect(page.locator('.comparison-order article')).toHaveCount(2);
  await page.goto('/product/'+ref);
  await expect(page.getByRole('dialog').getByRole('heading', {name: primary.title})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('客服消息可以打开具体工单，批量操作保留未选消息', async ({ page }) => {
  test.setTimeout(90000);
  await register(page);
  const token = await page.evaluate(() => localStorage.getItem('valuesee-token'));
  const headers = { Authorization:'Bearer '+token };
  for (const subject of ['核对发票','咨询保修']) {
    const created = await page.request.post('/api/v1/shopping/support/tickets', { headers, data:{subject,content:'测试用户咨询',category:'after_sales'} });
    expect(created.ok()).toBeTruthy();
    const ticket = await created.json();
    // The isolated test service provides the local support operator.
    const reply = await page.request.post('/api/v1/admin/support/tickets/'+ticket.ticket_id+'/messages', {data:{content:'已收到'+subject+'的问题'}});
    expect(reply.ok()).toBeTruthy();
  }
  await page.goto('/?view=messages');
  await page.getByRole('button',{name:'售后消息',exact:true}).click();
  await expect(page.locator('.inbox-row')).toHaveCount(2);
  await page.getByRole('button',{name:'批量管理'}).click();
  await page.getByRole('checkbox',{name:'选择 客服回复：核对发票'}).check();
  await page.getByRole('button',{name:'价格提醒',exact:true}).click();
  await expect(page.getByRole('button',{name:'删除所选'})).toBeDisabled();
  await page.getByRole('button',{name:'售后消息',exact:true}).click();
  await page.locator('.inbox-row button').filter({hasText:'核对发票'}).click();
  await expect(page.locator('.mail-reader')).toContainText('已收到核对发票的问题');
  await expect.poll(async () => ((await (await page.request.get('/api/v1/shopping/notifications', {headers})).json()) as Array<{status:string}>).filter(item=>item.status==='unread').length).toBe(1);
  await page.getByRole('button',{name:'查看客服工单'}).click();
  await expect(page.locator('.ticket-thread h2')).toHaveText('核对发票');
  await page.reload();
  await expect(page.locator('.ticket-thread')).toContainText('已收到核对发票的问题');
  await page.goto('/?view=messages');
  await page.getByRole('button',{name:'批量管理'}).click();
  await page.getByRole('checkbox',{name:'选择 客服回复：核对发票'}).check();
  await page.getByRole('button',{name:'删除所选'}).click();
  await expect(page.locator('.inbox-row')).toHaveCount(1);
  await expect(page.locator('.inbox-row')).toContainText('咨询保修');
});

test('导购提问经注册回到原页，购物偏好和提醒分别保存', async ({ page }) => {
  await page.goto('/?view=copilot');
  test.setTimeout(120000);
  const query = '预算 800 元，通勤耳机怎么选？';
  await page.getByLabel('购物问题').fill(query);
  await page.getByRole('button', { name: '发送', exact:true }).click();
  await expect(page).toHaveURL(/login.*redirect=/);
  await page.getByRole('button', {name:'忘记密码'}).click();
  const captcha = page.waitForResponse(r => r.url().endsWith('/auth/captcha'));
  await page.getByRole('button', {name:'返回登录'}).click();
  await readCaptcha(page, captcha);
  const email = await register(page, true);
  await expect(page.getByLabel('购物问题')).toHaveValue(query);
  await page.goto('/?view=settings');
  await page.getByLabel('偏好品牌').fill('');
  await page.getByLabel('偏好品牌').pressSequentially('A,B');
  await page.getByLabel('常用预算').fill('356.75');
  await page.getByRole('button', {name:'保存设置'}).click();
  await expect(page.getByRole('status').filter({hasText:'购物档案已保存'})).toBeVisible();
  await page.getByRole('button',{name:'提醒方式'}).click();
  await page.getByLabel('静默开始').fill('22:30');
  await page.getByLabel('静默结束').fill('07:30');
  await page.getByRole('button', {name:'保存设置'}).click();
  await expect(page.getByText('提醒方式已保存。')).toBeVisible();

  await page.evaluate(() => localStorage.clear());
  const challenge = page.waitForResponse(r => r.url().endsWith('/auth/captcha'));
  await page.goto('/login?redirect=%2F%3Fview%3Dsettings');
  await page.getByLabel('图形验证码输入').fill((await readCaptcha(page, challenge)).code);
  await page.getByLabel('邮箱',{exact:true}).fill(email);
  await page.getByLabel('密码',{exact:true}).fill('E2e-password-2026');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await expect(page).toHaveURL(/view=settings/);
  await expect(page.getByLabel('偏好品牌')).toHaveValue('A，B');
  await expect(page.getByLabel('常用预算')).toHaveValue('356.75');
  await page.getByRole('button',{name:'提醒方式'}).click();
  await expect(page.getByLabel('静默开始')).toHaveValue('22:30');
});

test('导购草稿跟随会话，登录过期后可在原账户继续', async ({ page }) => {
  const email = await register(page);
  await page.goto('/?view=copilot');
  const composer = page.getByLabel('购物问题');
  const modes = page.locator('.copilot-context-actions .copilot-mode-trigger');
  await modes.click();
  await page.locator('.copilot-mode-modal button').filter({hasText:'省钱模式'}).click();
  const question = '比较这两款通勤耳机的实付金额';
  await composer.fill(question);
  await page.reload();
  await expect(composer).toHaveValue(question);
  await expect(modes).toContainText('省钱模式');

  async function showThreads() {
    const expand = page.getByRole('button',{name:'展开对话栏'});
    if (await expand.isVisible()) await expand.click();
  }
  await showThreads();
  await page.getByRole('button',{name:'开启新对话'}).click();
  await expect(composer).toHaveValue('');
  await expect(modes).toContainText('导购模式');
  await composer.fill('第二个对话的草稿');
  await showThreads();
  await page.locator('.copilot-thread-list button:not(.active)').first().click();
  await expect(composer).toHaveValue(question);
  await expect(modes).toContainText('省钱模式');

  const token = await page.evaluate(() => localStorage.getItem('valuesee-token'));
  const headers = { Authorization: 'Bearer ' + token };
  const sessions = await page.request.get('/api/v1/auth/sessions', {headers});
  const current = (await sessions.json()).find((session: {current:boolean}) => session.current);
  expect((await page.request.delete('/api/v1/auth/sessions/' + current.session_id, {headers})).ok()).toBeTruthy();

  let submissions = 0;
  page.on('request', req => { if (req.url().endsWith('/shopping/copilot/chat')) submissions++; });
  await page.getByRole('button',{name:'发送',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('登录已过期');
  await expect(composer).toHaveValue(question);
  await expect(page.locator('.copilot-message.user')).toHaveCount(0);
  const challenge = page.waitForResponse(r => r.url().endsWith('/auth/captcha'));
  await page.getByRole('button',{name:'重新登录',exact:true}).click();
  await page.getByLabel('图形验证码输入').fill((await readCaptcha(page, challenge)).code);
  await page.getByLabel('邮箱',{exact:true}).fill(email);
  await page.getByLabel('密码',{exact:true}).fill('E2e-password-2026');
  await page.getByRole('button',{name:'登录',exact:true}).click();
  await expect(composer).toHaveValue(question);
  await expect(modes).toContainText('省钱模式');
  expect(submissions).toBe(1);
  await page.evaluate(() => localStorage.removeItem('valuesee-token'));
  await page.reload();
  await expect(composer).toHaveValue('');
});
