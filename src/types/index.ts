export interface Company {
  name: string;
  address?: string;
  city?: string;
  state?: string;
  country: string;
  postalCode?: string;
}

export interface Port {
  name: string;
  country: string;
  unloc?: string; // UN/LOCODE e.g. USLAX
}

export interface CargoItem {
  description: string;
  hsCode?: string;
  weight: number;
  weightUnit: 'KG' | 'LBS' | 'MT';
  quantity?: number;
  quantityUnit?: string;
  marks?: string;
}

export interface VesselInfo {
  name: string;
  imo?: string;
  flag?: string;
  carrier?: string;
  voyage?: string;
}

export interface BOLRecord {
  id: string;
  bolNumber?: string;
  date: string;
  shipper: Company;
  consignee: Company;
  notifyParty?: Company;
  origin: Port;
  destination: Port;
  vessel: VesselInfo;
  cargo: CargoItem[];
  totalWeight: number;
  weightUnit: 'KG' | 'LBS' | 'MT';
  containerCount?: number;
  containerType?: string;
  freightTerms?: string;
  source?: string;
  rawData?: Record<string, unknown>;
}

export interface TradeInsight {
  summary: string;
  tradePatterns: string[];
  companyInsights: string;
  riskFlags: string[];
  commodityProfile: string;
  geographicInsights: string;
  tags: string[];
  confidence: 'high' | 'medium' | 'low';
}

export interface EnrichedBOL extends BOLRecord {
  enrichedAt: string;
  enrichment: TradeInsight;
}

export interface CompanyProfile {
  name: string;
  normalizedName: string;
  country: string;
  roles: ('shipper' | 'consignee' | 'notify')[];
  bolCount: number;
  totalWeightKg: number;
  topOrigins: string[];
  topDestinations: string[];
  topCargo: string[];
  firstSeen: string;
  lastSeen: string;
  bolIds: string[];
}

export interface RouteProfile {
  id: string;
  origin: Port;
  destination: Port;
  bolCount: number;
  totalWeightKg: number;
  topShippers: string[];
  topConsignees: string[];
  topCargo: string[];
  bolIds: string[];
}

export interface ScraperSource {
  type: 'url' | 'file' | 'api';
  url?: string;
  path?: string;
  headers?: Record<string, string>;
  format: 'html' | 'json' | 'csv' | 'xml';
  selectors?: HtmlSelectors;
}

export interface HtmlSelectors {
  row: string;
  bolNumber?: string;
  date?: string;
  shipper?: string;
  consignee?: string;
  origin?: string;
  destination?: string;
  vessel?: string;
  cargo?: string;
  weight?: string;
}

export interface ImporterConfig {
  csvPath?: string;
  jsonPath?: string;
  format: 'importgenius' | 'piers' | 'generic' | 'custom';
  columnMap?: Record<string, string>;
}

export interface EnricherConfig {
  apiKey: string;
  model: string;
  batchSize: number;
  rateLimitMs: number;
  maxRetries: number;
}

export interface GeneratorConfig {
  vaultPath: string;
  bolsDir: string;
  companiesDir: string;
  routesDir: string;
  cargoDir: string;
  overwrite: boolean;
}

export interface PipelineConfig {
  scraper: {
    sources: ScraperSource[];
    rateLimitMs: number;
    maxRetries: number;
    timeoutMs: number;
  };
  importer: ImporterConfig;
  enricher: EnricherConfig;
  generator: GeneratorConfig;
  pipeline: {
    dryRun: boolean;
    verbose: boolean;
    stateFile: string;
  };
}

export interface PipelineState {
  startedAt: string;
  lastUpdated: string;
  totalRecords: number;
  scrapedCount: number;
  enrichedCount: number;
  generatedCount: number;
  errorCount: number;
  errors: PipelineError[];
  processedIds: string[];
}

export interface PipelineError {
  timestamp: string;
  stage: 'scrape' | 'import' | 'enrich' | 'generate';
  recordId?: string;
  message: string;
  stack?: string;
}

export interface PipelineResult {
  success: boolean;
  state: PipelineState;
  durationMs: number;
  outputPath: string;
}
