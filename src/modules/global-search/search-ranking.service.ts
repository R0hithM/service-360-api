import { GlobalSearchItem, SearchMatchType } from './search-provider.types';

export interface MatchScoreResult {
  score: number;
  matchType: SearchMatchType;
}

export function getPhoneSearchParams(normalizedDigits: string) {
  const digitsPattern = normalizedDigits.length >= 4 ? `%${normalizedDigits}%` : null;
  const exactDigits = normalizedDigits.length >= 6 ? normalizedDigits : null;
  const suffixDigits = normalizedDigits.length >= 6 ? `%${normalizedDigits}` : null;
  return { digitsPattern, exactDigits, suffixDigits };
}

export function scoreFieldMatch(
  query: string,
  normalizedDigits: string,
  fields: {
    code?: string | null;
    phone?: string | null;
    skuOrBarcode?: string | null;
    barcode?: string | null;
    hsn?: string | null;
    name?: string | null;
    extra?: string | null;
    relatedCustomer?: string | null;
  },
): MatchScoreResult {
  const q = query.trim().toLowerCase();
  const code = (fields.code ?? '').trim().toLowerCase();
  const phoneDigits = (fields.phone ?? '').replace(/\D/g, '');
  const sku = (fields.skuOrBarcode ?? '').trim().toLowerCase();
  const barcode = (fields.barcode ?? '').trim().toLowerCase();
  const hsn = (fields.hsn ?? '').trim().toLowerCase();
  const name = (fields.name ?? '').trim().toLowerCase();
  const extra = (fields.extra ?? '').trim().toLowerCase();
  const related = (fields.relatedCustomer ?? '').trim().toLowerCase();

  if (code && code === q) return { score: 100, matchType: 'exact_id' };
  if (normalizedDigits.length >= 6 && phoneDigits && (phoneDigits === normalizedDigits || phoneDigits.endsWith(normalizedDigits))) {
    return { score: 95, matchType: 'exact_phone' };
  }
  if ((sku && sku === q) || (barcode && barcode === q) || (hsn && hsn === q)) return { score: 90, matchType: 'exact_sku' };
  if (name && name === q) return { score: 85, matchType: 'exact_name' };

  if (
    (code && code.startsWith(q)) ||
    (sku && sku.startsWith(q)) ||
    (barcode && barcode.startsWith(q)) ||
    (hsn && hsn.startsWith(q)) ||
    (name && name.startsWith(q))
  ) {
    return { score: 70, matchType: 'prefix' };
  }
  if (code.includes(q) || sku.includes(q) || barcode.includes(q) || hsn.includes(q)) {
    return { score: 60, matchType: 'partial_code' };
  }
  if (name.includes(q) || extra.includes(q) || (normalizedDigits.length >= 3 && phoneDigits.includes(normalizedDigits))) {
    return { score: 40, matchType: 'partial_text' };
  }
  if (related.includes(q)) {
    return { score: 25, matchType: 'related' };
  }
  return { score: 20, matchType: 'partial_text' };
}

export function sortSearchItems(items: GlobalSearchItem[], sort: 'relevance' | 'recent'): GlobalSearchItem[] {
  return [...items].sort((a, b) => {
    if (sort === 'recent') {
      const diff = (b.timestamp ?? 0) - (a.timestamp ?? 0);
      if (diff !== 0) return diff;
    }
    if (b.score !== a.score) return b.score - a.score;
    return (b.timestamp ?? 0) - (a.timestamp ?? 0);
  });
}

export function buildOrderByClause(
  sort: 'relevance' | 'recent',
  relevanceExpr: string,
  recentExpr: string,
): string {
  return sort === 'recent'
    ? `ORDER BY ${recentExpr}`
    : `ORDER BY ${relevanceExpr}, ${recentExpr}`;
}

export function formatInr(val: number | string | null | undefined): string {
  const num = Number(val || 0);
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}
