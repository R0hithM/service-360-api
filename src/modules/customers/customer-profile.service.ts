import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerActivityLog } from '../../models/entities/customer-activity-log';
import { CustomerNote } from '../../models/entities/customer-note';
import { logger } from '../../utils/logger';
import { unixSeconds } from '../../utils/unix-time';

export interface CustomerOverviewDto {
  customerId: string;
  lifetimeValue: number;
  duePayments: number;
  pendingInvoicesCount: number;
  registeredProductsCount: number;
  serviceCallsCount: number;
  totalInvoicesCount: number;
  operationalZone: string | null;
  operationalArea: string | null;
}

export interface CustomerTimelineItemDto {
  id: string;
  category: string;
  title: string;
  description: string;
  referenceId: string | null;
  performedBy: string | null;
  performedByName: string | null;
  createdDate: number;
}

export interface CustomerTimelineResult {
  data: CustomerTimelineItemDto[];
  page: number;
  limit: number;
  totalElements: number;
  hasMore: boolean;
}

export interface CustomerNoteDto {
  id: string;
  customerId: string;
  title: string | null;
  description: string;
  createdBy: string | null;
  createdByName: string | null;
  updatedBy: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface CreateCustomerNoteInput {
  title?: string | null;
  description: string;
}

export interface UpdateCustomerNoteInput {
  title?: string | null;
  description?: string;
}

@Service()
export class CustomerProfileService {
  private async ensureCustomerExists(customerId: string, organizationId: string) {
    const rows = (await dbConfig.query(
      `SELECT
         c.customer_id AS "customerId",
         c.name,
         c.code,
         c.main_area AS "mainArea",
         c.city,
         c.created_date AS "createdDate",
         c.created_by AS "createdBy",
         l.name AS "zoneName"
       FROM customers c
       LEFT JOIN locations l
         ON l.location_id = c.zone_id AND l.organization_id = c.organization_id
       WHERE c.organization_id = $1
         AND c.customer_id = $2
         AND c.is_deleted = FALSE
       LIMIT 1`,
      [organizationId, customerId],
    )) as Array<{
      customerId: string;
      name: string;
      code: string;
      mainArea: string | null;
      city: string | null;
      createdDate: string | number;
      createdBy: string | null;
      zoneName: string | null;
    }>;

    if (rows.length === 0) {
      throw new ApiError('Customers.profile', 'Customer not found');
    }
    return rows[0];
  }

  private async resolveUserName(userId: string | null | undefined, organizationId: string): Promise<string | null> {
    if (!userId) return null;
    try {
      const rows = (await dbConfig.query(
        `SELECT full_name AS name FROM users WHERE user_id = $1 AND organization_id = $2 LIMIT 1`,
        [userId, organizationId],
      )) as Array<{ name: string }>;
      return rows[0]?.name ?? null;
    } catch {
      return null;
    }
  }

