import fs from 'fs';
import path from 'path';
import os from 'os';
import { NoteGenerator } from '../src/generator/note-generator';
import { EnrichedBOL, GeneratorConfig } from '../src/types';

const SAMPLE_ENRICHED: EnrichedBOL = {
  id: 'test-bol-001',
  bolNumber: 'TEST-2024-001',
  date: '2024-03-15',
  shipper: { name: 'Shenzhen Electronics Co Ltd', country: 'China', address: 'No. 88 Longhua St' },
  consignee: { name: 'Pacific Import Group LLC', country: 'United States' },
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
  enrichedAt: '2024-03-15',
  enrichment: {
    summary: 'Electronics shipment from Shenzhen to LA.',
    tradePatterns: ['Trans-Pacific electronics trade', 'High-frequency shipping'],
    companyInsights: 'Regular shipper-consignee pair in electronics sector.',
    riskFlags: [],
    commodityProfile: 'Consumer electronics components.',
    geographicInsights: 'Yantian-LA is a major trans-Pacific route.',
    tags: ['electronics', 'trans-pacific', 'china', 'usa', 'high-volume'],
    confidence: 'high',
  },
};

function makeTmpVault(): { vaultPath: string; config: GeneratorConfig; cleanup: () => void } {
  const vaultPath = fs.mkdtempSync(path.join(os.tmpdir(), 'test-vault-'));
  const config: GeneratorConfig = {
    vaultPath,
    bolsDir: 'BOLs',
    companiesDir: 'Companies',
    routesDir: 'Routes',
    cargoDir: 'Cargo',
    overwrite: true,
  };
  return {
    vaultPath,
    config,
    cleanup: () => fs.rmSync(vaultPath, { recursive: true, force: true }),
  };
}

// ─── NoteGenerator ────────────────────────────────────────────────────────────

describe('NoteGenerator – BOL notes', () => {
  let vaultPath: string;
  let config: GeneratorConfig;
  let cleanup: () => void;
  let generator: NoteGenerator;

  beforeEach(() => {
    ({ vaultPath, config, cleanup } = makeTmpVault());
    generator = new NoteGenerator(config);
  });

  afterEach(() => cleanup());

  it('generates BOL note file', async () => {
    await generator.generateBOLNote(SAMPLE_ENRICHED);
    const files = fs.readdirSync(path.join(vaultPath, 'BOLs'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.md$/);
  });

  it('BOL note contains YAML frontmatter', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('---');
    expect(content).toContain('type: bol');
    expect(content).toContain('bol_number:');
  });

  it('BOL note contains shipper link', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('shenzhen-electronics');
  });

  it('BOL note contains consignee link', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('pacific-import-group');
  });

  it('BOL note contains cargo HS code', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('8517.62');
  });

  it('BOL note contains enrichment summary', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('Electronics shipment from Shenzhen to LA');
  });

  it('BOL note contains trade patterns', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('Trans-Pacific electronics trade');
  });

  it('BOL note contains tags in frontmatter', async () => {
    const filePath = await generator.generateBOLNote(SAMPLE_ENRICHED);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('electronics');
    expect(content).toContain('trans-pacific');
  });

  it('skips existing file when overwrite=false', async () => {
    const noOverwriteConfig = { ...config, overwrite: false };
    const gen2 = new NoteGenerator(noOverwriteConfig);
    await gen2.generateBOLNote(SAMPLE_ENRICHED);
    const filePath = await gen2.generateBOLNote(SAMPLE_ENRICHED); // second call
    expect(fs.existsSync(filePath)).toBe(true);
  });
});

// ─── Company Profiles ─────────────────────────────────────────────────────────

