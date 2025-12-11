/**
 * Bug Detection and Fix Pipeline Configuration
 */
module.exports = {
  // API configuration
  api: {
    baseUrl: process.env.API_URL || 'http://localhost:4000',
    authEndpoint: '/api/v2/auth/login',
    ticketEndpoint: '/api/v2/tickets',
  },

  // Service account for ticket creation
  serviceAccount: {
    email: process.env.BUG_PIPELINE_EMAIL,
    password: process.env.BUG_PIPELINE_PASSWORD,
  },

  // Bug analyzer settings
  analyzer: {
    maxFilesToAnalyze: 5,
    includeStackTrace: true,
    includeTestCode: true,
    includeSourceCode: true,
  },

  // Ticket creation settings
  ticket: {
    subjectPrefix: '[Auto-Bug]',
    category: 'technical',
    defaultPriority: 'medium',
    deduplicationWindowMs: 24 * 60 * 60 * 1000, // 24 hours
  },

  // Auto-fix agent settings
  fixAgent: {
    enabled: true,
    maxRetries: 3,
    requireReview: true, // Always create PR, never auto-merge
    branchPrefix: 'fix/',
    testBeforeApply: true,
    testCommands: {
      api: 'npm run test:api',
      e2e: 'npm run test:e2e',
    },
    // Files that can be auto-modified
    allowedFilePatterns: [
      'src/**/*.jsx',
      'src/**/*.js',
      'src/**/*.ts',
      'src/**/*.tsx',
      'server/**/*.js',
      'website/src/**/*.jsx',
    ],
    // Files that should NEVER be auto-modified
    protectedFiles: [
      'package.json',
      'package-lock.json',
      'prisma/schema.prisma',
      '.env*',
      '**/config/*.js',
      '**/*.config.js',
      '**/*.config.ts',
    ],
    // Maximum lines changed in a single fix
    maxDiffLines: 50,
    // Minimum confidence to apply fix
    minConfidence: 'medium', // 'low', 'medium', 'high'
  },

  // Gemini settings for bug analysis
  gemini: {
    model: 'gemini-2.5-flash',  // Default model
    maxTokens: 8192,
    analysisTemperature: 0.2, // Lower for deterministic analysis
    fixTemperature: 0.3, // Slightly higher for creative fixes
  },

  // Test result paths
  testResults: {
    e2eReportDir: 'automation/reports',
    apiReportDir: 'playwright-report',
    lastRunFile: 'automation/test-results/.last-run.json',
  },

  // Bug fix log
  logging: {
    logFile: 'automation/reports/bug-fix-log.json',
    verbose: true,
  },
};
