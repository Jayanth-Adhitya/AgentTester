#!/usr/bin/env node
/**
 * Git Diff Analyzer for AI Test Generation
 * Analyzes git changes to detect features and generate test targets
 *
 * Usage:
 *   node analyze-diff.js --base main --head HEAD
 *   node analyze-diff.js --output github-output
 */

// Load environment variables from .env
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// Load feature configuration
const config = require('../config/generator.config');

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    base: 'main',
    head: 'HEAD',
    output: 'json', // 'json' or 'github-output'
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--base' || arg === '-b') {
      options.base = args[++i];
    } else if (arg === '--head' || arg === '-h') {
      options.head = args[++i];
    } else if (arg === '--output' || arg === '-o') {
      options.output = args[++i];
    }
  }

  return options;
}

// Get list of changed files
function getChangedFiles(base, head) {
  try {
    const output = execSync(`git diff --name-only ${base}...${head}`, {
      encoding: 'utf-8',
    });
    return output.trim().split('\n').filter(Boolean);
  } catch {
    // Fallback for local changes
    try {
      const output = execSync('git diff --name-only', { encoding: 'utf-8' });
      return output.trim().split('\n').filter(Boolean);
    } catch {
      return [];
    }
  }
}

// Get diff content for a file
function getDiffContent(base, head, file) {
  try {
    return execSync(`git diff ${base}...${head} -- "${file}"`, {
      encoding: 'utf-8',
    });
  } catch {
    return '';
  }
}

// Detect features from changed files
function detectFeatures(changedFiles, base, head) {
  const detectedFeatures = new Set();
  const affectedAreas = new Set();
  const testTargets = {
    e2e: [],
    api: [],
  };

  for (const file of changedFiles) {
    // Check each feature's path patterns
    for (const [featureName, featureConfig] of Object.entries(config.features)) {
      for (const pathPattern of featureConfig.paths) {
        if (file.includes(pathPattern) || file.startsWith(pathPattern)) {
          detectedFeatures.add(featureName);
          affectedAreas.add(featureName);

          // Determine test type
          if (
            featureConfig.testType === 'both' ||
            featureConfig.testType === 'e2e'
          ) {
            if (file.endsWith('.jsx') || file.endsWith('.tsx')) {
              testTargets.e2e.push(file);
            }
          }
          if (
            featureConfig.testType === 'both' ||
            featureConfig.testType === 'api'
          ) {
            if (
              file.includes('routes') ||
              file.includes('services') ||
              file.endsWith('.js')
            ) {
              testTargets.api.push(file);
            }
          }
        }
      }

      // Check keywords in diff content
      const diffContent = getDiffContent(base, head, file).toLowerCase();
      for (const keyword of featureConfig.keywords) {
        if (diffContent.includes(keyword.toLowerCase())) {
          detectedFeatures.add(featureName);
        }
      }
    }
  }

  return {
    features: Array.from(detectedFeatures),
    affectedAreas: Array.from(affectedAreas),
    testTargets: {
      e2e: [...new Set(testTargets.e2e)],
      api: [...new Set(testTargets.api)],
    },
  };
}

