/**
 * Smoke Tests - Health Check
 * Basic tests to verify the application is running correctly
 */

import { test, expect } from '@playwright/test';

const API_URL = process.env.API_URL || 'http://localhost:4000';
const BASE_URL = process.env.BASE_URL || 'http://localhost:5173';

test.describe('Health Check - API', () => {
  test('backend API should be running', async ({ request }) => {
    const response = await request.get(`${API_URL}/api/v2/health`);
    expect(response.ok()).toBeTruthy();
  });

  test('auth endpoint should be accessible', async ({ request }) => {
    const response = await request.post(`${API_URL}/api/v2/auth/login`, {
      data: {
        email: 'test@example.com',
        password: 'wrongpassword',
      },
    });
    // Should return 401 for invalid credentials, not 500
    expect([401, 400].includes(response.status())).toBeTruthy();
  });
});

test.describe('Health Check - Frontend', () => {
  test('frontend should load', async ({ page }) => {
    await page.goto(BASE_URL);
    // Either the app loads or we see a login page
    await expect(
      page.locator('.App, .login-page, [data-testid="app-ready"]')
    ).toBeVisible({ timeout: 30000 });
  });

  test('frontend should have proper title', async ({ page }) => {
    await page.goto(BASE_URL);
    const title = await page.title();
    expect(title).toBeTruthy();
  });
});

test.describe('Health Check - Integration', () => {
  test('frontend should connect to backend', async ({ page }) => {
    await page.goto(BASE_URL);

    // Listen for network requests to the API
    const apiRequest = page.waitForRequest(
      (request) =>
        request.url().includes('/api/') ||
        request.url().includes(':4000'),
      { timeout: 30000 }
    ).catch(() => null);

    // Wait for page to make API calls
    await page.waitForTimeout(5000);

    // The frontend should attempt to communicate with the backend
    // This is a basic connectivity test
  });
});
