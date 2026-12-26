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
         expense_for,
         technician_name,
         expense_for_person_name,
         expense_for_person_phone,
         expense_for_person_purpose,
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
           OR COALESCE(technician_name, '') ILIKE $2
           OR COALESCE(expense_for_person_name, '') ILIKE $2
           OR COALESCE(expense_for_person_phone, '') ILIKE $2
           OR COALESCE(expense_for_person_purpose, '') ILIKE $2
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
      expense_for: string | null;
      technician_name: string | null;
      expense_for_person_name: string | null;
      expense_for_person_phone: string | null;
      expense_for_person_purpose: string | null;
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
        const personName = r.expense_for_person_name || r.technician_name || r.paid_to || null;
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code || r.expense_number,
          relatedCustomer: personName || r.expense_category,
        });
        return {
          id: r.id,
          category: 'expenses' as SearchProvider['category'],
          title: `${r.code || r.expense_number} — ${r.expense_category}`,
          subtitle:
            [personName, r.expense_for_person_purpose, r.payment_mode]
              .filter(Boolean)
              .join(' · ') || 'Operating Expense',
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
