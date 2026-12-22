import { z } from 'zod';

export const GLOBAL_SEARCH_CATEGORIES = [
  'all',
  'customers',
  'suppliers',
  'leads',
  'billing',
  'quotations',
  'sales',
  'purchase',
  'payments',
  'credit-notes',
  'inventory',
  'services',
  'complaints',
  'amc',
  'staff',
  'masters',
] as const;

export type GlobalSearchCategory = (typeof GLOBAL_SEARCH_CATEGORIES)[number];

export const globalSearchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Search query is required').max(100, 'Search query too long'),
  category: z.enum(GLOBAL_SEARCH_CATEGORIES).optional().default('all'),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .max(1000, 'Search offset cannot exceed 1000')
    .optional()
    .default(0),
  sort: z.enum(['relevance', 'recent']).optional().default('relevance'),
});

export type GlobalSearchQuery = z.infer<typeof globalSearchQuerySchema>;
