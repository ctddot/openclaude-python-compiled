import path from 'path';
import { BOLImporter } from '../src/scrapers/importers';
import { BOLScraper } from '../src/scrapers/bol-scraper';
import { generateId, normalizeCompanyName, slugifyName, toKg, buildRouteId } from '../src/utils/helpers';

const FIXTURES = path.join(__dirname, 'fixtures');

// ─── Helper Utilities ─────────────────────────────────────────────────────────

describe('helpers', () => {
  it('generateId returns a 12-char hex string', () => {
    const id = generateId('test-input');
    expect(id).toMatch(/^[0-9a-f]{12}$/);
  });

  it('generateId is deterministic', () => {
    expect(generateId('foo')).toBe(generateId('foo'));
    expect(generateId('foo')).not.toBe(generateId('bar'));
  });

  it('normalizeCompanyName strips suffixes and lowercases', () => {
    expect(normalizeCompanyName('Acme Corp.')).toBe('acme');
    expect(normalizeCompanyName('Global Imports LLC')).toBe('global imports');
    expect(normalizeCompanyName('TechCo Ltd')).toBe('techco');
  });

  it('slugifyName produces URL-safe slugs', () => {
    expect(slugifyName('Pacific Import Group LLC')).toBe('pacific-import-group-llc');
    expect(slugifyName('Shenzhen Electronics Mfg')).toBe('shenzhen-electronics-mfg');
  });

  it('toKg converts correctly', () => {
    expect(toKg(1000, 'KG')).toBe(1000);
    expect(toKg(1000, 'LBS')).toBe(454);
    expect(toKg(2, 'MT')).toBe(2000);
  });

  it('buildRouteId creates canonical route IDs', () => {
    expect(buildRouteId('CNYTN', 'USLAX')).toBe('CNYTN-USLAX');
    expect(buildRouteId('cnytn', 'uslax')).toBe('CNYTN-USLAX');
  });
});

// ─── JSON Importer ────────────────────────────────────────────────────────────

describe('BOLImporter – JSON', () => {
  const importer = new BOLImporter({ format: 'generic', jsonPath: path.join(FIXTURES, 'sample-bols.json') });

  it('imports all records from JSON fixture', async () => {
    const records = await importer.importAll();
    expect(records).toHaveLength(3);
  });

  it('parses shipper correctly', async () => {
    const [first] = await importer.importAll();
    expect(first.shipper.name).toBe('Shenzhen Electronics Manufacturing Co Ltd');
    expect(first.shipper.country).toBe('China');
  });

  it('parses consignee correctly', async () => {
    const [first] = await importer.importAll();
    expect(first.consignee.name).toBe('Pacific Import Group LLC');
    expect(first.consignee.country).toBe('United States');
  });

  it('parses origin and destination ports', async () => {
    const [first] = await importer.importAll();
    expect(first.origin.name).toBe('Yantian');
    expect(first.origin.unloc).toBe('CNYTN');
    expect(first.destination.name).toBe('Los Angeles');
    expect(first.destination.unloc).toBe('USLAX');
  });

  it('parses cargo items', async () => {
    const [first] = await importer.importAll();
    expect(first.cargo).toHaveLength(1);
    expect(first.cargo[0].description).toBe('Consumer Electronics - Smartphone Components');
    expect(first.cargo[0].hsCode).toBe('8517.62');
    expect(first.cargo[0].weight).toBe(18500);
  });

  it('parses multi-cargo shipments', async () => {
    const records = await importer.importAll();
    const multiCargo = records.find((r) => r.bolNumber === 'EVER-2024-002');
    expect(multiCargo?.cargo).toHaveLength(2);
  });

  it('generates stable IDs', async () => {
    const records1 = await importer.importAll();
    const records2 = await importer.importAll();
    expect(records1[0].id).toBe(records2[0].id);
  });

  it('throws for missing file when importJson is called directly', async () => {
    const badImporter = new BOLImporter({ format: 'generic' });
    await expect(badImporter.importJson('/nonexistent/file.json')).rejects.toThrow(/not found/);
  });
});

// ─── CSV Importer ─────────────────────────────────────────────────────────────

describe('BOLImporter – CSV generic', () => {
  const importer = new BOLImporter({ format: 'generic', csvPath: path.join(FIXTURES, 'sample-bols.csv') });

  it('imports all rows from CSV fixture', async () => {
    const records = await importer.importAll();
    expect(records).toHaveLength(3);
  });

  it('parses shipper from generic column map', async () => {
    const records = await importer.importAll();
    expect(records[0].shipper.name).toBe('Alpha Exports Ltd');
    expect(records[0].shipper.country).toBe('India');
  });

  it('parses destination from port_of_discharge column', async () => {
    const records = await importer.importAll();
    expect(records[0].destination.name).toBe('Los Angeles');
  });

  it('parses weight from weight_kg column', async () => {
    const records = await importer.importAll();
    expect(records[0].totalWeight).toBe(15000);
  });

  it('handles multiple cargo descriptions via CSV', async () => {
    const records = await importer.importAll();
    expect(records[0].cargo[0].description).toContain('Cotton');
  });
});

// ─── BOL Scraper ──────────────────────────────────────────────────────────────

describe('BOLScraper', () => {
  it('instantiates with custom rate limit', () => {
    const scraper = new BOLScraper(500, 5000, 2);
    expect(scraper).toBeInstanceOf(BOLScraper);
  });

  it('returns empty array when no sources provided', async () => {
    const scraper = new BOLScraper();
    const results = await scraper.scrape([]);
    expect(results).toHaveLength(0);
  });

  it('handles source errors gracefully and continues', async () => {
    const scraper = new BOLScraper(100, 1000, 1);
    const results = await scraper.scrape([
      { type: 'url', url: 'http://localhost:9999/nonexistent', format: 'json' },
    ]);
    expect(results).toHaveLength(0); // error handled, empty result
  });
});
