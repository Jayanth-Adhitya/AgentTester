/**
 * Authentication Fixture for Playwright Tests
 * Provides authentication state management for E2E tests
 */

import { test as base, expect, APIRequestContext } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

const AUTH_FILE = path.join(__dirname, '../playwright/.auth/user.json');
const API_URL = process.env.API_URL || 'http://localhost:4000';

// Test user credentials from environment
const TEST_USER = {
  email: process.env.TEST_USER_EMAIL || 'test@example.com',
  password: process.env.TEST_USER_PASSWORD || 'password123',
};

// Extended test with authentication fixtures
interface AuthFixtures {
  authenticatedPage: ReturnType<typeof base['extend']>;
  authToken: string;
  apiContext: APIRequestContext;
}

/**
 * Login via API and return the auth token
 */
async function loginViaApi(
  request: APIRequestContext,
  email: string,
  password: string
): Promise<string> {
  const response = await request.post(`${API_URL}/api/v2/auth/login`, {
    data: { email, password },
  });

  if (!response.ok()) {
    throw new Error(`Login failed: ${response.status()}`);
  }

  const data = await response.json();
  if (!data.success || !data.data?.token) {
    throw new Error('Invalid login response');
  }

  return data.data.token;
}

/**
 * Extended test fixture with authentication support
 */
export const test = base.extend<AuthFixtures>({
  // API context for making authenticated requests
  apiContext: async ({ playwright }, use) => {
    const context = await playwright.request.newContext({
      baseURL: API_URL,
    });
    await use(context);
    await context.dispose();
  },

  // Auth token for API tests
  authToken: async ({ apiContext }, use) => {
    const token = await loginViaApi(
      apiContext,
      TEST_USER.email,
      TEST_USER.password
    );
    await use(token);
  },

  // Authenticated page for E2E tests
  authenticatedPage: async ({ page, apiContext }, use) => {
    // Get auth token via API
    const token = await loginViaApi(
      apiContext,
      TEST_USER.email,
      TEST_USER.password
    );

    // Navigate to app
    await page.goto('/');

    // Inject token into localStorage
    await page.evaluate((authToken) => {
      localStorage.setItem('auth_token', authToken);
    }, token);

    // Reload to apply auth
    await page.reload();

    // Wait for authenticated state
    await expect(page.locator('.App, [data-testid="app-ready"]')).toBeVisible({
      timeout: 30000,
    });

    await use(page);
  },
});

export { expect };

/**
 * Setup authentication state for the test project
 * Run this as a setup test to create auth storage state
 */
export async function setupAuthState(
  page: ReturnType<typeof base['extend']>['page'],
  request: APIRequestContext
): Promise<void> {
  // Login via API
  const token = await loginViaApi(request, TEST_USER.email, TEST_USER.password);

  // Navigate to app and inject token
  await page.goto('/');
  await page.evaluate((authToken) => {
    localStorage.setItem('auth_token', authToken);
  }, token);

  // Reload to apply auth
  await page.reload();

  // Wait for authenticated state
  await expect(page.locator('.App, [data-testid="app-ready"]')).toBeVisible({
    timeout: 30000,
  });

  // Ensure auth directory exists
  const authDir = path.dirname(AUTH_FILE);
  if (!fs.existsSync(authDir)) {
    fs.mkdirSync(authDir, { recursive: true });
  }

  // Save storage state
  await page.context().storageState({ path: AUTH_FILE });
}

/**
 * Check if auth state file exists and is valid
 */
export function hasValidAuthState(): boolean {
  try {
    if (!fs.existsSync(AUTH_FILE)) {
      return false;
    }

    const state = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
    return (
      state.origins &&
      state.origins.length > 0 &&
      state.origins[0].localStorage?.length > 0
    );
  } catch {
    return false;
  }
}

/**
 * Clear auth state file
 */
export function clearAuthState(): void {
  if (fs.existsSync(AUTH_FILE)) {
    fs.unlinkSync(AUTH_FILE);
  }
}
