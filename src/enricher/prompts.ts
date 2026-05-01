import { BOLRecord } from '../types/index.js';

export function buildEnrichmentPrompt(bol: BOLRecord): string {
  const cargoSummary = bol.cargo
    .map((c) => `  - ${c.description}${c.hsCode ? ` (HS: ${c.hsCode})` : ''} — ${c.weight} ${bol.weightUnit}`)
    .join('\n');

  return `You are a trade intelligence analyst. Analyze this Bill of Lading and provide structured insights.

## Shipment Data

- **BOL Number:** ${bol.bolNumber ?? 'Unknown'}
- **Date:** ${bol.date}
- **Shipper:** ${bol.shipper.name} (${bol.shipper.country})${bol.shipper.address ? `, ${bol.shipper.address}` : ''}
- **Consignee:** ${bol.consignee.name} (${bol.consignee.country})${bol.consignee.address ? `, ${bol.consignee.address}` : ''}
- **Origin Port:** ${bol.origin.name}, ${bol.origin.country}${bol.origin.unloc ? ` (${bol.origin.unloc})` : ''}
- **Destination Port:** ${bol.destination.name}, ${bol.destination.country}${bol.destination.unloc ? ` (${bol.destination.unloc})` : ''}
- **Vessel:** ${bol.vessel.name}${bol.vessel.carrier ? ` / Carrier: ${bol.vessel.carrier}` : ''}${bol.vessel.flag ? ` / Flag: ${bol.vessel.flag}` : ''}
- **Total Weight:** ${bol.totalWeight} ${bol.weightUnit}
- **Containers:** ${bol.containerCount ?? 'N/A'} ${bol.containerType ?? ''}
- **Cargo:**
${cargoSummary}

## Instructions

Respond in valid JSON with this exact structure (no markdown, no extra keys):

{
  "summary": "One concise paragraph summarizing this shipment and its trade significance.",
  "tradePatterns": ["pattern 1", "pattern 2", "pattern 3"],
  "companyInsights": "Brief analysis of the shipper and consignee relationship and likely business context.",
  "riskFlags": ["flag 1 if any, else empty array"],
  "commodityProfile": "Description of the cargo type, typical use cases, and supply chain context.",
  "geographicInsights": "Analysis of the origin-destination trade lane and its significance.",
  "tags": ["tag1", "tag2", "tag3", "tag4", "tag5"],
  "confidence": "high|medium|low"
}

Guidelines:
- tradePatterns: identify 2-5 observable trade patterns (e.g., re-export hub usage, seasonal timing, commodity diversification)
- riskFlags: flag dual-use goods, unusual routing, sanctioned country connections, or anomalies — empty array if none
- tags: 4-8 lowercase hyphenated tags for the cargo type, trade lane, and industry (e.g. "electronics", "asia-pacific", "high-volume")
- confidence: "high" if data is complete, "medium" if some fields are missing, "low" if minimal data
- Be concise and factual. Avoid speculation beyond what the data supports.`;
}

export function buildBatchEnrichmentPrompt(bols: BOLRecord[]): string {
  const bolsJson = bols.map((b, i) => ({
    index: i,
    bolNumber: b.bolNumber,
    date: b.date,
    shipper: `${b.shipper.name} (${b.shipper.country})`,
    consignee: `${b.consignee.name} (${b.consignee.country})`,
    origin: `${b.origin.name}, ${b.origin.country}`,
    destination: `${b.destination.name}, ${b.destination.country}`,
    cargo: b.cargo.map((c) => c.description).join('; '),
    weight: `${b.totalWeight} ${b.weightUnit}`,
  }));

  return `You are a trade intelligence analyst. Analyze these ${bols.length} Bills of Lading.

## Shipments

${JSON.stringify(bolsJson, null, 2)}

## Instructions

Return a JSON array with one object per shipment, in the same order as input.
Each object must have this exact structure:

{
  "summary": "string",
  "tradePatterns": ["string"],
  "companyInsights": "string",
  "riskFlags": ["string"],
  "commodityProfile": "string",
  "geographicInsights": "string",
  "tags": ["string"],
  "confidence": "high|medium|low"
}

Return only the JSON array, no other text.`;
}

export function buildRiskPrompt(bol: BOLRecord): string {
  return `Assess the risk profile of this shipment:

- Shipper: ${bol.shipper.name} (${bol.shipper.country})
- Consignee: ${bol.consignee.name} (${bol.consignee.country})
- Origin: ${bol.origin.name}, ${bol.origin.country}
- Destination: ${bol.destination.name}, ${bol.destination.country}
- Cargo: ${bol.cargo.map((c) => c.description).join(', ')}
- HS Codes: ${bol.cargo.map((c) => c.hsCode).filter(Boolean).join(', ') || 'Not provided'}
- Vessel: ${bol.vessel.name}${bol.vessel.flag ? ` (${bol.vessel.flag})` : ''}

Return JSON: {"riskScore": 0-100, "riskLevel": "low|medium|high|critical", "flags": ["..."], "rationale": "..."}`;
}
