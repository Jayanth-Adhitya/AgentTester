#!/usr/bin/env node
/**
 * Bug Detection and Fix Pipeline CLI
 *
 * Enhanced with:
 * - Embedding-based deduplication (ChromaDB + Gemini Embeddings)
 * - Test-to-ticket linking
 * - Structured LLM instructions
 * - Context window management
 *
 * Usage:
 *   node bug-pipeline.js analyze [options]     Analyze test failures and create tickets
 *   node bug-pipeline.js fix [options]         Attempt to fix pending tickets
 *   node bug-pipeline.js run [options]         Full pipeline: test -> analyze -> fix
 *   node bug-pipeline.js stats [options]       Show deduplication statistics
 */

// Load environment variables
require('dotenv').config({ path: require('path').resolve(__dirname, '../../.env') });

const fs = require('fs').promises;
const path = require('path');
const { execSync } = require('child_process');
const { GoogleGenerativeAI } = require('@google/generative-ai');

// Load modules
const config = require('../config/bug-pipeline.config');
const BugAnalyzer = require('../lib/bug-analyzer');
const TicketCreator = require('../lib/ticket-creator');
const FixAgent = require('../lib/fix-agent');
const CodeAnalyzer = require('../lib/code-analyzer');
const BugDeduplication = require('../lib/bug-deduplication');
const TestIssueLinker = require('../lib/test-issue-linker');

// Initialize Gemini client
let geminiClient = null;

function initGemini() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY environment variable is required');
  }

  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  geminiClient = {
    model: genAI.getGenerativeModel({ model: config.gemini.model }),
  };

  return geminiClient;
}

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const command = args[0];
  const options = {
    command,
    resultsFile: null,
    ticketId: null,
    all: false,
    dryRun: false,
    last: false,
    verbose: false,
    mock: false,  // Mock mode for demo when API unavailable
  };

  for (let i = 1; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--file' || arg === '-f') {
      options.resultsFile = args[++i];
    } else if (arg === '--ticket-id' || arg === '-t') {
      options.ticketId = args[++i];
    } else if (arg === '--all' || arg === '-a') {
      options.all = true;
    } else if (arg === '--dry-run' || arg === '-d') {
      options.dryRun = true;
    } else if (arg === '--last' || arg === '-l') {
      options.last = true;
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true;
    } else if (arg === '--mock' || arg === '-m') {
      options.mock = true;
    } else if (!arg.startsWith('-')) {
      options.resultsFile = arg;
    }
  }

  return options;
}

// Mock analyzer for demo purposes when LLM API is unavailable
class MockBugAnalyzer {
  constructor(config) {
    this.config = config;
  }

  getGitContext() {
    const { execSync } = require('child_process');
    try {
      const branch = execSync('git branch --show-current', { encoding: 'utf-8' }).trim();
      const commit = execSync('git rev-parse HEAD', { encoding: 'utf-8' }).trim();
      return { branch, commit, commitShort: commit.substring(0, 8), timestamp: new Date().toISOString() };
    } catch {
      return { branch: 'unknown', commit: 'unknown', commitShort: 'unknown', timestamp: new Date().toISOString() };
    }
  }

  generateFingerprint(bugData) {
    const crypto = require('crypto');
    const str = JSON.stringify({
      errorType: this.normalizeErrorType(bugData.errorMessage || ''),
      file: bugData.affectedFiles?.[0] || '',
    });
    return crypto.createHash('sha256').update(str).digest('hex').substring(0, 16);
  }

  normalizeErrorType(msg) {
    if (!msg) return 'unknown';
    const m = msg.toLowerCase();
    if (m.includes('timeout')) return 'timeout';
    if (m.includes('not found')) return 'not_found';
    if (m.includes('json')) return 'json_parse';
    if (m.includes('validation')) return 'validation';
    return 'unknown';
  }

