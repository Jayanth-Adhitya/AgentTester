#!/usr/bin/env node
/**
 * AI Test Generator CLI
 * Main entry point for generating tests using Gemini 2.5 Flash
 *
 * Usage:
 *   node generate-tests.js generate <file> [options]
 *   node generate-tests.js diff [options]
 *   node generate-tests.js feature <name> [options]
 */

// Load environment variables from .env
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;

// Load configuration
const config = require('../config/generator.config');
const TestGenerator = require('../lib/test-generator');

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const command = args[0];
  const options = {
    command,
    target: null,
    save: false,
    run: false,
    ephemeral: false,
    base: 'main',
    features: [],
  };

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--save' || arg === '-s') {
      options.save = true;
    } else if (arg === '--run' || arg === '-r') {
      options.run = true;
      options.save = true; // Must save to run
    } else if (arg === '--ephemeral' || arg === '-e') {
      options.ephemeral = true;
    } else if (arg === '--base' || arg === '-b') {
      options.base = args[++i];
    } else if (arg === '--features' || arg === '-f') {
      options.features = args[++i].split(',');
    } else if (!arg.startsWith('-')) {
      options.target = arg;
    }
  }

  return options;
}

// Get changed files from git diff
async function getChangedFiles(baseBranch) {
  try {
    const output = execSync(
      `git diff --name-only ${baseBranch}...HEAD`,
      { encoding: 'utf-8' }
    );
    return output.trim().split('\n').filter(Boolean);
  } catch {
    // Fallback: get uncommitted changes
    try {
      const output = execSync('git diff --name-only HEAD', {
        encoding: 'utf-8',
      });
      return output.trim().split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }
}

// Run generated tests with Playwright
async function runTests(testPaths) {
  console.log('\n--- Running Generated Tests ---\n');

  const playwrightConfig = path.join(__dirname, '../playwright.config.ts');

  return new Promise((resolve, reject) => {
    const testProcess = spawn(
      'npx',
      ['playwright', 'test', ...testPaths, '-c', playwrightConfig],
      {
        stdio: 'inherit',
        shell: true,
      }
    );

    testProcess.on('close', (code) => {
      if (code === 0) {
        resolve(true);
      } else {
        reject(new Error(`Tests failed with code ${code}`));
      }
    });
  });
}

// Print usage help
function printHelp() {
  console.log(`
AI Test Generator CLI

Usage:
  node generate-tests.js <command> [options]

Commands:
  generate <file>     Generate tests for a specific file
  diff                Generate tests for files changed since base branch
  feature <name>      Generate tests for a specific feature area

Options:
  -s, --save          Save generated tests to file
  -r, --run           Save and run generated tests
  -e, --ephemeral     Save to ephemeral directory (not committed)
  -b, --base <branch> Base branch for diff comparison (default: main)
  -f, --features      Comma-separated feature names

Examples:
  # Generate tests for a specific file
  node generate-tests.js generate src/components/ChatInterface.jsx --save

  # Generate tests for all changes since main branch
  node generate-tests.js diff --base main --save --run

  # Generate tests for auth feature
  node generate-tests.js feature auth --save

  # Generate ephemeral tests (not committed)
  node generate-tests.js diff --ephemeral --run

Available features:
${Object.keys(config.features).map((f) => `  - ${f}`).join('\n')}
  `);
}

// Main execution
async function main() {
  const options = parseArgs();

  if (!options.command || options.command === 'help' || options.command === '-h') {
    printHelp();
    return;
  }

  // Check for API key
  if (!process.env.GEMINI_API_KEY) {
    console.error('Error: GEMINI_API_KEY environment variable is required');
    console.error('Set it with: export GEMINI_API_KEY=your-api-key');
    process.exit(1);
  }

  const generator = new TestGenerator(config);
  let results = [];

  try {
    switch (options.command) {
      case 'generate': {
        if (!options.target) {
          console.error('Error: File path required for generate command');
          process.exit(1);
        }

        console.log(`Generating tests for: ${options.target}`);
        const result = await generator.generateForFile(options.target, options);

        if (result) {
          results.push(result);
          console.log('\n--- Generated Test ---\n');
          console.log(result.code);
        }
        break;
      }

      case 'diff': {
        console.log(`Analyzing changes since: ${options.base}`);
        const changedFiles = await getChangedFiles(options.base);

        if (changedFiles.length === 0) {
          console.log('No changed files found');
          return;
        }

        console.log(`Found ${changedFiles.length} changed files:`);
        changedFiles.forEach((f) => console.log(`  - ${f}`));

        results = await generator.generateFromDiff(changedFiles, options);
        break;
      }

      case 'feature': {
        if (!options.target && options.features.length === 0) {
          console.error('Error: Feature name required');
          console.error(`Available: ${Object.keys(config.features).join(', ')}`);
          process.exit(1);
        }

        const features = options.target
          ? [options.target]
          : options.features;

        for (const featureName of features) {
          console.log(`\nGenerating tests for feature: ${featureName}`);
          const featureResults = await generator.generateForFeature(
            featureName,
            options
          );
          results.push(...featureResults);
        }
        break;
      }

      default:
        console.error(`Unknown command: ${options.command}`);
        printHelp();
        process.exit(1);
    }

    // Print summary
    console.log('\n--- Generation Summary ---\n');

    const successful = results.filter((r) => !r.error);
    const failed = results.filter((r) => r.error);

    console.log(`Total: ${results.length}`);
    console.log(`Success: ${successful.length}`);
    console.log(`Failed: ${failed.length}`);

    if (successful.length > 0) {
      console.log('\nGenerated files:');
      successful.forEach((r) => console.log(`  ✓ ${r.outputPath}`));
    }

    if (failed.length > 0) {
      console.log('\nFailed:');
      failed.forEach((r) => console.log(`  ✗ ${r.path}: ${r.error}`));
    }

    // Run tests if requested
    if (options.run && successful.length > 0) {
      const testPaths = successful.map((r) => r.outputPath);
      try {
        await runTests(testPaths);
        console.log('\n✓ All tests passed!');
      } catch (error) {
        console.error('\n✗ Some tests failed');
        process.exit(1);
      }
    }
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

main();
