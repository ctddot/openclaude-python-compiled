import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { BOLScraper, BOLImporter } from '../scrapers/index.js';
import { GeminiEnricher } from '../enricher/index.js';
import { NoteGenerator } from '../generator/index.js';
import { logger } from '../utils/logger.js';
import {
  PipelineConfig,
  PipelineState,
  PipelineResult,
  BOLRecord,
  EnrichedBOL,
} from '../types/index.js';

function defaultConfig(): PipelineConfig {
  return {
    scraper: {
      sources: [],
      rateLimitMs: parseInt(process.env['SCRAPER_RATE_LIMIT_MS'] ?? '1500', 10),
      maxRetries: parseInt(process.env['SCRAPER_MAX_RETRIES'] ?? '3', 10),
      timeoutMs: parseInt(process.env['SCRAPER_TIMEOUT_MS'] ?? '30000', 10),
    },
    importer: {
      csvPath: process.env['CSV_IMPORT_PATH'] || undefined,
      jsonPath: process.env['JSON_IMPORT_PATH'] || undefined,
      format: (process.env['IMPORT_FORMAT'] as PipelineConfig['importer']['format']) ?? 'generic',
    },
    enricher: {
      apiKey: process.env['GEMINI_API_KEY'] ?? '',
      model: process.env['GEMINI_MODEL'] ?? 'gemini-2.0-flash',
      batchSize: parseInt(process.env['ENRICHER_BATCH_SIZE'] ?? '5', 10),
      rateLimitMs: parseInt(process.env['ENRICHER_RATE_LIMIT_MS'] ?? '2000', 10),
      maxRetries: parseInt(process.env['ENRICHER_MAX_RETRIES'] ?? '3', 10),
    },
    generator: {
      vaultPath: path.resolve(process.env['VAULT_PATH'] ?? './vault'),
      bolsDir: process.env['BOL_OUTPUT_DIR'] ?? 'BOLs',
      companiesDir: process.env['COMPANY_OUTPUT_DIR'] ?? 'Companies',
      routesDir: process.env['ROUTE_OUTPUT_DIR'] ?? 'Routes',
      cargoDir: process.env['CARGO_OUTPUT_DIR'] ?? 'Cargo',
      overwrite: process.env['OVERWRITE'] === 'true',
    },
    pipeline: {
      dryRun: process.env['DRY_RUN'] === 'true',
      verbose: process.env['VERBOSE'] === 'true',
      stateFile: process.env['STATE_FILE'] ?? '.pipeline-state.json',
    },
  };
}

function initState(): PipelineState {
  return {
    startedAt: new Date().toISOString(),
    lastUpdated: new Date().toISOString(),
    totalRecords: 0,
    scrapedCount: 0,
    enrichedCount: 0,
    generatedCount: 0,
    errorCount: 0,
    errors: [],
    processedIds: [],
  };
}

function saveState(state: PipelineState, stateFile: string): void {
  state.lastUpdated = new Date().toISOString();
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), 'utf-8');
}

function loadState(stateFile: string): PipelineState | null {
  if (!fs.existsSync(stateFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(stateFile, 'utf-8')) as PipelineState;
  } catch {
    return null;
  }
}

