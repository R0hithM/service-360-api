import { dbConfig } from '../../../config/db';
import {
  ProviderSearchOutput,
  SearchProvider,
  SearchProviderContext,
} from '../search-provider.types';
import { buildOrderByClause, formatInr, getPhoneSearchParams, scoreFieldMatch } from '../search-ranking.service';

export const invoicesProvider: SearchProvider = {
  category: 'billing',
  label: 'Invoices',
  requiredPermissions: ['billing:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(invoice_number) = LOWER($4) THEN 0
         WHEN COALESCE(customer_phone,'') = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN invoice_number ILIKE $5 OR customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `created_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT invoice_id AS id, invoice_number AS code, customer_name, customer_phone,
              source_type, source_id,
              grand_total::numeric AS grand_total,
              GREATEST(0, COALESCE(balance_due, grand_total - COALESCE(amount_paid, 0)))::numeric AS balance_due,
              COALESCE(amount_paid, 0)::numeric AS amount_paid,
              status, created_date,
              COUNT(*) OVER()::int AS total_count
       FROM invoices
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           invoice_number ILIKE $2 OR customer_name ILIKE $2 OR COALESCE(customer_phone,'') ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      customer_name: string;
      customer_phone: string | null;
      source_type: string;
      source_id: string | null;
      grand_total: number;
      balance_due: number;
      amount_paid: number;
      status: string;
      created_date: number | string;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        const due = Number(r.balance_due || 0);
        const paid = Number(r.amount_paid || 0);
        const payStatus =
          r.status === 'Cancelled'
            ? 'Cancelled'
            : r.status === 'Draft'
            ? 'Draft'
            : due <= 0 && Number(r.grand_total) > 0
            ? 'Paid'
            : paid > 0 && due > 0
            ? 'Partially Paid'
            : 'Unpaid';
        return {
          id: r.id,
          category: 'billing',
          title: r.code,
          subtitle: [r.customer_name, r.customer_phone].filter(Boolean).join(' • '),
          badge: payStatus,
          badgeTone:
            payStatus === 'Paid'
              ? 'success'
              : payStatus === 'Partially Paid'
              ? 'warning'
              : payStatus === 'Unpaid'
              ? 'destructive'
              : 'muted',
          metaRightLabel: due > 0 ? `Due ${formatInr(due)}` : 'Total',
          metaRightValue: formatInr(r.grand_total),
          actionLabel: 'View Invoice',
          route:
            r.source_type === 'sales_order' && r.source_id
              ? `/billing/${r.source_id}`
              : `/billing?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.created_date || 0),
        };
      }),
    };
  },
};

export const quotationsProvider: SearchProvider = {
  category: 'quotations',
  label: 'Quotations',
  requiredPermissions: ['quotations:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(q.code) = LOWER($4) THEN 0
         WHEN q.customer_phone = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(q.customer_phone, '[^0-9]', '', 'g') = $7
             OR regexp_replace(q.customer_phone, '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN q.code ILIKE $5 OR q.customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `q.created_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT q.quotation_id AS id, q.code, q.customer_name, q.customer_phone,
              COALESCE(qs.name, 'Open') AS status, q.grand_total::numeric AS grand_total, q.created_date,
              COUNT(*) OVER()::int AS total_count
       FROM quotations q
       LEFT JOIN quotation_statuses qs ON qs.quotation_status_id = q.quotation_status_id AND qs.organization_id = q.organization_id
       WHERE q.organization_id = $1 AND q.is_deleted = FALSE
         AND (
           q.code ILIKE $2 OR q.customer_name ILIKE $2 OR q.customer_phone ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(q.customer_phone, '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      customer_name: string;
      customer_phone: string;
      status: string;
      grand_total: number;
      created_date: number | string;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'quotations',
          title: r.code,
          subtitle: `${r.customer_name} • ${r.customer_phone}`,
          badge: r.status,
          badgeTone: r.status === 'Approved' || r.status === 'Converted' ? 'success' : 'info',
          metaRightValue: formatInr(r.grand_total),
          actionLabel: 'View Quotation',
          route: `/quotations/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.created_date || 0),
        };
      }),
    };
  },
};

export const salesOrdersProvider: SearchProvider = {
  category: 'sales',
  label: 'Sales Orders',
  requiredPermissions: ['sales:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(code) = LOWER($4) THEN 0
         WHEN COALESCE(customer_phone,'') = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN code ILIKE $5 OR customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `order_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT sales_order_id AS id, code, customer_name, customer_phone, status, grand_total::numeric AS grand_total, order_date,
              COUNT(*) OVER()::int AS total_count
       FROM sales_orders
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           code ILIKE $2 OR customer_name ILIKE $2 OR COALESCE(customer_phone,'') ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      customer_name: string;
      customer_phone: string | null;
      status: string;
      grand_total: number;
      order_date: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'sales',
          title: r.code,
          subtitle: [r.customer_name, r.customer_phone].filter(Boolean).join(' • '),
          badge: r.status,
          metaRightValue: formatInr(r.grand_total),
          actionLabel: 'View Sales',
          route: `/sales?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.order_date || 0),
        };
      }),
    };
  },
};

export const purchaseOrdersProvider: SearchProvider = {
  category: 'purchase',
  label: 'Purchase Orders',
  requiredPermissions: ['purchase:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(code) = LOWER($4) THEN 0
         WHEN COALESCE(supplier_phone,'') = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(supplier_phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(supplier_phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN code ILIKE $5 OR supplier_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `po_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT purchase_order_id AS id, code, supplier_name, supplier_phone, status, grand_total::numeric AS grand_total,
              GREATEST(0, COALESCE(balance_due, grand_total - COALESCE(amount_paid, 0)))::numeric AS balance_due,
              COALESCE(amount_paid, 0)::numeric AS amount_paid, po_date,
              COUNT(*) OVER()::int AS total_count
       FROM purchase_orders
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           code ILIKE $2 OR supplier_name ILIKE $2 OR COALESCE(supplier_phone,'') ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(COALESCE(supplier_phone,''), '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      supplier_name: string;
      supplier_phone: string | null;
      status: string;
      grand_total: number;
      balance_due: number;
      amount_paid: number;
      po_date: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.supplier_phone,
          relatedCustomer: r.supplier_name,
        });
        const due = Number(r.balance_due || 0);
        const paid = Number(r.amount_paid || 0);
        const payStatus =
          r.status === 'Draft' || r.status === 'Cancelled'
            ? r.status
            : due <= 0 && Number(r.grand_total) > 0
            ? 'Paid'
            : paid > 0 && due > 0
            ? 'Partially Paid'
            : 'Unpaid';
        return {
          id: r.id,
          category: 'purchase',
          title: r.code,
          subtitle: [r.supplier_name, r.supplier_phone].filter(Boolean).join(' • '),
          badge: payStatus,
          badgeTone: payStatus === 'Paid' ? 'success' : payStatus === 'Partially Paid' ? 'warning' : 'destructive',
          metaRightValue: formatInr(r.grand_total),
          actionLabel: 'View PO',
          route: `/purchase/${r.id}`,
          score,
          matchType,
          timestamp: Number(r.po_date || 0),
        };
      }),
    };
  },
};

