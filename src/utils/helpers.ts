import crypto from 'crypto';
import slugify from 'slugify';

export function generateId(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 12);
}

export function normalizeCompanyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(ltd|llc|inc|corp|co|company|limited|incorporated|gmbh|bv|sa|srl|spa)\b\.?/gi, '')
    .replace(/[^a-z0-9\s]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function slugifyName(name: string): string {
  return slugify(name, { lower: true, strict: true, trim: true });
}

export function toKg(weight: number, unit: 'KG' | 'LBS' | 'MT'): number {
  switch (unit) {
    case 'LBS': return Math.round(weight * 0.453592);
    case 'MT': return Math.round(weight * 1000);
    default: return Math.round(weight);
  }
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toISOString().split('T')[0];
}

export function topN<T>(items: T[], n = 5): T[] {
  return items.slice(0, n);
}

export function countBy<T>(items: T[], key: (item: T) => string): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return map;
}

export function sortedTopKeys(counts: Map<string, number>, n = 5): string[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  maxRetries: number,
  onFailed?: (attempt: number, err: Error) => void,
): Promise<T> {
  let lastErr: Error = new Error('Unknown error');
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt <= maxRetries && onFailed) {
        onFailed(attempt, lastErr);
      }
    }
  }
  throw lastErr;
}

export function buildRouteId(originUnloc: string, destUnloc: string): string {
  return `${originUnloc}-${destUnloc}`.toUpperCase();
}

export function yamlList(items: string[], indent = 2): string {
  const pad = ' '.repeat(indent);
  return items.map((i) => `${pad}- "${i}"`).join('\n');
}

export function mdTable(headers: string[], rows: string[][]): string {
  const header = `| ${headers.join(' | ')} |`;
  const divider = `| ${headers.map(() => '------').join(' | ')} |`;
  const body = rows.map((row) => `| ${row.join(' | ')} |`).join('\n');
  return [header, divider, body].join('\n');
}
