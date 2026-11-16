import { Service } from 'typedi';
import {
  ItemSearchRepository,
  ProductSearchRow,
  StockItemSearchRow,
} from './item-search.repository';
import {
  ItemSearchFilter,
  ItemSearchProductOption,
  ItemSearchResult,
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

function toProductOption(row: ProductSearchRow): ItemSearchProductOption {
  const base = toStockOption(row);
  const months =
    row.warrantyMonths !== null && row.warrantyMonths !== undefined && !isNaN(Number(row.warrantyMonths))
      ? Number(row.warrantyMonths)
      : null;

  let duration = row.warrantyDuration ?? null;
  if (!duration && months && months > 0) {
    if (months % 12 === 0) {
      const years = months / 12;
      duration = `${years} Year${years > 1 ? 's' : ''}`;
    } else {
      duration = `${months} Month${months > 1 ? 's' : ''}`;
    }
  }

  const warrantyName = row.warrantyName ?? (duration ? `${duration} Warranty` : null);

  return {
    ...base,
    warrantyMonths: months,
    warrantyName,
  };
}

@Service()
export class ItemSearchService {
  constructor(private readonly itemSearchRepository: ItemSearchRepository) {}

  /**
   * Searches active products and spare parts in parallel, returning the top
   * `limit` matches per type plus total counts. Service types are omitted.
   * Empty search text (`q=`) returns an empty result without querying.
   */
  async search(filter: ItemSearchFilter): Promise<ItemSearchResult> {
    const q = filter.q.trim();
    if (!q) {
      return {
        meta: { products: 0, spareParts: 0 },
        products: [],
        spareParts: [],
      };
    }

    const termFilter = { ...filter, q };
    const [products, spareParts] = await Promise.all([
      this.itemSearchRepository.searchProducts(termFilter),
      this.itemSearchRepository.searchSpareParts(termFilter),
    ]);

    return {
      meta: {
        products: products.total,
        spareParts: spareParts.total,
      },
      products: products.rows.map(toProductOption),
      spareParts: spareParts.rows.map(toStockOption),
    };
  }
}
