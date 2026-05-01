import { GeminiEnricher } from '../src/enricher/gemini-enricher';
import { buildEnrichmentPrompt, buildBatchEnrichmentPrompt } from '../src/enricher/prompts';
import { BOLRecord, EnricherConfig } from '../src/types';

const SAMPLE_BOL: BOLRecord = {
  id: 'test-bol-001',
  bolNumber: 'TEST-2024-001',
  date: '2024-03-15',
  shipper: { name: 'Shenzhen Electronics Co', country: 'China' },
  consignee: { name: 'Tech Imports LLC', country: 'United States' },
  origin: { name: 'Yantian', country: 'China', unloc: 'CNYTN' },
  destination: { name: 'Los Angeles', country: 'United States', unloc: 'USLAX' },
  vessel: { name: 'MSC DIANA', carrier: 'MSC', flag: 'Panama', voyage: 'VA402R' },
  cargo: [
    { description: 'Smartphone Components', hsCode: '8517.62', weight: 18500, weightUnit: 'KG', quantity: 850, quantityUnit: 'CARTONS' },
  ],
  totalWeight: 18500,
  weightUnit: 'KG',
  containerCount: 2,
  containerType: '40HC',
  freightTerms: 'PREPAID',
  source: 'test',
};

const MOCK_INSIGHT = {
  summary: 'Electronics shipment from China to USA.',
  tradePatterns: ['High-frequency electronics trade', 'Trans-Pacific route'],
  companyInsights: 'Established electronics supply chain relationship.',
  riskFlags: [],
  commodityProfile: 'Consumer electronics components for assembly.',
  geographicInsights: 'Major trans-Pacific trade lane.',
  tags: ['electronics', 'trans-pacific', 'china', 'usa'],
  confidence: 'high' as const,
};

// Mock @google/generative-ai
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: jest.fn().mockReturnValue({
      generateContent: jest.fn().mockResolvedValue({
        response: {
          text: () => JSON.stringify(MOCK_INSIGHT),
        },
      }),
    }),
  })),
}));

const TEST_CONFIG: EnricherConfig = {
  apiKey: 'test-key',
  model: 'gemini-2.0-flash',
  batchSize: 2,
  rateLimitMs: 0,
  maxRetries: 1,
};

// ─── Prompt Generation ────────────────────────────────────────────────────────

describe('prompts', () => {
  it('buildEnrichmentPrompt includes shipper name', () => {
    const prompt = buildEnrichmentPrompt(SAMPLE_BOL);
    expect(prompt).toContain('Shenzhen Electronics Co');
  });

  it('buildEnrichmentPrompt includes consignee name', () => {
    const prompt = buildEnrichmentPrompt(SAMPLE_BOL);
    expect(prompt).toContain('Tech Imports LLC');
  });

  it('buildEnrichmentPrompt includes HS code', () => {
    const prompt = buildEnrichmentPrompt(SAMPLE_BOL);
    expect(prompt).toContain('8517.62');
  });

  it('buildEnrichmentPrompt includes origin and destination', () => {
    const prompt = buildEnrichmentPrompt(SAMPLE_BOL);
    expect(prompt).toContain('Yantian');
    expect(prompt).toContain('Los Angeles');
  });

  it('buildBatchEnrichmentPrompt includes count in header', () => {
    const prompt = buildBatchEnrichmentPrompt([SAMPLE_BOL, SAMPLE_BOL]);
    expect(prompt).toContain('2 Bills of Lading');
  });

  it('buildBatchEnrichmentPrompt includes all BOL numbers', () => {
    const prompt = buildBatchEnrichmentPrompt([SAMPLE_BOL]);
    expect(prompt).toContain('TEST-2024-001');
  });
});

// ─── GeminiEnricher ───────────────────────────────────────────────────────────

describe('GeminiEnricher', () => {
  let enricher: GeminiEnricher;

  beforeEach(() => {
    enricher = new GeminiEnricher(TEST_CONFIG);
  });

  it('enrichOne returns EnrichedBOL with all fields', async () => {
    const result = await enricher.enrichOne(SAMPLE_BOL);
    expect(result.id).toBe(SAMPLE_BOL.id);
    expect(result.enrichedAt).toBeTruthy();
    expect(result.enrichment).toBeDefined();
  });

  it('enrichOne preserves original BOL fields', async () => {
    const result = await enricher.enrichOne(SAMPLE_BOL);
    expect(result.shipper.name).toBe(SAMPLE_BOL.shipper.name);
    expect(result.totalWeight).toBe(SAMPLE_BOL.totalWeight);
    expect(result.cargo).toEqual(SAMPLE_BOL.cargo);
  });

  it('enrichOne returns valid insight structure', async () => {
    const result = await enricher.enrichOne(SAMPLE_BOL);
    const e = result.enrichment;
    expect(typeof e.summary).toBe('string');
    expect(Array.isArray(e.tradePatterns)).toBe(true);
    expect(Array.isArray(e.riskFlags)).toBe(true);
    expect(Array.isArray(e.tags)).toBe(true);
    expect(['high', 'medium', 'low']).toContain(e.confidence);
  });

  it('enrichAll processes multiple records', async () => {
    const bols: BOLRecord[] = [
      { ...SAMPLE_BOL, id: 'bol-1' },
      { ...SAMPLE_BOL, id: 'bol-2' },
      { ...SAMPLE_BOL, id: 'bol-3' },
    ];
    const results = await enricher.enrichAll(bols);
    expect(results).toHaveLength(3);
    expect(results[0].id).toBe('bol-1');
    expect(results[2].id).toBe('bol-3');
  });

  it('enrichAll sets enrichedAt timestamp', async () => {
    const results = await enricher.enrichAll([SAMPLE_BOL]);
    expect(results[0].enrichedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('handles malformed JSON response with fallback', async () => {
    const { GoogleGenerativeAI } = jest.requireMock('@google/generative-ai') as {
      GoogleGenerativeAI: jest.Mock;
    };
    GoogleGenerativeAI.mockImplementationOnce(() => ({
      getGenerativeModel: jest.fn().mockReturnValue({
        generateContent: jest.fn().mockResolvedValue({
          response: { text: () => 'NOT VALID JSON {{{' },
        }),
      }),
    }));

    const badEnricher = new GeminiEnricher({ ...TEST_CONFIG, maxRetries: 0 });
    await expect(badEnricher.enrichOne(SAMPLE_BOL)).rejects.toThrow();
  });
});
