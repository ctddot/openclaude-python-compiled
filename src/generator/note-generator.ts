import fs from 'fs';
import path from 'path';
import {
  EnrichedBOL,
  CompanyProfile,
  RouteProfile,
  GeneratorConfig,
  BOLRecord,
} from '../types/index.js';
import { logger } from '../utils/logger.js';
import {
  slugifyName,
  normalizeCompanyName,
  toKg,
  buildRouteId,
  countBy,
  sortedTopKeys,
  yamlList,
  mdTable,
  formatDate,
} from '../utils/helpers.js';

export class NoteGenerator {
  private config: GeneratorConfig;

  constructor(config: GeneratorConfig) {
    this.config = config;
    this.ensureDirectories();
  }

  async generateAll(records: EnrichedBOL[]): Promise<void> {
    logger.info(`Generating notes for ${records.length} enriched BOL records`);

    const companyProfiles = this.buildCompanyProfiles(records);
    const routeProfiles = this.buildRouteProfiles(records);

    let bolCount = 0;
    for (const bol of records) {
      await this.generateBOLNote(bol);
      bolCount++;
    }

    let companyCount = 0;
    for (const profile of companyProfiles.values()) {
      await this.generateCompanyNote(profile);
      companyCount++;
    }

    let routeCount = 0;
    for (const route of routeProfiles.values()) {
      await this.generateRouteNote(route);
      routeCount++;
    }

    logger.info(`Generated ${bolCount} BOL notes, ${companyCount} company profiles, ${routeCount} route analyses`);
  }

  async generateBOLNote(bol: EnrichedBOL): Promise<string> {
    const slug = slugifyName(bol.bolNumber ?? bol.id);
    const filePath = this.bolPath(`${slug}.md`);

    if (!this.config.overwrite && fs.existsSync(filePath)) {
      logger.debug(`Skipping existing BOL note: ${slug}`);
      return filePath;
    }

    const content = this.renderBOLNote(bol);
    this.writeFile(filePath, content);
    logger.debug(`Generated BOL note: ${slug}`);
    return filePath;
  }

  async generateCompanyNote(profile: CompanyProfile): Promise<string> {
    const filePath = this.companyPath(`${profile.normalizedName}.md`);

    if (!this.config.overwrite && fs.existsSync(filePath)) {
      logger.debug(`Skipping existing company note: ${profile.normalizedName}`);
      return filePath;
    }

    const content = this.renderCompanyNote(profile);
    this.writeFile(filePath, content);
    logger.debug(`Generated company note: ${profile.name}`);
    return filePath;
  }

  async generateRouteNote(route: RouteProfile): Promise<string> {
    const filePath = this.routePath(`${route.id}.md`);

    if (!this.config.overwrite && fs.existsSync(filePath)) {
      logger.debug(`Skipping existing route note: ${route.id}`);
      return filePath;
    }

    const content = this.renderRouteNote(route);
    this.writeFile(filePath, content);
    logger.debug(`Generated route note: ${route.id}`);
    return filePath;
  }