  async analyzeFailure(testResult) {
    console.log(`  [MOCK] Simulating LLM analysis...`);
    const gitContext = this.getGitContext();
    const errorMessage = testResult.errors?.[0] || 'Unknown error';

    // Determine error type and generate mock analysis
    let summary, rootCause, hypothesis, suggestedApproach, errorType, priority;

    if (errorMessage.includes('JSON')) {
      summary = 'API returns malformed JSON response';
      rootCause = 'Server endpoint returning invalid or empty JSON';
      errorType = 'json_parse';
      hypothesis = 'The API endpoint is returning a non-JSON response or empty body';
      suggestedApproach = 'Check API error handling and ensure valid JSON is always returned';
      priority = 'high';
    } else if (errorMessage.includes('Please fill out this field')) {
      summary = 'Validation message mismatch in form';
      rootCause = 'Browser default validation message differs from expected custom message';
      errorType = 'validation';
      hypothesis = 'Form is using browser default validation instead of custom error messages';
      suggestedApproach = 'Add custom validation messages to form inputs';
      priority = 'low';
    } else if (errorMessage.includes('not found') || errorMessage.includes('No element found')) {
      summary = 'UI element not found on page';
      rootCause = 'Expected element selector or text does not match actual page content';
      errorType = 'not_found';
      hypothesis = 'UI text or element structure may have changed';
      suggestedApproach = 'Update test selectors or fix UI element visibility';
      priority = 'medium';
    } else {
      summary = `Test failure: ${testResult.task.substring(0, 50)}`;
      rootCause = errorMessage.substring(0, 100);
      errorType = 'unknown';
      hypothesis = 'Requires manual investigation';
      suggestedApproach = 'Debug the failing test case';
      priority = 'medium';
    }

    // Infer affected files from task
    const affectedFiles = [];
    const taskLower = testResult.task.toLowerCase();
    if (taskLower.includes('login')) affectedFiles.push('website/src/pages/Login.jsx');
    if (taskLower.includes('sign up')) affectedFiles.push('website/src/pages/Signup.jsx');
    if (testResult.url?.includes('login')) affectedFiles.push('website/src/pages/Login.jsx');

    const fingerprint = this.generateFingerprint({ errorMessage, affectedFiles });

    return {
      summary,
      rootCause,
      errorType,
      affectedFiles,
      suggestedPriority: priority,
      reproductionSteps: [
        `1. Navigate to ${testResult.url || 'the page'}`,
        `2. ${testResult.task}`,
        `3. Observe error: ${errorMessage.substring(0, 80)}`,
      ],
      hypothesis,
      suggestedApproach,
      fingerprint,
      gitContext,
      testMetadata: {
        task: testResult.task,
        url: testResult.url,
        testType: testResult.testType || 'e2e',
        sourceFile: testResult.sourceFile,
      },
    };
  }
}

// Load test results from file
async function loadTestResults(filePath) {
  try {
    const content = await fs.readFile(filePath, 'utf-8');
    const data = JSON.parse(content);

    // Handle different result formats
    if (data.tests) {
      return data.tests;
    }
    if (Array.isArray(data)) {
      return data;
    }

    throw new Error('Unknown test results format');
  } catch (error) {
    console.error(`Failed to load test results: ${error.message}`);
    throw error;
  }
}

// Find the latest test results file
async function findLatestResults() {
  const reportsDir = path.join(process.cwd(), config.testResults.e2eReportDir);

  try {
    const files = await fs.readdir(reportsDir);
    const reportFiles = files
      .filter((f) => f.startsWith('e2e-report') && f.endsWith('.json'))
      .sort()
      .reverse();

    if (reportFiles.length === 0) {
      throw new Error('No test result files found');
    }

    return path.join(reportsDir, reportFiles[0]);
  } catch (error) {
    console.error(`Failed to find latest results: ${error.message}`);
    throw error;
  }
}

