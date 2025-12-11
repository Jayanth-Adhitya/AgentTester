/**
 * Test-Issue Linker
 *
 * Maintains a persistent mapping between test cases and issue tickets.
 * Enables fast lookup when a test fails again.
 *
 * Index structure:
 * {
 *   testToTicket: { testId: { ticketNumber, fingerprint, linkedAt, occurrences } },
 *   ticketToTests: { ticketNumber: [testId1, testId2, ...] },
 *   metadata: { lastUpdated, version }
 * }
 */

const fs = require('fs').promises;
const path = require('path');

class TestIssueLinker {
  constructor(config = {}) {
    this.config = {
      indexPath: config.indexPath || path.join(__dirname, '../data/test-issue-index.json'),
      backupEnabled: config.backupEnabled !== false,
      maxOccurrences: config.maxOccurrences || 100,
      ...config,
    };

    this.index = null;
    this.dirty = false;
  }

  /**
   * Load or create the index
   */
  async loadIndex() {
    if (this.index) {
      return this.index;
    }

    try {
      // Ensure directory exists
      const dir = path.dirname(this.config.indexPath);
      await fs.mkdir(dir, { recursive: true });

      // Try to read existing index
      const data = await fs.readFile(this.config.indexPath, 'utf-8');
      this.index = JSON.parse(data);

      // Validate and upgrade schema if needed
      this.index = this.upgradeSchema(this.index);

      console.log(
        `Loaded test-issue index: ${Object.keys(this.index.testToTicket).length} links`
      );
    } catch (error) {
      if (error.code === 'ENOENT') {
        // File doesn't exist, create new index
        this.index = this.createEmptyIndex();
        console.log('Created new test-issue index');
      } else {
        console.error('Failed to load index, creating new:', error.message);
        this.index = this.createEmptyIndex();
      }
    }

    return this.index;
  }

  /**
   * Create empty index structure
   */
  createEmptyIndex() {
    return {
      testToTicket: {},
      ticketToTests: {},
      metadata: {
        version: '1.0.0',
        createdAt: new Date().toISOString(),
        lastUpdated: new Date().toISOString(),
      },
    };
  }

  /**
   * Upgrade schema if needed
   */
  upgradeSchema(index) {
    // Ensure all required fields exist
    if (!index.testToTicket) index.testToTicket = {};
    if (!index.ticketToTests) index.ticketToTests = {};
    if (!index.metadata) {
      index.metadata = {
        version: '1.0.0',
        lastUpdated: new Date().toISOString(),
      };
    }
    return index;
  }

  /**
   * Save the index to disk
   */
  async saveIndex() {
    if (!this.dirty || !this.index) {
      return;
    }

    try {
      // Update metadata
      this.index.metadata.lastUpdated = new Date().toISOString();

      // Backup existing file if enabled
      if (this.config.backupEnabled) {
        try {
          await fs.copyFile(
            this.config.indexPath,
            `${this.config.indexPath}.backup`
          );
        } catch {
          // Ignore backup errors (file may not exist)
        }
      }

      // Write new index
      await fs.writeFile(
        this.config.indexPath,
        JSON.stringify(this.index, null, 2)
      );

      this.dirty = false;
      console.log('Saved test-issue index');
    } catch (error) {
      console.error('Failed to save index:', error.message);
      throw error;
    }
  }

  /**
   * Generate a unique test identifier
   *
   * @param {Object} testResult - Test result object
   * @returns {string} Test ID
   */
  getTestId(testResult) {
    // Combine source file and normalized task/test name
    const sourceFile = this.normalizePath(
      testResult.sourceFile || testResult.testFile || ''
    );
    const task = this.normalizeTask(testResult.task || testResult.testName || '');

    if (!sourceFile && !task) {
      throw new Error('Cannot generate test ID: no sourceFile or task');
    }

    return `${sourceFile}::${task}`;
  }