describe('NoteGenerator – company profiles', () => {
  let config: GeneratorConfig;
  let cleanup: () => void;
  let generator: NoteGenerator;

  beforeEach(() => {
    ({ config, cleanup } = makeTmpVault());
    generator = new NoteGenerator(config);
  });

  afterEach(() => cleanup());

  it('buildCompanyProfiles extracts shipper and consignee', () => {
    const profiles = generator.buildCompanyProfiles([SAMPLE_ENRICHED]);
    const keys = [...profiles.keys()];
    expect(keys.some((k) => k.includes('shenzhen'))).toBe(true);
    expect(keys.some((k) => k.includes('pacific'))).toBe(true);
  });

  it('buildCompanyProfiles assigns correct roles', () => {
    const profiles = generator.buildCompanyProfiles([SAMPLE_ENRICHED]);
    const shipperSlug = [...profiles.keys()].find((k) => k.includes('shenzhen'))!;
    const shipper = profiles.get(shipperSlug)!;
    expect(shipper.roles).toContain('shipper');
  });

  it('buildCompanyProfiles accumulates weight correctly', () => {
    const twoShipments: EnrichedBOL[] = [
      { ...SAMPLE_ENRICHED, id: 'a', totalWeight: 10000 },
      { ...SAMPLE_ENRICHED, id: 'b', totalWeight: 5000 },
    ];
    const profiles = generator.buildCompanyProfiles(twoShipments);
    const shipperSlug = [...profiles.keys()].find((k) => k.includes('shenzhen'))!;
    expect(profiles.get(shipperSlug)!.totalWeightKg).toBe(15000);
  });

  it('generates company note file', async () => {
    const profiles = generator.buildCompanyProfiles([SAMPLE_ENRICHED]);
    const [profile] = profiles.values();
    const filePath = await generator.generateCompanyNote(profile);
    expect(fs.existsSync(filePath)).toBe(true);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('type: company');
  });
});

// ─── Route Profiles ───────────────────────────────────────────────────────────

describe('NoteGenerator – route profiles', () => {
  let config: GeneratorConfig;
  let cleanup: () => void;
  let generator: NoteGenerator;

  beforeEach(() => {
    ({ config, cleanup } = makeTmpVault());
    generator = new NoteGenerator(config);
  });

  afterEach(() => cleanup());

  it('buildRouteProfiles creates route from UNLOC codes', () => {
    const routes = generator.buildRouteProfiles([SAMPLE_ENRICHED]);
    expect(routes.has('CNYTN-USLAX')).toBe(true);
  });

  it('buildRouteProfiles accumulates multiple BOLs', () => {
    const routes = generator.buildRouteProfiles([
      { ...SAMPLE_ENRICHED, id: 'a' },
      { ...SAMPLE_ENRICHED, id: 'b' },
    ]);
    expect(routes.get('CNYTN-USLAX')!.bolCount).toBe(2);
  });

  it('generates route note file', async () => {
    const routes = generator.buildRouteProfiles([SAMPLE_ENRICHED]);
    const [route] = routes.values();
    const filePath = await generator.generateRouteNote(route);
    expect(fs.existsSync(filePath)).toBe(true);
    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('type: route');
    expect(content).toContain('Yantian');
    expect(content).toContain('Los Angeles');
  });
});

// ─── generateAll ─────────────────────────────────────────────────────────────

describe('NoteGenerator – generateAll', () => {
  let vaultPath: string;
  let config: GeneratorConfig;
  let cleanup: () => void;

  beforeEach(() => {
    ({ vaultPath, config, cleanup } = makeTmpVault());
  });

  afterEach(() => cleanup());

  it('generates BOL, company, and route notes', async () => {
    const generator = new NoteGenerator(config);
    const secondBOL: EnrichedBOL = {
      ...SAMPLE_ENRICHED,
      id: 'bol-002',
      bolNumber: 'TEST-2024-002',
      destination: { name: 'Hamburg', country: 'Germany', unloc: 'DEHAM' },
      consignee: { name: 'TechDistrib GmbH', country: 'Germany' },
    };
    await generator.generateAll([SAMPLE_ENRICHED, secondBOL]);

    const bolFiles = fs.readdirSync(path.join(vaultPath, 'BOLs'));
    const companyFiles = fs.readdirSync(path.join(vaultPath, 'Companies'));
    const routeFiles = fs.readdirSync(path.join(vaultPath, 'Routes'));

    expect(bolFiles).toHaveLength(2);
    expect(companyFiles.length).toBeGreaterThanOrEqual(3); // shenzhen, pacific, techdistrib
    expect(routeFiles.length).toBeGreaterThanOrEqual(2); // CNYTN-USLAX, CNYTN-DEHAM
  });
});