// Analyze command: Analyze failures and create tickets
async function runAnalyze(options) {
  console.log('\n=== Bug Analysis Pipeline (Enhanced) ===\n');

  if (options.mock) {
    console.log('[MOCK MODE] Using simulated LLM analysis (API quota exceeded)\n');
  } else {
    initGemini();
  }

  // Load test results
  let resultsFile = options.resultsFile;
  if (options.last || !resultsFile) {
    resultsFile = await findLatestResults();
  }

  console.log(`Loading results from: ${resultsFile}`);
  const testResults = await loadTestResults(resultsFile);

  // Filter to failures only
  const failures = testResults.filter((r) => !r.success);

  if (failures.length === 0) {
    console.log('No test failures found. All tests passed!');
    return { analyzed: 0, ticketsCreated: 0 };
  }

  console.log(`Found ${failures.length} failed test(s)\n`);

  // Initialize components - use mock analyzer if --mock flag is set
  const codeAnalyzer = new CodeAnalyzer(config);
  const bugAnalyzer = options.mock
    ? new MockBugAnalyzer(config)
    : new BugAnalyzer(geminiClient, codeAnalyzer, config);
  const ticketCreator = new TicketCreator(config);

  // Initialize deduplication and linking systems
  const dedup = new BugDeduplication(config.deduplication || {});
  const linker = new TestIssueLinker(config.testIssueLinker || {});

  // Initialize dedup system (connects to ChromaDB)
  console.log('Initializing deduplication system...');
  await dedup.init();

  const results = {
    analyzed: 0,
    ticketsCreated: 0,
    skipped: 0,
    linkedToExisting: 0,
    errors: [],
  };

  // Analyze each failure
  for (const failure of failures) {
    console.log(`\n${'─'.repeat(60)}`);
    console.log(`Analyzing: ${failure.task.substring(0, 60)}...`);

    try {
      // STEP 1: Check if this test already has a linked ticket
      console.log('  [1/6] Checking for existing test-ticket link...');
      const existingLink = await linker.getExistingTicket(failure, async (ticketNumber) => {
        // Check if ticket is still open
        try {
          const tickets = await ticketCreator.getPendingTickets();
          return tickets.find((t) => t.ticketNumber === ticketNumber);
        } catch {
          return null;
        }
      });

      if (existingLink) {
        console.log(`  ✓ Found existing ticket: ${existingLink.ticketNumber}`);
        console.log(`    (Linked since: ${existingLink.linkedAt}, occurrences: ${existingLink.occurrenceCount})`);

        // Record this occurrence
        await linker.recordOccurrence(failure);
        results.linkedToExisting++;
        results.skipped++;
        continue;
      }

      // STEP 2: Run LLM analysis
      console.log('  [2/6] Running LLM bug analysis...');
      const analysis = await bugAnalyzer.analyzeFailure(failure);
      results.analyzed++;

      if (options.verbose) {
        console.log('Analysis:', JSON.stringify(analysis, null, 2));
      }

      // STEP 3: Check for duplicates using fingerprint + embedding
      console.log('  [3/6] Checking for duplicate bugs (fingerprint + semantic)...');
      const dupCheck = await dedup.findDuplicates({
        errorMessage: failure.errors?.[0] || '',
        summary: analysis.summary,
        affectedFiles: analysis.affectedFiles,
        errorType: analysis.errorType,
      });

      if (dupCheck.isDuplicate) {
        console.log(`  ✓ Duplicate found: ${dupCheck.existingTicket.ticketNumber}`);
        console.log(`    Match type: ${dupCheck.matchType}, Score: ${dupCheck.existingTicket.score?.toFixed(3) || '1.000'}`);

        // Link this test to the existing ticket
        await linker.linkTestToTicket(
          failure,
          dupCheck.existingTicket.ticketNumber,
          dupCheck.fingerprint
        );

        results.skipped++;
        continue;
      }

      // STEP 4: Dry run check
      if (options.dryRun) {
        console.log(`  [DRY RUN] Would create ticket: ${analysis.summary}`);
        console.log(`    Fingerprint: ${analysis.fingerprint || dupCheck.fingerprint}`);
        continue;
      }

      // STEP 5: Create ticket
      console.log('  [4/6] Creating bug ticket...');
      const ticket = await ticketCreator.createBugTicket(analysis, failure);

      if (ticket.skipped) {
        console.log(`  Skipped by ticket creator: ${analysis.summary}`);
        results.skipped++;
        continue;
      }

      console.log(`  ✓ Created ticket: ${ticket.ticketNumber || ticket.id}`);
      results.ticketsCreated++;

      // STEP 6: Store bug embedding for future deduplication
      console.log('  [5/6] Storing bug embedding for future deduplication...');
      const storeResult = await dedup.storeBug(
        ticket.id || ticket.ticketNumber,
        ticket.ticketNumber,
        {
          summary: analysis.summary,
          errorMessage: failure.errors?.[0] || '',
          affectedFiles: analysis.affectedFiles,
          errorType: analysis.errorType || analysis.rootCause,
        }
      );

      if (storeResult.stored) {
        console.log(`    Fingerprint: ${storeResult.fingerprint}`);
      } else {
        console.warn(`    Warning: Failed to store embedding - ${storeResult.error}`);
      }

      // STEP 7: Link test to ticket
      console.log('  [6/6] Linking test to ticket...');
      await linker.linkTestToTicket(
        failure,
        ticket.ticketNumber,
        storeResult.fingerprint || analysis.fingerprint
      );
      console.log(`    Test linked to ${ticket.ticketNumber}`);

    } catch (error) {
      console.error(`  ✗ Analysis failed: ${error.message}`);
      if (options.verbose) {
        console.error(error.stack);
      }
      results.errors.push({ task: failure.task, error: error.message });
    }
  }

  // Summary
  console.log('\n' + '═'.repeat(60));
  console.log('=== Analysis Summary ===');
  console.log(`Analyzed: ${results.analyzed}`);
  console.log(`Tickets Created: ${results.ticketsCreated}`);
  console.log(`Linked to Existing: ${results.linkedToExisting}`);
  console.log(`Skipped (duplicates): ${results.skipped}`);
  console.log(`Errors: ${results.errors.length}`);

  if (results.errors.length > 0 && options.verbose) {
    console.log('\nErrors:');
    results.errors.forEach((e) => console.log(`  - ${e.task.substring(0, 40)}: ${e.error}`));
  }

  return results;
}

