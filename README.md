# AgentTester

AI-powered automated testing agent with intelligent bug detection, embedding-based deduplication, and automated ticket management.

## Features

- **AI-Driven E2E Testing**: Uses `browser-use` with Gemini to execute natural language test cases
- **Intelligent Bug Analysis**: LLM-powered root cause analysis with structured instructions
- **Smart Deduplication**: Two-tier system using fingerprint hashing + semantic embeddings
- **Test-to-Ticket Linking**: Automatically links test failures to existing tickets
- **Auto-Fix Agent**: Attempts to generate fixes for detected bugs

## Architecture

```
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│   Test Cases    │────▶│  Browser Agent   │────▶│  Test Results   │
│   (JSON/NL)     │     │  (browser-use)   │     │    (JSON)       │
└─────────────────┘     └──────────────────┘     └────────┬────────┘
                                                          │
                                                          ▼
┌─────────────────┐     ┌──────────────────┐     ┌─────────────────┐
│  Bug Tickets    │◀────│  Bug Analyzer    │◀────│  Failure Filter │
│   (API/JSON)    │     │    (Gemini)      │     │                 │
└────────┬────────┘     └──────────────────┘     └─────────────────┘
         │                       │
         │              ┌────────▼────────┐
         │              │  Deduplication  │
         │              │ (Fingerprint +  │
         │              │   Embeddings)   │
         └──────────────┴─────────────────┘
```

## Quick Start

### Prerequisites

- Node.js >= 18
- Python >= 3.10
- Gemini API Key

### Installation

```bash
# Clone the repository
git clone https://github.com/Jayanth-Adhitya/AgentTester.git
cd AgentTester

# Install Node dependencies
npm install

# Install Python dependencies
pip install -r automation/requirements.txt

# Install Playwright browsers
npx playwright install chromium

# Configure environment
cp .env.example .env
# Edit .env with your API keys
```

### Running Tests

```bash
# Generate test cases from code changes
npm run test:generate

# Run E2E tests
npm run test:e2e

# Run specific test file
npm run test:e2e:file -- Login.json
```

### Bug Analysis Pipeline

```bash
# Analyze test failures and create tickets
npm run bug:analyze:last

# Analyze with mock mode (when API quota exhausted)
npm run bug:analyze:mock -- --file automation/reports/e2e-report.json

# Show deduplication statistics
npm run bug:stats

# Attempt auto-fix for all pending tickets
npm run bug:fix:all
```

## Configuration

### Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `GEMINI_API_KEY` | Google Gemini API key | Yes |
| `APP_URL` | Application URL to test | Yes |
| `API_BASE_URL` | Backend API for tickets | No |
| `CHROMA_HOST` | ChromaDB URL for embeddings | No |
| `HEADLESS` | Run browser in headless mode | No |

### Pipeline Configuration

Edit `automation/config/bug-pipeline.config.js`:

```javascript
module.exports = {
  deduplication: {
    similarityThreshold: 0.85,  // Cosine similarity for semantic match
    timeWindowDays: 30,         // Consider bugs within this window
  },
  gemini: {
    model: 'gemini-2.5-flash',
    analysisTemperature: 0.2,
  },
  // ...
};
```

## Project Structure

```
AgentTester/
├── automation/
│   ├── config/
│   │   ├── prompts/              # LLM prompts
│   │   ├── instructions/         # Structured instructions
│   │   ├── bug-pipeline.config.js
│   │   └── generator.config.js
│   ├── lib/
│   │   ├── browser_agent.py      # Browser automation agent
│   │   ├── bug-analyzer.js       # LLM bug analysis
│   │   ├── bug-deduplication.js  # Fingerprint + embedding dedup
│   │   ├── chroma-client.js      # Vector store client
│   │   ├── gemini-embeddings.js  # Embedding generation
│   │   ├── test-issue-linker.js  # Test-to-ticket mapping
│   │   └── ticket-creator.js     # Ticket API integration
│   ├── scripts/
│   │   ├── bug-pipeline.js       # Main CLI entry point
│   │   ├── run-e2e-tests.py      # E2E test runner
│   │   └── generate-tests.js     # Test generator
│   ├── generated/                # Generated test cases
│   ├── reports/                  # Test reports
│   └── data/                     # Deduplication data
├── package.json
├── .env.example
└── README.md
```

## How It Works

### 1. Test Execution

Tests are defined in JSON with natural language tasks:

```json
{
  "feature": "Login",
  "tests": [
    {
      "task": "Navigate to login page, enter email 'test@example.com', click Sign In",
      "expectedOutcome": "User should see dashboard"
    }
  ]
}
```

The `browser-use` agent interprets these instructions and executes them in a real browser.

### 2. Bug Analysis

When tests fail, the pipeline:
1. Checks for existing test-ticket links (skip if found)
2. Runs LLM analysis with structured instructions
3. Generates a fingerprint hash for exact matching
4. Computes semantic embedding for fuzzy matching
5. Creates ticket if no duplicate found
6. Links test to ticket for future runs

### 3. Deduplication

**Tier 1 - Fingerprint (O(1) lookup)**
```
SHA256(normalized_error_type + primary_file + keywords) → 16-char hash
```

**Tier 2 - Semantic Similarity**
```
Gemini text-embedding-004 → 768-dim vector → cosine similarity > 0.85
```

## CLI Reference

```bash
node automation/scripts/bug-pipeline.js <command> [options]

Commands:
  analyze     Analyze test failures and create tickets
  fix         Attempt auto-fix for pending tickets
  run         Full pipeline: test → analyze → fix
  stats       Show deduplication statistics
  cleanup     Remove old test-issue links

Options:
  -f, --file <path>    Test results file to analyze
  -l, --last           Use latest test results
  -t, --ticket-id <id> Specific ticket to fix
  -a, --all            Process all pending tickets
  -d, --dry-run        Preview without executing
  -v, --verbose        Detailed output
  -m, --mock           Use mock LLM (when quota exceeded)
```

## Example Output

```
=== Bug Analysis Pipeline (Enhanced) ===

Loading results from: automation/reports/e2e-report.json
Found 9 failed test(s)

────────────────────────────────────────
Analyzing: Navigate to login page...
  [1/6] Checking for existing test-ticket link...
  [2/6] Running LLM bug analysis...
  [3/6] Checking for duplicate bugs...
  Generated fingerprint: b84fc341e791c984
  [4/6] Creating bug ticket...
  ✓ Created ticket: TKT-000002
  [5/6] Storing bug embedding...
  [6/6] Linking test to ticket...

════════════════════════════════════════
=== Analysis Summary ===
Analyzed: 9
Tickets Created: 3
Skipped (duplicates): 6
Errors: 0
```

## License

MIT
