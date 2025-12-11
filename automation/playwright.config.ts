import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright Configuration for AI-Generated Tests
 * Optimized for Chromium-only execution in GitHub Actions CI/CD
 */
export default defineConfig({
  // Test directories
  testDir: './generated',
  outputDir: './test-results',

  // Parallel execution
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,

  // CI-specific settings
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,

  // Reporter configuration
  reporter: process.env.CI
    ? [
        ['html', { outputFolder: 'playwright-report', open: 'never' }],
        ['json', { outputFile: 'test-results/results.json' }],
        ['github'],
        ['list'],
      ]
    : [['html', { open: 'on-failure' }], ['list']],

  // Global test settings
  use: {
    // Base URL for the React frontend
    baseURL: process.env.BASE_URL || 'http://localhost:5173',

    // Trace collection for debugging failures
    trace: process.env.CI ? 'on-first-retry' : 'retain-on-failure',

    // Screenshot on failure
    screenshot: 'only-on-failure',

    // Video recording
    video: process.env.CI ? 'on-first-retry' : 'off',

    // Timeouts
    actionTimeout: 15000,
    navigationTimeout: 30000,

    // Viewport consistency
    viewport: { width: 1280, height: 720 },

    // Ignore HTTPS errors in CI
    ignoreHTTPSErrors: true,
  },

  // Global timeout
  timeout: 60000,

  // Expect timeout for assertions
  expect: {
    timeout: 10000,
  },

  // Projects - Chromium only
  projects: [
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        storageState: 'playwright/.auth/user.json',
      },
      dependencies: ['setup'],
    },
    {
      name: 'api',
      testDir: './generated/api',
      use: {
        baseURL: process.env.API_URL || 'http://localhost:4000',
      },
    },
  ],

  // Web server configuration (local development only)
  webServer: process.env.CI
    ? undefined
    : [
        {
          command: 'npm run settings-api',
          url: 'http://localhost:4000/api/v2/health',
          timeout: 120000,
          reuseExistingServer: true,
        },
        {
          command: 'npm run dev',
          url: 'http://localhost:5173',
          timeout: 120000,
          reuseExistingServer: true,
        },
      ],
});