  /**
   * Normalize file path for consistent IDs
   */
  normalizePath(filePath) {
    if (!filePath) return '';

    return filePath
      .replace(/\\/g, '/') // Normalize slashes
      .replace(/^.*?(src|website|server|automation)\//, '$1/') // Keep from src onwards
      .toLowerCase();
  }

  /**
   * Normalize task/test name for consistent IDs
   */
  normalizeTask(task) {
    if (!task) return '';

    return task
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, '') // Remove special chars
      .replace(/\s+/g, '_') // Replace spaces with underscores
      .substring(0, 100); // Limit length
  }

  /**
   * Link a test to a ticket
   *
   * @param {Object} testResult - Test result
   * @param {string} ticketNumber - Ticket number (TKT-XXXXXX)
   * @param {string} fingerprint - Bug fingerprint
   */
  async linkTestToTicket(testResult, ticketNumber, fingerprint) {
    await this.loadIndex();

    const testId = this.getTestId(testResult);

    // Add or update testToTicket mapping
    if (this.index.testToTicket[testId]) {
      // Test already linked - add occurrence
      const link = this.index.testToTicket[testId];
      link.occurrences = link.occurrences || [];
      link.occurrences.push({
        timestamp: new Date().toISOString(),
        errorMessage: testResult.errors?.[0] || '',
      });

      // Trim old occurrences
      if (link.occurrences.length > this.config.maxOccurrences) {
        link.occurrences = link.occurrences.slice(-this.config.maxOccurrences);
      }

      link.lastSeenAt = new Date().toISOString();
    } else {
      // New link
      this.index.testToTicket[testId] = {
        ticketNumber,
        fingerprint,
        linkedAt: new Date().toISOString(),
        lastSeenAt: new Date().toISOString(),
        occurrences: [
          {
            timestamp: new Date().toISOString(),
            errorMessage: testResult.errors?.[0] || '',
          },
        ],
        testMetadata: {
          sourceFile: testResult.sourceFile,
          task: testResult.task,
          testType: testResult.testType,
        },
      };
    }

    // Add to ticketToTests reverse mapping
    if (!this.index.ticketToTests[ticketNumber]) {
      this.index.ticketToTests[ticketNumber] = [];
    }
    if (!this.index.ticketToTests[ticketNumber].includes(testId)) {
      this.index.ticketToTests[ticketNumber].push(testId);
    }

    this.dirty = true;
    await this.saveIndex();

    console.log(`Linked test to ticket: ${testId} -> ${ticketNumber}`);
    return { testId, linked: true };
  }

  /**
   * Get existing ticket for a test (if any)
   *
   * @param {Object} testResult - Test result
   * @param {Function} ticketStatusChecker - Async function to check ticket status
   * @returns {Object|null} Existing ticket info or null
   */
  async getExistingTicket(testResult, ticketStatusChecker = null) {
    await this.loadIndex();

    const testId = this.getTestId(testResult);
    const link = this.index.testToTicket[testId];

    if (!link) {
      return null;
    }

    // Optionally verify ticket is still open
    if (ticketStatusChecker) {
      try {
        const ticket = await ticketStatusChecker(link.ticketNumber);
        if (!ticket || ['resolved', 'closed'].includes(ticket.status)) {
          console.log(`Linked ticket ${link.ticketNumber} is no longer open`);
          return null;
        }
      } catch (error) {
        console.warn(`Could not verify ticket status: ${error.message}`);
        // Return link anyway if we can't verify
      }
    }

    return {
      ticketNumber: link.ticketNumber,
      fingerprint: link.fingerprint,
      linkedAt: link.linkedAt,
      lastSeenAt: link.lastSeenAt,
      occurrenceCount: link.occurrences?.length || 1,
    };
  }

  /**
   * Get all tests linked to a ticket
   *
   * @param {string} ticketNumber - Ticket number
   * @returns {Array} List of test IDs
   */
  async getTestsForTicket(ticketNumber) {
    await this.loadIndex();

    const testIds = this.index.ticketToTests[ticketNumber] || [];

    return testIds.map((testId) => ({
      testId,
      ...this.index.testToTicket[testId],
    }));
  }