export const paymentsProvider: SearchProvider = {
  category: 'payments',
  label: 'Payments',
  requiredPermissions: ['payments:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(receipt_number) = LOWER($4) OR LOWER(COALESCE(transaction_reference,'')) = LOWER($4) THEN 0
         WHEN COALESCE(customer_phone,'') = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN receipt_number ILIKE $5 OR customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `payment_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT payment_transaction_id AS id, receipt_number, customer_name, customer_phone,
              payment_mode, transaction_reference, total_amount::numeric AS total_amount, payment_date,
              COUNT(*) OVER()::int AS total_count
       FROM payment_transactions
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           receipt_number ILIKE $2 OR customer_name ILIKE $2 OR COALESCE(customer_phone,'') ILIKE $2 OR COALESCE(transaction_reference,'') ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      receipt_number: string;
      customer_name: string;
      customer_phone: string | null;
      payment_mode: string;
      transaction_reference: string | null;
      total_amount: number;
      payment_date: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.receipt_number,
          skuOrBarcode: r.transaction_reference,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'payments',
          title: r.receipt_number,
          code: r.payment_mode,
          subtitle: [r.customer_name, r.customer_phone, r.transaction_reference ? `Ref: ${r.transaction_reference}` : null]
            .filter(Boolean)
            .join(' • '),
          metaRightValue: formatInr(r.total_amount),
          actionLabel: 'View Payment',
          route: `/payments?search=${encodeURIComponent(r.receipt_number)}`,
          score,
          matchType,
          timestamp: Number(r.payment_date || 0),
        };
      }),
    };
  },
};

export const creditNotesProvider: SearchProvider = {
  category: 'credit-notes',
  label: 'Credit Notes',
  requiredPermissions: ['billing:view'],
  vertical: 'shared',
  async search(ctx: SearchProviderContext): Promise<ProviderSearchOutput> {
    const { digitsPattern, exactDigits, suffixDigits } = getPhoneSearchParams(ctx.normalizedDigits);
    const orderBy = buildOrderByClause(
      ctx.sort,
      `CASE
         WHEN LOWER(code) = LOWER($4) THEN 0
         WHEN COALESCE(customer_phone,'') = $4
           OR ($7::text IS NOT NULL AND (
             regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') = $7
             OR regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') LIKE $8
           )) THEN 1
         WHEN code ILIKE $5 OR customer_name ILIKE $5 THEN 2
         ELSE 3
       END ASC`,
      `issue_date DESC`,
    );

    const rows = (await dbConfig.query(
      `SELECT credit_note_id AS id, code, customer_name, customer_phone, status, issue_date,
              COUNT(*) OVER()::int AS total_count
       FROM credit_notes
       WHERE organization_id = $1 AND is_deleted = FALSE
         AND (
           code ILIKE $2 OR customer_name ILIKE $2 OR COALESCE(customer_phone,'') ILIKE $2
           OR ($6::text IS NOT NULL AND regexp_replace(COALESCE(customer_phone,''), '[^0-9]', '', 'g') ILIKE $6)
         )
       ${orderBy}
       LIMIT $3`,
      [ctx.organizationId, ctx.pattern, ctx.limit, ctx.query, ctx.prefixPattern, digitsPattern, exactDigits, suffixDigits],
    )) as Array<{
      id: string;
      code: string;
      customer_name: string;
      customer_phone: string | null;
      status: string;
      issue_date: number;
      total_count?: number;
    }>;

    const totalCount = rows.length > 0 && rows[0].total_count !== undefined ? Number(rows[0].total_count) : rows.length;
    return {
      totalCount,
      items: rows.map((r) => {
        const { score, matchType } = scoreFieldMatch(ctx.query, ctx.normalizedDigits, {
          code: r.code,
          phone: r.customer_phone,
          relatedCustomer: r.customer_name,
        });
        return {
          id: r.id,
          category: 'credit-notes',
          title: r.code,
          subtitle: [r.customer_name, r.customer_phone].filter(Boolean).join(' • '),
          badge: r.status,
          actionLabel: 'View Credit Note',
          route: `/credit-notes?search=${encodeURIComponent(r.code)}`,
          score,
          matchType,
          timestamp: Number(r.issue_date || 0),
        };
      }),
    };
  },
};
