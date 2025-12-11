# Bug Detection Instructions for LLM

When a test fails, follow these steps EXACTLY in order. Do not skip any step.

---

## STEP 1: Record Current State

Before analyzing anything, capture the environment:

```
REQUIRED DATA:
- Git Branch: Run `git branch --show-current`
- Git Commit: Run `git rev-parse HEAD`
- Timestamp: Current ISO timestamp
- Node Version: Run `node --version`
- Test Runner: playwright | browser-use | jest
```

**Output for Step 1:**
```json
{
  "gitContext": {
    "branch": "main",
    "commit": "abc123...",
    "isDirty": false
  },
  "environment": {
    "timestamp": "2025-12-09T10:00:00Z",
    "nodeVersion": "v20.x.x",
    "testRunner": "browser-use"
  }
}
```

---

## STEP 2: Extract Failure Information

Parse the test report and extract ALL of the following:

| Field | Required | Description |
|-------|----------|-------------|
| testName | Yes | Name or task description of the failing test |
| testFile | Yes | Path to test file (e.g., `tests/login.spec.ts`) |
| sourceFile | If available | Source file being tested (e.g., `src/pages/Login.jsx`) |
| errorMessage | Yes | Exact error message text |
| errorType | Yes | Type of error (AssertionError, TimeoutError, etc.) |
| stackTrace | If available | Full stack trace |
| expected | If available | Expected value in assertion |
| actual | If available | Actual value received |
| screenshotPath | If E2E | Path to failure screenshot |

**Output for Step 2:**
```json
{
  "failure": {
    "testName": "should click Sign In button",
    "testFile": "automation/generated/e2e/Login.json",
    "sourceFile": "website/src/pages/Login.jsx",
    "errorMessage": "Could not find button with text 'Sign In'",
    "errorType": "ElementNotFoundError",
    "stackTrace": "...",
    "expected": "Button with text 'Sign In'",
    "actual": "Button with text 'Login'"
  }
}
```

---

## STEP 3: Identify Preconditions

Document what MUST be true for the bug to occur:

### Application State
- [ ] User logged in / logged out?
- [ ] Specific page/route required?
- [ ] Specific UI state (modal open, form filled)?

### Data State
- [ ] Specific database records needed?
- [ ] Specific configuration settings?
- [ ] Cache state (clear/populated)?

### Environment
- [ ] Specific env variables needed?
- [ ] Specific feature flags?
- [ ] Browser requirements (if E2E)?

**Output for Step 3:**
```json
{
  "preconditions": {
    "applicationState": {
      "authenticated": false,
      "route": "/login",
      "uiState": "Login form visible"
    },
    "dataState": {
      "requirements": "None - fresh state"
    },
    "environment": {
      "envVars": ["VITE_API_URL must be set"],
      "browser": "Chromium"
    }
  }
}
```

---

## STEP 4: Create Reproduction Steps

Write NUMBERED steps that reproduce the issue. Be specific:

**FORMAT:**
```
1. [SETUP] Start from: {describe clean state}
2. [NAVIGATE] Go to: {URL or action}
3. [ACTION] Do: {specific user action}
4. [OBSERVE] See: {the error}
```

**Example:**
```
1. [SETUP] Start from: Fresh browser session, not logged in
2. [NAVIGATE] Go to: http://localhost:3000/login
3. [ACTION] Do: Click the button with text "Sign In"
4. [OBSERVE] See: Error "Could not find button with text 'Sign In'"
```

**Output for Step 4:**
```json
{
  "reproductionSteps": [
    {"step": 1, "type": "SETUP", "description": "Fresh browser session, not logged in"},
    {"step": 2, "type": "NAVIGATE", "description": "Go to http://localhost:3000/login"},
    {"step": 3, "type": "ACTION", "description": "Click button with text 'Sign In'"},
    {"step": 4, "type": "OBSERVE", "description": "Error: Could not find button"}
  ]
}
```

---

## STEP 5: Generate Bug Fingerprint

Create a unique identifier for deduplication:

**Fingerprint Formula:**
```
fingerprint = SHA256(
  normalize(errorType) +
  normalize(primaryFile) +
  normalize(errorKeywords)
).substring(0, 16)
```

