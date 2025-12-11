# API Test Generation

Generate Playwright API tests for the provided Express.js route.

## Test Patterns to Cover

### 1. CRUD Operations
- CREATE (POST): Valid data creates resource, returns 201
- READ (GET): Returns correct data, handles pagination
- UPDATE (PUT/PATCH): Modifies resource correctly
- DELETE: Removes resource, returns appropriate status

### 2. Authentication Tests
- Protected routes require valid token (401 without)
- Invalid/expired tokens are rejected
- User can only access own resources (403 for others)

### 3. Validation Tests
- Missing required fields return 400
- Invalid data types return 400
- Boundary values are handled correctly

### 4. Error Handling
- Non-existent resources return 404
- Server errors return 500 with safe message
- Duplicate entries handled appropriately

## Example Test Structure

```typescript
import { test, expect, APIRequestContext } from '@playwright/test';

let apiContext: APIRequestContext;
let authToken: string;

test.describe('API: /api/v2/resource', () => {
  test.beforeAll(async ({ playwright }) => {
    // Create API context
    apiContext = await playwright.request.newContext({
      baseURL: process.env.API_URL || 'http://localhost:4000',
    });

    // Authenticate
    const loginResponse = await apiContext.post('/api/v2/auth/login', {
      data: {
        email: process.env.TEST_USER_EMAIL,
        password: process.env.TEST_USER_PASSWORD,
      },
    });
    const loginData = await loginResponse.json();
    authToken = loginData.data.token;
  });

  test.afterAll(async () => {
    await apiContext.dispose();
  });

  // GET Tests
  test('GET / should return list of resources', async () => {
    const response = await apiContext.get('/api/v2/resource', {
      headers: { Authorization: `Bearer ${authToken}` },
    });

    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(Array.isArray(data.data)).toBe(true);
  });

  test('GET /:id should return single resource', async () => {
    const response = await apiContext.get('/api/v2/resource/123', {
      headers: { Authorization: `Bearer ${authToken}` },
    });

    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.data).toHaveProperty('id');
  });

  // POST Tests
  test('POST / should create resource with valid data', async () => {
    const response = await apiContext.post('/api/v2/resource', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: {
        name: 'Test Resource',
        description: 'Created by automated test',
      },
    });

    expect(response.status()).toBe(201);
    const data = await response.json();
    expect(data.success).toBe(true);
    expect(data.data.name).toBe('Test Resource');
  });

  test('POST / should reject invalid data', async () => {
    const response = await apiContext.post('/api/v2/resource', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: {
        // Missing required fields
      },
    });

    expect(response.status()).toBe(400);
  });

  // PUT/PATCH Tests
  test('PUT /:id should update resource', async () => {
    const response = await apiContext.put('/api/v2/resource/123', {
      headers: { Authorization: `Bearer ${authToken}` },
      data: {
        name: 'Updated Resource',
      },
    });

    expect(response.status()).toBe(200);
    const data = await response.json();
    expect(data.data.name).toBe('Updated Resource');
  });

  // DELETE Tests
  test('DELETE /:id should remove resource', async () => {
    const response = await apiContext.delete('/api/v2/resource/123', {
      headers: { Authorization: `Bearer ${authToken}` },
    });

    expect(response.status()).toBe(200);
  });

  // Authentication Tests
  test('should require authentication', async () => {
    const response = await apiContext.get('/api/v2/resource');
    expect(response.status()).toBe(401);
  });

  test('should reject invalid token', async () => {
    const response = await apiContext.get('/api/v2/resource', {
      headers: { Authorization: 'Bearer invalid-token' },
    });
    expect(response.status()).toBe(401);
  });

  // Not Found Tests
  test('GET /:id should return 404 for non-existent resource', async () => {
    const response = await apiContext.get('/api/v2/resource/non-existent-id', {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(response.status()).toBe(404);
  });
});
```

## Route Analysis Focus

When analyzing the provided route code, look for:

1. **HTTP Methods**: GET, POST, PUT, PATCH, DELETE
2. **Route Paths**: Including parameters (:id)
3. **Middleware**: Authentication, validation, permissions
4. **Request Body**: Expected fields and validations
5. **Query Parameters**: Filtering, pagination, sorting
6. **Response Structure**: Success/error format
7. **Service Calls**: Business logic that might fail

## Validation Patterns

Look for express-validator patterns:
```javascript
body('email').isEmail()
body('title').notEmpty().trim()
body('priority').isIn(['low', 'medium', 'high'])
```

Generate tests for each validation rule.

## Response Schema Verification

Include schema checks:
```typescript
expect(data).toMatchObject({
  success: expect.any(Boolean),
  data: expect.objectContaining({
    id: expect.any(String),
    createdAt: expect.any(String),
  }),
});
```
