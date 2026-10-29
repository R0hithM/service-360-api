import { Service } from 'typedi';
import {
  ItemSearchRepository,
  ServiceTypeSearchRow,
  StockItemSearchRow,
} from './item-search.repository';
import {
  ItemSearchFilter,
  ItemSearchResult,
  ItemSearchServiceTypeOption,
  ItemSearchStockOption,
} from './item-search.schema';

function toStockOption(row: StockItemSearchRow): ItemSearchStockOption {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sku: row.sku,
    barcode: row.barcode,
    hsn: row.hsn,
    mrp: Number(row.mrp),
    sellPrice: Number(row.sellPrice),
    cost: Number(row.cost),
    stock: Number(row.stock),
    negativeStockAllowed: row.negativeStockAllowed,
    unit: row.unitId ? { id: row.unitId, name: row.unitName ?? '' } : null,
    tax: row.taxId ? { id: row.taxId, name: row.taxName ?? '', rate: Number(row.taxRate ?? 0) } : null,
  };
}

function toServiceTypeOption(row: ServiceTypeSearchRow): ItemSearchServiceTypeOption {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    price: Number(row.price),
  };
}

@Service()
export class ItemSearchService {
  constructor(private readonly itemSearchRepository: ItemSearchRepository) {}

  /**
   * Searches products and spare parts (and service types for sales) in
   * parallel, returning the top `limit` matches per type plus total counts.
   * Empty search text (`q=`) returns an empty result without querying.
   */
  async search(filter: ItemSearchFilter): Promise<ItemSearchResult> {
    const q = filter.q.trim();
    if (!q) {
      return {
        meta: { products: 0, spareParts: 0, serviceTypes: 0 },
        products: [],
        spareParts: [],
        serviceTypes: [],
      };
    }

    const termFilter = { ...filter, q };
    const [products, spareParts, serviceTypes] = await Promise.all([
      this.itemSearchRepository.searchProducts(termFilter),
      this.itemSearchRepository.searchSpareParts(termFilter),
      filter.context === 'sales'
        ? this.itemSearchRepository.searchServiceTypes(termFilter)
        : Promise.resolve({ rows: [] as ServiceTypeSearchRow[], total: 0 }),
    ]);

    return {
      meta: {
        products: products.total,
        spareParts: spareParts.total,
        serviceTypes: serviceTypes.total,
      },
      products: products.rows.map(toStockOption),
      spareParts: spareParts.rows.map(toStockOption),
      serviceTypes: serviceTypes.rows.map(toServiceTypeOption),
    };
  }
}
