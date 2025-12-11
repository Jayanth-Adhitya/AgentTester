/**
 * ChromaDB Vector Store Client
 *
 * Stores bug embeddings for semantic similarity search and deduplication.
 * Uses cosine similarity for finding similar bugs.
 *
 * Supports three modes:
 * 1. Server mode: Connect to a running ChromaDB server (production)
 * 2. In-memory mode: Use ephemeral storage (development/testing)
 * 3. Fallback mode: Use JSON file storage when ChromaDB unavailable
 */

const { ChromaClient } = require('chromadb');
const fs = require('fs').promises;
const path = require('path');

class BugVectorStore {
  constructor(config = {}) {
    this.config = {
      collectionName: config.collectionName || 'bug_embeddings',
      persistDirectory: config.persistDirectory || path.join(__dirname, '../data/chroma'),
      similarityThreshold: config.similarityThreshold || 0.85,
      maxResults: config.maxResults || 5,
      // ChromaDB server settings (if using server mode)
      chromaHost: config.chromaHost || process.env.CHROMA_HOST || null,
      chromaPort: config.chromaPort || process.env.CHROMA_PORT || 8000,
      // Fallback file storage path
      fallbackPath: config.fallbackPath || path.join(__dirname, '../data/bug-embeddings.json'),
      ...config,
    };

    this.client = null;
    this.collection = null;
    this.initialized = false;
    this.useFallback = false;
    this.fallbackData = { bugs: [] };
  }

  /**
   * Initialize the ChromaDB client and collection
   */
  async init() {
    if (this.initialized) {
      return;
    }

    // Try to use ChromaDB server if configured
    if (this.config.chromaHost) {
      try {
        this.client = new ChromaClient({
          host: this.config.chromaHost,
          port: this.config.chromaPort,
        });

        this.collection = await this.client.getOrCreateCollection({
          name: this.config.collectionName,
          metadata: {
            'hnsw:space': 'cosine',
            description: 'Bug report embeddings for deduplication',
          },
        });

        this.initialized = true;
        console.log(
          `ChromaDB server initialized. Collection: ${this.config.collectionName}`
        );
        return;
      } catch (error) {
        console.warn(`ChromaDB server not available: ${error.message}`);
        console.log('Falling back to file-based storage...');
      }
    }

    // Use fallback JSON file storage
    await this.initFallback();
  }

  /**
   * Initialize fallback file-based storage
   */
  async initFallback() {
    this.useFallback = true;

    try {
      // Ensure directory exists
      await fs.mkdir(path.dirname(this.config.fallbackPath), { recursive: true });

      // Try to load existing data
      const data = await fs.readFile(this.config.fallbackPath, 'utf-8');
      this.fallbackData = JSON.parse(data);
      console.log(`Loaded ${this.fallbackData.bugs.length} bugs from fallback storage`);
    } catch (error) {
      if (error.code === 'ENOENT') {
        // File doesn't exist, start fresh
        this.fallbackData = { bugs: [], metadata: { createdAt: new Date().toISOString() } };
        await this.saveFallback();
        console.log('Created new fallback storage file');
      } else {
        console.error('Failed to load fallback storage:', error.message);
        this.fallbackData = { bugs: [] };
      }
    }

    this.initialized = true;
    console.log('Using file-based fallback storage (install & run ChromaDB for better performance)');
  }

  /**
   * Save fallback data to file
   */
  async saveFallback() {
    if (!this.useFallback) return;

    try {
      this.fallbackData.metadata = {
        ...this.fallbackData.metadata,
        lastUpdated: new Date().toISOString(),
        bugCount: this.fallbackData.bugs.length,
      };

      await fs.writeFile(
        this.config.fallbackPath,
        JSON.stringify(this.fallbackData, null, 2)
      );
    } catch (error) {
      console.error('Failed to save fallback storage:', error.message);
    }
  }

