import { GoogleGenerativeAI, GenerativeModel } from '@google/generative-ai';
import { BOLRecord, EnrichedBOL, TradeInsight, EnricherConfig } from '../types/index.js';
import { logger } from '../utils/logger.js';
import { sleep, formatDate, withRetry } from '../utils/helpers.js';
import { buildEnrichmentPrompt, buildBatchEnrichmentPrompt } from './prompts.js';

export class GeminiEnricher {
  private model: GenerativeModel;
  private config: EnricherConfig;

  constructor(config: EnricherConfig) {
    this.config = config;
    const genAI = new GoogleGenerativeAI(config.apiKey);
    this.model = genAI.getGenerativeModel({
      model: config.model,
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.3,
        maxOutputTokens: 2048,
      },
    });
  }

  async enrichAll(records: BOLRecord[]): Promise<EnrichedBOL[]> {
    logger.info(`Enriching ${records.length} BOL records (batch size: ${this.config.batchSize})`);
    const results: EnrichedBOL[] = [];
    const batches = this.chunk(records, this.config.batchSize);

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      logger.info(`Processing batch ${i + 1}/${batches.length} (${batch.length} records)`);

      const batchResults = await this.enrichBatch(batch);
      results.push(...batchResults);

      if (i < batches.length - 1) {
        await sleep(this.config.rateLimitMs);
      }
    }

    return results;
  }

  async enrichOne(bol: BOLRecord): Promise<EnrichedBOL> {
    const insight = await withRetry(
      () => this.callGeminiSingle(bol),
      this.config.maxRetries,
      (attempt, err) => logger.warn(`Gemini retry ${attempt}/${this.config.maxRetries} for BOL ${bol.id}: ${err.message}`),
    );

    return {
      ...bol,
      enrichedAt: formatDate(new Date()),
      enrichment: insight,
    };
  }

  private async enrichBatch(batch: BOLRecord[]): Promise<EnrichedBOL[]> {
    if (batch.length === 1) {
      return [await this.enrichOne(batch[0])];
    }

    try {
      const insights = await withRetry(
        () => this.callGeminiBatch(batch),
        this.config.maxRetries,
        (attempt, err) => logger.warn(`Batch retry ${attempt}: ${err.message}`),
      );

      return batch.map((bol, idx) => ({
        ...bol,
        enrichedAt: formatDate(new Date()),
        enrichment: insights[idx] ?? this.fallbackInsight(bol),
      }));
    } catch (err) {
      logger.warn(`Batch enrichment failed, falling back to individual calls: ${String(err)}`);
      const enriched: EnrichedBOL[] = [];
      for (const bol of batch) {
        try {
          enriched.push(await this.enrichOne(bol));
          await sleep(this.config.rateLimitMs);
        } catch (singleErr) {
          logger.error(`Failed to enrich BOL ${bol.id}: ${String(singleErr)}`);
          enriched.push(this.applyFallback(bol));
        }
      }
      return enriched;
    }
  }

  private async callGeminiSingle(bol: BOLRecord): Promise<TradeInsight> {
    const prompt = buildEnrichmentPrompt(bol);
    const result = await this.model.generateContent(prompt);
    const text = result.response.text();
    return this.parseInsight(text);
  }

  private async callGeminiBatch(bols: BOLRecord[]): Promise<TradeInsight[]> {
    const prompt = buildBatchEnrichmentPrompt(bols);
    const result = await this.model.generateContent(prompt);
    const text = result.response.text();

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`Invalid JSON in batch response: ${text.slice(0, 200)}`);
    }

    if (!Array.isArray(parsed)) {
      throw new Error('Batch response must be an array');
    }

    return (parsed as Record<string, unknown>[]).map((item) => this.validateInsight(item));
  }

  private parseInsight(text: string): TradeInsight {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Try extracting JSON from markdown code blocks
      const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
      if (match) {
        parsed = JSON.parse(match[1]);
      } else {
        throw new Error(`Cannot parse Gemini response as JSON: ${text.slice(0, 200)}`);
      }
    }

    return this.validateInsight(parsed as Record<string, unknown>);
  }

  private validateInsight(raw: Record<string, unknown>): TradeInsight {
    const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);
    const arr = (v: unknown): string[] =>
      Array.isArray(v) ? (v as unknown[]).map((x) => str(x)).filter(Boolean) : [];
    const confidence = str(raw['confidence']);

    return {
      summary: str(raw['summary'], 'No summary available.'),
      tradePatterns: arr(raw['tradePatterns']),
      companyInsights: str(raw['companyInsights'], 'No company insights available.'),
      riskFlags: arr(raw['riskFlags']),
      commodityProfile: str(raw['commodityProfile'], 'No commodity profile available.'),
      geographicInsights: str(raw['geographicInsights'], 'No geographic insights available.'),
      tags: arr(raw['tags']),
      confidence: (['high', 'medium', 'low'].includes(confidence) ? confidence : 'medium') as TradeInsight['confidence'],
    };
  }

  private fallbackInsight(bol: BOLRecord): TradeInsight {
    const cargoDesc = bol.cargo.map((c) => c.description).join(', ');
    return {
      summary: `Shipment of ${cargoDesc} from ${bol.origin.name} to ${bol.destination.name} by ${bol.shipper.name}.`,
      tradePatterns: [],
      companyInsights: `Shipper: ${bol.shipper.name}. Consignee: ${bol.consignee.name}.`,
      riskFlags: [],
      commodityProfile: cargoDesc,
      geographicInsights: `${bol.origin.country} to ${bol.destination.country} trade lane.`,
      tags: [bol.origin.country.toLowerCase(), bol.destination.country.toLowerCase()],
      confidence: 'low',
    };
  }

  private applyFallback(bol: BOLRecord): EnrichedBOL {
    return {
      ...bol,
      enrichedAt: formatDate(new Date()),
      enrichment: this.fallbackInsight(bol),
    };
  }

  private chunk<T>(arr: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
      chunks.push(arr.slice(i, i + size));
    }
    return chunks;
  }
}