**Normalization Rules:**
- Convert to lowercase
- Remove line numbers
- Remove variable values (replace with placeholders)
- Remove timestamps
- Sort keywords alphabetically

**Example:**
```
Input:
  errorType: "ElementNotFoundError"
  primaryFile: "website/src/pages/Login.jsx"
  errorKeywords: ["button", "sign in", "not found"]

Output:
  fingerprint: "a7b3c9d2e1f0g8h4"
```

---

## STEP 6: Check for Existing Issues

Before creating a ticket, CHECK FOR DUPLICATES:

### 6a. Fingerprint Check (Fast)
```
Query: Find ticket where fingerprint == {generated_fingerprint}
If found: STOP, return existing ticket
```

### 6b. Semantic Similarity Check (If fingerprint not found)
```
Query: Find tickets where similarity(embedding, {bug_embedding}) > 0.85
If found: STOP, return similar ticket for linking
```

### 6c. Test-to-Ticket Index Check
```
Query: Check test-issue-index.json for testId
If found and ticket is open: STOP, return existing ticket
```

**Output for Step 6:**
```json
{
  "deduplication": {
    "fingerprint": "a7b3c9d2e1f0g8h4",
    "fingerprintMatch": null,
    "semanticMatches": [],
    "testIndexMatch": null,
    "isDuplicate": false
  }
}
```

---

## STEP 7: Create Bug Ticket (If Not Duplicate)

If no duplicate found, create ticket with this EXACT format:

**Subject Format:**
```
[Auto-Bug] {summary} [{fingerprint_short}]
```

**Description Template:**
```markdown
## Summary
{one-line summary}

## Root Cause Analysis
{technical explanation of what's causing the failure}

## Hypothesis
{your theory about why this is happening}

## Affected Files
- `{file1}`
- `{file2}`

## Reproduction Steps
1. {step1}
2. {step2}
...

## Preconditions
- Application: {state}
- Data: {requirements}
- Environment: {requirements}

## Error Details
- **Type:** {errorType}
- **Message:** {errorMessage}
- **Expected:** {expected}
- **Actual:** {actual}

## Git Context
- **Branch:** {branch}
- **Commit:** {commit}
- **Timestamp:** {timestamp}

## Metadata
- **Fingerprint:** {fingerprint}
- **Test File:** {testFile}
- **Source File:** {sourceFile}

---
*This ticket was auto-generated by the Bug Detection Pipeline*
```

---

## STEP 8: Store for Future Deduplication

After ticket creation:

1. **Store embedding in ChromaDB:**
   ```javascript
   await chromaClient.addBug(ticketId, fingerprint, embedding, {
     summary: summary,
     errorType: errorType,
     createdAt: timestamp
   });
   ```

2. **Update test-issue-index.json:**
   ```javascript
   index.testToTicket[testId] = {
     ticketNumber: ticketNumber,
     fingerprint: fingerprint,
     linkedAt: timestamp
   };
   ```

---

## FINAL OUTPUT FORMAT

Return a single JSON object with ALL collected data:

```json
{
  "success": true,
  "fingerprint": "a7b3c9d2e1f0g8h4",
  "isDuplicate": false,
  "existingTicketId": null,
  "ticketCreated": true,
  "ticketNumber": "TKT-000001",
  "analysis": {
    "summary": "Login button text mismatch - expected 'Sign In' but found 'Login'",
    "rootCause": "Button text in Login.jsx does not match test expectation",
    "hypothesis": "Button text was changed without updating E2E tests",
    "affectedFiles": ["website/src/pages/Login.jsx"],
    "suggestedPriority": "medium"
  },
  "reproductionSteps": [...],
  "preconditions": {...},
  "gitContext": {...},
  "failure": {...}
}
```

---

## ERROR HANDLING

If any step fails:
- Log the error with step number
- Continue to next step if possible
- Return partial results with `success: false`
- Include `error` field with details

```json
{
  "success": false,
  "error": {
    "step": 5,
    "message": "Failed to generate fingerprint",
    "details": "..."
  },
  "partialResults": {...}
}
```
