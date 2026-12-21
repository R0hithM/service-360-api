import {
  GlobalSearchGroup,
  GlobalSearchItem,
  GlobalSearchResult,
  SearchResultCategory,
} from './search-provider.types';
import { sortSearchItems } from './search-ranking.service';

export interface ProviderGroupResult {
  category: SearchResultCategory;
  label: string;
  items: GlobalSearchItem[];
  totalCount: number;
}

export function formatSearchResponse(
  query: string,
  perCategoryResults: ProviderGroupResult[],
  requestedCategory: SearchResultCategory | 'all',
  limit: number,
  offset: number,
  sort: 'relevance' | 'recent',
): GlobalSearchResult {
  const categoryCounts: Partial<Record<SearchResultCategory, number>> = {};
  const labelMap = new Map<SearchResultCategory, string>();
  const scopedItems: GlobalSearchItem[] = [];

  for (const entry of perCategoryResults) {
    labelMap.set(entry.category, entry.label);
    if (entry.totalCount > 0) {
      categoryCounts[entry.category] = entry.totalCount;
    }
    if (requestedCategory === 'all' || entry.category === requestedCategory) {
      scopedItems.push(...entry.items);
    }
  }

  // Globally rank all matching items across categories, then slice once
  const globallySorted = sortSearchItems(scopedItems, sort);
  const pagedItems = globallySorted.slice(offset, offset + limit);

  // Regroup sliced items by category in global rank order of first appearance
  const groupedMap = new Map<SearchResultCategory, GlobalSearchItem[]>();
  for (const item of pagedItems) {
    const existing = groupedMap.get(item.category);
    if (existing) {
      existing.push(item);
    } else {
      groupedMap.set(item.category, [item]);
    }
  }

  const groups: GlobalSearchGroup[] = [];
  for (const [category, items] of groupedMap.entries()) {
    groups.push({
      category,
      label: labelMap.get(category) ?? category,
      total: categoryCounts[category] ?? items.length,
      items,
    });
  }

  const total = Object.values(categoryCounts).reduce((sum, n) => sum + (n ?? 0), 0);
  return {
    query,
    total,
    categoryCounts,
    groups,
  };
}
