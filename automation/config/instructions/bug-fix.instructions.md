# Bug Fix Instructions for LLM

When assigned a bug ticket to fix, follow these steps EXACTLY in order. Do not skip any step.

---

## STEP 1: Parse Ticket Information

Extract ALL information from the ticket:

| Field | Where to Find | Required |
|-------|---------------|----------|
| ticketNumber | ticket.ticketNumber | Yes |
| summary | First line of description | Yes |
| rootCause | "Root Cause Analysis" section | Yes |
| affectedFiles | "Affected Files" section | Yes |
| reproductionSteps | "Reproduction Steps" section | Yes |
| errorType | "Error Details" section | Yes |
| errorMessage | "Error Details" section | Yes |
| expected | "Error Details" section | If available |
| actual | "Error Details" section | If available |
| fingerprint | "Metadata" section | Yes |
| gitContext | "Git Context" section | Yes |

**Output for Step 1:**
```json
{
  "ticket": {
    "number": "TKT-000001",
    "summary": "Login button text mismatch",
    "affectedFiles": ["website/src/pages/Login.jsx"],
    "errorType": "ElementNotFoundError",
    "expected": "'Sign In'",
    "actual": "'Login'"
  }
}
```

---

## STEP 2: Set Up Fix Environment

Execute these commands in order:

```bash
# 1. Save current work (if any)
git stash --include-untracked

# 2. Switch to main and update
git checkout main
git pull origin main

# 3. Create fix branch
git checkout -b fix/{TICKET_NUMBER}

# 4. Verify branch created
git branch --show-current  # Should output: fix/TKT-000001
```

**Validation Checks:**
- [ ] Branch name matches `fix/{TICKET_NUMBER}`
- [ ] Branch is clean (no uncommitted changes)
- [ ] On latest main

**Output for Step 2:**
```json
{
  "environment": {
    "fixBranch": "fix/TKT-000001",
    "basedOn": "main",
    "baseCommit": "abc123...",
    "isClean": true
  }
}
```

---

## STEP 3: Verify Application Runs

Before making changes, verify the app works:

```bash
# Start development server
npm run dev

# Wait for startup (check for "ready" message)
# Verify no pre-existing errors in console
```

**Validation Checks:**
- [ ] Server starts without errors
- [ ] No TypeScript/ESLint errors
- [ ] Application is accessible

**If verification fails:**
```json
{
  "preExistingError": true,
  "error": "Server failed to start: ...",
  "action": "ABORT - Fix base branch first"
}
```

---

## STEP 4: Reproduce the Bug

Follow the reproduction steps from the ticket:

```
For each step:
1. Execute the step
2. Verify you see expected intermediate result
3. On final step, verify you see THE SAME ERROR

If you CANNOT reproduce:
- Add comment to ticket
- STOP - do not proceed with fix
```

**Output for Step 4:**
```json
{
  "reproduction": {
    "successful": true,
    "errorObserved": "Could not find button with text 'Sign In'",
    "matchesTicket": true
  }
}
```

---

## STEP 5: Read and Analyze Affected Files

For EACH file in affectedFiles:

```
1. Read the full file content
2. Find the relevant code section
3. Understand the code flow
4. Identify the EXACT location of the bug
```

**Document your findings:**
```json
{
  "analysis": {
    "file": "website/src/pages/Login.jsx",
    "bugLocation": {
      "lineNumber": 204,
      "codeSnippet": "{loading ? 'Signing in...' : 'Login'}",
      "context": "Button text inside form submit button"
    },
    "rootCause": "Button text is 'Login' but test expects 'Sign In'",
    "fix": "Change 'Login' to 'Sign In'"
  }
}
```

---

## STEP 6: Design Minimal Fix

**Rules for fix design:**
1. Change ONLY what's necessary to fix the bug
2. Do NOT refactor surrounding code
3. Do NOT add new features
4. Do NOT change formatting/style
5. Preserve existing code patterns

**Fix specification format:**
```json
{
  "fixes": [
    {
      "file": "website/src/pages/Login.jsx",
      "type": "replace",
      "search": "{loading ? 'Signing in...' : 'Login'}",
      "replace": "{loading ? 'Signing in...' : 'Sign In'}",
      "reason": "Match button text to test expectation"
    }
  ],
  "confidence": "high",
  "risks": ["None - simple text change"]
}
```