  /**
   * Record a new occurrence of a test failure
   *
   * @param {Object} testResult - Test result
   */
  async recordOccurrence(testResult) {
    await this.loadIndex();

    const testId = this.getTestId(testResult);
    const link = this.index.testToTicket[testId];

    if (!link) {
      console.warn(`No link found for test: ${testId}`);
      return null;
    }

    // Add occurrence
    link.occurrences = link.occurrences || [];
    link.occurrences.push({
      timestamp: new Date().toISOString(),
      errorMessage: testResult.errors?.[0] || '',
    });

    // Trim old occurrences
    if (link.occurrences.length > this.config.maxOccurrences) {
      link.occurrences = link.occurrences.slice(-this.config.maxOccurrences);
    }

    link.lastSeenAt = new Date().toISOString();

    this.dirty = true;
    await this.saveIndex();

    return {
      ticketNumber: link.ticketNumber,
      occurrenceCount: link.occurrences.length,
    };
  }

  /**
   * Unlink a test from a ticket (when ticket is resolved)
   *
   * @param {string} ticketNumber - Ticket number
   */
  async unlinkTicket(ticketNumber) {
    await this.loadIndex();

    const testIds = this.index.ticketToTests[ticketNumber] || [];

    // Remove from testToTicket
    for (const testId of testIds) {
      delete this.index.testToTicket[testId];
    }

    // Remove from ticketToTests
    delete this.index.ticketToTests[ticketNumber];

    if (testIds.length > 0) {
      this.dirty = true;
      await this.saveIndex();
      console.log(`Unlinked ${testIds.length} tests from ticket ${ticketNumber}`);
    }

    return { unlinked: testIds.length };
  }

  /**
   * Get index statistics
   */
  async getStats() {
    await this.loadIndex();

    const totalLinks = Object.keys(this.index.testToTicket).length;
    const totalTickets = Object.keys(this.index.ticketToTests).length;

    // Calculate occurrence stats
    let totalOccurrences = 0;
    let maxOccurrences = 0;
    let mostFailingTest = null;

    for (const [testId, link] of Object.entries(this.index.testToTicket)) {
      const count = link.occurrences?.length || 0;
      totalOccurrences += count;
      if (count > maxOccurrences) {
        maxOccurrences = count;
        mostFailingTest = testId;
      }
    }

    return {
      totalLinks,
      totalTickets,
      totalOccurrences,
      averageOccurrences: totalLinks > 0 ? (totalOccurrences / totalLinks).toFixed(2) : 0,
      mostFailingTest: mostFailingTest
        ? { testId: mostFailingTest, occurrences: maxOccurrences }
        : null,
      metadata: this.index.metadata,
    };
  }

  /**
   * Clean up old links (tests not seen in X days)
   *
   * @param {number} maxAgeDays - Maximum age in days
   */
  async cleanupOldLinks(maxAgeDays = 90) {
    await this.loadIndex();

    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    const toRemove = [];

    for (const [testId, link] of Object.entries(this.index.testToTicket)) {
      const lastSeen = new Date(link.lastSeenAt || link.linkedAt).getTime();
      if (lastSeen < cutoff) {
        toRemove.push({ testId, ticketNumber: link.ticketNumber });
      }
    }

    for (const { testId, ticketNumber } of toRemove) {
      // Remove from testToTicket
      delete this.index.testToTicket[testId];

      // Remove from ticketToTests
      if (this.index.ticketToTests[ticketNumber]) {
        this.index.ticketToTests[ticketNumber] = this.index.ticketToTests[
          ticketNumber
        ].filter((id) => id !== testId);

        if (this.index.ticketToTests[ticketNumber].length === 0) {
          delete this.index.ticketToTests[ticketNumber];
        }
      }
    }

    if (toRemove.length > 0) {
      this.dirty = true;
      await this.saveIndex();
      console.log(`Cleaned up ${toRemove.length} old links`);
    }

    return { removed: toRemove.length };
  }
}

module.exports = TestIssueLinker;
