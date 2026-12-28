import { defineConfig, devices } from '@playwright/test';

const webPort = 3100;

/** Runs against production builds, with a throwaway database and a captured mailbox. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 45_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  workers: 3,
  use: { baseURL: `http://localhost:${webPort}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run e2e:server -w @kasuwa/api',
      url: 'http://localhost:4100/ready',
      timeout: 60_000,
    },
    {
      command: `npm run build -w @kasuwa/web && npm exec -w @kasuwa/web -- next start -p ${webPort}`,
      url: `http://localhost:${webPort}`,
      env: {
        API_URL: 'http://localhost:4100',
        NEXT_PUBLIC_REALTIME_URL: 'http://localhost:4100',
        NEXT_DIST_DIR: '.next-e2e',
      },
      timeout: 180_000,
    },
  ],
});
