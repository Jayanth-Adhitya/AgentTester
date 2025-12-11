/**
 * Gemini Embeddings Client
 *
 * Generates text embeddings using Google's Gemini text-embedding-004 model.
 * Used for semantic similarity search in bug deduplication.
 */

const { GoogleGenerativeAI } = require('@google/generative-ai');

class GeminiEmbeddings {
  constructor(config = {}) {
    this.config = {
      apiKey: config.apiKey || process.env.GEMINI_API_KEY,
      model: config.model || 'text-embedding-004',
      maxRetries: config.maxRetries || 3,
      retryDelay: config.retryDelay || 1000,
      ...config,
    };

    if (!this.config.apiKey) {
      throw new Error('GEMINI_API_KEY is required for embeddings');
    }

    this.genAI = new GoogleGenerativeAI(this.config.apiKey);
    this.model = this.genAI.getGenerativeModel({ model: this.config.model });
  }

  /**
   * Generate embedding for a single text
   *
   * @param {string} text - Text to embed
   * @returns {number[]} 768-dimensional embedding vector
   */
  async embed(text) {
    if (!text || typeof text !== 'string') {
      throw new Error('Text must be a non-empty string');
    }

    // Truncate if too long (Gemini has limits)
    const truncatedText = text.substring(0, 10000);

    for (let attempt = 1; attempt <= this.config.maxRetries; attempt++) {
      try {
        const result = await this.model.embedContent(truncatedText);

        if (!result.embedding || !result.embedding.values) {
          throw new Error('Invalid embedding response from Gemini');
        }

        return result.embedding.values;
      } catch (error) {
        console.warn(
          `Embedding attempt ${attempt} failed:`,
          error.message
        );

        if (attempt === this.config.maxRetries) {
          throw new Error(`Failed to generate embedding after ${attempt} attempts: ${error.message}`);
        }

        // Wait before retry
        await this.sleep(this.config.retryDelay * attempt);
      }
    }
  }

  /**
   * Generate embeddings for multiple texts
   *
   * @param {string[]} texts - Array of texts to embed
   * @returns {number[][]} Array of embedding vectors
   */
  async embedBatch(texts) {
    if (!Array.isArray(texts) || texts.length === 0) {
      throw new Error('Texts must be a non-empty array');
    }

    // Process in batches to avoid rate limits
    const batchSize = 5;
    const embeddings = [];

    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);

      const batchEmbeddings = await Promise.all(
        batch.map((text) => this.embed(text))
      );

      embeddings.push(...batchEmbeddings);

      // Small delay between batches
      if (i + batchSize < texts.length) {
        await this.sleep(500);
      }
    }

    return embeddings;
  }

  /**
   * Generate embedding for a bug report
   *
   * @param {Object} bugData - Bug data object
   * @returns {number[]} 768-dimensional embedding vector
   */
  async embedBug(bugData) {
    // Construct a normalized text representation of the bug
    const bugText = this.bugToText(bugData);
    return this.embed(bugText);
  }

  /**
   * Convert bug data to normalized text for embedding
   *
   * @param {Object} bugData - Bug data object
   * @returns {string} Normalized text representation
   */
  bugToText(bugData) {
    const parts = [];

    // Summary/title (most important)
    if (bugData.summary) {
      parts.push(`Summary: ${bugData.summary}`);
    }

    // Error type and message
    if (bugData.errorType) {
      parts.push(`Error Type: ${bugData.errorType}`);
    }
    if (bugData.errorMessage) {
      // Normalize error message (remove line numbers, timestamps)
      const normalizedError = this.normalizeErrorMessage(bugData.errorMessage);
      parts.push(`Error: ${normalizedError}`);
    }

    // Root cause if available
    if (bugData.rootCause) {
      parts.push(`Root Cause: ${bugData.rootCause}`);
    }

    // Affected files
    if (bugData.affectedFiles && bugData.affectedFiles.length > 0) {
      parts.push(`Affected Files: ${bugData.affectedFiles.join(', ')}`);
    }

    // Task/test name
    if (bugData.task) {
      parts.push(`Test: ${bugData.task}`);
    }

    return parts.join('\n');
  }

  /**
   * Normalize error message for consistent embedding
   *
   * @param {string} errorMessage - Raw error message
   * @returns {string} Normalized error message
   */
  normalizeErrorMessage(errorMessage) {
    if (!errorMessage) return '';

    return errorMessage
      // Remove line numbers
      .replace(/:\d+:\d+/g, ':X:X')
      .replace(/line \d+/gi, 'line X')
      // Remove timestamps
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/g, 'TIMESTAMP')
      // Remove file paths but keep filename
      .replace(/\/[\w/.-]+\/([^/\s]+\.\w+)/g, '$1')
      .replace(/\\[\w\\.-]+\\([^\\s]+\.\w+)/g, '$1')
      // Remove memory addresses
      .replace(/0x[0-9a-fA-F]+/g, '0xADDR')
      // Remove UUIDs
      .replace(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
        'UUID'
      )
      // Collapse whitespace
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Calculate cosine similarity between two embeddings
   *
   * @param {number[]} embedding1 - First embedding
   * @param {number[]} embedding2 - Second embedding
   * @returns {number} Similarity score (0-1)
   */
  cosineSimilarity(embedding1, embedding2) {
    if (embedding1.length !== embedding2.length) {
      throw new Error('Embeddings must have same dimension');
    }

    let dotProduct = 0;
    let norm1 = 0;
    let norm2 = 0;

    for (let i = 0; i < embedding1.length; i++) {
      dotProduct += embedding1[i] * embedding2[i];
      norm1 += embedding1[i] * embedding1[i];
      norm2 += embedding2[i] * embedding2[i];
    }

    const magnitude = Math.sqrt(norm1) * Math.sqrt(norm2);

    if (magnitude === 0) {
      return 0;
    }

    return dotProduct / magnitude;
  }

  /**
   * Sleep utility
   */
  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = GeminiEmbeddings;
