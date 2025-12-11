/**
 * Auto-Fix Agent
 * Picks up bug tickets and attempts to fix them automatically
 */

const fs = require('fs').promises;
const path = require('path');
const { execSync, spawn } = require('child_process');

class FixAgent {
  constructor(geminiClient, codeAnalyzer, ticketCreator, config) {
    this.gemini = geminiClient;
    this.codeAnalyzer = codeAnalyzer;
    this.ticketCreator = ticketCreator;
    this.config = config;
    this.promptCache = null;
  }

  /**
   * Load the fix generation prompt
   */
  async loadPrompt() {
    if (this.promptCache) {
      return this.promptCache;
    }

    const promptPath = path.join(
      __dirname,
      '../config/prompts/fix-generation.prompt.md'
    );

    try {
      this.promptCache = await fs.readFile(promptPath, 'utf-8');
      return this.promptCache;
    } catch (error) {
      console.error('Failed to load fix generation prompt:', error.message);
      throw error;
    }
  }

  /**
   * Process a ticket and attempt to fix the bug
   */
  async processTicket(ticket) {
    console.log(`\nProcessing ticket: ${ticket.ticketNumber || ticket.id}`);
    console.log(`Subject: ${ticket.subject}`);

    const result = {
      ticketId: ticket.id,
      ticketNumber: ticket.ticketNumber,
      success: false,
      attempts: 0,
      fix: null,
      prUrl: null,
      error: null,
    };

    try {
      // Parse ticket for bug context
      const context = this.parseTicketContext(ticket);

      if (!context.affectedFiles || context.affectedFiles.length === 0) {
        throw new Error('No affected files identified in ticket');
      }

      // Check if files are allowed to be modified
      this.validateAllowedFiles(context.affectedFiles);

      // Load source code for affected files
      const sourceCode = await this.loadSourceCode(context.affectedFiles);

      // Attempt fix with retries
      for (let attempt = 1; attempt <= this.config.fixAgent.maxRetries; attempt++) {
        result.attempts = attempt;
        console.log(`\nFix attempt ${attempt}/${this.config.fixAgent.maxRetries}`);

        try {
          // Generate fix
          const fix = await this.generateFix(context, sourceCode, result.lastError);

          if (!fix || !fix.fixes || fix.fixes.length === 0) {
            throw new Error('No fix generated');
          }

          // Check confidence
          if (!this.meetsConfidenceThreshold(fix.confidence)) {
            throw new Error(`Fix confidence too low: ${fix.confidence}`);
          }

          // Create branch and apply fix
          const branch = await this.applyFix(ticket, fix);

          // Validate fix by running tests
          const testPassed = await this.validateFix(context);

          if (testPassed) {
            // Create PR
            const prUrl = await this.createPullRequest(ticket, fix, branch);

            result.success = true;
            result.fix = fix;
            result.prUrl = prUrl;

            // Update ticket
            await this.ticketCreator.addTicketMessage(
              ticket.id,
              `## Auto-Fix Applied\n\nA fix has been generated and a PR created for review.\n\n**PR:** ${prUrl}\n\n**Explanation:** ${fix.explanation}\n\n**Confidence:** ${fix.confidence}`
            );

            console.log(`Fix applied successfully! PR: ${prUrl}`);
            return result;
          } else {
            // Rollback and retry
            await this.rollbackFix(branch);
            result.lastError = 'Tests failed after applying fix';
          }
        } catch (attemptError) {
          result.lastError = attemptError.message;
          console.error(`Attempt ${attempt} failed: ${attemptError.message}`);
        }
      }

      // All attempts failed
      result.error = `Failed after ${result.attempts} attempts. Last error: ${result.lastError}`;

      await this.ticketCreator.addTicketMessage(
        ticket.id,
        `## Auto-Fix Failed\n\nThe automated fix agent was unable to fix this bug after ${result.attempts} attempts.\n\n**Last Error:** ${result.lastError}\n\n*Manual intervention required.*`
      );
    } catch (error) {
      result.error = error.message;
      console.error('Fix processing failed:', error.message);
    }

    return result;
  }

