import { dbConfig } from '../../../config/db';
import {
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { scoreFieldMatch } from '../search-ranking.service';

export const expensesProvider: SearchProvider = {
  category: 'expenses' as SearchProvider['category'],
  label: 'Expenses',
  requiredPermissions: ['expenses:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const rows = (await dbConfig.query(
      `SELECT
         expense_id AS id,
         code,
         expense_number,
         expense_category,
         paid_to,
         description,
         amount::numeric AS amount,
         payment_mode,
         created_date,
         COUNT(*) OVER()::int AS total_count
       FROM expenses
       WHERE organization_id = $1
         AND (
           code ILIKE $2
           OR expense_number ILIKE $2
           OR COALESCE(paid_to, '') ILIKE $2
           OR COALESCE(expense_category, '') ILIKE $2
           OR COALESCE(description, '') ILIKE $2
         )
       ORDER BY created_date DESC
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit],
    )) as Array<{
      id: string;
      code: string;
      expense_number: string;
      expense_category: string;
      paid_to: string | null;
      description: string | null;
      amount: number;
      payment_mode: string | null;
      created_date: number;
      total_count?: number;
    }>;

    const totalCount =
      rows.length > 0 && rows[0].total_count !== undefined
        ? Number(rows[0].total_count)
        : rows.length;

    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code || r.expense_number,
          relatedCustomer: r.paid_to || r.expense_category,
        });
        return {
          id: r.id,
          category: 'expenses' as SearchProvider['category'],
          title: `${r.code || r.expense_number} — ${r.expense_category}`,
          subtitle: [r.paid_to, r.payment_mode].filter(Boolean).join(' · ') || 'Operating Expense',
          badge: `₹${Number(r.amount || 0).toLocaleString('en-IN')}`,
          actionLabel: 'View Expense',
          route: `/expenses?search=${encodeURIComponent(r.code || r.expense_number)}`,
          score,
          matchType,
          timestamp: Number(r.created_date || 0),
        };
      }),
    };
  },
};
