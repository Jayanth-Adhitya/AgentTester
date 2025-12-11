/**
 * Code Analyzer for Test Generation
 * Analyzes React components and Express routes to extract testable metadata
 */

const fs = require('fs').promises;
const path = require('path');

class CodeAnalyzer {
  constructor(config) {
    this.config = config;
  }

  /**
   * Analyze a file and extract metadata for test generation
   */
  async analyzeFile(filePath) {
    const content = await fs.readFile(filePath, 'utf-8');
    const ext = path.extname(filePath);
    const fileName = path.basename(filePath);

    // Determine file type and analyze accordingly
    if (this.isReactComponent(filePath, content)) {
      return this.analyzeReactComponent(filePath, content);
    }

    if (this.isExpressRoute(filePath, content)) {
      return this.analyzeExpressRoute(filePath, content);
    }

    if (this.isExpressService(filePath, content)) {
      return this.analyzeExpressService(filePath, content);
    }

    return {
      type: 'unknown',
      filePath,
      content,
      metadata: { fileName },
    };
  }

  /**
   * Check if file is a React component
   */
  isReactComponent(filePath, content) {
    return (
      filePath.endsWith('.jsx') ||
      filePath.endsWith('.tsx') ||
      content.includes("import React") ||
      content.includes("from 'react'") ||
      content.includes('from "react"') ||
      /function\s+\w+.*return\s*\(?\s*</.test(content)
    );
  }

  /**
   * Check if file is an Express route
   */
  isExpressRoute(filePath, content) {
    return (
      filePath.includes('routes') ||
      content.includes('express.Router()') ||
      content.includes('router.get') ||
      content.includes('router.post') ||
      content.includes('router.put') ||
      content.includes('router.delete')
    );
  }

  /**
   * Check if file is an Express service
   */
  isExpressService(filePath, content) {
    return (
      filePath.includes('services') ||
      filePath.includes('Service.js') ||
      (content.includes('async') && content.includes('prisma'))
    );
  }

  /**
   * Analyze a React component
   */
  analyzeReactComponent(filePath, content) {
    return {
      type: 'e2e',
      filePath,
      content,
      metadata: {
        componentName: this.extractComponentName(content),
        hooks: this.extractHooks(content),
        eventHandlers: this.extractEventHandlers(content),
        apiCalls: this.extractApiCalls(content),
        formElements: this.extractFormElements(content),
        stateVariables: this.extractStateVariables(content),
        contextUsage: this.extractContextUsage(content),
        conditionalRenders: this.extractConditionalRenders(content),
        navigation: this.extractNavigation(content),
      },
    };
  }

  /**
   * Analyze an Express route
   */
  analyzeExpressRoute(filePath, content) {
    return {
      type: 'api',
      filePath,
      content,
      metadata: {
        endpoints: this.extractEndpoints(content),
        middleware: this.extractMiddleware(content),
        validations: this.extractValidations(content),
        serviceCalls: this.extractServiceCalls(content),
        responsePatterns: this.extractResponsePatterns(content),
        errorHandling: this.extractErrorHandling(content),
      },
    };
  }

  /**
   * Analyze an Express service
   */
  analyzeExpressService(filePath, content) {
    return {
      type: 'api',
      filePath,
      content,
      metadata: {
        functions: this.extractServiceFunctions(content),
        databaseOperations: this.extractDatabaseOperations(content),
        serviceCalls: this.extractServiceCalls(content),
      },
    };
  }

  // ============ React Component Extractors ============

  extractComponentName(content) {
    // Match: function ComponentName, const ComponentName =, export default function ComponentName
    const patterns = [
      /export\s+default\s+function\s+(\w+)/,
      /function\s+(\w+)\s*\([^)]*\)\s*{/,
      /const\s+(\w+)\s*=\s*(?:\([^)]*\)|)\s*=>/,
      /export\s+const\s+(\w+)\s*=/,
    ];

    for (const pattern of patterns) {
      const match = content.match(pattern);
      if (match && match[1] && /^[A-Z]/.test(match[1])) {
        return match[1];
      }
    }
    return 'UnknownComponent';
  }

  extractHooks(content) {
    const hookPattern = /use[A-Z]\w+/g;
    const matches = content.match(hookPattern) || [];
    return [...new Set(matches)];
  }

