// End-to-end tests: a real browser against a real server with NO API keys
// (the zero-key path judges and new shops hit first). Speech/AI responses are
// mocked per test with page.route where a test needs them.
const { defineConfig, devices } = require('@playwright/test');
const os = require('os');
const path = require('path');

const PORT = Number(process.env.E2E_PORT || 3111);
const DATA_DIR = path.join(os.tmpdir(), 'bolkhata-e2e-' + PORT);
// E2E_BASE_URL=https://... runs the same tests against a deployed site (each test = fresh private khata).
const LIVE = process.env.E2E_BASE_URL;

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'e2e-report' }]],
  use: {
    baseURL: LIVE || `http://localhost:${PORT}`,
    ...devices['Pixel 7'],
    browserName: 'chromium',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    permissions: ['microphone'],
    launchOptions: {
      args: [
        // tests must stay silent on the developer's Mac (speech replies are not asserted by sound)
        '--mute-audio',
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--use-file-for-fake-audio-capture=' + path.join(__dirname, 'e2e/fixtures/fake_voice.wav')
      ]
    }
  },
  webServer: LIVE ? undefined : {
    command: `rm -rf "${DATA_DIR}" && node server.js`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 20_000,
    env: {
      PORT: String(PORT), DATA_DIR, SEED_DEMO: 'true', NODE_ENV: 'test',
      // never touch a real database from tests, even if the shell or .env has Supabase values
      STORAGE: 'json', SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '',
      WISPR_API_KEY: '', SARVAM_API_KEY: '', LLM_API_KEY: '', ANTHROPIC_API_KEY: ''
    }
  }
});
