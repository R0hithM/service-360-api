import { z } from 'zod';

// ---------------------------------------------------------------------------
// Unified item search – a single typeahead used by the purchase order and
// sales order line pickers. Searches products, spare parts and (sales only)
// service types by name / code / sku / barcode and returns the top N matches
// per type plus the total match count per type.
// ---------------------------------------------------------------------------

/** 'purchase' → products + spare parts; 'sales' → also service types. */
export type ItemSearchContext = 'purchase' | 'sales';
export type ItemSearchTypeFilter = 'all' | 'spare_parts' | 'products';

export const ITEM_SEARCH = {
  DEFAULT_LIMIT: 10,
  MAX_LIMIT: 100,
} as const;

/** Query string for GET /api/masters/item-search (shape after zod parsing). */
export interface ItemSearchQuery {
  /**
   * Free text: matches name, code, sku or barcode (scanner input works too).
   * Optional: empty q returns top active items up to limit.
   */
  q: string;
  context?: ItemSearchContext;
  /** Filter to restrict result to products, spare parts, or both (default: 'all') */
  type?: ItemSearchTypeFilter;
  /** Max rows returned per item type (default 10, max 100). */
  limit: number;
}

/** Tenant-scoped filter handed to the repository. */
export type ItemSearchFilter = ItemSearchQuery & { organizationId: string };

export interface ItemSearchUnitRef {
  id: string;
  name: string;
}

export interface ItemSearchTaxRef {
  id: string;
  name: string;
  /** GST rate in percent. */
  rate: number;
}

/** One matched product or spare part (same shape for both). */
export interface ItemSearchStockOption {
  id: string;
  code: string;
  name: string;
  sku: string;
  barcode: string | null;
  hsn: string | null;
  categoryId: string | null;
  categoryName: string | null;
  mrp: number;
  sellPrice: number;
  cost: number;
  stock: number;
  storeStock?: number;
  fieldStock?: number;
  totalStock?: number;
  isSparePart?: boolean;
  negativeStockAllowed: boolean;
  unit: ItemSearchUnitRef | null;
  tax: ItemSearchTaxRef | null;
}
/** One matched product with warranty and installation/service information. */
export interface ItemSearchProductOption extends ItemSearchStockOption {
  warrantyMonths: number | null;
  warrantyName: string | null;
  installationRequired: boolean;
  serviceRequired: boolean;
}

/** Total number of matches per type (products and spare parts only). */
export interface ItemSearchMeta {
  products: number;
  spareParts: number;
}

/** Payload returned by GET /api/masters/item-search. */
export interface ItemSearchResult {
  meta: ItemSearchMeta;
  products: ItemSearchProductOption[];
  spareParts: ItemSearchStockOption[];
}

// ---------------------------------------------------------------------------
// Zod schema (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

export const itemSearchQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional().default(''),
    context: z.enum(['purchase', 'sales']).optional().default('sales'),
    type: z.enum(['all', 'spare_parts', 'products']).optional().default('all'),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ITEM_SEARCH.MAX_LIMIT)
      .default(ITEM_SEARCH.DEFAULT_LIMIT),
  })
  .strict();