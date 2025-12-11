/**
 * Bug Analyzer
 * Analyzes test failures using Gemini to extract meaningful bug information
 *
 * Enhanced with:
 * - Structured LLM instructions
 * - Context window management
 * - Git context tracking
 * - Fingerprint generation for deduplication
 */

const fs = require('fs').promises;
const path = require('path');
const { execSync } = require('child_process');
const crypto = require('crypto');
const ContextManager = require('./context-manager');

class BugAnalyzer {
  constructor(geminiClient, codeAnalyzer, config) {
    this.gemini = geminiClient;
    this.codeAnalyzer = codeAnalyzer;
    this.config = config;
    this.promptCache = null;
    this.instructionsCache = null;
    this.contextManager = new ContextManager({
      maxTokens: config.gemini?.maxTokens || 100000,
    });
  }

  /**
   * Load the bug analysis prompt
   */
  async loadPrompt() {
    if (this.promptCache) {
      return this.promptCache;
    }

    const promptPath = path.join(
      __dirname,
      '../config/prompts/bug-analysis.prompt.md'
    );

    try {
      this.promptCache = await fs.readFile(promptPath, 'utf-8');
      return this.promptCache;
    } catch (error) {
      console.error('Failed to load bug analysis prompt:', error.message);
      throw error;
    }
  }

  /**
   * Load structured instructions for bug detection
   */
  async loadInstructions() {
    if (this.instructionsCache) {
      return this.instructionsCache;
    }

    const instructionsPath = path.join(
      __dirname,
      '../config/instructions/bug-detection.instructions.md'
    );

    try {
      this.instructionsCache = await fs.readFile(instructionsPath, 'utf-8');
      return this.instructionsCache;
    } catch (error) {
      console.warn('Instructions file not found, using default prompt');
      return null;
    }
  }