export async function runPipeline(overrides: Partial<PipelineConfig> = {}): Promise<PipelineResult> {
  const config: PipelineConfig = { ...defaultConfig(), ...overrides };
  const startTime = Date.now();

  logger.info('=== Obsidian-Gemini BOL Pipeline Starting ===');
  logger.info(`Mode: ${config.pipeline.dryRun ? 'DRY RUN' : 'LIVE'}`);
  logger.info(`Vault: ${config.generator.vaultPath}`);

  const state = initState();
  const { stateFile } = config.pipeline;

  // Load previous state to skip already-processed records
  const prevState = loadState(stateFile);
  const processedIds = new Set(prevState?.processedIds ?? []);
  if (processedIds.size > 0) {
    logger.info(`Resuming: skipping ${processedIds.size} already-processed records`);
  }

  // ─── Phase 1: Scrape ──────────────────────────────────────────────────
  logger.info('--- Phase 1: Scraping ---');
  let rawRecords: BOLRecord[] = [];

  try {
    const scraper = new BOLScraper(
      config.scraper.rateLimitMs,
      config.scraper.timeoutMs,
      config.scraper.maxRetries,
    );
    rawRecords = await scraper.scrape(config.scraper.sources);
    state.scrapedCount = rawRecords.length;
    logger.info(`Scraped ${rawRecords.length} records`);
  } catch (err) {
    logger.warn(`Scraping phase error: ${String(err)}`);
    state.errors.push({
      timestamp: new Date().toISOString(),
      stage: 'scrape',
      message: String(err),
    });
    state.errorCount++;
  }

  // ─── Phase 2: Import ──────────────────────────────────────────────────
  logger.info('--- Phase 2: Importing ---');

  try {
    const importer = new BOLImporter(config.importer);
    const imported = await importer.importAll();
    rawRecords = deduplicateRecords([...rawRecords, ...imported]);
    logger.info(`Total unique records after import: ${rawRecords.length}`);
  } catch (err) {
    logger.warn(`Import phase error: ${String(err)}`);
    state.errors.push({
      timestamp: new Date().toISOString(),
      stage: 'import',
      message: String(err),
    });
    state.errorCount++;
  }

  // Filter out already-processed records
  const newRecords = rawRecords.filter((r) => !processedIds.has(r.id));
  state.totalRecords = rawRecords.length;
  logger.info(`${newRecords.length} new records to process (${rawRecords.length - newRecords.length} skipped)`);

  if (newRecords.length === 0) {
    logger.info('No new records to process. Pipeline complete.');
    state.processedIds = [...processedIds];
    const result: PipelineResult = {
      success: true,
      state,
      durationMs: Date.now() - startTime,
      outputPath: config.generator.vaultPath,
    };
    saveState(state, stateFile);
    return result;
  }

  // ─── Phase 3: Enrich ──────────────────────────────────────────────────
  logger.info('--- Phase 3: Enriching with Gemini ---');
  let enrichedRecords: EnrichedBOL[] = [];

  if (config.pipeline.dryRun) {
    logger.info('[DRY RUN] Skipping Gemini enrichment');
    enrichedRecords = newRecords.map((r) => ({
      ...r,
      enrichedAt: new Date().toISOString().split('T')[0],
      enrichment: {
        summary: `[DRY RUN] Shipment of ${r.cargo.map((c) => c.description).join(', ')}`,
        tradePatterns: ['dry-run-pattern'],
        companyInsights: '[DRY RUN] No enrichment performed',
        riskFlags: [],
        commodityProfile: r.cargo.map((c) => c.description).join(', '),
        geographicInsights: `${r.origin.country} → ${r.destination.country}`,
        tags: ['dry-run'],
        confidence: 'low' as const,
      },
    }));
  } else {
    if (!config.enricher.apiKey) {
      throw new Error('GEMINI_API_KEY is required. Set it in .env or pass via config.');
    }

    try {
      const enricher = new GeminiEnricher(config.enricher);
      enrichedRecords = await enricher.enrichAll(newRecords);
      state.enrichedCount = enrichedRecords.length;
      logger.info(`Enriched ${enrichedRecords.length} records`);
    } catch (err) {
      logger.error(`Enrichment phase failed: ${String(err)}`);
      state.errors.push({
        timestamp: new Date().toISOString(),
        stage: 'enrich',
        message: String(err),
      });
      state.errorCount++;
      throw err;
    }
  }

  // ─── Phase 4: Generate Notes ──────────────────────────────────────────
  logger.info('--- Phase 4: Generating Obsidian Notes ---');

  if (config.pipeline.dryRun) {
    logger.info(`[DRY RUN] Would generate notes in ${config.generator.vaultPath}`);
    logger.info(`[DRY RUN] ${enrichedRecords.length} BOL notes`);
  } else {
    try {
      const generator = new NoteGenerator(config.generator);
      await generator.generateAll(enrichedRecords);
      state.generatedCount = enrichedRecords.length;
      logger.info(`Generated notes in ${config.generator.vaultPath}`);
    } catch (err) {
      logger.error(`Note generation failed: ${String(err)}`);
      state.errors.push({
        timestamp: new Date().toISOString(),
        stage: 'generate',
        message: String(err),
      });
      state.errorCount++;
      throw err;
    }
  }

  // ─── Finalize ─────────────────────────────────────────────────────────
  state.processedIds = [...processedIds, ...enrichedRecords.map((r) => r.id)];
  saveState(state, stateFile);

  const durationMs = Date.now() - startTime;
  const success = state.errorCount === 0;

  logger.info('=== Pipeline Complete ===');
  logger.info(`Duration: ${(durationMs / 1000).toFixed(1)}s`);
  logger.info(`Records: ${state.totalRecords} total, ${state.enrichedCount} enriched, ${state.generatedCount} notes`);
  if (state.errorCount > 0) {
    logger.warn(`Errors: ${state.errorCount}`);
  }

  return {
    success,
    state,
    durationMs,
    outputPath: config.generator.vaultPath,
  };
}

function deduplicateRecords(records: BOLRecord[]): BOLRecord[] {
  const seen = new Set<string>();
  return records.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

// Entry point when run directly
if (require.main === module) {
  runPipeline()
    .then((result) => {
      logger.info(`Pipeline finished: ${result.success ? 'SUCCESS' : 'PARTIAL'}`);
      process.exit(result.success ? 0 : 1);
    })
    .catch((err: unknown) => {
      logger.error(`Pipeline failed: ${String(err)}`);
      process.exit(1);
    });
}