  buildCompanyProfiles(records: EnrichedBOL[]): Map<string, CompanyProfile> {
    const profiles = new Map<string, CompanyProfile>();

    const upsert = (
      company: BOLRecord['shipper'],
      bolId: string,
      role: 'shipper' | 'consignee' | 'notify',
      bol: BOLRecord,
    ) => {
      const key = normalizeCompanyName(company.name);
      const slug = slugifyName(key);
      const existing = profiles.get(slug);
      const weightKg = toKg(bol.totalWeight, bol.weightUnit);
      const originName = `${bol.origin.name}, ${bol.origin.country}`;
      const destName = `${bol.destination.name}, ${bol.destination.country}`;
      const cargoDescs = bol.cargo.map((c) => c.description);

      if (existing) {
        if (!existing.roles.includes(role)) existing.roles.push(role);
        existing.bolCount++;
        existing.totalWeightKg += weightKg;
        existing.bolIds.push(bolId);
        if (bol.date < existing.firstSeen) existing.firstSeen = bol.date;
        if (bol.date > existing.lastSeen) existing.lastSeen = bol.date;
        existing.topOrigins.push(originName);
        existing.topDestinations.push(destName);
        existing.topCargo.push(...cargoDescs);
      } else {
        profiles.set(slug, {
          name: company.name,
          normalizedName: slug,
          country: company.country,
          roles: [role],
          bolCount: 1,
          totalWeightKg: weightKg,
          topOrigins: [originName],
          topDestinations: [destName],
          topCargo: cargoDescs,
          firstSeen: bol.date,
          lastSeen: bol.date,
          bolIds: [bolId],
        });
      }
    };

    for (const bol of records) {
      upsert(bol.shipper, bol.id, 'shipper', bol);
      upsert(bol.consignee, bol.id, 'consignee', bol);
      if (bol.notifyParty) upsert(bol.notifyParty, bol.id, 'notify', bol);
    }

    // Deduplicate and sort top values
    for (const profile of profiles.values()) {
      profile.topOrigins = sortedTopKeys(countBy(profile.topOrigins, (x) => x), 5);
      profile.topDestinations = sortedTopKeys(countBy(profile.topDestinations, (x) => x), 5);
      profile.topCargo = sortedTopKeys(countBy(profile.topCargo, (x) => x), 5);
    }

    return profiles;
  }

  buildRouteProfiles(records: EnrichedBOL[]): Map<string, RouteProfile> {
    const routes = new Map<string, RouteProfile>();

    for (const bol of records) {
      const originUnloc = bol.origin.unloc || slugifyName(bol.origin.name).toUpperCase();
      const destUnloc = bol.destination.unloc || slugifyName(bol.destination.name).toUpperCase();
      const routeId = buildRouteId(originUnloc, destUnloc);
      const weightKg = toKg(bol.totalWeight, bol.weightUnit);

      const existing = routes.get(routeId);
      if (existing) {
        existing.bolCount++;
        existing.totalWeightKg += weightKg;
        existing.bolIds.push(bol.id);
        existing.topShippers.push(bol.shipper.name);
        existing.topConsignees.push(bol.consignee.name);
        existing.topCargo.push(...bol.cargo.map((c) => c.description));
      } else {
        routes.set(routeId, {
          id: routeId,
          origin: bol.origin,
          destination: bol.destination,
          bolCount: 1,
          totalWeightKg: weightKg,
          topShippers: [bol.shipper.name],
          topConsignees: [bol.consignee.name],
          topCargo: bol.cargo.map((c) => c.description),
          bolIds: [bol.id],
        });
      }
    }

    for (const route of routes.values()) {
      route.topShippers = sortedTopKeys(countBy(route.topShippers, (x) => x), 5);
      route.topConsignees = sortedTopKeys(countBy(route.topConsignees, (x) => x), 5);
      route.topCargo = sortedTopKeys(countBy(route.topCargo, (x) => x), 5);
    }

    return routes;
  }