// Fix command: Attempt to fix pending tickets
async function runFix(options) {
  console.log('\n=== Auto-Fix Pipeline ===\n');

  if (!config.fixAgent.enabled) {
    console.log('Auto-fix agent is disabled in configuration');
    return { processed: 0, fixed: 0 };
  }

  initGemini();

  const codeAnalyzer = new CodeAnalyzer(config);
  const ticketCreator = new TicketCreator(config);
  const fixAgent = new FixAgent(geminiClient, codeAnalyzer, ticketCreator, config);

  const results = {
    processed: 0,
    fixed: 0,
    failed: 0,
    errors: [],
  };

  if (options.ticketId) {
    // Fix specific ticket
    console.log(`Processing ticket: ${options.ticketId}`);

    // Fetch the ticket
    const tickets = await ticketCreator.getPendingTickets();
    const ticket = tickets.find(
      (t) => t.id === options.ticketId || t.ticketNumber === options.ticketId
    );

    if (!ticket) {
      console.error(`Ticket not found: ${options.ticketId}`);
      return results;
    }

    if (options.dryRun) {
      console.log(`[DRY RUN] Would attempt to fix ticket: ${ticket.subject}`);
      return results;
    }

    const result = await fixAgent.processTicket(ticket);
    results.processed = 1;
    results.fixed = result.success ? 1 : 0;
    results.failed = result.success ? 0 : 1;

    if (!result.success) {
      results.errors.push({ ticket: ticket.ticketNumber, error: result.error });
    }
  } else if (options.all) {
    // Fix all pending tickets
    console.log('Processing all pending tickets...');

    if (options.dryRun) {
      const tickets = await ticketCreator.getPendingTickets();
      console.log(`[DRY RUN] Would attempt to fix ${tickets.length} ticket(s)`);
      tickets.forEach((t) => console.log(`  - ${t.ticketNumber}: ${t.subject}`));
      return results;
    }

    const fixResults = await fixAgent.processPendingTickets();

    for (const result of fixResults) {
      results.processed++;
      if (result.success) {
        results.fixed++;
      } else {
        results.failed++;
        results.errors.push({ ticket: result.ticketNumber, error: result.error });
      }
    }
  } else {
    console.log('Please specify --ticket-id or --all');
    console.log('Usage:');
    console.log('  npm run bug:fix -- --ticket-id TKT-000001');
    console.log('  npm run bug:fix -- --all');
    return results;
  }

  // Summary
  console.log('\n=== Fix Summary ===');
  console.log(`Processed: ${results.processed}`);
  console.log(`Fixed: ${results.fixed}`);
  console.log(`Failed: ${results.failed}`);

  if (results.errors.length > 0) {
    console.log('\nErrors:');
    results.errors.forEach((e) => console.log(`  - ${e.ticket}: ${e.error}`));
  }

  return results;
}

