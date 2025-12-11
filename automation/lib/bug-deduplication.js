/**
 * Bug Deduplication System
 *
 * Uses a two-tier approach for finding duplicate bugs:
 * 1. Fast fingerprint lookup (hash-based, O(1))
 * 2. Semantic similarity search (embedding-based, for near-duplicates)
 *
 * Strategy: Fingerprint + Embedding (as chosen by user)
 */

const crypto = require('crypto');
const BugVectorStore = require('./chroma-client');
const GeminiEmbeddings = require('./gemini-embeddings');

class BugDeduplication {
  constructor(config = {}) {
    this.config = {
      similarityThreshold: config.similarityThreshold || 0.85,
      fingerprintLength: config.fingerprintLength || 16,
      maxSimilarResults: config.maxSimilarResults || 5,
      timeWindowMs: config.timeWindowMs || 30 * 24 * 60 * 60 * 1000, // 30 days
      ...config,
    };

    this.vectorStore = new BugVectorStore(config.vectorStore);
    this.embeddings = new GeminiEmbeddings(config.embeddings);
    this.initialized = false;
  }

  /**
   * Initialize the deduplication system
   */
  async init() {
    if (this.initialized) {
      return;
    }

    await this.vectorStore.init();
    this.initialized = true;
    console.log('Bug deduplication system initialized');
  }

  /**
   * Generate a deterministic fingerprint for a bug
   *
   * @param {Object} bugData - Bug data
   * @returns {string} 16-character hex fingerprint
   */
  generateFingerprint(bugData) {
    // Normalize components for consistent fingerprinting
    const normalized = {
      // Error type (normalized)
      errorType: this.normalizeErrorType(bugData.errorType || bugData.errorMessage),
      // Primary affected file
      primaryFile: this.normalizePath(
        bugData.affectedFiles?.[0] || bugData.sourceFile || ''
      ),
      // Error keywords (sorted for consistency)
      keywords: this.extractKeywords(bugData.errorMessage || bugData.summary || ''),
    };

    // Create deterministic string representation
    const fingerprintInput = JSON.stringify(normalized, Object.keys(normalized).sort());

    // Generate SHA-256 hash and take first N characters
    const hash = crypto
      .createHash('sha256')
      .update(fingerprintInput)
      .digest('hex');

    return hash.substring(0, this.config.fingerprintLength);
  }

  /**
   * Normalize error type from error message
   */
  normalizeErrorType(errorInput) {
    if (!errorInput) return 'unknown';

    const errorStr = String(errorInput).toLowerCase();

    // Common error type patterns
    const patterns = [
      { regex: /timeout/i, type: 'timeout' },
      { regex: /not found|cannot find|missing/i, type: 'not_found' },
      { regex: /assertion|expect|should/i, type: 'assertion' },
      { regex: /syntax|parse|unexpected token/i, type: 'syntax' },
      { regex: /network|fetch|connection/i, type: 'network' },
      { regex: /permission|unauthorized|forbidden/i, type: 'permission' },
      { regex: /null|undefined|cannot read/i, type: 'null_reference' },
      { regex: /type|is not a function/i, type: 'type_error' },
    ];

    for (const { regex, type } of patterns) {
      if (regex.test(errorStr)) {
        return type;
      }
    }

    return 'unknown';
  }