**Confidence levels:**
- **high**: Simple, obvious fix. No side effects.
- **medium**: Fix is clear but affects multiple locations.
- **low**: Uncertain about fix correctness. Review recommended.

---

## STEP 7: Apply the Fix

For each fix in the fixes array:

```javascript
// Read the file
const content = await fs.readFile(file, 'utf-8');

// Verify search string exists (EXACT MATCH)
if (!content.includes(search)) {
  throw new Error(`Search string not found in ${file}: "${search}"`);
}

// Apply replacement
const newContent = content.replace(search, replace);

// Write back
await fs.writeFile(file, newContent);
```

**Validation:**
- [ ] Search string found exactly once
- [ ] Replacement applied successfully
- [ ] File saved without errors

---

## STEP 8: Validate the Fix

Run validation in this order:

### 8a. Run the failing test
```bash
# For E2E:
npm run test:e2e -- --grep "{test_name}"

# For API:
npm run test:api -- --grep "{test_name}"
```
**Expected:** Test should PASS now

### 8b. Run related tests
```bash
# Tests in same file or directory
npm run test -- {test_file}
```
**Expected:** All should PASS

### 8c. Run full test suite (if fast, < 2 min)
```bash
npm run test
```
**Expected:** No NEW failures

**Output for Step 8:**
```json
{
  "validation": {
    "targetTest": { "passed": true },
    "relatedTests": { "passed": true, "count": 5 },
    "fullSuite": { "ran": true, "passed": true }
  }
}
```

---

## STEP 9: Create Commit

If ALL validations pass:

```bash
# Stage ONLY the files you changed
git add {file1} {file2}

# Create commit with standardized message
git commit -m "fix: {summary}

Fixes {TICKET_NUMBER}

- {change description}

Tested: {test that now passes}"
```

**Commit message format:**
```
fix: {brief summary of fix}

Fixes TKT-XXXXXX

- Changed X to Y in {file}
- {additional change if any}

Tested: {name of test that now passes}
```

---

## STEP 10: Create Pull Request

```bash
# Push branch
git push -u origin fix/{TICKET_NUMBER}

# Create PR (using gh cli)
gh pr create \
  --title "fix: {summary}" \
  --body "## Summary
Fixes #{TICKET_NUMBER}

## Changes
- {list of changes}

## Testing
- [x] Target test passes
- [x] Related tests pass
- [x] Full suite passes

## Ticket
Closes #{TICKET_NUMBER}"
```

---

## IF FIX FAILS

At any point if the fix doesn't work:

### On validation failure:
```bash
# Revert changes
git checkout -- .

# Stay on fix branch for retry
# Increment attempt counter
```

### After max retries (3):
```bash
# Clean up
git checkout main
git branch -D fix/{TICKET_NUMBER}

# Update ticket
Add comment: "Auto-fix failed after 3 attempts. Manual intervention required."
```

---

## FINAL OUTPUT FORMAT

```json
{
  "success": true,
  "ticketNumber": "TKT-000001",
  "fixBranch": "fix/TKT-000001",
  "commitSha": "def456...",
  "prUrl": "https://github.com/user/repo/pull/123",
  "filesChanged": ["website/src/pages/Login.jsx"],
  "validation": {
    "targetTestPassed": true,
    "relatedTestsPassed": true,
    "fullSuitePassed": true
  },
  "fix": {
    "type": "replace",
    "description": "Changed button text from 'Login' to 'Sign In'",
    "confidence": "high"
  },
  "attemptNumber": 1,
  "totalAttempts": 1
}
```

---

## ERROR OUTPUT FORMAT

```json
{
  "success": false,
  "ticketNumber": "TKT-000001",
  "attemptNumber": 3,
  "totalAttempts": 3,
  "error": {
    "step": 8,
    "type": "VALIDATION_FAILED",
    "message": "Target test still fails after fix",
    "details": "Expected 'Sign In' button but found 'Submit'"
  },
  "filesChanged": ["website/src/pages/Login.jsx"],
  "rollbackPerformed": true,
  "branchDeleted": true,
  "ticketCommentAdded": true
}
```

---

## SAFETY RULES

1. **NEVER** modify files not in affectedFiles list
2. **NEVER** modify protected files:
   - `package.json`, `package-lock.json`
   - `prisma/schema.prisma`
   - `.env*`
   - `**/config/*.js`
3. **NEVER** commit without successful validation
4. **NEVER** push directly to main
5. **ALWAYS** create PR for human review
