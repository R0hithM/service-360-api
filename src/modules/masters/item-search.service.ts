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

function parseDurationToMonths(duration: string | null | undefined): number | null {
  if (!duration) return null;
  const trimmed = duration.trim().toLowerCase();
  if (trimmed === '0' || trimmed === 'none' || trimmed === 'no warranty') return 0;
  
  const yearMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*year/);
  if (yearMatch) {
    return Math.round(parseFloat(yearMatch[1]) * 12);
  }
  const monthMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*month/);
  if (monthMatch) {
    return Math.round(parseFloat(monthMatch[1]));
  }
  const dayMatch = trimmed.match(/^(\d+(?:\.\d+)?)\s*day/);
  if (dayMatch) {
    return Math.max(1, Math.round(parseFloat(dayMatch[1]) / 30));
  }
  const numOnly = parseFloat(trimmed);
  if (!isNaN(numOnly)) {
    return Math.round(numOnly);
  }
  return null;
}

function toProductOption(row: ProductSearchRow): ItemSearchProductOption {
  const base = toStockOption(row);
  let months =
    row.warrantyMonths !== null && row.warrantyMonths !== undefined && !isNaN(Number(row.warrantyMonths))
      ? Number(row.warrantyMonths)
      : null;

  if (months === null && row.warrantyDuration) {
    months = parseDurationToMonths(row.warrantyDuration);
  }
  if (months === null && row.warrantyName) {
    months = parseDurationToMonths(row.warrantyName);
  }

  let duration = row.warrantyDuration ?? null;
  if (!duration && months !== null && months > 0) {
    if (months % 12 === 0) {
      const years = months / 12;
      duration = `${years} Year${years > 1 ? 's' : ''}`;
    } else {
      duration = `${months} Month${months > 1 ? 's' : ''}`;
    }
  } else if (!duration && months === 0) {
    duration = 'None';
  }

  const warrantyName = row.warrantyName ?? (duration ? (duration === 'None' ? 'None' : `${duration} Warranty`) : null);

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
   * Empty search text (`q=''`) returns top active items without term filtering.
   */
  async search(filter: ItemSearchFilter): Promise<ItemSearchResult> {
    const q = (filter.q || '').trim();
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
