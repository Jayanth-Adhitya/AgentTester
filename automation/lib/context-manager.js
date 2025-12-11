/**
 * Context Window Manager
 *
 * Prevents context overflow in LLM calls by:
 * 1. Tracking token usage
 * 2. Prioritizing important information
 * 3. Summarizing or dropping low-priority content when approaching limits
 *
 * Implements tiered caps:
 * - Soft cap (70%): Start summarizing
 * - Hard cap (85%): Aggressive summarization
 * - Absolute cap (95%): Refuse new content
 */

const fs = require('fs').promises;
const path = require('path');

class ContextManager {
  constructor(config = {}) {
    this.config = {
      maxTokens: config.maxTokens || 100000, // Gemini 2.5 Flash limit
      softCapPercent: config.softCapPercent || 0.70,
      hardCapPercent: config.hardCapPercent || 0.85,
      absoluteCapPercent: config.absoluteCapPercent || 0.95,
      charsPerToken: config.charsPerToken || 4, // Rough estimate
      ...config,
    };

    this.context = {
      sections: [],
      totalTokens: 0,
      priority: {}, // section name -> priority (1-10, higher = keep)
    };
  }

  /**
   * Estimate tokens from text length
   *
   * @param {string} text - Text to estimate
   * @returns {number} Estimated token count
   */
  estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(text.length / this.config.charsPerToken);
  }

  /**
   * Get current usage percentage
   */
  getUsagePercent() {
    return this.context.totalTokens / this.config.maxTokens;
  }

  /**
   * Check if adding content would exceed a cap
   *
   * @param {number} additionalTokens - Tokens to add
   * @returns {Object} Cap status
   */
  checkCaps(additionalTokens = 0) {
    const projectedTokens = this.context.totalTokens + additionalTokens;
    const projectedPercent = projectedTokens / this.config.maxTokens;

    return {
      currentTokens: this.context.totalTokens,
      projectedTokens,
      currentPercent: this.getUsagePercent(),
      projectedPercent,
      softCapExceeded: projectedPercent >= this.config.softCapPercent,
      hardCapExceeded: projectedPercent >= this.config.hardCapPercent,
      absoluteCapExceeded: projectedPercent >= this.config.absoluteCapPercent,
      canAdd: projectedPercent < this.config.absoluteCapPercent,
    };
  }

  /**
   * Add a section to the context
   *
   * @param {string} name - Section name
   * @param {string} content - Section content
   * @param {number} priority - Priority (1-10, higher = keep longer)
   * @param {number} maxTokens - Maximum tokens for this section
   * @returns {boolean} Whether section was added
   */
  addSection(name, content, priority = 5, maxTokens = null) {
    let processedContent = content;
    let tokens = this.estimateTokens(content);

    // Truncate if maxTokens specified
    if (maxTokens && tokens > maxTokens) {
      const maxChars = maxTokens * this.config.charsPerToken;
      processedContent = content.substring(0, maxChars) + '\n... [truncated]';
      tokens = maxTokens;
    }

    // Check if we can add
    const caps = this.checkCaps(tokens);

    if (caps.absoluteCapExceeded) {
      console.warn(`Cannot add section "${name}": absolute cap would be exceeded`);
      return false;
    }

    // Remove existing section with same name
    this.removeSection(name);

    // Add new section
    this.context.sections.push({
      name,
      content: processedContent,
      tokens,
      priority,
      addedAt: Date.now(),
    });

    this.context.totalTokens += tokens;
    this.context.priority[name] = priority;

    // Check if we need to summarize
    if (caps.hardCapExceeded) {
      this.summarizeLowestPriority();
    } else if (caps.softCapExceeded) {
      console.log(
        `Context at ${(caps.projectedPercent * 100).toFixed(1)}% - approaching limit`
      );
    }

    return true;
  }

  /**
   * Remove a section by name
   */
  removeSection(name) {
    const index = this.context.sections.findIndex((s) => s.name === name);
    if (index !== -1) {
      const removed = this.context.sections.splice(index, 1)[0];
      this.context.totalTokens -= removed.tokens;
      delete this.context.priority[name];
      return true;
    }
    return false;
  }

  /**
   * Summarize lowest priority sections to free space
   */
  summarizeLowestPriority() {
    // Sort by priority (lowest first)
    const sorted = [...this.context.sections].sort(
      (a, b) => a.priority - b.priority
    );

    // Summarize sections until we're under hard cap
    for (const section of sorted) {
      if (this.getUsagePercent() < this.config.hardCapPercent) {
        break;
      }

      // Skip high priority sections
      if (section.priority >= 8) {
        continue;
      }

      // Summarize this section
      const summarized = this.summarizeContent(section.content, section.name);
      const newTokens = this.estimateTokens(summarized);

      // Update section
      const index = this.context.sections.findIndex(
        (s) => s.name === section.name
      );
      if (index !== -1) {
        this.context.totalTokens -= this.context.sections[index].tokens;
        this.context.sections[index].content = summarized;
        this.context.sections[index].tokens = newTokens;
        this.context.sections[index].summarized = true;
        this.context.totalTokens += newTokens;

        console.log(
          `Summarized section "${section.name}": ${section.tokens} -> ${newTokens} tokens`
        );
      }
    }
  }

  /**
   * Simple content summarization (truncation with key info preserved)
   * In production, you might use LLM for this
   */
  summarizeContent(content, sectionName) {
    // For code sections, keep first and last parts
    if (sectionName.startsWith('FILE:') || sectionName === 'CODE') {
      const lines = content.split('\n');
      if (lines.length > 20) {
        const keep = 10;
        return [
          ...lines.slice(0, keep),
          `\n... [${lines.length - keep * 2} lines omitted] ...\n`,
          ...lines.slice(-keep),
        ].join('\n');
      }
    }

    // For error sections, keep first part
    if (sectionName === 'ERROR' || sectionName.includes('error')) {
      const maxChars = 500;
      if (content.length > maxChars) {
        return content.substring(0, maxChars) + '\n... [truncated]';
      }
    }

    // Default: keep first third
    const maxChars = Math.floor(content.length / 3);
    if (content.length > maxChars) {
      return content.substring(0, maxChars) + '\n... [summarized]';
    }

    return content;
  }

  /**
   * Build context for bug analysis
   *
   * @param {Object} bugData - Bug data
   * @param {Object} options - Options
   * @returns {Object} Built context
   */
  async buildBugContext(bugData, options = {}) {
    // Clear existing context
    this.context.sections = [];
    this.context.totalTokens = 0;
    this.context.priority = {};

    // Priority 1: Error message (always include) - Priority 10
    if (bugData.errorMessage) {
      this.addSection('ERROR', bugData.errorMessage, 10, 1000);
    } else if (bugData.errors && bugData.errors.length > 0) {
      this.addSection('ERROR', bugData.errors.join('\n'), 10, 1000);
    }

    // Priority 2: Task/test description - Priority 9
    if (bugData.task) {
      this.addSection('TASK', bugData.task, 9, 500);
    }

    // Priority 3: Affected files code - Priority 7
    if (bugData.affectedFiles && options.includeCode !== false) {
      for (const file of bugData.affectedFiles.slice(0, 3)) {
        try {
          const code = await this.loadFile(file);
          const snippet = options.extractRelevant
            ? this.extractRelevantCode(code, bugData.errorMessage)
            : code;
          this.addSection(`FILE: ${file}`, snippet, 7, 3000);
        } catch (error) {
          console.warn(`Could not load file ${file}: ${error.message}`);
        }
      }
    }

    // Priority 4: Stack trace - Priority 6
    if (bugData.stackTrace) {
      this.addSection('STACK_TRACE', bugData.stackTrace, 6, 1500);
    }

    // Priority 5: Similar bugs (if requested) - Priority 4
    if (options.similarBugs && options.similarBugs.length > 0) {
      const summaries = options.similarBugs
        .map((b) => `- ${b.summary} (${b.ticketNumber}, score: ${b.score?.toFixed(2)})`)
        .join('\n');
      this.addSection('SIMILAR_BUGS', summaries, 4, 500);
    }

    // Priority 6: Additional context - Priority 3
    if (bugData.hypothesis) {
      this.addSection('HYPOTHESIS', bugData.hypothesis, 3, 500);
    }

    return {
      sections: this.context.sections.map((s) => ({
        name: s.name,
        content: s.content,
        tokens: s.tokens,
        priority: s.priority,
      })),
      totalTokens: this.context.totalTokens,
      usagePercent: this.getUsagePercent(),
      formatted: this.formatContext(),
    };
  }

  /**
   * Load a file from disk
   */
  async loadFile(filePath) {
    // Handle relative paths
    const resolvedPath = path.isAbsolute(filePath)
      ? filePath
      : path.join(process.cwd(), filePath);

    const content = await fs.readFile(resolvedPath, 'utf-8');
    return content;
  }

  /**
   * Extract code relevant to an error
   */
  extractRelevantCode(code, errorMessage) {
    if (!errorMessage) return code;

    const lines = code.split('\n');

    // Try to find line numbers in error message
    const lineMatch = errorMessage.match(/line (\d+)/i);
    if (lineMatch) {
      const errorLine = parseInt(lineMatch[1], 10) - 1;
      const start = Math.max(0, errorLine - 10);
      const end = Math.min(lines.length, errorLine + 10);
      return lines.slice(start, end).join('\n');
    }

    // Try to find function/variable names in error
    const identifiers = errorMessage.match(/['"`]([a-zA-Z_][a-zA-Z0-9_]*)['"` ]/g);
    if (identifiers) {
      const relevantLines = new Set();

      for (const match of identifiers) {
        const name = match.replace(/['"`\s]/g, '');
        lines.forEach((line, i) => {
          if (line.includes(name)) {
            // Include surrounding context
            for (let j = Math.max(0, i - 3); j <= Math.min(lines.length - 1, i + 3); j++) {
              relevantLines.add(j);
            }
          }
        });
      }

      if (relevantLines.size > 0) {
        const sortedLines = [...relevantLines].sort((a, b) => a - b);
        return sortedLines.map((i) => lines[i]).join('\n');
      }
    }

    // Fallback: return first 100 lines
    return lines.slice(0, 100).join('\n');
  }

  /**
   * Format context as string for LLM prompt
   */
  formatContext() {
    // Sort by priority (highest first)
    const sorted = [...this.context.sections].sort(
      (a, b) => b.priority - a.priority
    );

    return sorted
      .map((s) => `## ${s.name}\n\n${s.content}`)
      .join('\n\n---\n\n');
  }

  /**
   * Get context statistics
   */
  getStats() {
    return {
      sectionCount: this.context.sections.length,
      totalTokens: this.context.totalTokens,
      maxTokens: this.config.maxTokens,
      usagePercent: (this.getUsagePercent() * 100).toFixed(1) + '%',
      sections: this.context.sections.map((s) => ({
        name: s.name,
        tokens: s.tokens,
        priority: s.priority,
        summarized: s.summarized || false,
      })),
      caps: {
        softCap: Math.floor(this.config.maxTokens * this.config.softCapPercent),
        hardCap: Math.floor(this.config.maxTokens * this.config.hardCapPercent),
        absoluteCap: Math.floor(
          this.config.maxTokens * this.config.absoluteCapPercent
        ),
      },
    };
  }

  /**
   * Clear all context
   */
  clear() {
    this.context.sections = [];
    this.context.totalTokens = 0;
    this.context.priority = {};
  }
}

module.exports = ContextManager;