// Extract specific changes (functions, routes, components)
function extractSpecificChanges(changedFiles, base, head) {
  const changes = [];

  for (const file of changedFiles) {
    const diff = getDiffContent(base, head, file);
    const fileChanges = {
      file,
      addedFunctions: [],
      addedRoutes: [],
      addedComponents: [],
      modifiedLines: 0,
    };

    // Count modified lines
    const addedLines = (diff.match(/^\+[^+]/gm) || []).length;
    const removedLines = (diff.match(/^-[^-]/gm) || []).length;
    fileChanges.modifiedLines = addedLines + removedLines;

    // Extract added functions
    const funcMatches = diff.match(
      /^\+.*(?:function|const|async)\s+(\w+)\s*(?:=|{|\()/gm
    );
    if (funcMatches) {
      fileChanges.addedFunctions = funcMatches.map((m) =>
        m.replace(/^\+\s*/, '').trim()
      );
    }

    // Extract added routes
    const routeMatches = diff.match(
      /^\+.*router\.(get|post|put|delete|patch)\s*\(['"]([^'"]+)/gm
    );
    if (routeMatches) {
      fileChanges.addedRoutes = routeMatches.map((m) => {
        const match = m.match(
          /router\.(get|post|put|delete|patch)\s*\(['"]([^'"]+)/
        );
        return match ? `${match[1].toUpperCase()} ${match[2]}` : m;
      });
    }

    // Extract added React components
    const componentMatches = diff.match(
      /^\+.*(?:function|const)\s+([A-Z]\w+)/gm
    );
    if (componentMatches) {
      fileChanges.addedComponents = componentMatches.map((m) => {
        const match = m.match(/(?:function|const)\s+([A-Z]\w+)/);
        return match ? match[1] : '';
      }).filter(Boolean);
    }

    if (
      fileChanges.addedFunctions.length > 0 ||
      fileChanges.addedRoutes.length > 0 ||
      fileChanges.addedComponents.length > 0 ||
      fileChanges.modifiedLines > 10
    ) {
      changes.push(fileChanges);
    }
  }

  return changes;
}

// Categorize files by type
function categorizeFiles(changedFiles) {
  const categories = {
    frontend: [],
    backend: [],
    website: [],
    config: [],
    other: [],
  };

  for (const file of changedFiles) {
    if (file.startsWith('src/')) {
      categories.frontend.push(file);
    } else if (file.startsWith('server/')) {
      categories.backend.push(file);
    } else if (file.startsWith('website/')) {
      categories.website.push(file);
    } else if (
      file.includes('config') ||
      file.endsWith('.json') ||
      file.endsWith('.env')
    ) {
      categories.config.push(file);
    } else {
      categories.other.push(file);
    }
  }

  return categories;
}

// Main execution
function main() {
  const options = parseArgs();
  const changedFiles = getChangedFiles(options.base, options.head);

  if (changedFiles.length === 0) {
    const result = {
      hasChanges: false,
      features: [],
      affectedAreas: [],
      changedFiles: [],
      testTargets: { e2e: [], api: [] },
      categories: { frontend: [], backend: [], website: [], config: [], other: [] },
      specificChanges: [],
    };

    if (options.output === 'github-output') {
      writeGitHubOutput(result);
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
    return;
  }

  const { features, affectedAreas, testTargets } = detectFeatures(
    changedFiles,
    options.base,
    options.head
  );
  const categories = categorizeFiles(changedFiles);
  const specificChanges = extractSpecificChanges(
    changedFiles,
    options.base,
    options.head
  );

  const result = {
    hasChanges: changedFiles.length > 0,
    features,
    affectedAreas,
    changedFiles,
    testTargets,
    categories,
    specificChanges,
    summary: {
      totalFiles: changedFiles.length,
      totalFeatures: features.length,
      e2eTargets: testTargets.e2e.length,
      apiTargets: testTargets.api.length,
    },
  };

  if (options.output === 'github-output') {
    writeGitHubOutput(result);
  } else {
    console.log(JSON.stringify(result, null, 2));
  }
}

// Write output for GitHub Actions
function writeGitHubOutput(result) {
  const outputFile = process.env.GITHUB_OUTPUT;

  if (outputFile) {
    const outputs = [
      `has-changes=${result.hasChanges}`,
      `features=${JSON.stringify(result.features)}`,
      `affected-areas=${JSON.stringify(result.affectedAreas)}`,
      `e2e-targets=${JSON.stringify(result.testTargets.e2e)}`,
      `api-targets=${JSON.stringify(result.testTargets.api)}`,
      `total-files=${result.summary?.totalFiles || 0}`,
    ];

    fs.appendFileSync(outputFile, outputs.join('\n') + '\n');
  }

  // Also print JSON summary
  console.log(JSON.stringify(result, null, 2));
}

main();
