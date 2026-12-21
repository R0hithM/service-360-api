import { GlobalSearchGroup, GlobalSearchItem, GlobalSearchResult, SearchResultCategory } from './search-provider.types';
import { sortSearchItems } from './search-ranking.service';

export function formatSearchResponse(
  query: string,
  perCategoryResults: Array<{ category: SearchResultCategory; label: string; items: GlobalSearchItem[] }>,
  requestedCategory: SearchResultCategory | 'all',
  limit: number,
  offset: number,
  sort: 'relevance' | 'recent',
): GlobalSearchResult {
  const categoryCounts: Partial<Record<SearchResultCategory, number>> = {};
  const groups: GlobalSearchGroup[] = [];

  for (const entry of perCategoryResults) {
    const sorted = sortSearchItems(entry.items, sort);
    if (sorted.length > 0) {
      categoryCounts[entry.category] = sorted.length;
    }
    if (requestedCategory !== 'all' && entry.category !== requestedCategory) {
      continue;
    }
    const sliced = sorted.slice(offset, offset + limit);
    if (sliced.length > 0) {
      groups.push({
        category: entry.category,
        label: entry.label,
        total: sorted.length,
        items: sliced,
      });
    }
  }

  // Order groups by highest top-item relevance score when sorting by relevance
  if (sort === 'relevance') {
    groups.sort((a, b) => (b.items[0]?.score ?? 0) - (a.items[0]?.score ?? 0));
  }

  const total = Object.values(categoryCounts).reduce((sum, n) => sum + (n ?? 0), 0);
  return {
    query,
    total,
    categoryCounts,
    groups,
  };
}