  /**
   * Capture current git context (STEP 1 from instructions)
   */
  getGitContext() {
    try {
      const branch = execSync('git branch --show-current', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();

      const commit = execSync('git rev-parse HEAD', {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();

      const isDirty =
        execSync('git status --porcelain', {
          encoding: 'utf-8',
          stdio: ['pipe', 'pipe', 'pipe'],
        }).trim().length > 0;

      return {
        branch,
        commit,
        commitShort: commit.substring(0, 8),
        isDirty,
        timestamp: new Date().toISOString(),
      };
    } catch (error) {
      console.warn('Could not get git context:', error.message);
      return {
        branch: 'unknown',
        commit: 'unknown',
        commitShort: 'unknown',
        isDirty: false,
        timestamp: new Date().toISOString(),
      };
    }
  }

  /**
   * Generate bug fingerprint for deduplication (STEP 5 from instructions)
   */
  generateFingerprint(bugData) {
    const normalized = {
      errorType: this.normalizeErrorType(bugData.errorMessage || ''),
      primaryFile: this.normalizePath(bugData.affectedFiles?.[0] || ''),
      keywords: this.extractKeywords(bugData.errorMessage || bugData.summary || ''),
    };

    const str = JSON.stringify(normalized, Object.keys(normalized).sort());
    return crypto.createHash('sha256').update(str).digest('hex').substring(0, 16);
  }

  /**
   * Normalize error type
   */
  normalizeErrorType(errorMessage) {
    if (!errorMessage) return 'unknown';
    const msg = errorMessage.toLowerCase();

    if (msg.includes('timeout')) return 'timeout';
    if (msg.includes('not found') || msg.includes('cannot find')) return 'not_found';
    if (msg.includes('assert') || msg.includes('expect')) return 'assertion';
    if (msg.includes('null') || msg.includes('undefined')) return 'null_reference';
    if (msg.includes('network') || msg.includes('fetch')) return 'network';

    return 'unknown';
  }

  /**
   * Normalize file path
   */
  normalizePath(filePath) {
    if (!filePath) return '';
    return filePath
      .replace(/\\/g, '/')
      .replace(/^.*?(src|website|server|automation)\//, '$1/')
      .toLowerCase();
  }

  /**
   * Extract keywords from text
   */
  extractKeywords(text) {
    if (!text) return [];
    const stopWords = new Set(['the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'her', 'was', 'one', 'our', 'out']);

    return text
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stopWords.has(w))
      .slice(0, 10)
      .sort();
  }

  /**
   * Analyze a test failure
   * @param {Object} testResult - The failed test result
   * @param {Object} options - Additional options (instructions, similarBugs)
   * @returns {Object} Structured bug analysis with fingerprint
   */
  async analyzeFailure(testResult, options = {}) {
    const { task, url, errors, actions, testType, sourceFile } = testResult;

    console.log(`Analyzing failure: ${task.substring(0, 60)}...`);

    // STEP 1: Capture git context
    const gitContext = this.getGitContext();
    console.log(`Git context: ${gitContext.branch}@${gitContext.commitShort}`);

    // STEP 2: Extract affected files from errors and test context
    const affectedFiles = await this.extractAffectedFiles(testResult);

    // STEP 3: Build context using context manager
    const builtContext = await this.contextManager.buildBugContext(
      {
        errorMessage: errors.join('\n'),
        task,
        affectedFiles,
        stackTrace: testResult.stackTrace,
      },
      {
        includeCode: true,
        extractRelevant: true,
        similarBugs: options.similarBugs || [],
      }
    );

    // STEP 4: Build the analysis prompt
    const prompt = await this.buildAnalysisPrompt(testResult, builtContext);

    // Call Gemini for analysis
    try {
      const result = await this.gemini.model.generateContent({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          maxOutputTokens: this.config.gemini.maxTokens,
          temperature: this.config.gemini.analysisTemperature,
        },
      });

      const responseText = result.response.text();
      const analysis = this.parseAnalysisResponse(responseText);

      // STEP 5: Generate fingerprint
      const fingerprint = this.generateFingerprint({
        errorMessage: errors[0] || '',
        affectedFiles: analysis.affectedFiles || affectedFiles,
        summary: analysis.summary,
      });

      // Enhance with metadata
      analysis.fingerprint = fingerprint;
      analysis.gitContext = gitContext;
      analysis.testMetadata = {
        task,
        url,
        testType,
        sourceFile,
        errorCount: errors.length,
        actionCount: actions.length,
      };
      analysis.contextStats = this.contextManager.getStats();

      return analysis;
    } catch (error) {
      console.error('Bug analysis failed:', error.message);
      throw new Error(`Bug analysis failed: ${error.message}`);
    }
  }

  /**
   * Extract potentially affected files from test result
   */
  async extractAffectedFiles(testResult) {
    const files = new Set();
    const { errors, actions, sourceFile, task, url } = testResult;

    // Add source file if specified
    if (sourceFile) {
      files.add(sourceFile);
    }

    // Try to extract file paths from error messages
    for (const error of errors) {
      // Match common file path patterns
      const pathMatches = error.match(
        /(?:src|server|website)\/[^\s:'"]+\.(js|jsx|ts|tsx)/g
      );
      if (pathMatches) {
        pathMatches.forEach((p) => files.add(p));
      }
    }

    // Infer files from URL path
    if (url) {
      const urlPath = new URL(url).pathname;
      if (urlPath && urlPath !== '/') {
        // Try to find matching page/component
        const pageName = urlPath.split('/').filter(Boolean)[0];
        if (pageName) {
          // Common patterns
          const possibleFiles = [
            `website/src/pages/${this.capitalize(pageName)}.jsx`,
            `src/components/${this.capitalize(pageName)}.jsx`,
            `src/${this.capitalize(pageName)}.jsx`,
          ];

          for (const file of possibleFiles) {
            try {
              await fs.access(path.join(process.cwd(), file));
              files.add(file);
            } catch {
              // File doesn't exist, skip
            }
          }
        }
      }
    }

    // Infer from task description
    const taskLower = task.toLowerCase();
    const featureKeywords = {
      login: ['website/src/pages/Login.jsx', 'src/context/AuthContext.jsx', 'server/routes/auth.js'],
      signup: ['website/src/pages/Signup.jsx', 'src/context/AuthContext.jsx', 'server/routes/auth.js'],
      chat: ['src/components/ChatInterface.jsx'],
      settings: ['src/components/SystemSettings.jsx', 'src/components/LLMSettings.jsx'],
      dashboard: ['website/src/pages/Home.jsx'],
    };

    for (const [keyword, relatedFiles] of Object.entries(featureKeywords)) {
      if (taskLower.includes(keyword)) {
        for (const file of relatedFiles) {
          try {
            await fs.access(path.join(process.cwd(), file));
            files.add(file);
          } catch {
            // File doesn't exist, skip
          }
        }
      }
    }

    // Limit to max files
    const fileArray = Array.from(files).slice(0, this.config.analyzer.maxFilesToAnalyze);
    return fileArray;
  }

  /**
   * Load source code for affected files
   */
  async loadCodeContext(filePaths) {
    const context = {};

    for (const filePath of filePaths) {
      try {
        const fullPath = path.join(process.cwd(), filePath);
        const content = await fs.readFile(fullPath, 'utf-8');

        // Truncate very long files
        const lines = content.split('\n');
        const truncated =
          lines.length > 200
            ? lines.slice(0, 200).join('\n') + '\n// ... truncated ...'
            : content;

        context[filePath] = truncated;
      } catch (error) {
        console.warn(`Could not read ${filePath}: ${error.message}`);
      }
    }

    return context;
  }

  /**
   * Build the full analysis prompt
   */
  async buildAnalysisPrompt(testResult, builtContext) {
    const basePrompt = await this.loadPrompt();
    const instructions = await this.loadInstructions();
    const { task, url, errors, actions, testType, sourceFile } = testResult;

    // Start with instructions if available
    let prompt = instructions
      ? `${instructions}\n\n---\n\n`
      : '';

    // Add base prompt
    prompt += `${basePrompt}

---

## Test Failure Details

**Test Type:** ${testType || 'e2e'}
**Task:** ${task}
**URL:** ${url || 'N/A'}
**Source File:** ${sourceFile || 'N/A'}

### Errors
${errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}

### Actions Taken
${actions.length > 0 ? actions.map((a, i) => `${i + 1}. ${a}`).join('\n') : 'No actions recorded'}

---

## Context (${builtContext.usagePercent} of token budget)

${builtContext.formatted}

---

**IMPORTANT:** Follow the structured instructions above. Return JSON with fingerprint included.
Analyze this failure and return your analysis as JSON.`;

    return prompt;
  }

  /**
   * Transform analysis from instruction format to expected format
   * Handles both new instruction-based format and legacy format
   */
  transformAnalysisFormat(raw) {
    // If already in expected format, return as-is
    if (raw.summary && raw.rootCause) {
      return raw;
    }

    // Transform from instruction format (failure, preconditions, reproductionSteps, etc.)
    const analysis = {
      // Extract summary from failure info or create one
      summary: raw.failure?.errorMessage
        ? `${raw.failure.errorType || 'Error'}: ${raw.failure.errorMessage.substring(0, 100)}`
        : raw.summary || 'Unknown error',

      // Root cause from failure info
      rootCause: raw.failure?.errorMessage || raw.rootCause || 'Unknown',

      // Error type
      errorType: raw.failure?.errorType || this.normalizeErrorType(raw.failure?.errorMessage),

      // Affected files from failure or sourceFile
      affectedFiles: raw.failure?.sourceFile
        ? [raw.failure.sourceFile]
        : raw.affectedFiles || [],

      // Priority based on error type
      suggestedPriority: this.determinePriority(raw),

      // Reproduction steps - flatten from structured format
      reproductionSteps: Array.isArray(raw.reproductionSteps)
        ? raw.reproductionSteps.map((step) =>
            typeof step === 'string' ? step : `${step.step}. [${step.type}] ${step.description}`
          )
        : [],

      // Preconditions
      preconditions: raw.preconditions || {},

      // Git context (pass through)
      gitContext: raw.gitContext,

      // Environment (pass through)
      environment: raw.environment,

      // Fingerprint from deduplication section
      fingerprint: raw.deduplication?.fingerprint || raw.fingerprint,

      // Original raw data
      raw: raw,
    };

    // Extract hypothesis - common causes
    if (raw.failure?.errorType === 'ElementNotFoundError') {
      analysis.hypothesis = `UI element mismatch: Expected '${raw.failure?.expected}' but found '${raw.failure?.actual}'`;
      analysis.suggestedApproach = 'Update the test to use correct element text or update the UI component';
    } else {
      analysis.hypothesis = raw.hypothesis || 'Requires investigation';
      analysis.suggestedApproach = raw.suggestedApproach || 'Manual investigation required';
    }

    return analysis;
  }

  /**
   * Determine priority based on error type and context
   */
  determinePriority(raw) {
    const errorType = raw.failure?.errorType?.toLowerCase() || '';
    const errorMsg = (raw.failure?.errorMessage || '').toLowerCase();

    // High priority errors
    if (errorType.includes('crash') || errorType.includes('security') ||
        errorMsg.includes('unauthorized') || errorMsg.includes('crash')) {
      return 'high';
    }

    // Low priority - UI text mismatches, styling issues
    if (errorType.includes('elementnotfound') || errorMsg.includes('not found') ||
        errorMsg.includes('button') || errorMsg.includes('text')) {
      return 'low';
    }

    // Default to medium
    return 'medium';
  }

  /**
   * Parse the LLM response into structured analysis
   */
  parseAnalysisResponse(responseText) {
    // Try to extract JSON from response
    let jsonStr = responseText;

    // Remove markdown code blocks if present
    const jsonMatch = responseText.match(/```(?:json)?\n?([\s\S]*?)```/);
    if (jsonMatch) {
      jsonStr = jsonMatch[1];
    }

    // Try to find JSON object in response
    const objectMatch = jsonStr.match(/\{[\s\S]*\}/);
    if (objectMatch) {
      jsonStr = objectMatch[0];
    }

    try {
      const raw = JSON.parse(jsonStr);

      // Transform from instruction format to expected format
      const analysis = this.transformAnalysisFormat(raw);

      // Validate required fields
      const required = ['summary', 'rootCause', 'affectedFiles', 'suggestedPriority'];
      for (const field of required) {
        if (!analysis[field]) {
          console.warn(`Missing field in analysis: ${field}`);
          analysis[field] = analysis[field] || (field === 'affectedFiles' ? [] : 'Unknown');
        }
      }

      return analysis;
    } catch (error) {
      // Try to extract partial data from truncated JSON
      console.warn('JSON parse failed, attempting partial extraction...');

      const analysis = {
        summary: 'Unknown',
        rootCause: 'Unknown',
        affectedFiles: [],
        reproductionSteps: [],
        suggestedPriority: 'medium',
        hypothesis: 'Unknown',
        suggestedApproach: 'Manual investigation required',
      };

      // Extract summary
      const summaryMatch = jsonStr.match(/"summary"\s*:\s*"([^"]+)"/);
      if (summaryMatch) {
        analysis.summary = summaryMatch[1];
      }

      // Extract rootCause
      const rootCauseMatch = jsonStr.match(/"rootCause"\s*:\s*"([^"]+)"/);
      if (rootCauseMatch) {
        analysis.rootCause = rootCauseMatch[1];
      }

      // Extract affectedFiles
      const filesMatch = jsonStr.match(/"affectedFiles"\s*:\s*\[([\s\S]*?)\]/);
      if (filesMatch) {
        const files = filesMatch[1].match(/"([^"]+)"/g);
        if (files) {
          analysis.affectedFiles = files.map((f) => f.replace(/"/g, ''));
        }
      }

      // Extract priority
      const priorityMatch = jsonStr.match(/"suggestedPriority"\s*:\s*"(low|medium|high)"/i);
      if (priorityMatch) {
        analysis.suggestedPriority = priorityMatch[1].toLowerCase();
      }

      // Extract hypothesis
      const hypothesisMatch = jsonStr.match(/"hypothesis"\s*:\s*"([^"]+)"/);
      if (hypothesisMatch) {
        analysis.hypothesis = hypothesisMatch[1];
      }

      // If we got meaningful data, return it
      if (analysis.summary !== 'Unknown' || analysis.affectedFiles.length > 0) {
        console.log('Partial extraction successful');
        return analysis;
      }

      console.error('Failed to parse analysis response:', error.message);
      console.error('Raw response:', responseText.substring(0, 500));

      // Return a fallback analysis
      return {
        summary: 'Analysis parsing failed - manual review needed',
        rootCause: 'Could not parse LLM response',
        affectedFiles: [],
        reproductionSteps: [],
        suggestedPriority: 'medium',
        hypothesis: 'LLM response was not valid JSON',
        suggestedApproach: 'Manual investigation required',
        rawResponse: responseText.substring(0, 1000),
      };
    }
  }

  /**
   * Analyze multiple failures
   */
  async analyzeFailures(testResults) {
    const analyses = [];

    for (const result of testResults) {
      if (!result.success) {
        try {
          const analysis = await this.analyzeFailure(result);
          analyses.push({
            testResult: result,
            analysis,
          });
        } catch (error) {
          console.error(`Failed to analyze: ${result.task.substring(0, 50)}...`, error.message);
          analyses.push({
            testResult: result,
            analysis: null,
            error: error.message,
          });
        }
      }
    }

    return analyses;
  }

  /**
   * Helper to capitalize first letter
   */
  capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
}

module.exports = BugAnalyzer;
