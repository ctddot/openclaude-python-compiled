import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse/sync';
import { BOLRecord, ImporterConfig } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { generateId, formatDate } from '../utils/helpers.js';

// Column maps for known export formats
const IMPORTGENIUS_MAP: Record<string, string> = {
  'shipment date': 'date',
  'bill of lading': 'bolNumber',
  shipper: 'shipper.name',
  'shipper address': 'shipper.address',
  'shipper country': 'shipper.country',
  consignee: 'consignee.name',
  'consignee address': 'consignee.address',
  'consignee country': 'consignee.country',
  'port of loading': 'origin.name',
  'port of discharge': 'destination.name',
  'vessel name': 'vessel.name',
  'carrier name': 'vessel.carrier',
  voyage: 'vessel.voyage',
  'product description': 'cargo.description',
  'hs code': 'cargo.hsCode',
  'weight (kg)': 'totalWeight',
  'number of pieces': 'cargo.quantity',
  containers: 'containerCount',
};

const PIERS_MAP: Record<string, string> = {
  'trade date': 'date',
  bol: 'bolNumber',
  'shipper name': 'shipper.name',
  'shipper country': 'shipper.country',
  'consignee name': 'consignee.name',
  'consignee country': 'consignee.country',
  'load port': 'origin.name',
  'discharge port': 'destination.name',
  vessel: 'vessel.name',
  carrier: 'vessel.carrier',
  'commodity desc': 'cargo.description',
  hs: 'cargo.hsCode',
  'gross weight kgs': 'totalWeight',
  teus: 'containerCount',
};

export class BOLImporter {
  private config: ImporterConfig;

  constructor(config: ImporterConfig) {
    this.config = config;
  }

  async importAll(): Promise<BOLRecord[]> {
    const results: BOLRecord[] = [];

    if (this.config.csvPath) {
      try {
        const records = await this.importCsv(this.config.csvPath);
        results.push(...records);
        logger.info(`Imported ${records.length} records from CSV`);
      } catch (err) {
        logger.error(`CSV import failed: ${String(err)}`);
      }
    }

    if (this.config.jsonPath) {
      try {
        const records = await this.importJson(this.config.jsonPath);
        results.push(...records);
        logger.info(`Imported ${records.length} records from JSON`);
      } catch (err) {
        logger.error(`JSON import failed: ${String(err)}`);
      }
    }

    return results;
  }

