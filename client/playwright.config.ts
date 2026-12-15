import { defineConfig } from '@playwright/test';

// Step 9K: end-to-end tests with two browsers at once (a mentor and a student), against the real
// API and Supabase. Uses the Microsoft Edge already installed (no browser download); set
// E2E_CHANNEL=chrome for Google Chrome. Run: npm run e2e (starts both servers if not running).
export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:5250',
    channel: process.env.E2E_CHANNEL ?? 'msedge',
    headless: process.env.E2E_HEADED !== '1',
    // A fake camera and microphone, allowed without asking.
    permissions: ['camera', 'microphone'],
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'npm start', cwd: '../server', url: 'http://localhost:8780/api/health', reuseExistingServer: true, timeout: 60_000 },
    { command: 'npm run dev', url: 'http://localhost:5250', reuseExistingServer: true, timeout: 180_000 },
  ],
});