  /**
   * Parse ticket description to extract bug context
   */
  parseTicketContext(ticket) {
    const context = {
      summary: '',
      rootCause: '',
      affectedFiles: [],
      hypothesis: '',
      suggestedApproach: '',
      testTask: '',
      errors: [],
    };

    const description = ticket.description || '';

    // Extract summary
    const summaryMatch = description.match(/## Summary\n([\s\S]*?)(?=\n##|$)/);
    if (summaryMatch) {
      context.summary = summaryMatch[1].trim();
    }

    // Extract root cause
    const rootCauseMatch = description.match(/## Root Cause Analysis\n([\s\S]*?)(?=\n##|$)/);
    if (rootCauseMatch) {
      context.rootCause = rootCauseMatch[1].trim();
    }

    // Extract affected files
    const filesMatch = description.match(/## Affected Files\n([\s\S]*?)(?=\n##|$)/);
    if (filesMatch) {
      const fileLines = filesMatch[1].match(/`([^`]+)`/g) || [];
      context.affectedFiles = fileLines.map((f) => f.replace(/`/g, ''));
    }

    // Extract hypothesis
    const hypothesisMatch = description.match(/## Hypothesis\n([\s\S]*?)(?=\n##|$)/);
    if (hypothesisMatch) {
      context.hypothesis = hypothesisMatch[1].trim();
    }

    // Extract suggested approach
    const approachMatch = description.match(/## Suggested Fix Approach\n([\s\S]*?)(?=\n##|$)/);
    if (approachMatch) {
      context.suggestedApproach = approachMatch[1].trim();
    }

    // Extract test task
    const taskMatch = description.match(/\*\*Task:\*\* (.*)/);
    if (taskMatch) {
      context.testTask = taskMatch[1].trim();
    }

    // Extract errors
    const errorsMatch = description.match(/### Error Messages\n([\s\S]*?)(?=\n##|---|\n\*|$)/);
    if (errorsMatch) {
      const errorLines = errorsMatch[1]
        .split('\n')
        .filter((l) => l.startsWith('-'))
        .map((l) => l.substring(2).trim());
      context.errors = errorLines;
    }

    return context;
  }

  /**
   * Validate that files are allowed to be modified
   */
  validateAllowedFiles(files) {
    const { allowedFilePatterns, protectedFiles } = this.config.fixAgent;

    for (const file of files) {
      // Check if protected
      for (const pattern of protectedFiles) {
        if (this.matchesPattern(file, pattern)) {
          throw new Error(`File is protected and cannot be auto-modified: ${file}`);
        }
      }

      // Check if allowed
      let allowed = false;
      for (const pattern of allowedFilePatterns) {
        if (this.matchesPattern(file, pattern)) {
          allowed = true;
          break;
        }
      }

      if (!allowed) {
        throw new Error(`File is not in allowed patterns: ${file}`);
      }
    }
  }

  /**
   * Simple glob pattern matching
   */
  matchesPattern(file, pattern) {
    // Convert glob pattern to regex
    const regexPattern = pattern
      .replace(/\./g, '\\.')
      .replace(/\*\*/g, '.*')
      .replace(/\*/g, '[^/]*');

    return new RegExp(`^${regexPattern}$`).test(file);
  }

  /**
   * Load source code for files
   */
  async loadSourceCode(files) {
    const code = {};

    for (const file of files) {
      try {
        const fullPath = path.join(process.cwd(), file);
        code[file] = await fs.readFile(fullPath, 'utf-8');
      } catch (error) {
        console.warn(`Could not read ${file}: ${error.message}`);
      }
    }

    return code;
  }

  /**
   * Generate a fix using Gemini
   */
  async generateFix(context, sourceCode, lastError = null) {
    const basePrompt = await this.loadPrompt();

    let prompt = `${basePrompt}

---

## Bug Context

**Summary:** ${context.summary}

**Root Cause:** ${context.rootCause}

**Hypothesis:** ${context.hypothesis}

**Suggested Approach:** ${context.suggestedApproach}

**Test Task:** ${context.testTask}

**Errors:**
${context.errors.map((e) => `- ${e}`).join('\n')}

---

## Source Code to Fix

`;

    for (const [file, code] of Object.entries(sourceCode)) {
      prompt += `### ${file}

\`\`\`javascript
${code}
\`\`\`

`;
    }

    if (lastError) {
      prompt += `
---

## Previous Attempt Failed

The previous fix attempt failed with: ${lastError}

Please try a different approach.
`;
    }

    prompt += `
---

Now generate a fix and return as JSON.`;

    try {
      const result = await this.gemini.model.generateContent({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: this.config.gemini.maxTokens,
          temperature: this.config.gemini.fixTemperature,
        },
      });

      const responseText = result.response.text();
      return this.parseFixResponse(responseText);
    } catch (error) {
      console.error('Fix generation failed:', error.message);
      throw error;
    }
  }

  /**
   * Parse the fix response from LLM
   */
  parseFixResponse(responseText) {
    let jsonStr = responseText;

    // Remove markdown code blocks
    const jsonMatch = responseText.match(/```(?:json)?\n?([\s\S]*?)```/);
    if (jsonMatch) {
      jsonStr = jsonMatch[1];
    }

    // Find JSON object
    const objectMatch = jsonStr.match(/\{[\s\S]*\}/);
    if (objectMatch) {
      jsonStr = objectMatch[0];
    }

    try {
      const fix = JSON.parse(jsonStr);

      // Validate structure
      if (!fix.fixes || !Array.isArray(fix.fixes)) {
        throw new Error('Invalid fix structure: missing fixes array');
      }

      return fix;
    } catch (error) {
      console.error('Failed to parse fix response:', error.message);
      throw new Error(`Invalid fix response: ${error.message}`);
    }
  }

  /**
   * Check if fix meets confidence threshold
   */
  meetsConfidenceThreshold(confidence) {
    const levels = { low: 1, medium: 2, high: 3 };
    const minLevel = levels[this.config.fixAgent.minConfidence] || 2;
    const fixLevel = levels[confidence?.toLowerCase()] || 0;

    return fixLevel >= minLevel;
  }

  /**
   * Apply the fix to the codebase
   */
  async applyFix(ticket, fix) {
    const branchName = `${this.config.fixAgent.branchPrefix}${ticket.ticketNumber || ticket.id}`;

    // Create new branch
    try {
      execSync(`git checkout -b ${branchName}`, { stdio: 'pipe' });
    } catch (error) {
      // Branch might exist, try to checkout
      try {
        execSync(`git checkout ${branchName}`, { stdio: 'pipe' });
      } catch {
        throw new Error(`Failed to create/checkout branch: ${branchName}`);
      }
    }

    // Apply each fix
    for (const fileFix of fix.fixes) {
      const { file, changes } = fileFix;
      const fullPath = path.join(process.cwd(), file);

      // Read current content
      let content;
      try {
        content = await fs.readFile(fullPath, 'utf-8');
      } catch (error) {
        throw new Error(`Cannot read file to fix: ${file}`);
      }

      // Apply changes
      for (const change of changes) {
        if (change.type === 'replace') {
          if (!content.includes(change.search)) {
            throw new Error(`Search string not found in ${file}: "${change.search.substring(0, 50)}..."`);
          }

          content = content.replace(change.search, change.replace);
        }
      }

      // Write updated content
      await fs.writeFile(fullPath, content, 'utf-8');
      console.log(`Applied fix to: ${file}`);
    }

    // Commit changes
    execSync('git add -A', { stdio: 'pipe' });
    execSync(
      `git commit -m "fix: ${ticket.subject.replace(this.config.ticket?.subjectPrefix || '[Auto-Bug]', '').trim()}\n\nTicket: ${ticket.ticketNumber || ticket.id}\nAuto-generated fix by Bug Pipeline"`,
      { stdio: 'pipe' }
    );

    return branchName;
  }

  /**
   * Validate the fix by running tests
   */
  async validateFix(context) {
    if (!this.config.fixAgent.testBeforeApply) {
      return true;
    }

    // Determine which test command to run
    const testCommand =
      context.testType === 'api'
        ? this.config.fixAgent.testCommands.api
        : this.config.fixAgent.testCommands.e2e;

    console.log(`Validating fix with: ${testCommand}`);

    return new Promise((resolve) => {
      const testProcess = spawn(testCommand, [], {
        shell: true,
        stdio: 'pipe',
      });

      let output = '';
      testProcess.stdout?.on('data', (data) => {
        output += data.toString();
      });
      testProcess.stderr?.on('data', (data) => {
        output += data.toString();
      });

      testProcess.on('close', (code) => {
        if (code === 0) {
          console.log('Tests passed!');
          resolve(true);
        } else {
          console.log('Tests failed');
          console.log(output.substring(0, 500));
          resolve(false);
        }
      });

      // Timeout after 5 minutes
      setTimeout(() => {
        testProcess.kill();
        console.log('Test validation timed out');
        resolve(false);
      }, 5 * 60 * 1000);
    });
  }

  /**
   * Rollback a fix by switching back to main
   */
  async rollbackFix(branchName) {
    try {
      execSync('git checkout main', { stdio: 'pipe' });
      execSync(`git branch -D ${branchName}`, { stdio: 'pipe' });
      console.log(`Rolled back branch: ${branchName}`);
    } catch (error) {
      console.warn('Rollback warning:', error.message);
    }
  }

  /**
   * Create a pull request
   */
  async createPullRequest(ticket, fix, branchName) {
    // Push branch
    try {
      execSync(`git push -u origin ${branchName}`, { stdio: 'pipe' });
    } catch (error) {
      throw new Error(`Failed to push branch: ${error.message}`);
    }

    // Create PR using gh CLI
    const title = ticket.subject.replace(this.config.ticket?.subjectPrefix || '[Auto-Bug]', '[Auto-Fix]');
    const body = `## Auto-Generated Fix

**Ticket:** ${ticket.ticketNumber || ticket.id}

## Changes
${fix.fixes.map((f) => `- ${f.file}: ${f.description}`).join('\n')}

## Explanation
${fix.explanation}

## Confidence
${fix.confidence}

## Risks
${fix.risks?.length > 0 ? fix.risks.map((r) => `- ${r}`).join('\n') : 'No significant risks identified'}

## Testing Notes
${fix.testingNotes || 'Run the original failing test to verify the fix'}

---
*This PR was auto-generated by the Bug Fix Pipeline*
`;

    try {
      const result = execSync(
        `gh pr create --title "${title}" --body "${body.replace(/"/g, '\\"')}" --base main`,
        { encoding: 'utf-8' }
      );

      // Extract PR URL from output
      const prUrl = result.trim().split('\n').pop();
      return prUrl;
    } catch (error) {
      console.warn('PR creation with gh failed:', error.message);
      // Return branch URL as fallback
      return `Branch pushed: ${branchName}`;
    }
  }

  /**
   * Process all pending tickets
   */
  async processPendingTickets() {
    const tickets = await this.ticketCreator.getPendingTickets();

    if (tickets.length === 0) {
      console.log('No pending tickets to process');
      return [];
    }

    console.log(`Found ${tickets.length} pending ticket(s)`);

    const results = [];
    for (const ticket of tickets) {
      const result = await this.processTicket(ticket);
      results.push(result);

      // Return to main branch between tickets
      try {
        execSync('git checkout main', { stdio: 'pipe' });
      } catch {
        // Ignore
      }
    }

    return results;
  }
}

module.exports = FixAgent;