  private renderBOLNote(bol: EnrichedBOL): string {
    const e = bol.enrichment;
    const shipperSlug = slugifyName(normalizeCompanyName(bol.shipper.name));
    const consigneeSlug = slugifyName(normalizeCompanyName(bol.consignee.name));
    const originUnloc = bol.origin.unloc || slugifyName(bol.origin.name).toUpperCase();
    const destUnloc = bol.destination.unloc || slugifyName(bol.destination.name).toUpperCase();
    const routeId = buildRouteId(originUnloc, destUnloc);
    const hsCodes = [...new Set(bol.cargo.map((c) => c.hsCode).filter((x): x is string => Boolean(x)))];
    const notifyLink = bol.notifyParty
      ? `- **Notify Party:** [[Companies/${slugifyName(normalizeCompanyName(bol.notifyParty.name))}]]`
      : '';

    const cargoRows = bol.cargo.map((c) => [
      c.description,
      c.hsCode ?? '',
      `${c.weight} ${bol.weightUnit}`,
      c.quantity ? `${c.quantity} ${c.quantityUnit ?? ''}`.trim() : '',
    ]);

    const tradePatternsList = e.tradePatterns.length
      ? e.tradePatterns.map((p) => `- ${p}`).join('\n')
      : '- No patterns identified';

    const riskFlagsList = e.riskFlags.length
      ? e.riskFlags.map((f) => `- ⚠️ ${f}`).join('\n')
      : '- No risk flags identified';

    return `---
type: bol
bol_number: "${bol.bolNumber ?? bol.id}"
date: ${bol.date}
shipper: "[[${this.config.companiesDir}/${shipperSlug}|${bol.shipper.name}]]"
consignee: "[[${this.config.companiesDir}/${consigneeSlug}|${bol.consignee.name}]]"
origin: "[[${this.config.routesDir}/${originUnloc}|${bol.origin.name}]]"
destination: "[[${this.config.routesDir}/${destUnloc}|${bol.destination.name}]]"
vessel: "${bol.vessel.name}"
carrier: "${bol.vessel.carrier ?? ''}"
total_weight_kg: ${toKg(bol.totalWeight, bol.weightUnit)}
containers: ${bol.containerCount ?? 0}
container_type: "${bol.containerType ?? ''}"
hs_codes:
${hsCodes.length ? yamlList(hsCodes) : '  []'}
tags:
${yamlList(['bol', ...e.tags])}
source: "${bol.source ?? ''}"
enriched_at: "${bol.enrichedAt}"
confidence: "${e.confidence}"
---

# BOL ${bol.bolNumber ?? bol.id}

> ${e.summary}

## Shipment Details

${mdTable(
  ['Field', 'Value'],
  [
    ['**Date**', bol.date],
    ['**Shipper**', `[[${this.config.companiesDir}/${shipperSlug}\\|${bol.shipper.name}]]`],
    ['**Consignee**', `[[${this.config.companiesDir}/${consigneeSlug}\\|${bol.consignee.name}]]`],
    ['**Origin**', `[[${this.config.routesDir}/${originUnloc}\\|${bol.origin.name}]], ${bol.origin.country}`],
    ['**Destination**', `[[${this.config.routesDir}/${destUnloc}\\|${bol.destination.name}]], ${bol.destination.country}`],
    ['**Vessel**', `${bol.vessel.name}${bol.vessel.flag ? ` (${bol.vessel.flag})` : ''}`],
    ['**Voyage**', bol.vessel.voyage ?? ''],
    ['**Carrier**', bol.vessel.carrier ?? ''],
    ['**Freight Terms**', bol.freightTerms ?? ''],
    ['**Containers**', `${bol.containerCount ?? 0} × ${bol.containerType ?? 'N/A'}`],
    ['**Total Weight**', `${toKg(bol.totalWeight, bol.weightUnit).toLocaleString()} KG`],
  ],
)}

## Cargo

${mdTable(['Description', 'HS Code', 'Weight', 'Quantity'], cargoRows)}

## AI Analysis

### Summary
${e.summary}

### Trade Patterns
${tradePatternsList}

### Company Insights
${e.companyInsights}

### Commodity Profile
${e.commodityProfile}

### Geographic Insights
${e.geographicInsights}

### Risk Flags
${riskFlagsList}

## Related Notes

- **Shipper:** [[${this.config.companiesDir}/${shipperSlug}]]
- **Consignee:** [[${this.config.companiesDir}/${consigneeSlug}]]
- **Route:** [[${this.config.routesDir}/${routeId}]]
${notifyLink}

---
*Generated by Obsidian-Gemini BOL Pipeline · Source: ${bol.source ?? 'unknown'} · ${bol.enrichedAt}*
`;
  }

