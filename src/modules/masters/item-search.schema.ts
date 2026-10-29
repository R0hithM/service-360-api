import { z } from 'zod';

// ---------------------------------------------------------------------------
// Unified item search – a single typeahead used by the purchase order and
// sales order line pickers. Searches products, spare parts and (sales only)
// service types by name / code / sku / barcode and returns the top N matches
// per type plus the total match count per type.
// ---------------------------------------------------------------------------

/** 'purchase' → products + spare parts; 'sales' → also service types. */
export type ItemSearchContext = 'purchase' | 'sales';

export const ITEM_SEARCH = {
  DEFAULT_LIMIT: 10,
  MAX_LIMIT: 25,
} as const;

/** Query string for GET /api/masters/item-search (shape after zod parsing). */
export interface ItemSearchQuery {
  /**
   * Free text: matches name, code, sku or barcode (scanner input works too).
   * Required, but may be empty: `q=` returns an empty result.
   */
  q: string;
  context: ItemSearchContext;
  /** Max rows returned per item type (default 10, max 25). */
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
  mrp: number;
  sellPrice: number;
  cost: number;
  stock: number;
  negativeStockAllowed: boolean;
  unit: ItemSearchUnitRef | null;
  tax: ItemSearchTaxRef | null;
}

/** One matched service type (sales context only). */
export interface ItemSearchServiceTypeOption {
  id: string;
  code: string;
  name: string;
  description: string | null;
  price: number;
}

/** Total number of matches per type (not capped by limit). */
export interface ItemSearchMeta {
  products: number;
  spareParts: number;
  /** Always 0 in the purchase context. */
  serviceTypes: number;
}

/** Payload returned by GET /api/masters/item-search. */
export interface ItemSearchResult {
  meta: ItemSearchMeta;
  products: ItemSearchStockOption[];
  spareParts: ItemSearchStockOption[];
  /** Always empty in the purchase context. */
  serviceTypes: ItemSearchServiceTypeOption[];
}

// ---------------------------------------------------------------------------
// Zod schema (runtime validation used by the validate() middleware)
// ---------------------------------------------------------------------------

export const itemSearchQuerySchema = z
  .object({
    q: z.string().trim().min(1, 'Search text is required').max(100),
    context: z.enum(['purchase', 'sales']),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(ITEM_SEARCH.MAX_LIMIT)
      .default(ITEM_SEARCH.DEFAULT_LIMIT),
  })
  .strict();
