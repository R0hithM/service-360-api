import { GlobalSearchCategory } from './global-search.schema';

export type SearchResultCategory = Exclude<GlobalSearchCategory, 'all'>;

export type SearchMatchType =
  | 'exact_id'
  | 'exact_phone'
  | 'exact_sku'
  | 'exact_name'
  | 'prefix'
  | 'partial_code'
  | 'partial_text'
  | 'related';

export interface GlobalSearchItem {
  id: string;
  category: SearchResultCategory;
  title: string;
  subtitle?: string;
  code?: string;
  badge?: string;
  badgeTone?: 'success' | 'warning' | 'destructive' | 'info' | 'muted';
  metaRightLabel?: string;
  metaRightValue?: string;
  actionLabel?: string;
  route: string;
  score: number;
  matchType: SearchMatchType;
  timestamp?: number;
}

export interface GlobalSearchGroup {
  category: SearchResultCategory;
  label: string;
  total: number;
  items: GlobalSearchItem[];
}

export interface GlobalSearchResult {
  query: string;
  total: number;
  categoryCounts: Partial<Record<SearchResultCategory, number>>;
  groups: GlobalSearchGroup[];
}

export interface SearchProviderContext {
  organizationId: string;
  query: string;
  normalizedDigits: string;
  pattern: string;
  prefixPattern: string;
  limit: number;
  sort: 'relevance' | 'recent';
  roleCode: string;
  granted: Set<string>;
}

export interface ProviderSearchOutput {
  items: GlobalSearchItem[];
  totalCount: number;
}

export interface SearchProvider {
  category: SearchResultCategory;
  label: string;
  requiredPermissions: string[];
  vertical?: 'shared' | 'ro' | 'fertilizer';
  search(ctx: SearchProviderContext): Promise<ProviderSearchOutput>;
}
