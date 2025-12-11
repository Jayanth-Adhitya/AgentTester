/**
 * Test Helpers for Playwright Tests
 * Common utilities for wait strategies, locators, and test data
 */

import { Page, Locator, expect } from '@playwright/test';

// ============ Wait Helpers ============

/**
 * Wait for the app to be fully loaded and ready
 */
export async function waitForAppReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      return (
        document.querySelector('.App') !== null ||
        document.querySelector('[data-testid="app-ready"]') !== null
      );
    },
    { timeout: 30000 }
  );
}

/**
 * Wait for any loading indicators to disappear
 */
export async function waitForLoadingComplete(page: Page): Promise<void> {
  const loadingSelectors = [
    '[data-testid="loading"]',
    '.loading-spinner',
    '[class*="loading"]',
    '.spinner',
  ];

  for (const selector of loadingSelectors) {
    const locator = page.locator(selector);
    const count = await locator.count();
    if (count > 0) {
      await locator.first().waitFor({ state: 'hidden', timeout: 30000 }).catch(() => {
        // Spinner might have already disappeared
      });
    }
  }
}

/**
 * Wait for a specific element to be visible
 */
export async function waitForElement(
  page: Page,
  selector: string,
  options: { state?: 'visible' | 'hidden' | 'attached'; timeout?: number } = {}
): Promise<Locator> {
  const { state = 'visible', timeout = 10000 } = options;
  const locator = page.locator(selector);
  await locator.waitFor({ state, timeout });
  return locator;
}

/**
 * Wait for text to appear on the page
 */
export async function waitForText(
  page: Page,
  text: string,
  timeout = 10000
): Promise<void> {
  await expect(page.getByText(text)).toBeVisible({ timeout });
}

/**
 * Retry an action with exponential backoff
 */
export async function retryAction<T>(
  action: () => Promise<T>,
  maxRetries = 3,
  delayMs = 1000
): Promise<T> {
  let lastError: Error | null = null;

  for (let i = 0; i < maxRetries; i++) {
    try {
      return await action();
    } catch (error) {
      lastError = error as Error;
      if (i < maxRetries - 1) {
        await new Promise((resolve) =>
          setTimeout(resolve, delayMs * Math.pow(2, i))
        );
      }
    }
  }

  throw lastError;
}

// ============ Locator Helpers ============

/**
 * Get a locator using the recommended priority order
 */
export function getLocator(
  page: Page,
  options: {
    testId?: string;
    role?: string;
    name?: string;
    text?: string;
    label?: string;
    placeholder?: string;
    css?: string;
  }
): Locator {
  // Priority 1: data-testid (most reliable)
  if (options.testId) {
    return page.getByTestId(options.testId);
  }

  // Priority 2: Role + Name (semantic and accessible)
  if (options.role && options.name) {
    return page.getByRole(options.role as any, { name: options.name });
  }

  // Priority 3: Label (for form inputs)
  if (options.label) {
    return page.getByLabel(options.label);
  }

  // Priority 4: Placeholder (for inputs)
  if (options.placeholder) {
    return page.getByPlaceholder(options.placeholder);
  }

  // Priority 5: Text content
  if (options.text) {
    return page.getByText(options.text);
  }

  // Fallback: CSS selector (least preferred)
  if (options.css) {
    return page.locator(options.css);
  }

  throw new Error('No valid locator strategy provided');
}

// ============ App-Specific Locators ============

/**
 * Common locators for the Vassista app
 */
export const appLocators = {
  // Layout
  leftSidebar: (page: Page) => page.locator('.left-sidebar'),
  tabContent: (page: Page) => page.locator('.tab-content'),
  topBar: (page: Page) => page.locator('.topbar'),
  bottomBar: (page: Page) => page.locator('.bottom-bar'),

  // Navigation
  tabItem: (page: Page, tabId: string) => page.locator(`[data-tab="${tabId}"]`),
  navLink: (page: Page, name: string) => page.getByRole('link', { name }),

  // Auth
  loginButton: (page: Page) => page.getByRole('button', { name: /sign in/i }),
  logoutButton: (page: Page) => page.getByRole('button', { name: /logout/i }),
  emailInput: (page: Page) => page.getByPlaceholder('you@example.com'),
  passwordInput: (page: Page) =>
    page.getByPlaceholder('Enter your password'),

  // Chat
  chatContainer: (page: Page) => page.locator('.chat-interface'),
  chatInput: (page: Page) => page.locator('.chat-input'),
  chatSendButton: (page: Page) => page.locator('.chat-send-btn'),
  chatMessages: (page: Page) => page.locator('.chat-message'),

  // Loading states
  loadingScreen: (page: Page) => page.getByText('Loading Vassista...'),
  loadingSpinner: (page: Page) => page.locator('.loading-spinner'),
};

// ============ Test Data Helpers ============

/**
 * Generate unique test data
 */
export function generateTestData() {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(7);

  return {
    uniqueId: `${timestamp}-${random}`,
    email: `test-${timestamp}@example.com`,
    name: `Test User ${timestamp}`,
    todoTitle: `Test Todo ${timestamp}`,
    noteTitle: `Test Note ${timestamp}`,
  };
}

/**
 * Create test data via API
 */
export async function createTestDataViaApi(
  request: any,
  token: string,
  type: 'todo' | 'note' | 'list',
  data: Record<string, any>
): Promise<any> {
  const endpoints = {
    todo: '/api/v2/todos',
    note: '/api/v2/notes',
    list: '/api/v2/todos/lists',
  };

  const response = await request.post(endpoints[type], {
    headers: { Authorization: `Bearer ${token}` },
    data,
  });

  if (!response.ok()) {
    throw new Error(`Failed to create ${type}: ${response.status()}`);
  }

  return response.json();
}

/**
 * Delete test data via API
 */
export async function deleteTestDataViaApi(
  request: any,
  token: string,
  type: 'todo' | 'note' | 'list',
  id: string
): Promise<void> {
  const endpoints = {
    todo: `/api/v2/todos/${id}`,
    note: `/api/v2/notes/${id}`,
    list: `/api/v2/todos/lists/${id}`,
  };

  await request.delete(endpoints[type], {
    headers: { Authorization: `Bearer ${token}` },
  });
}

// ============ Screenshot/Debug Helpers ============

/**
 * Capture debug information on failure
 */
export async function captureDebugInfo(
  page: Page,
  testInfo: any,
  label: string
): Promise<void> {
  // Capture screenshot
  const screenshot = await page.screenshot({ fullPage: true });
  await testInfo.attach(`Screenshot: ${label}`, {
    body: screenshot,
    contentType: 'image/png',
  });

  // Capture page URL
  await testInfo.attach(`URL: ${label}`, {
    body: page.url(),
    contentType: 'text/plain',
  });

  // Capture console errors
  const consoleLogs: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleLogs.push(msg.text());
    }
  });

  if (consoleLogs.length > 0) {
    await testInfo.attach(`Console Errors: ${label}`, {
      body: consoleLogs.join('\n'),
      contentType: 'text/plain',
    });
  }
}
