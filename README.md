# Obsidian-Gemini BOL Pipeline

A TypeScript pipeline that scrapes **Bill of Lading (BOL)** shipping data, enriches each shipment with **Google Gemini AI** analysis, and generates a fully-linked **Obsidian vault** of trade intelligence notes.

## Architecture

```
Input Sources               Pipeline                    Output
─────────────────           ──────────────────────      ────────────────────────
CSV exports       ──┐       Phase 1: Scrape/Import      vault/BOLs/
JSON files        ──┼──►   Phase 2: Enrich (Gemini) ──► vault/Companies/
URL scrapers      ──┘       Phase 3: Generate Notes      vault/Routes/
                                                         vault/Dashboard.md
```

### Data Flow

1. **Scraper** (`src/scrapers/`) — fetches JSON/HTML from URLs or reads local CSV/JSON files  
2. **Importer** — handles ImportGenius, PIERS, and generic CSV/JSON export formats  
3. **Gemini Enricher** (`src/enricher/`) — sends BOL data to Gemini API for trade intelligence analysis  
4. **Note Generator** (`src/generator/`) — writes Obsidian-flavored markdown with bidirectional links  
5. **Orchestrator** (`src/orchestrator/pipeline.ts`) — coordinates all phases, persists state, handles resume  

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env — at minimum set GEMINI_API_KEY
```

Required variables:
| Variable | Description |
|----------|-------------|
| `GEMINI_API_KEY` | Google AI Studio API key |
| `VAULT_PATH` | Path to your Obsidian vault (default: `./vault`) |

Optional:
| Variable | Default | Description |
|----------|---------|-------------|
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model to use |
| `CSV_IMPORT_PATH` | — | Path to a CSV export to import |
| `JSON_IMPORT_PATH` | — | Path to a JSON export to import |
| `IMPORT_FORMAT` | `generic` | `generic`, `importgenius`, `piers`, or `custom` |
| `DRY_RUN` | `false` | Skip enrichment and note writing |
| `ENRICHER_BATCH_SIZE` | `5` | BOLs per Gemini API call |
| `ENRICHER_RATE_LIMIT_MS` | `2000` | Delay between Gemini calls |
| `OVERWRITE` | `false` | Re-generate existing notes |

### 3. Run

```bash
# Compile
npm run build

# Run pipeline
npm start

# Or run in dev mode (ts-node)
npm run dev

# Dry run — validates inputs without calling Gemini or writing files
DRY_RUN=true npm run dev
```

## Importing Data

### CSV Import (ImportGenius / PIERS)

```bash
CSV_IMPORT_PATH=./my-export.csv IMPORT_FORMAT=importgenius npm run dev
```

Supported formats and their expected column names:

**ImportGenius:**
`Shipment Date`, `Bill of Lading`, `Shipper`, `Consignee`, `Port of Loading`, `Port of Discharge`, `Vessel Name`, `Carrier Name`, `Product Description`, `HS Code`, `Weight (KG)`, `Containers`

**PIERS:**
`Trade Date`, `BOL`, `Shipper Name`, `Consignee Name`, `Load Port`, `Discharge Port`, `Vessel`, `Commodity Desc`, `Gross Weight KGs`

**Generic CSV:** lowercase/underscore variants — `date`, `shipper`, `consignee`, `origin`, `destination`, `vessel`, `description`, `weight_kg`, etc.

### JSON Import

```bash
JSON_IMPORT_PATH=./my-bols.json npm run dev
```

Accepts an array of objects or `{ "data": [...] }` wrapper. See `tests/fixtures/sample-bols.json` for the expected shape.

### URL Scraping

Pass sources via code (the pipeline is fully configurable programmatically):

```typescript
import { runPipeline } from './src/orchestrator/pipeline';

await runPipeline({
  scraper: {
    sources: [
      {
        type: 'url',
        url: 'https://example.com/bols.json',
        format: 'json',
        headers: { Authorization: 'Bearer token' },
      },
    ],
    rateLimitMs: 1500,
    maxRetries: 3,
    timeoutMs: 30000,
  },
});
```

## Obsidian Vault Structure

```
vault/
├── Dashboard.md          # Dataview-powered overview
├── BOLs/                 # One note per shipment
│   └── MAEU-2024-001.md
├── Companies/            # Auto-generated company profiles
│   ├── shenzhen-electronics-co-ltd.md
│   └── pacific-import-group.md
├── Routes/               # Auto-generated route analyses
│   └── CNYTN-USLAX.md
└── templates/            # Templater reference templates
    ├── BOL-note.md
    ├── company-profile.md
    └── route-analysis.md
```

### Note Features

**BOL Notes** contain:
- YAML frontmatter (fully searchable with Dataview)
- Cargo table with HS codes
- AI-generated trade analysis (patterns, risks, geographic insights)
- Bidirectional links to shipper, consignee, and route notes

**Company Profiles** contain:
- Aggregated shipment stats
- Top origins, destinations, and cargo types
- Full shipment history with links

**Route Analyses** contain:
- Origin → Destination statistics
- Top shippers/consignees on the lane
- All BOLs for that route

### Recommended Obsidian Plugins

- **Dataview** — powers the Dashboard queries
- **Templater** — for creating new notes from templates
- **Obsidian Gemini** (Phase 6) — for in-vault AI queries on your trade data

## Development

```bash
# Run tests
npm test

# Run tests with coverage
npm run test:coverage

# Watch mode
npm run test:watch
```

### Project Structure

```
src/
├── types/index.ts           # All TypeScript interfaces
├── utils/
│   ├── logger.ts            # Winston logger
│   └── helpers.ts           # Pure utility functions
├── scrapers/
│   ├── bol-scraper.ts       # HTML/JSON URL scraper
│   ├── importers.ts         # CSV/JSON file importer
│   └── index.ts
├── enricher/
│   ├── prompts.ts           # Gemini prompt templates
│   ├── gemini-enricher.ts   # Enrichment worker
│   └── index.ts
├── generator/
│   ├── note-generator.ts    # Obsidian note writer
│   └── index.ts
└── orchestrator/
    └── pipeline.ts          # Main orchestrator + CLI entry
```

## State & Resume

The pipeline writes `.pipeline-state.json` after each run. On subsequent runs it skips already-processed BOL IDs. To reprocess everything:

```bash
rm .pipeline-state.json && npm run dev
```

To reprocess specific records without deleting all state, remove their IDs from `processedIds` in the state file.

## Gemini Models

| Model | Best for |
|-------|---------|
| `gemini-2.0-flash` | Default — fast, cost-effective for bulk enrichment |
| `gemini-2.5-pro` | Deeper analysis on complex/ambiguous shipments |

Set via `GEMINI_MODEL` env var or `config.enricher.model`.

## License

MIT
