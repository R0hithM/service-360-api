import { GlobalSearchCategory } from './global-search.schema';
import { GlobalSearchResult, SearchProviderContext } from './search-provider.types';
import { getRegisteredProviders } from './search-registry';
import { formatSearchResponse, ProviderGroupResult } from './search-response-formatter';

export interface SearchPermissionContext {
  roleCode: string;
  granted: Set<string>;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

function hasAccess(ctx: SearchPermissionContext, required: string[]): boolean {
  if (ctx.roleCode === 'ADMINISTRATOR') return true;
  if (required.length === 0) return true;
  return required.some((perm) => ctx.granted.has(perm));
}

export class GlobalSearchService {
  static async search(
    organizationId: string,
    query: string,
    category: GlobalSearchCategory,
    permCtx: SearchPermissionContext,
    options: { limit?: number; offset?: number; sort?: 'relevance' | 'recent' } = {},
  ): Promise<GlobalSearchResult> {
    const trimmed = query.trim();
    const limit = options.limit ?? (category === 'all' ? 15 : 20);
    const offset = options.offset ?? 0;
    const sort = options.sort ?? 'relevance';
    const normalizedDigits = trimmed.replace(/\D/g, '');
    const escapedPattern = escapeLikePattern(trimmed);
    const providerFetchLimit = limit + offset;

    const providerCtx: SearchProviderContext = {
      organizationId,
      query: trimmed,
      normalizedDigits,
      pattern: `%${escapedPattern}%`,
      prefixPattern: `${escapedPattern}%`,
      limit: providerFetchLimit,
      sort,
      roleCode: permCtx.roleCode,
      granted: permCtx.granted,
    };

    const activeProviders = getRegisteredProviders().filter(
      (p) =>
        (category === 'all' || p.category === category) &&
        hasAccess(permCtx, p.requiredPermissions),
    );

    const settled: ProviderGroupResult[] = await Promise.all(
      activeProviders.map(async (provider) => {
        try {
          const { items, totalCount } = await provider.search(providerCtx);
          return {
            category: provider.category,
            label: provider.label,
            items,
            totalCount,
          };
        } catch (err) {
          console.error(`[GlobalSearch] Provider "${provider.category}" failed:`, err);
          return {
            category: provider.category,
            label: provider.label,
            items: [],
            totalCount: 0,
          };
        }
      }),
    );

    return formatSearchResponse(trimmed, settled, category, limit, offset, sort);
  }
}
