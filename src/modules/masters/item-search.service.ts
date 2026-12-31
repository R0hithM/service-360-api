import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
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
    categoryId: row.categoryId ?? null,
    categoryName: row.categoryName ?? null,
    mrp: Number(row.mrp),
    sellPrice: Number(row.sellPrice),
    cost: Number(row.cost),
    stock: Number(row.stock),
    negativeStockAllowed: row.negativeStockAllowed,
    unit: row.unitId ? { id: row.unitId, name: row.unitName ?? '' } : null,
    tax: row.taxId ? { id: row.taxId, name: row.taxName ?? '', rate: Number(row.taxRate ?? 0) } : null,
  };
}

function toSparePartOption(row: StockItemSearchRow, fieldStock = 0): ItemSearchStockOption {
  const storeStock = Number(row.stock);
  const totalStock = storeStock + fieldStock;
  return {
    ...toStockOption(row),
    storeStock,
    fieldStock,
    totalStock,
    isSparePart: true,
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
    isSparePart: false,
    warrantyMonths: months,
    warrantyName,
    installationRequired: row.installationRequired !== false,
    serviceRequired: row.serviceRequired !== false,
  };
}

@Service()
export class ItemSearchService {
  constructor(private readonly itemSearchRepository: ItemSearchRepository) {}

  private async resolveFieldStockMap(
    organizationId: string,
    sparePartIds: string[],
  ): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (sparePartIds.length === 0) return map;

    try {
      const fieldRows: Array<{ spare_part_id: string; total_field: string | number }> =
        await dbConfig.query(
          `SELECT spare_part_id, COALESCE(SUM(quantity), 0) AS total_field
           FROM staff_spare_parts
           WHERE organization_id = $1 AND spare_part_id = ANY($2) AND quantity > 0
           GROUP BY spare_part_id`,
          [organizationId, sparePartIds],
        );
      fieldRows.forEach((r) => map.set(r.spare_part_id, Number(r.total_field) || 0));
    } catch {
      // If table does not exist or query fails, default to 0
    }
    return map;
  }

  /**
   * Searches active products and spare parts, returning the top
   * limit matches per type plus total counts. Service types are omitted.
   * Empty search text (q='') returns top active items without term filtering.
   * When filter.type === 'spare_parts', only spare parts are queried.
   */
  async search(filter: ItemSearchFilter): Promise<ItemSearchResult> {
    const q = (filter.q || '').trim();
    const termFilter = { ...filter, q };

    if (filter.type === 'spare_parts') {
      const spareParts = await this.itemSearchRepository.searchSpareParts(termFilter);
      const sparePartIds = spareParts.rows.map((r) => r.id);
      const fieldStockMap = await this.resolveFieldStockMap(filter.organizationId, sparePartIds);

      return {
        meta: {
          products: 0,
          spareParts: spareParts.total,
        },
        products: [],
        spareParts: spareParts.rows.map((r) => toSparePartOption(r, fieldStockMap.get(r.id) ?? 0)),
      };
    }

    if (filter.type === 'products') {
      const products = await this.itemSearchRepository.searchProducts(termFilter);
      return {
        meta: {
          products: products.total,
          spareParts: 0,
        },
        products: products.rows.map(toProductOption),
        spareParts: [],
      };
    }

    const [products, spareParts] = await Promise.all([
      this.itemSearchRepository.searchProducts(termFilter),
      this.itemSearchRepository.searchSpareParts(termFilter),
    ]);

    const sparePartIds = spareParts.rows.map((r) => r.id);
    const fieldStockMap = await this.resolveFieldStockMap(filter.organizationId, sparePartIds);

    return {
      meta: {
        products: products.total,
        spareParts: spareParts.total,
      },
      products: products.rows.map(toProductOption),
      spareParts: spareParts.rows.map((r) => toSparePartOption(r, fieldStockMap.get(r.id) ?? 0)),
    };
  }
}