// Run command: Full pipeline
async function runFullPipeline(options) {
  console.log('\n=== Full Bug Pipeline ===\n');

  // Step 1: Run tests
  console.log('Step 1: Running tests...\n');

  let testExitCode = 0;
  try {
    execSync('npm run test:e2e', { stdio: 'inherit' });
  } catch (error) {
    testExitCode = error.status || 1;
    console.log('\nTests completed with failures\n');
  }

  if (testExitCode === 0) {
    console.log('\nAll tests passed! No bugs to fix.\n');
    return { testsRun: true, failures: 0, ticketsCreated: 0, fixed: 0 };
  }

  // Step 2: Analyze failures
  console.log('\nStep 2: Analyzing failures...\n');
  const analyzeResults = await runAnalyze({ ...options, last: true });

  if (analyzeResults.ticketsCreated === 0) {
    console.log('\nNo new tickets created.\n');
    return {
      testsRun: true,
      failures: analyzeResults.analyzed,
      ticketsCreated: 0,
      fixed: 0,
    };
  }

  // Step 3: Attempt fixes
  console.log('\nStep 3: Attempting fixes...\n');
  const fixResults = await runFix({ ...options, all: true });

  // Final summary
  console.log('\n=== Pipeline Summary ===');
  console.log(`Tests Run: Yes`);
  console.log(`Failures Analyzed: ${analyzeResults.analyzed}`);
  console.log(`Tickets Created: ${analyzeResults.ticketsCreated}`);
  console.log(`Fixes Attempted: ${fixResults.processed}`);
  console.log(`Fixes Successful: ${fixResults.fixed}`);

  return {
    testsRun: true,
    failures: analyzeResults.analyzed,
    ticketsCreated: analyzeResults.ticketsCreated,
    fixed: fixResults.fixed,
  };
}

