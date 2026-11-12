import { defineConfig, devices } from '@playwright/test';

const pythonCommand = process.env.PYTHON_BIN || (process.platform === 'win32' ? 'py -3.13' : 'python3');
const apiPort = Number(process.env.E2E_API_PORT || 8101);
const webPort = Number(process.env.E2E_WEB_PORT || 5174);

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: process.env.CI ? [['html', { open: 'never' }], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${webPort}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        },
      },
    },
    {
      name: 'mobile-chromium',
      use: {
        ...devices['Pixel 7'],
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
        },
      },
    },
  ],
  webServer: [
    {
      command: `${pythonCommand} -m uvicorn app.main:app --host 127.0.0.1 --port ${apiPort}`,
      cwd: '..',
      url: `http://127.0.0.1:${apiPort}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: {
        ...process.env,
        APP_ENV: 'test',
        VALUSee_JWT_SECRET: 'e2e-only-secret-not-for-production-use',
        VALUSee_SQLITE_PATH: process.env.VALUSee_SQLITE_PATH || '.test-tmp/e2e-valuesee.db',
        VALUSee_EMAIL_TRANSPORT: 'console',
      },
    },
    {
      command: `npm run dev -- --port ${webPort}`,
      cwd: '.',
      url: `http://127.0.0.1:${webPort}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ...process.env, VALUSee_API_TARGET: `http://127.0.0.1:${apiPort}` },
    },
  ],
});