  async importJson(filePath: string): Promise<BOLRecord[]> {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`JSON file not found: ${absPath}`);
    }

    const raw = JSON.parse(fs.readFileSync(absPath, 'utf-8')) as unknown;
    const items = Array.isArray(raw) ? raw : (raw as { data?: unknown[] }).data ?? [];

    return (items as Record<string, unknown>[]).map((item) => this.jsonItemToBOL(item));
  }

  async importCsv(filePath: string): Promise<BOLRecord[]> {
    const absPath = path.resolve(filePath);
    if (!fs.existsSync(absPath)) {
      throw new Error(`CSV file not found: ${absPath}`);
    }

    const content = fs.readFileSync(absPath, 'utf-8');
    const rows = parse(content, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true,
    }) as Record<string, string>[];

    const columnMap = this.resolveColumnMap();
    return rows.map((row) => this.csvRowToBOL(row, columnMap));
  }

  private resolveColumnMap(): Record<string, string> {
    switch (this.config.format) {
      case 'importgenius':
        return IMPORTGENIUS_MAP;
      case 'piers':
        return PIERS_MAP;
      case 'custom':
        return this.config.columnMap ?? {};
      default:
        return this.buildGenericColumnMap();
    }
  }

  private buildGenericColumnMap(): Record<string, string> {
    return {
      date: 'date',
      shipment_date: 'date',
      bol: 'bolNumber',
      bol_number: 'bolNumber',
      shipper: 'shipper.name',
      shipper_name: 'shipper.name',
      shipper_country: 'shipper.country',
      consignee: 'consignee.name',
      consignee_name: 'consignee.name',
      consignee_country: 'consignee.country',
      origin: 'origin.name',
      port_of_loading: 'origin.name',
      origin_country: 'origin.country',
      destination: 'destination.name',
      port_of_discharge: 'destination.name',
      destination_country: 'destination.country',
      vessel: 'vessel.name',
      vessel_name: 'vessel.name',
      carrier: 'vessel.carrier',
      cargo: 'cargo.description',
      description: 'cargo.description',
      hs_code: 'cargo.hsCode',
      weight: 'totalWeight',
      weight_kg: 'totalWeight',
      containers: 'containerCount',
    };
  }

  private csvRowToBOL(row: Record<string, string>, columnMap: Record<string, string>): BOLRecord {
    const mapped: Record<string, string> = {};
    for (const [col, field] of Object.entries(columnMap)) {
      const value = row[col] ?? row[col.toUpperCase()] ?? row[col.toLowerCase()] ?? '';
      if (value) mapped[field] = value;
    }

    const date = mapped['date'] ? formatDate(new Date(mapped['date'])) : formatDate(new Date());
    const bolNumber = mapped['bolNumber'] ?? '';
    const shipperName = mapped['shipper.name'] ?? 'Unknown';
    const consigneeName = mapped['consignee.name'] ?? 'Unknown';
    const id = generateId(bolNumber + date + shipperName + consigneeName);
    const totalWeight = parseFloat(mapped['totalWeight'] ?? '0') || 0;

    return {
      id,
      bolNumber: bolNumber || id,
      date,
      shipper: {
        name: shipperName,
        address: mapped['shipper.address'] ?? '',
        country: mapped['shipper.country'] ?? 'Unknown',
      },
      consignee: {
        name: consigneeName,
        address: mapped['consignee.address'] ?? '',
        country: mapped['consignee.country'] ?? 'Unknown',
      },
      origin: {
        name: mapped['origin.name'] ?? 'Unknown',
        country: mapped['origin.country'] ?? 'Unknown',
        unloc: mapped['origin.unloc'] ?? '',
      },
      destination: {
        name: mapped['destination.name'] ?? 'Unknown',
        country: mapped['destination.country'] ?? 'Unknown',
        unloc: mapped['destination.unloc'] ?? '',
      },
      vessel: {
        name: mapped['vessel.name'] ?? 'Unknown',
        carrier: mapped['vessel.carrier'] ?? '',
        voyage: mapped['vessel.voyage'] ?? '',
      },
      cargo: [
        {
          description: mapped['cargo.description'] ?? 'General Cargo',
          hsCode: mapped['cargo.hsCode'] ?? '',
          weight: totalWeight,
          weightUnit: 'KG',
          quantity: parseInt(mapped['cargo.quantity'] ?? '0', 10) || undefined,
        },
      ],
      totalWeight,
      weightUnit: 'KG',
      containerCount: parseInt(mapped['containerCount'] ?? '0', 10) || undefined,
      freightTerms: mapped['freightTerms'] ?? '',
      source: `csv-${this.config.format}`,
      rawData: row as unknown as Record<string, unknown>,
    };
  }

  private jsonItemToBOL(item: Record<string, unknown>): BOLRecord {
    const str = (v: unknown) => (typeof v === 'string' ? v : String(v ?? ''));
    const num = (v: unknown) => (typeof v === 'number' ? v : parseFloat(str(v)) || 0);
    const nested = (v: unknown, k: string): string => {
      if (typeof v === 'object' && v !== null) return str((v as Record<string, unknown>)[k]);
      return '';
    };

    const date = str(item['date'] ?? item['shipDate'] ?? '');
    const bolNumber = str(item['bolNumber'] ?? item['bol'] ?? '');
    const shipperName = nested(item['shipper'], 'name') || str(item['shipper'] ?? '');
    const consigneeName = nested(item['consignee'], 'name') || str(item['consignee'] ?? '');
    const id = generateId(bolNumber + date + shipperName);

    return {
      id,
      bolNumber: bolNumber || id,
      date: date ? formatDate(new Date(date)) : formatDate(new Date()),
      shipper: {
        name: shipperName || 'Unknown',
        country: nested(item['shipper'], 'country') || str(item['shipperCountry'] ?? 'Unknown'),
      },
      consignee: {
        name: consigneeName || 'Unknown',
        country: nested(item['consignee'], 'country') || str(item['consigneeCountry'] ?? 'Unknown'),
      },
      origin: {
        name: nested(item['origin'], 'name') || str(item['origin'] ?? 'Unknown'),
        country: nested(item['origin'], 'country') || str(item['originCountry'] ?? 'Unknown'),
        unloc: nested(item['origin'], 'unloc') || str(item['originUnloc'] ?? ''),
      },
      destination: {
        name: nested(item['destination'], 'name') || str(item['destination'] ?? 'Unknown'),
        country: nested(item['destination'], 'country') || str(item['destCountry'] ?? 'Unknown'),
        unloc: nested(item['destination'], 'unloc') || str(item['destUnloc'] ?? ''),
      },
      vessel: {
        name: nested(item['vessel'], 'name') || str(item['vessel'] ?? 'Unknown'),
        carrier: nested(item['vessel'], 'carrier') || str(item['carrier'] ?? ''),
        voyage: nested(item['vessel'], 'voyage') || str(item['voyage'] ?? ''),
        flag: nested(item['vessel'], 'flag') || str(item['vesselFlag'] ?? ''),
        imo: nested(item['vessel'], 'imo') || str(item['imo'] ?? ''),
      },
      cargo: Array.isArray(item['cargo'])
        ? (item['cargo'] as Record<string, unknown>[]).map((c) => ({
            description: str(c['description'] ?? 'General Cargo'),
            hsCode: str(c['hsCode'] ?? c['hs_code'] ?? ''),
            weight: num(c['weight']),
            weightUnit: 'KG' as const,
            quantity: num(c['quantity']) || undefined,
            quantityUnit: str(c['quantityUnit'] ?? ''),
          }))
        : [{ description: str(item['description'] ?? 'General Cargo'), weight: num(item['weight']), weightUnit: 'KG' as const }],
      totalWeight: num(item['totalWeight'] ?? item['weight'] ?? 0),
      weightUnit: 'KG',
      containerCount: num(item['containerCount'] ?? 0) || undefined,
      containerType: str(item['containerType'] ?? ''),
      source: `json-${this.config.format}`,
      rawData: item,
    };
  }
}