  extractEventHandlers(content) {
    const handlers = [];

    // onClick, onSubmit, onChange, etc.
    const eventPattern =
      /on(?:Click|Submit|Change|KeyPress|KeyDown|KeyUp|Focus|Blur|MouseEnter|MouseLeave)\s*=\s*{([^}]+)}/g;
    let match;
    while ((match = eventPattern.exec(content)) !== null) {
      handlers.push({
        event: match[0].split('=')[0].trim(),
        handler: match[1].trim(),
      });
    }

    return handlers;
  }

  extractApiCalls(content) {
    const endpoints = [];

    // fetch() calls
    const fetchPattern = /fetch\s*\(\s*[`'"]([^`'"]+)[`'"]/g;
    let match;
    while ((match = fetchPattern.exec(content)) !== null) {
      endpoints.push({ type: 'fetch', url: match[1] });
    }

    // API_URL usage
    const apiPattern = /API_URL\s*\+\s*[`'"]([^`'"]+)[`'"]/g;
    while ((match = apiPattern.exec(content)) !== null) {
      endpoints.push({ type: 'api', url: match[1] });
    }

    // axios calls
    const axiosPattern = /axios\.(get|post|put|delete|patch)\s*\(\s*[`'"]([^`'"]+)[`'"]/g;
    while ((match = axiosPattern.exec(content)) !== null) {
      endpoints.push({ type: 'axios', method: match[1], url: match[2] });
    }

    return endpoints;
  }

  extractFormElements(content) {
    const elements = {
      inputs: 0,
      textareas: 0,
      selects: 0,
      buttons: 0,
      forms: 0,
    };

    elements.inputs = (content.match(/<input/gi) || []).length;
    elements.textareas = (content.match(/<textarea/gi) || []).length;
    elements.selects = (content.match(/<select/gi) || []).length;
    elements.buttons = (content.match(/<button/gi) || []).length;
    elements.forms = (content.match(/<form/gi) || []).length;

    return elements;
  }

  extractStateVariables(content) {
    const states = [];
    const statePattern = /const\s*\[\s*(\w+)\s*,\s*set(\w+)\s*\]\s*=\s*useState/g;
    let match;
    while ((match = statePattern.exec(content)) !== null) {
      states.push({
        name: match[1],
        setter: `set${match[2]}`,
      });
    }
    return states;
  }

  extractContextUsage(content) {
    const contexts = [];
    const contextPattern = /useContext\s*\(\s*(\w+)\s*\)/g;
    let match;
    while ((match = contextPattern.exec(content)) !== null) {
      contexts.push(match[1]);
    }
    return contexts;
  }

  extractConditionalRenders(content) {
    const conditions = [];

    // {condition && <Component />}
    const andPattern = /{([^}]+)\s*&&\s*</g;
    let match;
    while ((match = andPattern.exec(content)) !== null) {
      conditions.push({ type: 'and', condition: match[1].trim() });
    }

    // {condition ? <A /> : <B />}
    const ternaryPattern = /{([^}]+)\s*\?\s*</g;
    while ((match = ternaryPattern.exec(content)) !== null) {
      conditions.push({ type: 'ternary', condition: match[1].trim() });
    }

    return conditions;
  }

  extractNavigation(content) {
    const navigation = [];

    // useNavigate usage
    if (content.includes('useNavigate')) {
      const navPattern = /navigate\s*\(\s*[`'"]([^`'"]+)[`'"]/g;
      let match;
      while ((match = navPattern.exec(content)) !== null) {
        navigation.push({ type: 'navigate', path: match[1] });
      }
    }

    // Link components
    const linkPattern = /<Link[^>]*to\s*=\s*[{`'"]([^`'"}>]+)[`'"}]/g;
    let match;
    while ((match = linkPattern.exec(content)) !== null) {
      navigation.push({ type: 'link', path: match[1] });
    }

    return navigation;
  }

  // ============ Express Route Extractors ============

  extractEndpoints(content) {
    const endpoints = [];
    const routePattern =
      /router\.(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/gi;

    let match;
    while ((match = routePattern.exec(content)) !== null) {
      endpoints.push({
        method: match[1].toUpperCase(),
        path: match[2],
      });
    }

    return endpoints;
  }

  extractMiddleware(content) {
    const middleware = [];

    // router.use(middleware)
    const usePattern = /router\.use\s*\(\s*(\w+)/g;
    let match;
    while ((match = usePattern.exec(content)) !== null) {
      middleware.push(match[1]);
    }

    // Middleware in route definition
    const routeMiddlewarePattern =
      /router\.\w+\s*\([^,]+,\s*(\w+)\s*,/g;
    while ((match = routeMiddlewarePattern.exec(content)) !== null) {
      middleware.push(match[1]);
    }

    return [...new Set(middleware)];
  }

  extractValidations(content) {
    const validations = [];

    // body('field').validation()
    const bodyPattern = /body\s*\(\s*['"`](\w+)['"`]\s*\)\.(\w+)/g;
    let match;
    while ((match = bodyPattern.exec(content)) !== null) {
      validations.push({ field: match[1], rule: match[2] });
    }

    // param('field').validation()
    const paramPattern = /param\s*\(\s*['"`](\w+)['"`]\s*\)\.(\w+)/g;
    while ((match = paramPattern.exec(content)) !== null) {
      validations.push({
        field: match[1],
        rule: match[2],
        type: 'param',
      });
    }

    // query('field').validation()
    const queryPattern = /query\s*\(\s*['"`](\w+)['"`]\s*\)\.(\w+)/g;
    while ((match = queryPattern.exec(content)) !== null) {
      validations.push({
        field: match[1],
        rule: match[2],
        type: 'query',
      });
    }

    return validations;
  }

  extractServiceCalls(content) {
    const calls = [];
    const servicePattern = /(\w+Service)\.(\w+)/g;

    let match;
    while ((match = servicePattern.exec(content)) !== null) {
      calls.push({ service: match[1], method: match[2] });
    }

    return calls;
  }

  extractResponsePatterns(content) {
    const patterns = [];

    // res.status(xxx).json()
    const statusPattern = /res\.status\s*\(\s*(\d+)\s*\)/g;
    let match;
    while ((match = statusPattern.exec(content)) !== null) {
      patterns.push({ statusCode: parseInt(match[1], 10) });
    }

    // res.json({ success: true/false })
    if (content.includes('success: true')) {
      patterns.push({ successPattern: true });
    }
    if (content.includes('success: false')) {
      patterns.push({ errorPattern: true });
    }

    return patterns;
  }

  extractErrorHandling(content) {
    const errorHandling = [];

    // try-catch blocks
    const tryCatchCount = (content.match(/try\s*{/g) || []).length;
    if (tryCatchCount > 0) {
      errorHandling.push({ type: 'try-catch', count: tryCatchCount });
    }

    // Error responses
    if (content.includes('res.status(400)')) {
      errorHandling.push({ type: 'validation-error', status: 400 });
    }
    if (content.includes('res.status(401)')) {
      errorHandling.push({ type: 'auth-error', status: 401 });
    }
    if (content.includes('res.status(403)')) {
      errorHandling.push({ type: 'forbidden', status: 403 });
    }
    if (content.includes('res.status(404)')) {
      errorHandling.push({ type: 'not-found', status: 404 });
    }
    if (content.includes('res.status(500)')) {
      errorHandling.push({ type: 'server-error', status: 500 });
    }

    return errorHandling;
  }

  // ============ Service Extractors ============

  extractServiceFunctions(content) {
    const functions = [];
    const funcPattern = /(?:async\s+)?(?:function\s+)?(\w+)\s*(?:=\s*async\s*)?\([^)]*\)\s*(?:=>)?\s*{/g;

    let match;
    while ((match = funcPattern.exec(content)) !== null) {
      if (!['if', 'for', 'while', 'switch', 'catch'].includes(match[1])) {
        functions.push(match[1]);
      }
    }

    return [...new Set(functions)];
  }

  extractDatabaseOperations(content) {
    const operations = [];

    // Prisma operations
    const prismaPattern = /prisma\.(\w+)\.(create|findMany|findUnique|findFirst|update|delete|upsert)/g;
    let match;
    while ((match = prismaPattern.exec(content)) !== null) {
      operations.push({
        model: match[1],
        operation: match[2],
      });
    }

    return operations;
  }
}

module.exports = CodeAnalyzer;
