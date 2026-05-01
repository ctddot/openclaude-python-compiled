import axios, { AxiosInstance } from 'axios';
import * as cheerio from 'cheerio';
import { BOLRecord, ScraperSource, HtmlSelectors } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { sleep, generateId, formatDate, withRetry } from '../utils/helpers.js';

export class BOLScraper {
  private client: AxiosInstance;
  private rateLimitMs: number;
  private maxRetries: number;

  constructor(rateLimitMs = 1500, timeoutMs = 30000, maxRetries = 3) {
    this.rateLimitMs = rateLimitMs;
    this.maxRetries = maxRetries;
    this.client = axios.create({
      timeout: timeoutMs,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BOL-Research-Bot/1.0)',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    });
  }

  async scrape(sources: ScraperSource[]): Promise<BOLRecord[]> {
    const results: BOLRecord[] = [];

    for (const source of sources) {
      logger.info(`Scraping source: ${source.url ?? source.path ?? source.type}`);
      try {
        const records = await this.scrapeSource(source);
        results.push(...records);
        logger.info(`Scraped ${records.length} records from source`);
        await sleep(this.rateLimitMs);
      } catch (err) {
        logger.error(`Failed to scrape source`, { error: String(err) });
      }
    }

    return results;
  }

  private async scrapeSource(source: ScraperSource): Promise<BOLRecord[]> {
    switch (source.format) {
      case 'json':
        return this.scrapeJson(source);
      case 'html':
        return this.scrapeHtml(source);
      default:
        throw new Error(`Scraper does not handle format: ${source.format}. Use importers for CSV/XML.`);
    }
  }

  private async scrapeJson(source: ScraperSource): Promise<BOLRecord[]> {
    const data = await withRetry(
      async () => {
        const url = source.url ?? '';
        const res = await this.client.get<unknown>(url, { headers: source.headers });
        return res.data;
      },
      this.maxRetries,
      (attempt, err) => logger.warn(`Retry ${attempt}: ${err.message}`),
    );

    if (!Array.isArray(data)) {
      throw new Error('JSON response must be an array of BOL records');
    }

    return (data as Record<string, unknown>[]).map((item) => this.parseGenericJson(item));
  }

  private async scrapeHtml(source: ScraperSource): Promise<BOLRecord[]> {
    const html = await withRetry(
      async () => {
        const url = source.url ?? '';
        const res = await this.client.get<string>(url, { headers: source.headers });
        return res.data;
      },
      this.maxRetries,
      (attempt, err) => logger.warn(`Retry ${attempt}: ${err.message}`),
    );

    return this.parseHtmlTable(html, source.selectors ?? this.defaultSelectors());
  }

  private parseHtmlTable(html: string, selectors: HtmlSelectors): BOLRecord[] {
    const $ = cheerio.load(html);
    const records: BOLRecord[] = [];

    $(selectors.row).each((_, el) => {
      try {
        const getText = (sel?: string) => (sel ? $(el).find(sel).text().trim() : '');
        const date = getText(selectors.date) || formatDate(new Date());
        const bolNum = getText(selectors.bolNumber) || generateId(date + Math.random());
        const shipperName = getText(selectors.shipper) || 'Unknown Shipper';
        const consigneeName = getText(selectors.consignee) || 'Unknown Consignee';
        const originName = getText(selectors.origin) || 'Unknown';
        const destName = getText(selectors.destination) || 'Unknown';
        const weightRaw = parseFloat(getText(selectors.weight).replace(/[^0-9.]/g, '')) || 0;
        const cargoDesc = getText(selectors.cargo) || 'General Cargo';
        const vesselName = getText(selectors.vessel) || 'Unknown Vessel';

        const id = generateId(`${bolNum}${date}${shipperName}${consigneeName}`);

        records.push({
          id,
          bolNumber: bolNum,
          date,
          shipper: { name: shipperName, country: 'Unknown' },
          consignee: { name: consigneeName, country: 'Unknown' },
          origin: { name: originName, country: 'Unknown' },
          destination: { name: destName, country: 'Unknown' },
          vessel: { name: vesselName },
          cargo: [{ description: cargoDesc, weight: weightRaw, weightUnit: 'KG' }],
          totalWeight: weightRaw,
          weightUnit: 'KG',
          source: 'html-scraper',
        });
      } catch (err) {
        logger.warn(`Skipping malformed row: ${String(err)}`);
      }
    });

    return records;
  }

  private parseGenericJson(item: Record<string, unknown>): BOLRecord {
    const str = (v: unknown) => (typeof v === 'string' ? v : String(v ?? ''));
    const num = (v: unknown) => (typeof v === 'number' ? v : parseFloat(str(v)) || 0);
    const obj = (v: unknown): Record<string, unknown> =>
      typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};

    const shipperRaw = obj(item['shipper']);
    const consigneeRaw = obj(item['consignee']);
    const originRaw = obj(item['origin']);
    const destRaw = obj(item['destination']);
    const vesselRaw = obj(item['vessel']);

    const date = str(item['date'] ?? item['shipDate'] ?? formatDate(new Date()));
    const bolNumber = str(item['bolNumber'] ?? item['bol_number'] ?? item['id'] ?? '');
    const id = generateId(bolNumber + date + str(shipperRaw['name'] ?? ''));

    const cargoRaw = item['cargo'];
    const cargo = Array.isArray(cargoRaw)
      ? (cargoRaw as Record<string, unknown>[]).map((c) => ({
          description: str(c['description'] ?? c['desc'] ?? 'General Cargo'),
          hsCode: str(c['hsCode'] ?? c['hs_code'] ?? ''),
          weight: num(c['weight']),
          weightUnit: (str(c['weightUnit'] ?? c['unit'] ?? 'KG').toUpperCase() as 'KG' | 'LBS' | 'MT'),
          quantity: num(c['quantity']),
          quantityUnit: str(c['quantityUnit'] ?? ''),
        }))
      : [{ description: str(item['cargoDescription'] ?? 'General Cargo'), weight: num(item['weight']), weightUnit: 'KG' as const }];

    return {
      id,
      bolNumber: bolNumber || id,
      date,
      shipper: {
        name: str(shipperRaw['name'] ?? item['shipper'] ?? 'Unknown'),
        address: str(shipperRaw['address'] ?? ''),
        country: str(shipperRaw['country'] ?? item['shipperCountry'] ?? 'Unknown'),
      },
      consignee: {
        name: str(consigneeRaw['name'] ?? item['consignee'] ?? 'Unknown'),
        address: str(consigneeRaw['address'] ?? ''),
        country: str(consigneeRaw['country'] ?? item['consigneeCountry'] ?? 'Unknown'),
      },
      origin: {
        name: str(originRaw['name'] ?? item['origin'] ?? 'Unknown'),
        country: str(originRaw['country'] ?? item['originCountry'] ?? 'Unknown'),
        unloc: str(originRaw['unloc'] ?? item['originUnloc'] ?? ''),
      },
      destination: {
        name: str(destRaw['name'] ?? item['destination'] ?? 'Unknown'),
        country: str(destRaw['country'] ?? item['destCountry'] ?? 'Unknown'),
        unloc: str(destRaw['unloc'] ?? item['destUnloc'] ?? ''),
      },
      vessel: {
        name: str(vesselRaw['name'] ?? item['vessel'] ?? 'Unknown Vessel'),
        imo: str(vesselRaw['imo'] ?? ''),
        flag: str(vesselRaw['flag'] ?? ''),
        carrier: str(vesselRaw['carrier'] ?? item['carrier'] ?? ''),
        voyage: str(vesselRaw['voyage'] ?? item['voyage'] ?? ''),
      },
      cargo,
      totalWeight: num(item['totalWeight'] ?? cargo.reduce((s, c) => s + c.weight, 0)),
      weightUnit: (str(item['weightUnit'] ?? 'KG').toUpperCase() as 'KG' | 'LBS' | 'MT'),
      containerCount: num(item['containerCount'] ?? 0) || undefined,
      containerType: str(item['containerType'] ?? ''),
      freightTerms: str(item['freightTerms'] ?? ''),
      source: str(item['source'] ?? 'json-scraper'),
      rawData: item,
    };
  }

  private defaultSelectors(): HtmlSelectors {
    return {
      row: 'table tbody tr',
      bolNumber: 'td:nth-child(1)',
      date: 'td:nth-child(2)',
      shipper: 'td:nth-child(3)',
      consignee: 'td:nth-child(4)',
      origin: 'td:nth-child(5)',
      destination: 'td:nth-child(6)',
      vessel: 'td:nth-child(7)',
      cargo: 'td:nth-child(8)',
      weight: 'td:nth-child(9)',
    };
  }
}
