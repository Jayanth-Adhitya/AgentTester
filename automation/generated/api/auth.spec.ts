import { test, expect, APIRequestContext } from '@playwright/test';
import { v4 as uuidv4 } from 'uuid';

let apiContext: APIRequestContext;
let authToken: string;
let testUserEmail: string;
let testUserPassword = 'Password123'; // Must be at least 8 characters and contain a number
let testUserName: string;
let testUserPhone: string;

test.describe('API: /api/v2/auth', () => {
  test.beforeAll(async ({ playwright }) => {
    apiContext = await playwright.request.newContext({
      baseURL: process.env.API_URL || 'http://localhost:4000/api/v2',
    });

    // Register a new user for authenticated tests
    testUserEmail = `testuser-${uuidv4()}@example.com`;
    testUserName = `Test User ${uuidv4().substring(0, 5)}`;
    testUserPhone = `+1${Math.floor(1000000000 + Math.random() * 9000000000)}`; // Random 10-digit number

    const registerResponse = await apiContext.post('/auth/register', {
      data: {
        email: testUserEmail,
        password: testUserPassword,
        name: testUserName,
        phone: testUserPhone,
      },
    });
    expect(registerResponse.status()).toBe(201);
    const registerData = await registerResponse.json();
    expect(registerData.success).toBe(true);

    // Login to get an auth token
    const loginResponse = await apiContext.post('/auth/login', {
      data: {
        email: testUserEmail,
        password: testUserPassword,
      },
    });
    expect(loginResponse.status()).toBe(200);
    const loginData = await loginResponse.json();
    expect(loginData.success).toBe(true);
    expect(loginData.data).toHaveProperty('token');
    authToken = loginData.data.token;
  });

  test.afterAll(async () => {
    await apiContext.dispose();
  });

  test.describe('POST /auth/register', () => {
    test('should register a new user with valid data and return 201', async () => {
      const uniqueEmail = `register-${uuidv4()}@example.com`;
      const response = await apiContext.post('/auth/register', {
        data: {
          email: uniqueEmail,
          password: 'NewPassword123',
          name: 'New User',
          phone: '+12345678901',
        },
      });

      expect(response.status()).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Registration successful');
      expect(data.data).toMatchObject({
        id: expect.any(String),
        email: uniqueEmail,
        name: 'New User',
        phone: '+12345678901',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    test('should register a new user with valid data (without phone) and return 201', async () => {
      const uniqueEmail = `register-no-phone-${uuidv4()}@example.com`;
      const response = await apiContext.post('/auth/register', {
        data: {
          email: uniqueEmail,
          password: 'NewPassword123',
          name: 'User No Phone',
        },
      });

      expect(response.status()).toBe(201);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.data.email).toBe(uniqueEmail);
      expect(data.data.phone).toBeNull();
    });

    test('should return 400 for missing email', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          password: 'Password123',
          name: 'Test User',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Valid email is required');
    });

    test('should return 400 for invalid email format', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          email: 'invalid-email',
          password: 'Password123',
          name: 'Test User',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Valid email is required');
    });

    test('should return 400 for password less than 8 characters', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          email: `shortpass-${uuidv4()}@example.com`,
          password: 'Pass123', // 7 chars
          name: 'Test User',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Password must be at least 8 characters');
    });

    test('should return 400 for password without a number', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          email: `nopassnum-${uuidv4()}@example.com`,
          password: 'PasswordABC',
          name: 'Test User',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Password must contain a number');
    });

    test('should return 400 for missing name', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          email: `noname-${uuidv4()}@example.com`,
          password: 'Password123',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Name is required');
    });

    test('should return 400 for invalid phone number format', async () => {
      const response = await apiContext.post('/auth/register', {
        data: {
          email: `invalidphone-${uuidv4()}@example.com`,
          password: 'Password123',
          name: 'Test User',
          phone: '123', // Invalid format
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Invalid phone number');
    });

    test('should return 400 for duplicate email registration', async () => {
      // Use the email from the beforeAll setup
      const response = await apiContext.post('/auth/register', {
        data: {
          email: testUserEmail,
          password: 'Password123',
          name: 'Duplicate User',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toContain('User with this email already exists');
    });
  });

  test.describe('POST /auth/login', () => {
    test('should login with valid email and password', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          email: testUserEmail,
          password: testUserPassword,
        },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Login successful');
      expect(data.data).toHaveProperty('token');
      expect(data.data.user).toMatchObject({
        id: expect.any(String),
        email: testUserEmail,
        name: testUserName,
      });
    });

    test('should login with valid phone and password', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          phone: testUserPhone,
          password: testUserPassword,
        },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Login successful');
      expect(data.data).toHaveProperty('token');
      expect(data.data.user).toMatchObject({
        id: expect.any(String),
        email: testUserEmail,
        name: testUserName,
      });
    });

    test('should return 400 if both email and phone are missing', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          password: testUserPassword,
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Email or phone is required');
    });

    test('should return 400 for missing password', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          email: testUserEmail,
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Password is required');
    });

    test('should return 401 for invalid email', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          email: 'nonexistent@example.com',
          password: testUserPassword,
        },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Invalid credentials');
    });

    test('should return 401 for invalid password', async () => {
      const response = await apiContext.post('/auth/login', {
        data: {
          email: testUserEmail,
          password: 'WrongPassword123',
        },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Invalid credentials');
    });
  });

  test.describe('POST /auth/logout', () => {
    test('should logout successfully with a valid token', async () => {
      const response = await apiContext.post('/auth/logout', {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Logged out successfully');
    });

    test('should return 401 if no token is provided', async () => {
      const response = await apiContext.post('/auth/logout');
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('No token, authorization denied');
    });

    test('should return 401 if an invalid token is provided', async () => {
      const response = await apiContext.post('/auth/logout', {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Token is not valid');
    });
  });

  test.describe('POST /auth/logout-all', () => {
    test('should logout from all devices successfully with a valid token', async () => {
      // Re-login to get a fresh token as previous logout might have invalidated it
      const loginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: testUserPassword },
      });
      const loginData = await loginResponse.json();
      const currentAuthToken = loginData.data.token;

      const response = await apiContext.post('/auth/logout-all', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Logged out from all devices');
    });

    test('should return 401 if no token is provided', async () => {
      const response = await apiContext.post('/auth/logout-all');
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('No token, authorization denied');
    });

    test('should return 401 if an invalid token is provided', async () => {
      const response = await apiContext.post('/auth/logout-all', {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Token is not valid');
    });
  });

  test.describe('GET /auth/me', () => {
    test('should return the current user profile with a valid token', async () => {
      // Re-login to get a fresh token after previous logout-all
      const loginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: testUserPassword },
      });
      const loginData = await loginResponse.json();
      const currentAuthToken = loginData.data.token;

      const response = await apiContext.get('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.data).toMatchObject({
        id: expect.any(String),
        email: testUserEmail,
        name: testUserName,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    test('should return 401 if no token is provided', async () => {
      const response = await apiContext.get('/auth/me');
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('No token, authorization denied');
    });

    test('should return 401 if an invalid token is provided', async () => {
      const response = await apiContext.get('/auth/me', {
        headers: { Authorization: 'Bearer invalid-token' },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Token is not valid');
    });
  });

  test.describe('PUT /auth/me', () => {
    let currentAuthToken: string;
    test.beforeEach(async () => {
      // Ensure we have a valid token for each test
      const loginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: testUserPassword },
      });
      const loginData = await loginResponse.json();
      currentAuthToken = loginData.data.token;
    });

    test('should update user name successfully', async () => {
      const newName = `Updated Name ${uuidv4().substring(0, 5)}`;
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { name: newName },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Profile updated');
      expect(data.data.name).toBe(newName);
    });

    test('should update user avatar successfully', async () => {
      const newAvatar = 'https://example.com/new-avatar.jpg';
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { avatar: newAvatar },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.data.avatar).toBe(newAvatar);
    });

    test('should update user locale successfully', async () => {
      const newLocale = 'fr-CA';
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { locale: newLocale },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.data.locale).toBe(newLocale);
    });

    test('should update user timezone successfully', async () => {
      const newTimezone = 'America/New_York';
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { timezone: newTimezone },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.data.timezone).toBe(newTimezone);
    });

    test('should return 400 for empty name', async () => {
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { name: '' },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Invalid value');
    });

    test('should return 400 for invalid avatar URL', async () => {
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { avatar: 'not-a-url' },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Invalid value');
    });

    test('should return 400 for invalid locale length (too short)', async () => {
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { locale: 'e' },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Invalid value');
    });

    test('should return 400 for invalid locale length (too long)', async () => {
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: { locale: 'en-US-long' },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Invalid value');
    });

    test('should return 401 if no token is provided', async () => {
      const response = await apiContext.put('/auth/me', {
        data: { name: 'Unauthorized' },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('No token, authorization denied');
    });

    test('should return 401 if an invalid token is provided', async () => {
      const response = await apiContext.put('/auth/me', {
        headers: { Authorization: 'Bearer invalid-token' },
        data: { name: 'Invalid Token' },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Token is not valid');
    });
  });

  test.describe('POST /auth/change-password', () => {
    let currentAuthToken: string;
    test.beforeEach(async () => {
      // Ensure we have a valid token for each test
      const loginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: testUserPassword },
      });
      const loginData = await loginResponse.json();
      currentAuthToken = loginData.data.token;
    });

    test('should change password successfully with valid current and new passwords', async () => {
      const newPassword = 'NewSecurePassword123';
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          currentPassword: testUserPassword,
          newPassword: newPassword,
        },
      });
      expect(response.status()).toBe(200);
      const data = await response.json();
      expect(data.success).toBe(true);
      expect(data.message).toBe('Password changed successfully. Please login again.');

      // Update testUserPassword for subsequent tests
      testUserPassword = newPassword;

      // Verify old password no longer works
      const oldPassLoginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: 'Password123' },
      });
      expect(oldPassLoginResponse.status()).toBe(401);

      // Verify new password works
      const newPassLoginResponse = await apiContext.post('/auth/login', {
        data: { email: testUserEmail, password: newPassword },
      });
      expect(newPassLoginResponse.status()).toBe(200);
    });

    test('should return 400 for missing current password', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          newPassword: 'NewPassword123',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('Current password is required');
    });

    test('should return 400 for missing new password', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          currentPassword: testUserPassword,
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('New password must be at least 8 characters'); // First validation error
    });

    test('should return 400 for new password less than 8 characters', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          currentPassword: testUserPassword,
          newPassword: 'Short1',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('New password must be at least 8 characters');
    });

    test('should return 400 for new password without a number', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          currentPassword: testUserPassword,
          newPassword: 'NewPasswordABC',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.errors[0].msg).toBe('New password must contain a number');
    });

    test('should return 400 for incorrect current password', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: `Bearer ${currentAuthToken}` },
        data: {
          currentPassword: 'WrongCurrentPassword123',
          newPassword: 'NewPassword123',
        },
      });
      expect(response.status()).toBe(400);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Incorrect current password');
    });

    test('should return 401 if no token is provided', async () => {
      const response = await apiContext.post('/auth/change-password', {
        data: {
          currentPassword: testUserPassword,
          newPassword: 'NewPassword123',
        },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('No token, authorization denied');
    });

    test('should return 401 if an invalid token is provided', async () => {
      const response = await apiContext.post('/auth/change-password', {
        headers: { Authorization: 'Bearer invalid-token' },
        data: {
          currentPassword: testUserPassword,
          newPassword: 'NewPassword123',
        },
      });
      expect(response.status()).toBe(401);
      const data = await response.json();
      expect(data.success).toBe(false);
      expect(data.error).toBe('Token is not valid');
    });
  });
});