  /**
   * Add a bug embedding to the collection
   *
   * @param {string} ticketId - Unique ticket ID
   * @param {string} fingerprint - Bug fingerprint hash
   * @param {number[]} embedding - 768-dimensional embedding vector
   * @param {Object} metadata - Additional metadata
   */
  async addBug(ticketId, fingerprint, embedding, metadata = {}) {
    await this.init();

    const bugData = {
      ticketId,
      fingerprint,
      embedding,
      metadata: {
        summary: metadata.summary || '',
        errorType: metadata.errorType || '',
        affectedFile: metadata.affectedFile || '',
        ticketNumber: metadata.ticketNumber || '',
        createdAt: metadata.createdAt || new Date().toISOString(),
        status: metadata.status || 'open',
      },
    };

    // Use fallback storage
    if (this.useFallback) {
      // Check for duplicates
      const existing = this.fallbackData.bugs.find((b) => b.ticketId === ticketId);
      if (existing) {
        console.warn(`Bug ${ticketId} already exists in storage`);
        return false;
      }

      this.fallbackData.bugs.push(bugData);
      await this.saveFallback();
      console.log(`Added bug to storage: ${ticketId} (${fingerprint})`);
      return true;
    }

    // Use ChromaDB
    try {
      await this.collection.add({
        ids: [ticketId],
        embeddings: [embedding],
        metadatas: [
          {
            fingerprint,
            ...bugData.metadata,
          },
        ],
        documents: [metadata.summary || ''],
      });

      console.log(`Added bug to ChromaDB: ${ticketId} (${fingerprint})`);
      return true;
    } catch (error) {
      if (error.message?.includes('duplicate')) {
        console.warn(`Bug ${ticketId} already exists in ChromaDB`);
        return false;
      }
      console.error('Failed to add bug to ChromaDB:', error.message);
      throw error;
    }
  }

  /**
   * Calculate cosine similarity between two vectors
   */
  cosineSimilarity(vecA, vecB) {
    if (!vecA || !vecB || vecA.length !== vecB.length) {
      return 0;
    }

    let dotProduct = 0;
    let normA = 0;
    let normB = 0;

    for (let i = 0; i < vecA.length; i++) {
      dotProduct += vecA[i] * vecB[i];
      normA += vecA[i] * vecA[i];
      normB += vecB[i] * vecB[i];
    }

    if (normA === 0 || normB === 0) {
      return 0;
    }

    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
  }

  /**
   * Find similar bugs using embedding similarity
   *
   * @param {number[]} embedding - Query embedding vector
   * @param {number} threshold - Minimum similarity threshold (0-1)
   * @param {number} limit - Maximum results to return
   * @returns {Array} Similar bugs with scores
   */
  async findSimilar(embedding, threshold = null, limit = null) {
    await this.init();

    const similarityThreshold = threshold ?? this.config.similarityThreshold;
    const maxResults = limit ?? this.config.maxResults;

    // Use fallback storage
    if (this.useFallback) {
      const results = this.fallbackData.bugs
        .map((bug) => ({
          ticketId: bug.ticketId,
          score: this.cosineSimilarity(embedding, bug.embedding),
          metadata: { fingerprint: bug.fingerprint, ...bug.metadata },
          document: bug.metadata?.summary || '',
        }))
        .filter((bug) => bug.score >= similarityThreshold)
        .sort((a, b) => b.score - a.score)
        .slice(0, maxResults);

      return results;
    }

    // Use ChromaDB
    try {
      const results = await this.collection.query({
        queryEmbeddings: [embedding],
        nResults: maxResults,
        include: ['metadatas', 'distances', 'documents'],
      });

      if (!results.ids || results.ids.length === 0 || results.ids[0].length === 0) {
        return [];
      }

      // Convert distances to similarities and filter by threshold
      // ChromaDB returns L2 distance for cosine space, where distance = 1 - similarity
      const similarBugs = results.ids[0]
        .map((id, index) => ({
          ticketId: id,
          // Convert distance to similarity score
          score: 1 - (results.distances?.[0]?.[index] || 0),
          metadata: results.metadatas?.[0]?.[index] || {},
          document: results.documents?.[0]?.[index] || '',
        }))
        .filter((bug) => bug.score >= similarityThreshold)
        .sort((a, b) => b.score - a.score);

      return similarBugs;
    } catch (error) {
      console.error('Failed to search ChromaDB:', error.message);
      return [];
    }
  }

  /**
   * Find bug by exact fingerprint match
   *
   * @param {string} fingerprint - Bug fingerprint to search
   * @returns {Object|null} Matching bug or null
   */
  async findByFingerprint(fingerprint) {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      const bug = this.fallbackData.bugs.find((b) => b.fingerprint === fingerprint);
      if (bug) {
        return {
          ticketId: bug.ticketId,
          metadata: { fingerprint: bug.fingerprint, ...bug.metadata },
          document: bug.metadata?.summary || '',
        };
      }
      return null;
    }