  private renderCompanyNote(profile: CompanyProfile): string {
    const roleStr = profile.roles.join(', ');
    const bolLinks = profile.bolIds
      .map((id) => `- [[${this.config.bolsDir}/${id}]]`)
      .join('\n');
    const originsList = profile.topOrigins.map((o) => `- ${o}`).join('\n') || '- N/A';
    const destsList = profile.topDestinations.map((d) => `- ${d}`).join('\n') || '- N/A';
    const cargoList = profile.topCargo.map((c) => `- ${c}`).join('\n') || '- N/A';
    const countryTag = profile.country.toLowerCase().replace(/\s+/g, '-');

    return `---
type: company
name: "${profile.name}"
normalized_name: "${profile.normalizedName}"
country: "${profile.country}"
roles:
${yamlList(profile.roles)}
bol_count: ${profile.bolCount}
total_weight_kg: ${profile.totalWeightKg}
first_seen: "${profile.firstSeen}"
last_seen: "${profile.lastSeen}"
tags:
  - company
  - "${countryTag}"
---

# ${profile.name}

**Country:** ${profile.country}
**Roles:** ${roleStr}
**Active:** ${profile.firstSeen} → ${profile.lastSeen}

## Trade Summary

${mdTable(
  ['Metric', 'Value'],
  [
    ['**Total Shipments**', String(profile.bolCount)],
    ['**Total Weight**', `${profile.totalWeightKg.toLocaleString()} KG`],
    ['**Country**', profile.country],
  ],
)}

## Top Origins
${originsList}

## Top Destinations
${destsList}

## Top Cargo Types
${cargoList}

## Shipment History

${bolLinks || '- No shipments recorded'}

---
*Generated by Obsidian-Gemini BOL Pipeline · ${formatDate(new Date())}*
`;
  }

  private renderRouteNote(route: RouteProfile): string {
    const avgWeight = route.bolCount > 0 ? Math.round(route.totalWeightKg / route.bolCount) : 0;
    const bolLinks = route.bolIds.map((id) => `- [[${this.config.bolsDir}/${id}]]`).join('\n');
    const shippersList = route.topShippers.map((s) => `- ${s}`).join('\n') || '- N/A';
    const consigneesList = route.topConsignees.map((c) => `- ${c}`).join('\n') || '- N/A';
    const cargoList = route.topCargo.map((c) => `- ${c}`).join('\n') || '- N/A';
    const originTag = route.origin.country.toLowerCase().replace(/\s+/g, '-');
    const destTag = route.destination.country.toLowerCase().replace(/\s+/g, '-');

    return `---
type: route
route_id: "${route.id}"
origin_name: "${route.origin.name}"
origin_country: "${route.origin.country}"
origin_unloc: "${route.origin.unloc ?? ''}"
destination_name: "${route.destination.name}"
destination_country: "${route.destination.country}"
destination_unloc: "${route.destination.unloc ?? ''}"
bol_count: ${route.bolCount}
total_weight_kg: ${route.totalWeightKg}
tags:
  - route
  - "${originTag}"
  - "${destTag}"
---

# Route: ${route.origin.name} → ${route.destination.name}

**${route.origin.name}, ${route.origin.country}** ⟶ **${route.destination.name}, ${route.destination.country}**

## Statistics

${mdTable(
  ['Metric', 'Value'],
  [
    ['**Total Shipments**', String(route.bolCount)],
    ['**Total Weight**', `${route.totalWeightKg.toLocaleString()} KG`],
    ['**Avg Weight/Shipment**', `${avgWeight.toLocaleString()} KG`],
  ],
)}

## Top Shippers
${shippersList}

## Top Consignees
${consigneesList}

## Top Cargo Types
${cargoList}

## Shipment History

${bolLinks || '- No shipments recorded'}

---
*Generated by Obsidian-Gemini BOL Pipeline · ${formatDate(new Date())}*
`;
  }

  private ensureDirectories(): void {
    const dirs = [
      this.config.vaultPath,
      this.bolPath(''),
      this.companyPath(''),
      this.routePath(''),
    ];
    for (const dir of dirs) {
      const d = path.dirname(dir + '/x');
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
    }
  }

  private writeFile(filePath: string, content: string): void {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf-8');
  }

  private bolPath(filename: string): string {
    return path.join(this.config.vaultPath, this.config.bolsDir, filename);
  }

  private companyPath(filename: string): string {
    return path.join(this.config.vaultPath, this.config.companiesDir, filename);
  }

  private routePath(filename: string): string {
    return path.join(this.config.vaultPath, this.config.routesDir, filename);
  }
}
