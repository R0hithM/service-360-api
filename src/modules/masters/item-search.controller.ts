import { Get, Hidden, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { ItemSearchService } from './item-search.service';
import { ITEM_SEARCH, ItemSearchContext, ItemSearchResult, ItemSearchTypeFilter } from './item-search.schema';

@Route('api/masters')
@Tags('Masters (common)')
@Security('token')
@Service()
export class ItemSearchController {
  constructor(private readonly itemSearchService: ItemSearchService) {}

  /**
   * Unified line-item typeahead for purchase and sales orders. Matches active
   * products and spare parts (plus service types when context is 'sales') by
   * name, code, sku or barcode. Exact code / sku / barcode matches are ranked
   * first. Returns at most limit rows per type; meta carries the total
   * number of matches per type so the UI can prompt for a narrower search.
   * q is required but may be empty (q=), which returns an empty result.
   */
  @Get('item-search')
  public async search(
    @Query() q: string,
    @Query() context: ItemSearchContext = 'sales',
    @Query() limit?: number,
    @Query() type?: ItemSearchTypeFilter,
    @Hidden() @Query() organizationId = '',
  ): Promise<ItemSearchResult> {
    return this.itemSearchService.search({
      organizationId,
      q,
      context,
      type: type ?? 'all',
      limit: limit ?? ITEM_SEARCH.DEFAULT_LIMIT,
    });
  }
}