import fs from 'fs';
import path from 'path';
import os from 'os';
import { runPipeline } from '../src/orchestrator/pipeline';
import { PipelineConfig } from '../src/types';

// Mock Gemini so enrichment doesn't require a real API key
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: jest.fn().mockReturnValue({
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () =>
            JSON.stringify({
              summary: 'Test summary.',
              tradePatterns: ['pattern-a'],
              companyInsights: 'Test insights.',
              riskFlags: [],
              commodityProfile: 'Test commodity.',
              geographicInsights: 'Test geo.',
              tags: ['test'],
              confidence: 'high',
            }),
        },
      }),
    }),
  })),
}));

function makeTmpDir(): { dir: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-test-'));
  return { dir, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function baseConfig(vaultPath: string, stateFile: string): Partial<PipelineConfig> {
  return {
    scraper: { sources: [], rateLimitMs: 0, maxRetries: 1, timeoutMs: 5000 },
    importer: {
      format: 'generic',
      jsonPath: path.join(__dirname, 'fixtures', 'sample-bols.json'),
    },
    enricher: {
      apiKey: 'test-key',
      model: 'gemini-2.0-flash',
      batchSize: 2,
      rateLimitMs: 0,
      maxRetries: 1,
    },
    generator: {
      vaultPath,
      bolsDir: 'BOLs',
      companiesDir: 'Companies',
      routesDir: 'Routes',
      cargoDir: 'Cargo',
      overwrite: true,
    },
    pipeline: { dryRun: false, verbose: false, stateFile },
  };
}

// ─── Pipeline Integration ─────────────────────────────────────────────────────

describe('runPipeline – dry run', () => {
  let dir: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ dir, cleanup } = makeTmpDir());
  });

  afterEach(() => cleanup());

  it('completes successfully in dry-run mode', async () => {
    const stateFile = path.join(dir, 'state.json');
    const config = {
      ...baseConfig(path.join(dir, 'vault'), stateFile),
      pipeline: { dryRun: true, verbose: false, stateFile },
    };
    const result = await runPipeline(config as Partial<PipelineConfig>);
    expect(result.success).toBe(true);
  });

  it('does not write notes in dry-run mode', async () => {
    const stateFile = path.join(dir, 'state.json');
    const vaultPath = path.join(dir, 'vault');
    const config = {
      ...baseConfig(vaultPath, stateFile),
      pipeline: { dryRun: true, verbose: false, stateFile },
    };
    await runPipeline(config as Partial<PipelineConfig>);
    const bolDir = path.join(vaultPath, 'BOLs');
    const files = fs.existsSync(bolDir) ? fs.readdirSync(bolDir) : [];
    expect(files).toHaveLength(0);
  });

  it('returns duration in milliseconds', async () => {
    const stateFile = path.join(dir, 'state.json');
    const config = {
      ...baseConfig(path.join(dir, 'vault'), stateFile),
      pipeline: { dryRun: true, verbose: false, stateFile },
    };
    const result = await runPipeline(config as Partial<PipelineConfig>);
    expect(result.durationMs).toBeGreaterThan(0);
  });
});

describe('runPipeline – live mode (mocked Gemini)', () => {
  let dir: string;
  let cleanup: () => void;

  beforeEach(() => {
    ({ dir, cleanup } = makeTmpDir());
  });

  afterEach(() => cleanup());

  it('generates notes for all imported records', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    const result = await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);
    expect(result.success).toBe(true);

    const bolFiles = fs.readdirSync(path.join(vaultPath, 'BOLs'));
    expect(bolFiles).toHaveLength(3); // fixture has 3 records
  });

  it('generates company profiles', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);

    const companyFiles = fs.readdirSync(path.join(vaultPath, 'Companies'));
    expect(companyFiles.length).toBeGreaterThan(0);
  });

  it('generates route profiles', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);

    const routeFiles = fs.readdirSync(path.join(vaultPath, 'Routes'));
    expect(routeFiles.length).toBeGreaterThan(0);
  });

  it('persists state file after run', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);

    expect(fs.existsSync(stateFile)).toBe(true);
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
    expect(state.processedIds).toHaveLength(3);
  });

  it('skips already-processed records on second run', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');

    await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);
    const result2 = await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);

    expect(result2.success).toBe(true);
    // State should still show 3 processed IDs (not 6)
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf-8'));
    expect(state.processedIds).toHaveLength(3);
  });

  it('returns correct output path', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    const result = await runPipeline(baseConfig(vaultPath, stateFile) as Partial<PipelineConfig>);
    expect(result.outputPath).toBe(vaultPath);
  });

  it('throws when apiKey is missing in live mode', async () => {
    const vaultPath = path.join(dir, 'vault');
    const stateFile = path.join(dir, 'state.json');
    const config = {
      ...baseConfig(vaultPath, stateFile),
      enricher: { apiKey: '', model: 'gemini-2.0-flash', batchSize: 5, rateLimitMs: 0, maxRetries: 1 },
      pipeline: { dryRun: false, verbose: false, stateFile },
    };
    await expect(runPipeline(config as Partial<PipelineConfig>)).rejects.toThrow(/GEMINI_API_KEY/);
  });
});