// Stats command: Show deduplication statistics
async function runStats(options) {
  console.log('\n=== Deduplication Statistics ===\n');

  // Initialize systems
  const dedup = new BugDeduplication(config.deduplication || {});
  const linker = new TestIssueLinker(config.testIssueLinker || {});

  await dedup.init();

  // Get statistics
  const dedupStats = await dedup.getStats();
  const linkerStats = await linker.getStats();

  // Display deduplication stats
  console.log('Bug Embedding Store (ChromaDB):');
  console.log(`  Total bugs stored: ${dedupStats.totalBugs || 0}`);
  console.log(`  Unique fingerprints: ${dedupStats.uniqueFingerprints || 0}`);
  console.log(`  Similarity threshold: ${dedupStats.config?.similarityThreshold || 0.85}`);
  console.log(`  Time window: ${dedupStats.config?.timeWindowDays || 30} days`);

  console.log('\nTest-Issue Links:');
  console.log(`  Total links: ${linkerStats.totalLinks}`);
  console.log(`  Total tickets: ${linkerStats.totalTickets}`);
  console.log(`  Total occurrences: ${linkerStats.totalOccurrences}`);
  console.log(`  Avg occurrences per test: ${linkerStats.averageOccurrences}`);

  if (linkerStats.mostFailingTest) {
    console.log(`\nMost failing test:`);
    console.log(`  ${linkerStats.mostFailingTest.testId}`);
    console.log(`  Occurrences: ${linkerStats.mostFailingTest.occurrences}`);
  }

  if (options.verbose) {
    console.log('\nDetailed Link Index:');
    console.log(JSON.stringify(linkerStats.metadata, null, 2));
  }

  return { dedupStats, linkerStats };
}

// Cleanup command: Remove old links and embeddings
async function runCleanup(options) {
  console.log('\n=== Cleanup Old Data ===\n');

  const maxAgeDays = options.maxAge || 90;

  const linker = new TestIssueLinker(config.testIssueLinker || {});

  console.log(`Cleaning up links older than ${maxAgeDays} days...`);

  if (options.dryRun) {
    console.log('[DRY RUN] Would remove old links');
    return { removed: 0 };
  }

  const result = await linker.cleanupOldLinks(maxAgeDays);

  console.log(`Removed ${result.removed} old link(s)`);

  return result;
}

// Print help
function printHelp() {
  console.log(`
Bug Detection and Fix Pipeline (Enhanced with Deduplication)

Usage:
  node bug-pipeline.js <command> [options]

Commands:
  analyze     Analyze test failures and create bug tickets
  fix         Attempt to auto-fix pending tickets
  run         Full pipeline: run tests -> analyze -> fix
  stats       Show deduplication and linking statistics
  cleanup     Remove old test-issue links

Options:
  -f, --file <path>       Test results file to analyze
  -l, --last              Use the latest test results file
  -t, --ticket-id <id>    Specific ticket to fix
  -a, --all               Fix all pending tickets
  -d, --dry-run           Preview actions without executing
  -v, --verbose           Show detailed output
  -m, --mock              Use mock LLM analysis (when API unavailable)

Examples:
  # Analyze last test run and create tickets
  npm run bug:analyze -- --last

  # Analyze specific results file
  npm run bug:analyze -- --file ./reports/results.json

  # Fix a specific ticket
  npm run bug:fix -- --ticket-id TKT-000001

  # Fix all pending tickets
  npm run bug:fix -- --all

  # Preview what would be fixed
  npm run bug:fix -- --all --dry-run

  # Run full pipeline
  npm run bug:run

  # Show deduplication statistics
  npm run bug:stats

  # Show verbose statistics
  npm run bug:stats -- --verbose
  `);
}

// Main execution
async function main() {
  const options = parseArgs();

  if (!options.command || options.command === 'help' || options.command === '-h') {
    printHelp();
    return;
  }

  try {
    switch (options.command) {
      case 'analyze':
        await runAnalyze(options);
        break;

      case 'fix':
        await runFix(options);
        break;

      case 'run':
        await runFullPipeline(options);
        break;

      case 'stats':
        await runStats(options);
        break;

      case 'cleanup':
        await runCleanup(options);
        break;

      default:
        console.error(`Unknown command: ${options.command}`);
        printHelp();
        process.exit(1);
    }
  } catch (error) {
    console.error('\nPipeline error:', error.message);
    if (options.verbose) {
      console.error(error.stack);
    }
    process.exit(1);
  }
}

main();