  async recordActivity(params: {
    organizationId: string;
    customerId: string;
    category: string;
    title: string;
    description: string;
    referenceId?: string | null;
    performedBy?: string | null;
    performedByName?: string | null;
    createdDate?: number;
  }): Promise<void> {
    try {
      const performedByName =
        params.performedByName ??
        (await this.resolveUserName(params.performedBy, params.organizationId));
      const repo = dbConfig.getRepository(CustomerActivityLog);
      await repo.save(
        repo.create({
          organizationId: params.organizationId,
          customerId: params.customerId,
          category: params.category,
          title: params.title.slice(0, 200),
          description: params.description,
          referenceId: params.referenceId ? params.referenceId.slice(0, 120) : null,
          performedBy: params.performedBy ?? null,
          performedByName: performedByName ? performedByName.slice(0, 150) : null,
          createdDate: params.createdDate ?? unixSeconds(),
        }),
      );
    } catch (error: unknown) {
      // Activity logging should never fail the primary business transaction, but must be observable
      logger.warn('Customers.recordActivity failed', {
        organizationId: params.organizationId,
        customerId: params.customerId,
        category: params.category,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async getOverview(customerId: string, organizationId: string): Promise<CustomerOverviewDto> {
    const customer = await this.ensureCustomerExists(customerId, organizationId);

    const [invoiceAgg, returnsAgg, creditAgg, productsAgg, serviceCallsAgg] = await Promise.all([
      dbConfig.query(
        `SELECT
           COUNT(*)::int AS "totalInvoicesCount",
           COALESCE(SUM(
             CASE
               WHEN LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'void')
               THEN COALESCE(grand_total, 0)
               ELSE 0
             END
           ), 0)::numeric AS "grossSales",
           COALESCE(SUM(
             CASE
               WHEN COALESCE(balance_due, 0) > 0
                    AND LOWER(COALESCE(status, '')) NOT IN ('paid', 'cancelled', 'void')
               THEN balance_due
               ELSE 0
             END
           ), 0)::numeric AS "duePayments",
           COUNT(*) FILTER (
             WHERE COALESCE(balance_due, 0) > 0
               AND LOWER(COALESCE(status, '')) NOT IN ('paid', 'cancelled', 'void')
           )::int AS "pendingInvoicesCount"
         FROM invoices
         WHERE organization_id = $1 AND customer_id = $2 AND is_deleted = FALSE`,
        [organizationId, customerId],
      ) as Promise<
        Array<{
          totalInvoicesCount: number;
          grossSales: string | number;
          duePayments: string | number;
          pendingInvoicesCount: number;
        }>
      >,
      dbConfig.query(
        `SELECT COALESCE(SUM(total_return_amount), 0)::numeric AS "returnsTotal"
         FROM sales_returns
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
           AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'void')`,
        [organizationId, customerId],
      ) as Promise<Array<{ returnsTotal: string | number }>>,
      dbConfig.query(
        `SELECT COALESCE(SUM(grand_total), 0)::numeric AS "creditNotesTotal"
         FROM credit_notes
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
           AND source_sales_order_id IS NOT NULL
           AND LOWER(COALESCE(status, '')) NOT IN ('cancelled', 'void')`,
        [organizationId, customerId],
      ) as Promise<Array<{ creditNotesTotal: string | number }>>,
      dbConfig.query(
        `SELECT COUNT(*)::int AS "registeredProductsCount"
         FROM customer_products
         WHERE organization_id = $1 AND customer_id = $2 AND is_deleted = FALSE`,
        [organizationId, customerId],
      ) as Promise<Array<{ registeredProductsCount: number }>>,
      dbConfig.query(
        `SELECT COUNT(*)::int AS "serviceCallsCount"
         FROM customer_service_requests
         WHERE organization_id = $1 AND customer_id = $2 AND is_deleted = FALSE`,
        [organizationId, customerId],
      ) as Promise<Array<{ serviceCallsCount: number }>>,
    ]);

    const inv = invoiceAgg[0];
    const grossSales = Number(inv?.grossSales ?? 0);
    const returnsTotal = Number(returnsAgg[0]?.returnsTotal ?? 0);
    const creditNotesTotal = Number(creditAgg[0]?.creditNotesTotal ?? 0);
    const lifetimeValue = Math.max(0, Math.round((grossSales - returnsTotal - creditNotesTotal) * 100) / 100);

    return {
      customerId,
      lifetimeValue,
      duePayments: Math.max(0, Math.round(Number(inv?.duePayments ?? 0) * 100) / 100),
      pendingInvoicesCount: Number(inv?.pendingInvoicesCount ?? 0),
      registeredProductsCount: Number(productsAgg[0]?.registeredProductsCount ?? 0),
      serviceCallsCount: Number(serviceCallsAgg[0]?.serviceCallsCount ?? 0),
      totalInvoicesCount: Number(inv?.totalInvoicesCount ?? 0),
      operationalZone: customer.zoneName ?? null,
      operationalArea: customer.mainArea || customer.city || null,
    };
  }

  async getTimeline(
    customerId: string,
    organizationId: string,
    page = 1,
    limit = 20,
  ): Promise<CustomerTimelineResult> {
    const customer = await this.ensureCustomerExists(customerId, organizationId);
    const safePage = Math.max(1, Math.trunc(page));
    const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
    // Bound each source query to page*limit+1 so Postgres never transfers unbounded history while keeping hasMore accurate
    const fetchCap = safePage * safeLimit + 1;

    const [
      activityLogs,
      products,
      invoices,
      payments,
      services,
      followUps,
      documents,
      notes,
    ] = await Promise.all([
      dbConfig.query(
        `SELECT
           l.customer_activity_log_id AS id,
           l.category,
           l.title,
           l.description,
           l.reference_id AS "referenceId",
           l.performed_by AS "performedBy",
           COALESCE(l.performed_by_name, u.full_name) AS "performedByName",
           l.created_date AS "createdDate"
         FROM customer_activity_logs l
         LEFT JOIN users u ON u.user_id = l.performed_by
         WHERE l.organization_id = $1 AND l.customer_id = $2
         ORDER BY l.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<CustomerTimelineItemDto[]>,
      dbConfig.query(
        `SELECT
           cp.customer_product_id AS id,
           cp.product_name AS "productName",
           cp.serial_number AS "serialNumber",
           cp.registration_status AS "registrationStatus",
           cp.created_by AS "createdBy",
           u.full_name AS "createdByName",
           cp.created_date AS "createdDate"
         FROM customer_products cp
         LEFT JOIN users u ON u.user_id = cp.created_by
         WHERE cp.organization_id = $1 AND cp.customer_id = $2 AND cp.is_deleted = FALSE
         ORDER BY cp.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          productName: string;
          serialNumber: string | null;
          registrationStatus: string | null;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
      dbConfig.query(
        `SELECT
           i.invoice_id AS id,
           i.invoice_number AS "invoiceNumber",
           i.grand_total AS "totalAmount",
           i.status,
           i.created_by AS "createdBy",
           u.full_name AS "createdByName",
           i.created_date AS "createdDate"
         FROM invoices i
         LEFT JOIN users u ON u.user_id = i.created_by
         WHERE i.organization_id = $1 AND i.customer_id = $2 AND i.is_deleted = FALSE
         ORDER BY i.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          invoiceNumber: string;
          totalAmount: string | number;
          status: string;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
      dbConfig.query(
        `SELECT
           p.payment_transaction_id AS id,
           p.receipt_number AS "receiptNumber",
           p.total_amount AS amount,
           p.payment_mode AS "paymentMode",
           p.created_by AS "createdBy",
           u.full_name AS "createdByName",
           p.created_date AS "createdDate"
         FROM payment_transactions p
         LEFT JOIN users u ON u.user_id = p.created_by
         WHERE p.organization_id = $1 AND p.customer_id = $2 AND p.is_deleted = FALSE
         ORDER BY p.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          receiptNumber: string | null;
          amount: string | number;
          paymentMode: string | null;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
      dbConfig.query(
        `SELECT
           sr.service_request_id AS id,
           sr.request_number AS "ticketNumber",
           sr.service_type AS "serviceType",
           sr.status,
           sr.created_by AS "createdBy",
           u.full_name AS "createdByName",
           sr.created_date AS "createdDate",
           sr.closure_timestamp AS "completedAt"
         FROM customer_service_requests sr
         LEFT JOIN users u ON u.user_id = sr.created_by
         WHERE sr.organization_id = $1 AND sr.customer_id = $2 AND sr.is_deleted = FALSE
         ORDER BY sr.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          ticketNumber: string | null;
          serviceType: string | null;
          status: string;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
          completedAt: string | number | null;
        }>
      >,
      dbConfig.query(
        `SELECT
           f.follow_up_id AS id,
           f.notes AS subject,
           f.channel AS "followUpType",
           f.status,
           f.created_by AS "createdBy",
           u.full_name AS "createdByName",
           f.created_date AS "createdDate"
         FROM follow_ups f
         LEFT JOIN users u ON u.user_id = f.created_by
         WHERE f.organization_id = $1 AND f.customer_id = $2 AND f.is_deleted = FALSE
         ORDER BY f.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          subject: string | null;
          followUpType: string | null;
          status: string;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
      dbConfig.query(
        `SELECT
           m.media_id AS id,
           m.original_name AS "originalName",
           m.category,
           m.created_by AS "createdBy",
           u.full_name AS "createdByName",
           m.created_date AS "createdDate"
         FROM media_assets m
         LEFT JOIN users u ON u.user_id = m.created_by
         WHERE m.organization_id = $1
           AND m.entity_type = 'customer_document'
           AND m.entity_id = $2
           AND m.is_deleted = FALSE
         ORDER BY m.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          originalName: string | null;
          category: string | null;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
      dbConfig.query(
        `SELECT
           n.customer_note_id AS id,
           n.title,
           n.description,
           n.created_by AS "createdBy",
           COALESCE(n.created_by_name, u.full_name) AS "createdByName",
           n.created_date AS "createdDate"
         FROM customer_notes n
         LEFT JOIN users u ON u.user_id = n.created_by
         WHERE n.organization_id = $1 AND n.customer_id = $2 AND n.is_deleted = FALSE
         ORDER BY n.created_date DESC
         LIMIT $3`,
        [organizationId, customerId, fetchCap],
      ) as Promise<
        Array<{
          id: string;
          title: string | null;
          description: string;
          createdBy: string | null;
          createdByName: string | null;
          createdDate: string | number;
        }>
      >,
    ]);

    // Deduplicate on category:referenceId so explicit customer_activity_logs entries
    // supersede synthesized fallback entries from domain tables.
    const seenKeys = new Set<string>();
    const items: CustomerTimelineItemDto[] = [];

    const pushUnique = (item: CustomerTimelineItemDto) => {
      const dedupeKey = `${item.category}:${item.referenceId ?? item.id}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      items.push({
        ...item,
        createdDate: Number(item.createdDate) || 0,
      });
    };

    for (const log of activityLogs) {
      pushUnique(log);
    }

    if (!seenKeys.has(`profile:${customer.customerId}`) && !seenKeys.has(`profile:${customer.code}`)) {
      pushUnique({
        id: `cust-created-${customer.customerId}`,
        category: 'profile',
        title: 'Customer Created',
        description: `Customer profile ${customer.name} (${customer.code}) registered.`,
        referenceId: customer.code,
        performedBy: customer.createdBy,
        performedByName: await this.resolveUserName(customer.createdBy, organizationId),
        createdDate: Number(customer.createdDate) || 0,
      });
    }

    for (const prod of products) {
      const isRegistered = prod.registrationStatus === 'Completed';
      pushUnique({
        id: `prod-${prod.id}`,
        category: 'product',
        title: isRegistered ? 'Product Registered' : 'Product Added',
        description: `${prod.productName}${prod.serialNumber ? ` (S/N: ${prod.serialNumber})` : ''}`,
        referenceId: prod.id,
        performedBy: prod.createdBy,
        performedByName: prod.createdByName,
        createdDate: Number(prod.createdDate) || 0,
      });
    }

    for (const inv of invoices) {
      pushUnique({
        id: `inv-${inv.id}`,
        category: 'invoice',
        title: 'Sales Invoice Generated',
        description: `${inv.invoiceNumber} · ₹${Number(inv.totalAmount || 0).toLocaleString('en-IN')} (${inv.status})`,
        referenceId: inv.invoiceNumber,
        performedBy: inv.createdBy,
        performedByName: inv.createdByName,
        createdDate: Number(inv.createdDate) || 0,
      });
    }

    for (const pay of payments) {
      pushUnique({
        id: `pay-${pay.id}`,
        category: 'payment',
        title: 'Payment Received',
        description: `${pay.receiptNumber || 'Receipt'} · ₹${Number(pay.amount || 0).toLocaleString('en-IN')}${pay.paymentMode ? ` via ${pay.paymentMode}` : ''}`,
        referenceId: pay.receiptNumber || pay.id,
        performedBy: pay.createdBy,
        performedByName: pay.createdByName,
        createdDate: Number(pay.createdDate) || 0,
      });
    }

    for (const sr of services) {
      const ref = sr.ticketNumber || sr.id;
      if (sr.completedAt) {
        pushUnique({
          id: `sr-done-${sr.id}`,
          category: 'service',
          title: 'Service Completed',
          description: `${ref}${sr.serviceType ? ` · ${sr.serviceType}` : ''}`,
          referenceId: `${ref}:completed`,
          performedBy: sr.createdBy,
          performedByName: sr.createdByName,
          createdDate: Number(sr.completedAt) || Number(sr.createdDate) || 0,
        });
      }
      pushUnique({
        id: `sr-open-${sr.id}`,
        category: 'service',
        title: 'Service Call Created',
        description: `${ref}${sr.serviceType ? ` · ${sr.serviceType}` : ''} (${sr.status})`,
        referenceId: ref,
        performedBy: sr.createdBy,
        performedByName: sr.createdByName,
        createdDate: Number(sr.createdDate) || 0,
      });
    }

    for (const fu of followUps) {
      pushUnique({
        id: `fu-${fu.id}`,
        category: 'follow_up',
        title: 'Follow-up Scheduled',
        description: `${fu.followUpType || 'Follow-up'}${fu.subject ? `: ${fu.subject}` : ''} (${fu.status})`,
        referenceId: fu.id,
        performedBy: fu.createdBy,
        performedByName: fu.createdByName,
        createdDate: Number(fu.createdDate) || 0,
      });
    }

    for (const doc of documents) {
      pushUnique({
        id: `doc-${doc.id}`,
        category: 'document',
        title: 'Customer Document Uploaded',
        description: `${doc.originalName || 'Document'}${doc.category ? ` (${doc.category})` : ''}`,
        referenceId: doc.id,
        performedBy: doc.createdBy,
        performedByName: doc.createdByName,
        createdDate: Number(doc.createdDate) || 0,
      });
    }

    for (const note of notes) {
      pushUnique({
        id: `note-${note.id}`,
        category: 'note',
        title: 'Customer Note Added',
        description: note.title ? `${note.title}: ${note.description}` : note.description,
        referenceId: note.id,
        performedBy: note.createdBy,
        performedByName: note.createdByName,
        createdDate: Number(note.createdDate) || 0,
      });
    }

    items.sort((a, b) => b.createdDate - a.createdDate);
    const totalElements = items.length;
    const offset = (safePage - 1) * safeLimit;
    const paged = items.slice(offset, offset + safeLimit);

    return {
      data: paged,
      page: safePage,
      limit: safeLimit,
      totalElements,
      hasMore: offset + paged.length < totalElements,
    };
  }

  async listNotes(
    customerId: string,
    organizationId: string,
    search?: string,
  ): Promise<CustomerNoteDto[]> {
    await this.ensureCustomerExists(customerId, organizationId);
    const params: Array<string> = [organizationId, customerId];
    let searchClause = '';
    if (search?.trim()) {
      params.push(`%${search.trim()}%`);
      searchClause = ` AND (COALESCE(n.title, '') ILIKE $3 OR n.description ILIKE $3)`;
    }

    const rows = (await dbConfig.query(
      `SELECT
         n.customer_note_id AS id,
         n.customer_id AS "customerId",
         n.title,
         n.description,
         n.created_by AS "createdBy",
         COALESCE(n.created_by_name, u.full_name) AS "createdByName",
         n.updated_by AS "updatedBy",
         n.created_date AS "createdDate",
         n.updated_date AS "updatedDate"
       FROM customer_notes n
       LEFT JOIN users u ON u.user_id = n.created_by
       WHERE n.organization_id = $1
         AND n.customer_id = $2
         AND n.is_deleted = FALSE${searchClause}
       ORDER BY n.created_date DESC`,
      params,
    )) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      customerId: String(r.customerId),
      title: r.title ? String(r.title) : null,
      description: String(r.description ?? ''),
      createdBy: r.createdBy ? String(r.createdBy) : null,
      createdByName: r.createdByName ? String(r.createdByName) : null,
      updatedBy: r.updatedBy ? String(r.updatedBy) : null,
      createdDate: Number(r.createdDate) || 0,
      updatedDate: Number(r.updatedDate) || 0,
    }));
  }

  async createNote(
    customerId: string,
    organizationId: string,
    userId: string,
    input: CreateCustomerNoteInput,
  ): Promise<CustomerNoteDto> {
    await this.ensureCustomerExists(customerId, organizationId);
    const now = unixSeconds();
    const userName = await this.resolveUserName(userId, organizationId);
    const repo = dbConfig.getRepository(CustomerNote);
    const saved = await repo.save(
      repo.create({
        organizationId,
        customerId,
        title: input.title?.trim() || null,
        description: input.description.trim(),
        createdBy: userId || null,
        createdByName: userName,
        updatedBy: userId || null,
        isDeleted: false,
        createdDate: now,
        updatedDate: now,
      }),
    );

    await this.recordActivity({
      organizationId,
      customerId,
      category: 'note',
      title: 'Customer Note Added',
      description: saved.title ? `${saved.title}: ${saved.description}` : saved.description,
      referenceId: saved.customerNoteId,
      performedBy: userId,
      performedByName: userName,
      createdDate: now,
    });

    return {
      id: saved.customerNoteId,
      customerId: saved.customerId,
      title: saved.title,
      description: saved.description,
      createdBy: saved.createdBy,
      createdByName: saved.createdByName,
      updatedBy: saved.updatedBy,
      createdDate: saved.createdDate,
      updatedDate: saved.updatedDate,
    };
  }

  async updateNote(
    customerId: string,
    noteId: string,
    organizationId: string,
    userId: string,
    input: UpdateCustomerNoteInput,
  ): Promise<CustomerNoteDto> {
    await this.ensureCustomerExists(customerId, organizationId);
    const repo = dbConfig.getRepository(CustomerNote);
    const existing = await repo.findOne({
      where: { customerNoteId: noteId, customerId, organizationId, isDeleted: false },
    });
    if (!existing) {
      throw new ApiError('Customers.notes.update', 'Customer note not found');
    }

    if (input.title !== undefined) {
      existing.title = input.title?.trim() || null;
    }
    if (input.description !== undefined) {
      existing.description = input.description.trim();
    }
    existing.updatedBy = userId || null;
    existing.updatedDate = unixSeconds();
    const saved = await repo.save(existing);

    return {
      id: saved.customerNoteId,
      customerId: saved.customerId,
      title: saved.title,
      description: saved.description,
      createdBy: saved.createdBy,
      createdByName: saved.createdByName,
      updatedBy: saved.updatedBy,
      createdDate: saved.createdDate,
      updatedDate: saved.updatedDate,
    };
  }

  async deleteNote(
    customerId: string,
    noteId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ deleted: true; id: string }> {
    await this.ensureCustomerExists(customerId, organizationId);
    const repo = dbConfig.getRepository(CustomerNote);
    const existing = await repo.findOne({
      where: { customerNoteId: noteId, customerId, organizationId, isDeleted: false },
    });
    if (!existing) {
      throw new ApiError('Customers.notes.delete', 'Customer note not found');
    }
    existing.isDeleted = true;
    existing.updatedBy = userId || null;
    existing.updatedDate = unixSeconds();
    await repo.save(existing);
    return { deleted: true, id: noteId };
  }
}
