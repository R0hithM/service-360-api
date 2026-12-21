import { GlobalSearchCategory } from './global-search.schema';
import { GlobalSearchResult, SearchProviderContext } from './search-provider.types';
import { getRegisteredProviders } from './search-registry';
import { formatSearchResponse } from './search-response-formatter';

export interface SearchPermissionContext {
  roleCode: string;
  granted: Set<string>;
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
    const limit = options.limit ?? (category === 'all' ? 5 : 20);
    const offset = options.offset ?? 0;
    const sort = options.sort ?? 'relevance';
    const normalizedDigits = trimmed.replace(/\D/g, '');
    const providerFetchLimit = Math.min(Math.max(limit + offset, 12), 550);

    const providerCtx: SearchProviderContext = {
      organizationId,
      query: trimmed,
      normalizedDigits,
      pattern: `%${trimmed}%`,
      prefixPattern: `${trimmed}%`,
      limit: providerFetchLimit,
      roleCode: permCtx.roleCode,
      granted: permCtx.granted,
    };

    const activeProviders = getRegisteredProviders().filter(
      (p) =>
        (category === 'all' || p.category === category) &&
        hasAccess(permCtx, p.requiredPermissions),
    );

    const settled = await Promise.all(
      activeProviders.map(async (provider) => {
        try {
          const items = await provider.search(providerCtx);
          return {
            category: provider.category,
            label: provider.label,
            items,
          };
        } catch (err) {
          console.error(`[GlobalSearch] Provider "${provider.category}" failed:`, err);
          return {
            category: provider.category,
            label: provider.label,
            items: [],
          };
        }
      }),
    );

    return formatSearchResponse(trimmed, settled, category, limit, offset, sort);
  }
}
