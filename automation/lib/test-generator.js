/**
 * Test Generator
 * Orchestrates code analysis and Gemini-based test generation
 */

const fs = require('fs').promises;
const path = require('path');
const GeminiClient = require('./gemini-client');
const CodeAnalyzer = require('./code-analyzer');

class TestGenerator {
  constructor(config) {
    this.config = config;
    this.gemini = new GeminiClient(config);
    this.analyzer = new CodeAnalyzer(config);
  }

  /**
   * Generate tests for a specific file
   */
  async generateForFile(filePath, options = {}) {
    const absolutePath = path.isAbsolute(filePath)
      ? filePath
      : path.resolve(process.cwd(), filePath);

    // Analyze the file
    const analysis = await this.analyzer.analyzeFile(absolutePath);

    if (analysis.type === 'unknown') {
      console.warn(`Unknown file type: ${filePath}, skipping`);
      return null;
    }

    // Load existing test patterns for consistency
    const existingTests = await this.loadExistingTestPatterns(analysis.type);

    // Build context for Gemini
    const context = {
      ...analysis,
      sourceCode: analysis.content,
      existingTests,
    };

    // Generate tests
    const generated = await this.gemini.generateTestWithRetry(context);

    // Determine output path
    const outputPath = this.getOutputPath(analysis, options);

    // Save if requested
    if (options.save || options.run) {
      await this.saveTest(generated, outputPath);
      await this.logGeneration({
        timestamp: new Date().toISOString(),
        sourcePath: filePath,
        outputPath,
        type: analysis.type,
        ephemeral: !!options.ephemeral,
        metadata: analysis.metadata,
      });
    }

    return {
      ...generated,
      analysis,
      outputPath,
    };
  }

  /**
   * Generate tests based on git diff
   */
  async generateFromDiff(changedFiles, options = {}) {
    const results = [];

    for (const file of changedFiles) {
      if (!this.shouldGenerateTest(file)) {
        console.log(`Skipping: ${file} (not in trigger patterns)`);
        continue;
      }

      try {
        console.log(`Processing: ${file}`);
        const result = await this.generateForFile(file, options);
        if (result) {
          results.push(result);
        }
      } catch (error) {
        console.error(`Error processing ${file}:`, error.message);
        results.push({
          path: file,
          error: error.message,
        });
      }
    }

    return results;
  }

  /**
   * Generate tests for a specific feature area
   */
  async generateForFeature(featureName, options = {}) {
    const feature = this.config.features[featureName];

    if (!feature) {
      throw new Error(`Unknown feature: ${featureName}`);
    }

    const results = [];
    const projectRoot = process.cwd();

    // Find files matching the feature paths
    for (const pathPattern of feature.paths) {
      const fullPath = path.join(projectRoot, pathPattern);

      try {
        // Check if it's a file or directory pattern
        const stats = await fs.stat(fullPath).catch(() => null);

        if (stats && stats.isFile()) {
          const result = await this.generateForFile(fullPath, options);
          if (result) results.push(result);
        } else {
          // Try as a glob-like pattern (simplified)
          const files = await this.findFilesMatching(pathPattern);
          for (const file of files) {
            const result = await this.generateForFile(file, options);
            if (result) results.push(result);
          }
        }
      } catch (error) {
        console.error(`Error processing ${pathPattern}:`, error.message);
      }
    }

    return results;
  }

  /**
   * Check if a file should have tests generated
   */
  shouldGenerateTest(filePath) {
    const { triggers } = this.config;

    // Check if file matches any auto-generate pattern
    const isMatch = triggers.autoGenerate.some((pattern) => {
      const regex = this.globToRegex(pattern);
      return regex.test(filePath);
    });

    // Check if file matches any ignore pattern
    const isIgnored = triggers.ignore.some((pattern) => {
      const regex = this.globToRegex(pattern);
      return regex.test(filePath);
    });

    return isMatch && !isIgnored;
  }

