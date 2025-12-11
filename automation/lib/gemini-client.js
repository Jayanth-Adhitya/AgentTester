/**
 * Gemini 2.5 Flash Client for Test Generation
 * Wraps Google Generative AI SDK for Playwright test generation
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');
const fs = require('fs').promises;
const path = require('path');

class GeminiClient {
  constructor(config) {
    if (!process.env.GEMINI_API_KEY) {
      throw new Error('GEMINI_API_KEY environment variable is required');
    }

    this.genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    this.model = this.genAI.getGenerativeModel({
      model: config.gemini.model,
    });
    this.config = config;
    this.promptCache = new Map();
  }

  /**
   * Load a prompt template from the prompts directory
   */
  async loadPrompt(promptName) {
    if (this.promptCache.has(promptName)) {
      return this.promptCache.get(promptName);
    }

    const promptPath = path.join(
      __dirname,
      '../config/prompts',
      `${promptName}.prompt.md`
    );

    try {
      const content = await fs.readFile(promptPath, 'utf-8');
      this.promptCache.set(promptName, content);
      return content;
    } catch (error) {
      console.error(`Failed to load prompt: ${promptName}`, error.message);
      return '';
    }
  }

  /**
   * Load the shared context prompt
   */
  async loadSharedContext() {
    const contextPath = path.join(
      __dirname,
      '../config/prompts',
      'shared-context.md'
    );

    try {
      return await fs.readFile(contextPath, 'utf-8');
    } catch (error) {
      console.error('Failed to load shared context', error.message);
      return '';
    }
  }

  /**
   * Build the full prompt for test generation
   */
  buildPrompt(basePrompt, sharedContext, context) {
    const { sourceCode, filePath, type, metadata, existingTests } = context;

    // Different instructions for E2E (JSON tasks) vs API (TypeScript code)
    const instructions = type === 'e2e'
      ? `## Instructions:
1. Generate natural language test tasks for the browser-use AI agent
2. Follow the task format and guidelines in the prompts above
3. Return ONLY a valid JSON array - no markdown code blocks
4. Each task should be a clear, actionable instruction
5. Include both happy path and error scenarios
6. Always include verification steps in each task`
      : `## Instructions:
1. Generate comprehensive Playwright tests for the code above
2. Follow the patterns and guidelines in the prompts
3. Return ONLY valid TypeScript code - no markdown code blocks
4. Start with imports, then describe blocks
5. Include both positive and negative test cases
6. Use the locator priority order specified`;

    return `${sharedContext}

---

${basePrompt}

---

## Source Code to Generate Tests For:

**File Path:** \`${filePath}\`
**Type:** ${type}

\`\`\`javascript
${sourceCode}
\`\`\`

## Extracted Metadata:
${JSON.stringify(metadata, null, 2)}

## Existing Test Patterns (for consistency):
${existingTests ? `\`\`\`${type === 'e2e' ? 'json' : 'typescript'}\n${existingTests}\n\`\`\`` : 'No existing tests found. Generate tests from scratch.'}

---

${instructions}
`;
  }

  /**
   * Parse the test code from Gemini's response
   * Handles both JSON (E2E) and TypeScript (API) formats
   */
  parseTestOutput(rawOutput, type = 'api') {
    let code = rawOutput;

    if (type === 'e2e') {
      // For E2E, extract JSON array
      const jsonBlockMatch = rawOutput.match(/```(?:json)?\n?([\s\S]*?)```/);
      if (jsonBlockMatch) {
        code = jsonBlockMatch[1];
      }

      // Try to find JSON array in the response
      const jsonArrayMatch = code.match(/\[[\s\S]*\]/);
      if (jsonArrayMatch) {
        code = jsonArrayMatch[0];
      }

      // Clean up and validate JSON
      code = code.trim();

      return {
        code,
        raw: rawOutput,
        isValid: this.validateE2EOutput(code),
      };
    }

    // For API tests, extract TypeScript code
    const codeBlockMatch = rawOutput.match(/```(?:typescript|javascript)?\n?([\s\S]*?)```/);
    if (codeBlockMatch) {
      code = codeBlockMatch[1];
    }

    // Clean up the code
    code = code
      .trim()
      // Remove any leading/trailing backticks
      .replace(/^`+|`+$/g, '')
      // Ensure proper line endings
      .replace(/\r\n/g, '\n');

    return {
      code,
      raw: rawOutput,
      isValid: this.validateTestCode(code),
    };
  }

  /**
   * Validate E2E JSON task output
   */
  validateE2EOutput(code) {
    try {
      const parsed = JSON.parse(code);
      if (!Array.isArray(parsed)) {
        return false;
      }
      // Check that each task has required fields
      return parsed.every(
        (task) =>
          typeof task.task === 'string' &&
          task.task.length > 10 // Task should be meaningful
      );
    } catch {
      return false;
    }
  }

  /**
   * Basic validation of generated API test code (TypeScript)
   */
  validateTestCode(code) {
    const requiredPatterns = [
      /import.*@playwright\/test/,
      /test\.describe|test\(/,
      /expect\(/,
    ];

    return requiredPatterns.every((pattern) => pattern.test(code));
  }

  /**
   * Generate tests for the given context
   */
  async generateTest(context) {
    const { type } = context;

    // Load prompts
    const [basePrompt, sharedContext] = await Promise.all([
      this.loadPrompt(type), // 'e2e' or 'api'
      this.loadSharedContext(),
    ]);

    const fullPrompt = this.buildPrompt(basePrompt, sharedContext, context);

    const testFormat = type === 'e2e' ? 'JSON tasks' : 'TypeScript tests';
    console.log(`Generating ${testFormat} for: ${context.filePath}`);

    try {
      const result = await this.model.generateContent({
        contents: [{ role: 'user', parts: [{ text: fullPrompt }] }],
        generationConfig: {
          maxOutputTokens: this.config.gemini.maxTokens,
          temperature: this.config.gemini.temperature,
        },
      });

      const responseText = result.response.text();
      const parsed = this.parseTestOutput(responseText, type);

      if (!parsed.isValid) {
        console.warn(`Generated ${testFormat} may be incomplete or invalid`);
      }

      return parsed;
    } catch (error) {
      console.error('Gemini API error:', error.message);
      throw new Error(`Test generation failed: ${error.message}`);
    }
  }

  /**
   * Generate tests with retry logic
   */
  async generateTestWithRetry(context, maxRetries = 2) {
    let lastError;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const result = await this.generateTest(context);
        if (result.isValid) {
          return result;
        }
        console.warn(`Attempt ${attempt}: Generated code invalid, retrying...`);
      } catch (error) {
        lastError = error;
        console.warn(`Attempt ${attempt} failed: ${error.message}`);

        if (attempt < maxRetries) {
          // Exponential backoff
          await new Promise((resolve) =>
            setTimeout(resolve, Math.pow(2, attempt) * 1000)
          );
        }
      }
    }

    throw lastError || new Error('Test generation failed after retries');
  }
}

module.exports = GeminiClient;
