/**
 * Ticket Creator
 * Creates bug tickets via the existing ticket API
 */

// Use dynamic import for node-fetch v3 (ESM)
let fetch;
const getFetch = async () => {
  if (!fetch) {
    fetch = (await import('node-fetch')).default;
  }
  return fetch;
};

class TicketCreator {
  constructor(config) {
    this.config = config;
    this.authToken = null;
    this.tokenExpiry = null;
  }

  /**
   * Authenticate with the API using service account
   */
  async authenticate() {
    // Check if we have a valid token
    if (this.authToken && this.tokenExpiry && Date.now() < this.tokenExpiry) {
      return this.authToken;
    }

    const { email, password } = this.config.serviceAccount;

    if (!email || !password) {
      throw new Error(
        'Service account credentials not configured. Set BUG_PIPELINE_EMAIL and BUG_PIPELINE_PASSWORD in .env'
      );
    }

    const authUrl = `${this.config.api.baseUrl}${this.config.api.authEndpoint}`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(authUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Authentication failed: ${error}`);
      }

      const data = await response.json();

      // Handle both { token } and { data: { token } } formats
      const token = data.token || data.data?.token;
      if (!token) {
        throw new Error('No token in auth response');
      }

      this.authToken = token;
      // Token expires in 24 hours, refresh after 23
      this.tokenExpiry = Date.now() + 23 * 60 * 60 * 1000;

      console.log('Authenticated with ticket API');
      return this.authToken;
    } catch (error) {
      console.error('Authentication error:', error.message);
      throw error;
    }
  }

  /**
   * Create a bug ticket from analysis
   */
  async createBugTicket(bugAnalysis, testResult) {
    await this.authenticate();

    // Check for duplicates first
    const isDuplicate = await this.checkDuplicateTicket(bugAnalysis.summary);
    if (isDuplicate) {
      console.log(`Skipping duplicate ticket: ${bugAnalysis.summary}`);
      return { skipped: true, reason: 'duplicate', existingTicket: isDuplicate };
    }

    const ticketData = {
      subject: this.formatSubject(bugAnalysis.summary),
      description: this.formatDescription(bugAnalysis, testResult),
      category: this.config.ticket.category,
      priority: this.determinePriority(bugAnalysis),
    };

    const ticketUrl = `${this.config.api.baseUrl}${this.config.api.ticketEndpoint}`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(ticketUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify(ticketData),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to create ticket: ${error}`);
      }

      const result = await response.json();
      const ticket = result.data || result;
      console.log(`Created ticket: ${ticket.ticketNumber || ticket.id}`);

      return ticket;
    } catch (error) {
      console.error('Ticket creation error:', error.message);
      throw error;
    }
  }

  /**
   * Format ticket subject
   */
  formatSubject(summary) {
    const prefix = this.config.ticket.subjectPrefix;
    const cleanSummary = summary.substring(0, 100 - prefix.length - 1);
    return `${prefix} ${cleanSummary}`;
  }

  /**
   * Format ticket description with structured bug report
   */
  formatDescription(bugAnalysis, testResult) {
    const {
      summary,
      rootCause,
      affectedFiles,
      reproductionSteps,
      hypothesis,
      suggestedApproach,
      relatedCode,
      additionalContext,
      testMetadata,
    } = bugAnalysis;

    let description = `## Summary
${summary}

## Root Cause Analysis
${rootCause}

## Hypothesis
${hypothesis || 'No specific hypothesis provided'}

## Affected Files
${affectedFiles && affectedFiles.length > 0 ? affectedFiles.map((f) => `- \`${f}\``).join('\n') : 'No specific files identified'}

## Reproduction Steps
${reproductionSteps && reproductionSteps.length > 0 ? reproductionSteps.map((s, i) => `${i + 1}. ${s}`).join('\n') : 'See test details below'}

## Suggested Fix Approach
${suggestedApproach || 'Manual investigation required'}
`;

    if (relatedCode && relatedCode.problematicLines) {
      description += `