  /**
   * Convert glob pattern to regex
   */
  globToRegex(pattern) {
    const escaped = pattern
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*\*/g, '{{DOUBLESTAR}}')
      .replace(/\*/g, '[^/]*')
      .replace(/{{DOUBLESTAR}}/g, '.*');
    return new RegExp(escaped);
  }

  /**
   * Find files matching a pattern (simplified)
   */
  async findFilesMatching(pattern) {
    const files = [];
    const parts = pattern.split('/');
    const baseDir = parts[0];

    try {
      const fullBaseDir = path.join(process.cwd(), baseDir);
      const entries = await fs.readdir(fullBaseDir, {
        withFileTypes: true,
        recursive: true,
      });

      for (const entry of entries) {
        if (entry.isFile()) {
          const fullPath = path.join(entry.path || fullBaseDir, entry.name);
          const relativePath = path.relative(process.cwd(), fullPath);

          if (this.globToRegex(pattern).test(relativePath)) {
            files.push(fullPath);
          }
        }
      }
    } catch (error) {
      // Directory doesn't exist or not accessible
    }

    return files;
  }

  /**
   * Load existing test patterns for consistency
   */
  async loadExistingTestPatterns(type) {
    const testDir = path.join(
      process.cwd(),
      this.config.output.generatedDir,
      type
    );

    try {
      const files = await fs.readdir(testDir);
      const specFiles = files.filter(
        (f) => f.endsWith('.spec.ts') || f.endsWith('.spec.js')
      );

      if (specFiles.length > 0) {
        const sampleTest = await fs.readFile(
          path.join(testDir, specFiles[0]),
          'utf-8'
        );
        // Return first 2000 chars as pattern reference
        return sampleTest.slice(0, 2000);
      }
    } catch {
      // No existing tests
    }

    return null;
  }

  /**
   * Get output path for generated test
   * E2E tests -> .json (for browser-use)
   * API tests -> .spec.ts (for Playwright)
   */
  getOutputPath(analysis, options) {
    const baseName = path.basename(
      analysis.filePath,
      path.extname(analysis.filePath)
    );

    const baseDir = options.ephemeral
      ? this.config.output.ephemeralDir
      : path.join(this.config.output.generatedDir, analysis.type);

    // E2E tests use JSON format for browser-use
    // API tests use TypeScript for Playwright
    const extension = analysis.type === 'e2e' ? '.json' : '.spec.ts';

    return path.join(process.cwd(), baseDir, `${baseName}${extension}`);
  }

  /**
   * Save generated test to file
   * Handles both JSON (E2E) and TypeScript (API) formats
   */
  async saveTest(generated, outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });

    // For E2E tests (JSON), save the tasks array
    // For API tests (TypeScript), save the code
    if (outputPath.endsWith('.json')) {
      // E2E test tasks - save as JSON
      const content = typeof generated.code === 'string'
        ? generated.code
        : JSON.stringify(generated.code, null, 2);
      await fs.writeFile(outputPath, content, 'utf-8');
    } else {
      // API test code - save as TypeScript
      await fs.writeFile(outputPath, generated.code, 'utf-8');
    }

    console.log(`Saved: ${outputPath}`);
  }

  /**
   * Log test generation for tracking
   */
  async logGeneration(entry) {
    const logPath = path.join(
      process.cwd(),
      this.config.output.reportsDir,
      'generation-log.json'
    );

    let log = [];
    try {
      const existing = await fs.readFile(logPath, 'utf-8');
      log = JSON.parse(existing);
    } catch {
      // No existing log
    }

    log.push(entry);

    await fs.mkdir(path.dirname(logPath), { recursive: true });
    await fs.writeFile(logPath, JSON.stringify(log, null, 2));
  }

  /**
   * Validate generated test code
   */
  validateGeneratedTest(code) {
    const checks = {
      hasImports: /import.*@playwright\/test/.test(code),
      hasDescribe: /test\.describe|describe\(/.test(code),
      hasTests: /test\(/.test(code),
      hasExpect: /expect\(/.test(code),
      noHardcodedWaits: !/waitForTimeout\s*\(\s*\d+\s*\)/.test(code),
      usesRecommendedLocators: /getByTestId|getByRole|getByLabel|getByText/.test(
        code
      ),
    };

    const isValid = Object.values(checks).every(Boolean);

    return {
      isValid,
      checks,
      warnings: Object.entries(checks)
        .filter(([, passed]) => !passed)
        .map(([name]) => `Missing: ${name}`),
    };
  }
}

module.exports = TestGenerator;