  /**
   * Normalize file path
   */
  normalizePath(filePath) {
    if (!filePath) return '';

    return filePath
      .replace(/\\/g, '/') // Normalize slashes
      .replace(/^.*?(src|website|server|automation)\//, '$1/') // Keep from src onwards
      .toLowerCase();
  }

  /**
   * Extract normalized keywords from error message
   */
  extractKeywords(text) {
    if (!text) return [];

    // Extract meaningful words (3+ chars, no numbers)
    const words = text
      .toLowerCase()
      .replace(/[^a-z\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .filter((w) => !this.isStopWord(w));

    // Sort and dedupe
    return [...new Set(words)].sort().slice(0, 10);
  }

  /**
   * Check if word is a stop word
   */
  isStopWord(word) {
    const stopWords = new Set([
      'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all',
      'can', 'her', 'was', 'one', 'our', 'out', 'has', 'have',
      'been', 'would', 'could', 'should', 'this', 'that', 'with',
      'from', 'they', 'will', 'would', 'there', 'their', 'what',
      'about', 'which', 'when', 'make', 'like', 'just', 'over',
      'such', 'into', 'than', 'then', 'them', 'these', 'some',
      'error', 'failed', 'test', 'function', 'undefined', 'null',
    ]);
    return stopWords.has(word);
  }

  /**
   * Find duplicate or similar bugs
   *
   * @param {Object} bugData - New bug data to check
   * @returns {Object} Deduplication result
   */
  async findDuplicates(bugData) {
    await this.init();

    const result = {
      isDuplicate: false,
      matchType: null, // 'exact' | 'semantic' | null
      existingTicket: null,
      similarTickets: [],
      fingerprint: null,
      checked: {
        fingerprint: false,
        semantic: false,
      },
    };

    // STEP 1: Generate fingerprint
    result.fingerprint = this.generateFingerprint(bugData);
    console.log(`Generated fingerprint: ${result.fingerprint}`);

    // STEP 2: Fast fingerprint lookup
    result.checked.fingerprint = true;
    const exactMatch = await this.vectorStore.findByFingerprint(result.fingerprint);

    if (exactMatch) {
      console.log(`Exact fingerprint match found: ${exactMatch.ticketId}`);
      result.isDuplicate = true;
      result.matchType = 'exact';
      result.existingTicket = {
        ticketId: exactMatch.ticketId,
        ticketNumber: exactMatch.metadata?.ticketNumber,
        summary: exactMatch.metadata?.summary,
        fingerprint: exactMatch.metadata?.fingerprint,
        score: 1.0, // Exact match
      };
      return result;
    }

    // STEP 3: Semantic similarity search
    result.checked.semantic = true;

    try {
      // Generate embedding for the new bug
      const embedding = await this.embeddings.embedBug(bugData);

      // Search for similar bugs
      const similarBugs = await this.vectorStore.findSimilar(
        embedding,
        this.config.similarityThreshold,
        this.config.maxSimilarResults
      );

      if (similarBugs.length > 0) {
        // Filter to only recent bugs (within time window)
        const recentSimilar = similarBugs.filter((bug) => {
          const createdAt = new Date(bug.metadata?.createdAt).getTime();
          const now = Date.now();
          return now - createdAt < this.config.timeWindowMs;
        });

        if (recentSimilar.length > 0) {
          const topMatch = recentSimilar[0];
          console.log(
            `Semantic match found: ${topMatch.ticketId} (score: ${topMatch.score.toFixed(3)})`
          );

          result.isDuplicate = true;
          result.matchType = 'semantic';
          result.existingTicket = {
            ticketId: topMatch.ticketId,
            ticketNumber: topMatch.metadata?.ticketNumber,
            summary: topMatch.metadata?.summary,
            fingerprint: topMatch.metadata?.fingerprint,
            score: topMatch.score,
          };
          result.similarTickets = recentSimilar;
        } else {
          result.similarTickets = similarBugs; // Include non-recent for info
        }
      }
    } catch (error) {
      console.warn('Semantic search failed, falling back to fingerprint only:', error.message);
      // Continue without semantic search - fingerprint check already passed
    }

    return result;
  }

  /**
   * Store a bug for future deduplication
   *
   * @param {string} ticketId - Ticket ID
   * @param {string} ticketNumber - Ticket number (TKT-XXXXXX)
   * @param {Object} bugData - Bug data
   */
  async storeBug(ticketId, ticketNumber, bugData) {
    await this.init();

    const fingerprint = this.generateFingerprint(bugData);

    try {
      // Generate embedding
      const embedding = await this.embeddings.embedBug(bugData);

      // Store in vector database
      await this.vectorStore.addBug(ticketId, fingerprint, embedding, {
        ticketNumber,
        summary: bugData.summary || '',
        errorType: this.normalizeErrorType(bugData.errorType || bugData.errorMessage),
        affectedFile: bugData.affectedFiles?.[0] || '',
        createdAt: new Date().toISOString(),
        status: 'open',
      });

      console.log(`Stored bug for deduplication: ${ticketNumber} (${fingerprint})`);
      return { fingerprint, stored: true };
    } catch (error) {
      console.error('Failed to store bug:', error.message);
      return { fingerprint, stored: false, error: error.message };
    }
  }

  /**
   * Update bug status (when ticket is closed/resolved)
   */
  async updateBugStatus(ticketId, status) {
    await this.init();

    try {
      await this.vectorStore.updateBug(ticketId, { status });
      return true;
    } catch (error) {
      console.error('Failed to update bug status:', error.message);
      return false;
    }
  }

  /**
   * Get deduplication statistics
   */
  async getStats() {
    await this.init();

    const vectorStats = await this.vectorStore.getStats();
    return {
      ...vectorStats,
      config: {
        similarityThreshold: this.config.similarityThreshold,
        fingerprintLength: this.config.fingerprintLength,
        timeWindowDays: this.config.timeWindowMs / (24 * 60 * 60 * 1000),
      },
    };
  }
}

module.exports = BugDeduplication;