## Problematic Code
**File:** \`${relatedCode.file || 'Unknown'}\`
${relatedCode.lineNumbers ? `**Lines:** ${relatedCode.lineNumbers}` : ''}

\`\`\`javascript
${relatedCode.problematicLines}
\`\`\`
`;
    }

    description += `
## Test Details
- **Test Type:** ${testMetadata?.testType || testResult.testType || 'Unknown'}
- **Task:** ${testMetadata?.task || testResult.task}
- **URL:** ${testMetadata?.url || testResult.url || 'N/A'}
- **Errors:** ${testMetadata?.errorCount || testResult.errors?.length || 0}
- **Actions:** ${testMetadata?.actionCount || testResult.actions?.length || 0}

### Error Messages
${testResult.errors && testResult.errors.length > 0 ? testResult.errors.map((e) => `- ${e}`).join('\n') : 'No error messages captured'}
`;

    if (additionalContext) {
      description += `
## Additional Context
${additionalContext}
`;
    }

    description += `
---
*This ticket was auto-generated by the Bug Detection Pipeline*
*Generated at: ${new Date().toISOString()}*
`;

    return description;
  }

  /**
   * Determine priority from analysis
   */
  determinePriority(bugAnalysis) {
    const suggested = bugAnalysis.suggestedPriority?.toLowerCase();

    if (['high', 'medium', 'low'].includes(suggested)) {
      return suggested;
    }

    return this.config.ticket.defaultPriority;
  }

  /**
   * Check for duplicate tickets
   */
  async checkDuplicateTicket(summary) {
    await this.authenticate();

    const ticketUrl = `${this.config.api.baseUrl}${this.config.api.ticketEndpoint}`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(
        `${ticketUrl}?category=${this.config.ticket.category}&status=new,in_progress`,
        {
          headers: {
            Authorization: `Bearer ${this.authToken}`,
          },
        }
      );

      if (!response.ok) {
        // If we can't check, assume no duplicate
        return null;
      }

      const result = await response.json();
      const tickets = result.data || result.tickets || result;

      if (!Array.isArray(tickets)) {
        console.warn('Tickets response is not an array:', typeof tickets);
        return null;
      }

      // Check for similar tickets created recently
      const windowMs = this.config.ticket.deduplicationWindowMs;
      const now = Date.now();

      for (const ticket of tickets) {
        // Check if subject is similar
        if (this.isSimilarSubject(ticket.subject, summary)) {
          // Check if created within deduplication window
          const createdAt = new Date(ticket.createdAt).getTime();
          if (now - createdAt < windowMs) {
            return ticket;
          }
        }
      }

      return null;
    } catch (error) {
      console.warn('Duplicate check failed:', error.message);
      return null;
    }
  }

  /**
   * Check if two subjects are similar enough to be duplicates
   */
  isSimilarSubject(subject1, subject2) {
    // Normalize subjects
    const normalize = (s) =>
      s
        .toLowerCase()
        .replace(this.config.ticket.subjectPrefix.toLowerCase(), '')
        .replace(/[^a-z0-9]/g, '')
        .trim();

    const norm1 = normalize(subject1);
    const norm2 = normalize(subject2);

    // Exact match
    if (norm1 === norm2) {
      return true;
    }

    // Check if one contains the other (for truncated summaries)
    if (norm1.includes(norm2) || norm2.includes(norm1)) {
      return true;
    }

    // Simple word overlap check (>70% overlap = duplicate)
    const words1 = new Set(norm1.split(/\s+/).filter((w) => w.length > 3));
    const words2 = new Set(norm2.split(/\s+/).filter((w) => w.length > 3));

    if (words1.size === 0 || words2.size === 0) {
      return false;
    }

    let overlap = 0;
    for (const word of words1) {
      if (words2.has(word)) {
        overlap++;
      }
    }

    const overlapRatio = overlap / Math.min(words1.size, words2.size);
    return overlapRatio > 0.7;
  }

  /**
   * Add a message to an existing ticket
   */
  async addTicketMessage(ticketId, message) {
    await this.authenticate();

    const messageUrl = `${this.config.api.baseUrl}${this.config.api.ticketEndpoint}/${ticketId}/messages`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(messageUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({ content: message }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to add message: ${error}`);
      }

      return await response.json();
    } catch (error) {
      console.error('Add message error:', error.message);
      throw error;
    }
  }

  /**
   * Mark a ticket as resolved
   */
  async resolveTicket(ticketId, resolution) {
    await this.authenticate();

    const resolveUrl = `${this.config.api.baseUrl}${this.config.api.ticketEndpoint}/${ticketId}/resolve`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(resolveUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.authToken}`,
        },
        body: JSON.stringify({ resolution }),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to resolve ticket: ${error}`);
      }

      return await response.json();
    } catch (error) {
      console.error('Resolve ticket error:', error.message);
      throw error;
    }
  }

  /**
   * Get pending technical tickets (for fix agent)
   */
  async getPendingTickets() {
    await this.authenticate();

    const ticketUrl = `${this.config.api.baseUrl}${this.config.api.ticketEndpoint}`;

    try {
      const fetchFn = await getFetch();
      const response = await fetchFn(
        `${ticketUrl}?category=${this.config.ticket.category}&status=new`,
        {
          headers: {
            Authorization: `Bearer ${this.authToken}`,
          },
        }
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Failed to fetch tickets: ${error}`);
      }

      const result = await response.json();
      const tickets = result.data || result.tickets || result;

      if (!Array.isArray(tickets)) {
        console.warn('Pending tickets response is not an array');
        return [];
      }

      // Filter to auto-generated tickets only
      return tickets.filter(
        (t) =>
          t.subject.startsWith(this.config.ticket.subjectPrefix) ||
          t.description?.includes('auto-generated by the Bug Detection Pipeline')
      );
    } catch (error) {
      console.error('Fetch tickets error:', error.message);
      throw error;
    }
  }
}

module.exports = TicketCreator;