    // Use ChromaDB
    try {
      const results = await this.collection.get({
        where: { fingerprint },
        include: ['metadatas', 'documents'],
      });

      if (results.ids && results.ids.length > 0) {
        return {
          ticketId: results.ids[0],
          metadata: results.metadatas?.[0] || {},
          document: results.documents?.[0] || '',
        };
      }

      return null;
    } catch (error) {
      console.error('Failed to find by fingerprint:', error.message);
      return null;
    }
  }

  /**
   * Update bug metadata (e.g., when ticket is closed)
   *
   * @param {string} ticketId - Ticket ID to update
   * @param {Object} metadata - New metadata
   */
  async updateBug(ticketId, metadata) {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      const bug = this.fallbackData.bugs.find((b) => b.ticketId === ticketId);
      if (bug) {
        bug.metadata = { ...bug.metadata, ...metadata };
        await this.saveFallback();
        console.log(`Updated bug in storage: ${ticketId}`);
        return true;
      }
      return false;
    }

    // Use ChromaDB
    try {
      await this.collection.update({
        ids: [ticketId],
        metadatas: [metadata],
      });

      console.log(`Updated bug in ChromaDB: ${ticketId}`);
      return true;
    } catch (error) {
      console.error('Failed to update bug:', error.message);
      return false;
    }
  }

  /**
   * Delete a bug from the collection
   *
   * @param {string} ticketId - Ticket ID to delete
   */
  async deleteBug(ticketId) {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      const index = this.fallbackData.bugs.findIndex((b) => b.ticketId === ticketId);
      if (index !== -1) {
        this.fallbackData.bugs.splice(index, 1);
        await this.saveFallback();
        console.log(`Deleted bug from storage: ${ticketId}`);
        return true;
      }
      return false;
    }

    // Use ChromaDB
    try {
      await this.collection.delete({
        ids: [ticketId],
      });

      console.log(`Deleted bug from ChromaDB: ${ticketId}`);
      return true;
    } catch (error) {
      console.error('Failed to delete bug:', error.message);
      return false;
    }
  }

  /**
   * Get collection statistics
   */
  async getStats() {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      const fingerprints = new Set(this.fallbackData.bugs.map((b) => b.fingerprint));
      return {
        storageType: 'file',
        collectionName: this.config.collectionName,
        totalBugs: this.fallbackData.bugs.length,
        uniqueFingerprints: fingerprints.size,
        initialized: this.initialized,
        fallbackPath: this.config.fallbackPath,
      };
    }

    // Use ChromaDB
    try {
      const count = await this.collection.count();
      return {
        storageType: 'chromadb',
        collectionName: this.config.collectionName,
        totalBugs: count,
        initialized: this.initialized,
      };
    } catch (error) {
      console.error('Failed to get stats:', error.message);
      return { error: error.message };
    }
  }

  /**
   * Clear all bugs from the collection (use with caution)
   */
  async clearAll() {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      this.fallbackData.bugs = [];
      await this.saveFallback();
      console.log('Cleared all bugs from storage');
      return true;
    }

    // Use ChromaDB
    try {
      // Delete and recreate collection
      await this.client.deleteCollection({
        name: this.config.collectionName,
      });

      this.collection = await this.client.getOrCreateCollection({
        name: this.config.collectionName,
        metadata: {
          'hnsw:space': 'cosine',
          description: 'Bug report embeddings for deduplication',
        },
      });

      console.log('Cleared all bugs from ChromaDB');
      return true;
    } catch (error) {
      console.error('Failed to clear collection:', error.message);
      return false;
    }
  }

  /**
   * Get all bugs (for export/backup)
   */
  async getAllBugs() {
    await this.init();

    // Use fallback storage
    if (this.useFallback) {
      return this.fallbackData.bugs.map((bug) => ({
        ticketId: bug.ticketId,
        metadata: { fingerprint: bug.fingerprint, ...bug.metadata },
        document: bug.metadata?.summary || '',
        embedding: bug.embedding,
      }));
    }

    // Use ChromaDB
    try {
      const results = await this.collection.get({
        include: ['metadatas', 'documents', 'embeddings'],
      });

      return results.ids.map((id, index) => ({
        ticketId: id,
        metadata: results.metadatas?.[index] || {},
        document: results.documents?.[index] || '',
        embedding: results.embeddings?.[index] || [],
      }));
    } catch (error) {
      console.error('Failed to get all bugs:', error.message);
      return [];
    }
  }
}

module.exports = BugVectorStore;
