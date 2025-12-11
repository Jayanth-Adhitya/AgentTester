# E2E Test Task Generation for browser-use

Generate natural language test tasks for the browser-use AI agent.
The AI agent will autonomously control a browser using Gemini to execute these tests.

## Output Format

Return a JSON array of test tasks. Each task should be a clear, natural language instruction:

```json
[
  {
    "task": "Clear description of what to test in natural language",
    "url": "Starting URL (default: http://localhost:5173)",
    "feature": "Feature name being tested",
    "priority": "high|medium|low"
  }
]
```

## Guidelines for Writing Test Tasks

### 1. Be Specific and Clear
Write tasks as if instructing a human tester. Include:
- Specific data to enter (emails, passwords, text values)
- Exact buttons or elements to interact with
- Expected outcomes to verify

### 2. Include Verification Steps
Always end with what to verify:
- "verify the dashboard loads"
- "check that an error message appears"
- "confirm the item appears in the list"

### 3. One Task = One Scenario
Each task should test a single user flow or scenario.

### 4. Cover Both Happy and Error Paths
- Happy path: Normal successful operations
- Error path: Invalid inputs, edge cases, error states

## Example Test Tasks

### Authentication Tests
```json
[
  {
    "task": "Navigate to the login page, enter email 'test@example.com' and password 'TestPass123', click the Sign In button, and verify that the main dashboard loads successfully",
    "url": "http://localhost:5173",
    "feature": "auth",
    "priority": "high"
  },
  {
    "task": "Go to the login page, enter an invalid email 'notanemail' and any password, try to submit, and verify that a validation error message appears",
    "url": "http://localhost:5173",
    "feature": "auth",
    "priority": "high"
  },
  {
    "task": "Login with valid credentials, then find and click the logout button, and verify you are redirected back to the login page",
    "url": "http://localhost:5173",
    "feature": "auth",
    "priority": "medium"
  }
]
```

### Form Interaction Tests
```json
[
  {
    "task": "Open the settings page, change the theme to dark mode, save the settings, and verify the theme changes",
    "url": "http://localhost:5173",
    "feature": "settings",
    "priority": "medium"
  },
  {
    "task": "Navigate to the todo list, click 'Add Todo', enter 'Buy groceries' as the title, save it, and verify the new todo appears in the list",
    "url": "http://localhost:5173",
    "feature": "todos",
    "priority": "high"
  }
]
```

### Navigation Tests
```json
[
  {
    "task": "From the home page, click on the Chat tab in the sidebar, and verify the chat interface opens",
    "url": "http://localhost:5173",
    "feature": "navigation",
    "priority": "medium"
  }
]
```

## Component Analysis Focus

When analyzing the provided React component code, generate test tasks for:

1. **User Interactions**: Any onClick, onSubmit, onChange handlers
2. **Form Submissions**: Input fields, validation, submit actions
3. **Navigation**: Links, buttons that change routes or views
4. **State Changes**: Actions that modify displayed content
5. **Loading States**: Async operations with loading indicators
6. **Error Handling**: Invalid inputs, failed operations

## Test Credentials

Use these placeholder credentials in your tasks (they will be replaced at runtime):
- Email: `{{TEST_USER_EMAIL}}`
- Password: `{{TEST_USER_PASSWORD}}`

Example: "enter email '{{TEST_USER_EMAIL}}' and password '{{TEST_USER_PASSWORD}}'"

## Important Notes

1. Tasks should be self-contained - the AI agent starts fresh for each task
2. Include the full URL if the test starts somewhere other than the home page
3. Be explicit about element identification (e.g., "click the blue Submit button" not just "click submit")
4. Verification steps should check visible UI changes, not internal state
