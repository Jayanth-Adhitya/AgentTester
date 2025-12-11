/**
 * AI Test Generator Configuration
 * Settings for Gemini 2.5 Flash test generation
 */
module.exports = {
  // Gemini AI settings
  gemini: {
    model: 'gemini-2.5-flash',  // Stable model ID
    maxTokens: 8192,
    temperature: 0.3, // Lower for more deterministic test generation
  },

  // Project paths for code analysis
  paths: {
    frontend: {
      components: 'src/components',
      pages: 'src',
      contexts: 'src/context',
    },
    backend: {
      routes: 'server/routes',
      services: 'server/services',
      middleware: 'server/middleware',
    },
    website: {
      pages: 'website/src/pages',
      components: 'website/src/components',
    },
  },

  // API configuration for tests
  api: {
    baseUrl: 'http://localhost:4000',
    v2Prefix: '/api/v2',
    authEndpoint: '/api/v2/auth/login',
  },

  // Output directories
  output: {
    generatedDir: 'automation/generated',
    ephemeralDir: 'automation/.ephemeral',
    reportsDir: 'automation/reports',
  },

  // Feature detection patterns
  features: {
    auth: {
      paths: ['server/routes/auth.js', 'src/context/AuthContext', 'website/src/pages/Login'],
      keywords: ['login', 'logout', 'register', 'signup', 'auth', 'password', 'session', 'token'],
      testType: 'both', // 'e2e', 'api', or 'both'
    },
    todos: {
      paths: ['server/routes/todos.js', 'server/services/todoService'],
      keywords: ['todo', 'task', 'checklist', 'reminder', 'due date'],
      testType: 'both',
    },
    notes: {
      paths: ['server/routes/notes.js', 'server/services/noteService'],
      keywords: ['note', 'markdown', 'document', 'folder'],
      testType: 'both',
    },
    tickets: {
      paths: ['server/routes/tickets.js', 'server/services/ticketService'],
      keywords: ['ticket', 'support', 'issue', 'help'],
      testType: 'api',
    },
    settings: {
      paths: ['server/routes/settings.js', 'src/components/SystemSettings', 'src/components/LLMSettings'],
      keywords: ['setting', 'preference', 'config', 'theme'],
      testType: 'both',
    },
    chat: {
      paths: ['src/components/ChatInterface'],
      keywords: ['chat', 'message', 'conversation', 'llm', 'ai'],
      testType: 'e2e',
    },
  },

  // File patterns for auto-generation triggers
  triggers: {
    autoGenerate: [
      'src/components/**/*.jsx',
      'src/context/**/*.jsx',
      'server/routes/**/*.js',
      'server/services/**/*.js',
      'website/src/pages/**/*.jsx',
    ],
    ignore: [
      '*.test.js',
      '*.spec.ts',
      '*.spec.js',
      'node_modules/**',
      'dist/**',
      'automation/**',
    ],
  },

  // Test generation settings
  testGeneration: {
    // Include both positive and negative test cases
    includeNegativeCases: true,
    // Generate data-testid suggestions
    suggestTestIds: true,
    // Max tests per file
    maxTestsPerFile: 15,
    // Include setup/teardown
    includeSetupTeardown: true,
  },
};
