import { NextFunction, Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Customer } from '../../models/entities/customer';
import { requireOrgId, resolveTenantCustomer } from '../../utils/tenant-context';

const router = Router();

function getOrgId(res: Response, _req?: Request): string {
  return requireOrgId(res);
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

/**
 * GET /api/customer-spares/overview
 * Lightweight KPIs for Service Parts Tracker overview cards.
 */
router.get('/overview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const orgId = getOrgId(res, req);
    const rows = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status IN ('Due for Replacement', 'Upcoming Due'))::int AS "dueOrUpcoming",
         COUNT(*) FILTER (WHERE status = 'Overdue')::int AS overdue,
         COUNT(*) FILTER (WHERE status = 'Replacement Completed')::int AS completed
       FROM customer_spare_parts
       WHERE organization_id = $1 AND is_deleted = FALSE`,
      [orgId],
    )) as Array<{ total: number; dueOrUpcoming: number; overdue: number; completed: number }>;
    const row = rows[0] ?? { total: 0, dueOrUpcoming: 0, overdue: 0, completed: 0 };
    res.json({
      success: true,
      data: {
        total: Number(row.total || 0),
        dueOrUpcoming: Number(row.dueOrUpcoming || 0),
        overdue: Number(row.overdue || 0),
        completed: Number(row.completed || 0),
      },
    });
  } catch (err: unknown) {
    if (err instanceof ApiError) return next(err);
    next(new ApiError('CustomerSpares.overview', err instanceof Error ? err.message : String(err)));
  }
});

/**
 * GET /api/customer-spares
 * Organization-wide Service Parts Tracker feed across Onboarded, Service Guest, and Walk-in buyers.
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const {
      customerType = 'all',
      sourceType = 'all',
      mappingType = 'all',
      status = 'all',
      search = '',
      fromDate = '',
      toDate = '',
      page = '1',
      limit = '500',
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(1000, Math.max(1, parseInt(limit, 10) || 500));

    const params: unknown[] = [orgId];
    const conditions: string[] = [
      'csp.organization_id = $1',
      'csp.is_deleted = false',
    ];

    if (customerType && customerType !== 'all') {
      const normalized = customerType.toLowerCase();
      if (normalized === 'onboarded') {
        conditions.push(`(COALESCE(csp.customer_type, CASE WHEN csp.customer_id IS NULL THEN 'Walk-in' WHEN c.is_guest THEN 'Service Guest' ELSE 'Onboarded' END) = 'Onboarded')`);
      } else if (normalized === 'guest' || normalized === 'walkin') {
        conditions.push(`(COALESCE(csp.customer_type, CASE WHEN csp.customer_id IS NULL THEN 'Walk-in' WHEN c.is_guest THEN 'Service Guest' ELSE 'Onboarded' END) IN ('Service Guest', 'Walk-in'))`);
      }
    }

    if (sourceType && sourceType !== 'all') {
      params.push(sourceType);
      conditions.push(`csp.source_type = $${params.length}`);
    }

    if (mappingType && mappingType !== 'all') {
      params.push(mappingType);
      conditions.push(`csp.mapping_type = $${params.length}`);
    }

    if (status && status !== 'all') {
      params.push(status);
      conditions.push(`csp.status = $${params.length}`);
    }

    if (fromDate) {
      params.push(fromDate);
      conditions.push(`csp.sale_date >= $${params.length}`);
    }

    if (toDate) {
      params.push(toDate);
      conditions.push(`csp.sale_date <= $${params.length}`);
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      const idx = params.length;
      conditions.push(`(
        csp.part_name ILIKE $${idx}
        OR COALESCE(csp.part_code, '') ILIKE $${idx}
        OR COALESCE(csp.sku, '') ILIKE $${idx}
        OR COALESCE(csp.invoice_number, '') ILIKE $${idx}
        OR COALESCE(csp.customer_name, c.name, '') ILIKE $${idx}
        OR COALESCE(csp.customer_phone, c.phone, '') ILIKE $${idx}
        OR COALESCE(csp.parent_product_name, cp.product_name, '') ILIKE $${idx}
        OR COALESCE(csr.request_number, '') ILIKE $${idx}
      )`);
    }

    const whereClause = conditions.join(' AND ');

    const rows = await dbConfig.query(
      `
      SELECT
        csp.customer_spare_part_id AS id,
        csp.customer_spare_part_id AS "customerSparePartId",
        csp.organization_id AS "organizationId",
        csp.customer_id AS "customerId",
        c.code AS "customerCode",
        COALESCE(csp.customer_name, c.name, 'Walk-in Customer') AS "customerName",
        COALESCE(csp.customer_phone, c.phone) AS "customerPhone",
        COALESCE(csp.customer_address, c.address, c.address_area) AS "customerAddress",
        COALESCE(
          csp.customer_type,
          CASE
            WHEN csp.customer_id IS NULL THEN 'Walk-in'
            WHEN c.is_guest = true THEN 'Service Guest'
            ELSE 'Onboarded'
          END
        ) AS "customerType",
        COALESCE(csp.source_type, 'direct_sale') AS "sourceType",
        csp.service_request_id AS "serviceRequestId",
        csr.request_number AS "serviceRequestNumber",
        csp.spare_part_id AS "sparePartId",
        csp.sales_order_id AS "salesOrderId",
        csp.sales_order_item_id AS "salesOrderItemId",
        csp.invoice_number AS "invoiceNumber",
        csp.part_name AS "partName",
        csp.part_code AS "partCode",
        csp.sku AS "sku",
        csp.part_category AS "partCategory",
        csp.quantity AS "quantity",
        csp.unit_price AS "unitPrice",
        csp.total_price AS "totalPrice",
        csp.customer_product_id AS "customerProductId",
        COALESCE(csp.parent_product_name, cp.product_name) AS "parentProductName",
        csp.warranty_months AS "warrantyMonths",
        csp.mapping_type AS "mappingType",
        csp.sale_date AS "saleDate",
        csp.replacement_due_date AS "replacementDueDate",
        csp.status AS "status",
        csp.technician_id AS "technicianId",
        csp.technician_name AS "technicianName",
        csp.notes AS "notes",
        csp.created_date AS "createdDate",
        csp.updated_date AS "updatedDate"
      FROM customer_spare_parts csp
      LEFT JOIN customers c
        ON c.customer_id = csp.customer_id AND c.is_deleted = false
      LEFT JOIN customer_products cp
        ON cp.customer_product_id = csp.customer_product_id AND cp.is_deleted = false
      LEFT JOIN customer_service_requests csr
        ON csr.service_request_id = csp.service_request_id AND csr.is_deleted = false
      WHERE ${whereClause}
      ORDER BY csp.created_date DESC, csp.sale_date DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `,
      [...params, limitNum, (pageNum - 1) * limitNum]
    );

    const normalized = rows.map((r: Record<string, unknown>) => ({
      ...r,
      unitPrice: r.unitPrice !== null && r.unitPrice !== undefined ? Number(r.unitPrice) : null,
      salePrice: r.unitPrice !== null && r.unitPrice !== undefined ? Number(r.unitPrice) : null,
      totalPrice: r.totalPrice !== null && r.totalPrice !== undefined ? Number(r.totalPrice) : null,
      quantity: Number(r.quantity || 1),
      createdDate: Number(r.createdDate || 0),
      updatedDate: Number(r.updatedDate || 0),
    }));

    res.json({
      success: true,
      data: normalized,
      total: normalized.length,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/customer-spares/customer/:customerId
 * Get all spare parts purchased/installed for a customer
 */
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const defaultOrg = getOrgId(res, req);
    const { customerId: idOrCode } = req.params;
    const targetCustId = await resolveTenantCustomer(idOrCode, defaultOrg, { allowBlank: true });

    if (!targetCustId || !isUuid(targetCustId)) {
      // If neither the parameter nor the resolved customer has a valid UUID, return empty array
      res.json([]);
      return;
    }

    const repo = dbConfig.getRepository(CustomerSparePart);
    const items = await repo.find({
      where: { organizationId: defaultOrg, customerId: targetCustId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    const spareIds = Array.from(
      new Set(items.map((i) => i.sparePartId).filter((id): id is string => Boolean(id))),
    );
    const spareTaxMap = new Map<string, { gstRate: number; hsn: string | null }>();
    if (spareIds.length > 0 && dbConfig.isInitialized) {
      try {
        const taxRows = (await dbConfig.query(
          `SELECT sp.spare_part_id AS id,
                  COALESCE(t.rate, 0)::numeric AS rate,
                  sp.hsn AS hsn
           FROM spare_parts sp
           LEFT JOIN taxes t ON t.tax_id = sp.tax_id
           WHERE sp.organization_id = $1 AND sp.spare_part_id = ANY($2::uuid[])`,
          [defaultOrg, spareIds],
        )) as Array<{ id: string; rate: string | number; hsn: string | null }>;
        for (const tr of taxRows) {
          const parsed = Number(tr.rate ?? 0);
          spareTaxMap.set(tr.id, {
            gstRate: Number.isFinite(parsed) && parsed > 0 ? parsed : 0,
            hsn: tr.hsn ?? null,
          });
        }
      } catch {
        // default 0%
      }
    }

    res.json(
      items.map((i) => {
        const masterMeta = i.sparePartId ? spareTaxMap.get(i.sparePartId) : undefined;
        const storedGst = Number(i.gstRate ?? 0);
        const resolvedGst =
          storedGst > 0 ? storedGst : (masterMeta?.gstRate ?? 0);
        const resolvedHsn = i.hsnCode || masterMeta?.hsn || undefined;
        return {
          ...i,
          id: i.customerSparePartId,
          gstRate: resolvedGst,
          hsn: resolvedHsn,
          hsnCode: resolvedHsn,
          isCovered: Boolean(i.isCovered),
          coverageType: i.coverageType ?? null,
        };
      }),
    );
  } catch (err: unknown) {
    if (err instanceof ApiError) {
      res.status(err.statusCode).json({ success: false, message: err.message });
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/customer-spares/:id
 * Get single spare part record
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let item = null;
    if (isUuid(id)) {
      item = await repo.findOne({
        where: { organizationId: orgId, customerSparePartId: id, isDeleted: false },
      });
    }
    if (!item) {
      item = await repo.findOne({
        where: { organizationId: orgId, partCode: id, isDeleted: false },
      });
    }

    if (!item) {
      res.status(404).json({ success: false, message: 'Spare part record not found' });
      return;
    }

    res.json({ ...item, id: item.customerSparePartId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/customer-spares
 * Register a new spare part under a customer
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const tokenOrg = getOrgId(res, req);
    const userId = getUserId(res);
    const repo = dbConfig.getRepository(CustomerSparePart);

    const {
      customerId: rawCustId,
      customerName,
      customerPhone,
      customerAddress,
      customerType,
      sourceType,
      serviceRequestId,
      customerProductId,
      salesOrderItemId,
      sparePartId,
      salesOrderId,
      invoiceNumber,
      partName,
      partCode,
      sku,
      partCategory = 'General',
      quantity = 1,
      salePrice,
      unitPrice,
      totalPrice,
      saleDate,
      replacementDueDate,
      status = 'Installed',
      technicianId,
      technicianName,
      warrantyMonths,
      mappingType = 'DIRECT_SALE',
      parentProductName,
      notes,
    } = req.body;

    const effOrgId = tokenOrg;
    const effCustId = await resolveTenantCustomer(rawCustId, tokenOrg, { allowBlank: true });

    const cleanCustName = String(customerName || '').trim();
    const cleanCustPhone = String(customerPhone || '').trim();
    const hasDocRef = Boolean(
      String(invoiceNumber || '').trim() || isUuid(salesOrderId) || isUuid(serviceRequestId)
    );
    if (!effCustId && !cleanCustName && !cleanCustPhone && !hasDocRef) {
      res.status(400).json({
        success: false,
        message: 'Either customerId, walk-in buyer name/phone, or an invoice/service identifier is required',
      });
      return;
    }

    // Idempotency check for sales order line items
    if (isUuid(salesOrderItemId)) {
      const existingLine = await repo.findOne({
        where: { organizationId: effOrgId, salesOrderItemId, isDeleted: false },
      });
      if (existingLine) {
        res.status(200).json({ ...existingLine, id: existingLine.customerSparePartId });
        return;
      }
    }

    // Check if spare is already mapped to this customer product to prevent duplicate rows
    if (effCustId && isUuid(customerProductId) && partName) {
      const existing = await repo.findOne({
        where: {
          organizationId: effOrgId,
          customerId: effCustId,
          customerProductId,
          partName: String(partName).trim(),
          isDeleted: false,
        },
      });
      if (existing) {
        res.status(200).json({ ...existing, id: existing.customerSparePartId });
        return;
      }
    }

    // Support strict NULL price for bundled/mapped components (not separately sold items)
    const effUnitPrice =
      unitPrice !== undefined
        ? unitPrice === null ? null : Number(unitPrice)
        : salePrice !== undefined && salePrice !== null
          ? Number(salePrice)
          : null;
    const effQty = Math.max(1, Number(quantity) || 1);
    const effTotal =
      totalPrice !== undefined
        ? totalPrice === null ? null : Number(totalPrice)
        : effUnitPrice !== null
          ? effUnitPrice * effQty
          : null;

    const effCustomerType: 'Onboarded' | 'Service Guest' | 'Walk-in' =
      customerType === 'Service Guest' || customerType === 'Walk-in' || customerType === 'Onboarded'
        ? customerType
        : effCustId
          ? 'Onboarded'
          : 'Walk-in';

    const nowEpoch = Math.floor(Date.now() / 1000);
    const item = repo.create({
      organizationId: effOrgId,
      customerId: effCustId,
      customerName: customerName ? String(customerName).trim() : null,
      customerPhone: customerPhone ? String(customerPhone).trim() : null,
      customerAddress: customerAddress ? String(customerAddress).trim() : null,
      customerType: effCustomerType,
      sourceType: sourceType || 'direct_sale',
      serviceRequestId: isUuid(serviceRequestId) ? serviceRequestId : null,
      customerProductId: isUuid(customerProductId) ? customerProductId : null,
      salesOrderItemId: isUuid(salesOrderItemId) ? salesOrderItemId : null,
      sparePartId: isUuid(sparePartId) ? sparePartId : null,
      salesOrderId: isUuid(salesOrderId) ? salesOrderId : null,
      invoiceNumber: invoiceNumber || null,
      partName: partName || 'Spare Part',
      partCode: partCode || sku || `SPT-${Math.floor(1000 + Math.random() * 9000)}`,
      sku: sku || partCode || null,
      partCategory,
      quantity: effQty,
      unitPrice: effUnitPrice,
      totalPrice: effTotal,
      saleDate: saleDate || new Date().toISOString().split('T')[0],
      replacementDueDate: replacementDueDate || null,
      warrantyMonths: warrantyMonths !== undefined && warrantyMonths !== null ? Number(warrantyMonths) : null,
      mappingType: mappingType || 'DIRECT_SALE',
      parentProductName: parentProductName || null,
      status,
      technicianId: isUuid(technicianId) ? technicianId : null,
      technicianName: technicianName || null,
      notes: notes || null,
      createdDate: nowEpoch,
      updatedDate: nowEpoch,
      createdBy: isUuid(userId) ? userId : null,
      updatedBy: isUuid(userId) ? userId : null,
    });

    const saved = await repo.save(item);
    res.status(201).json({ ...saved, id: saved.customerSparePartId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * PUT /api/customer-spares/:id
 * Update spare part record (status, notes, due date, price, quantity)
 */
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let existing = null;
    if (isUuid(id)) {
      existing = await repo.findOne({
        where: { organizationId: orgId, customerSparePartId: id, isDeleted: false },
      });
    }
    if (!existing) {
      existing = await repo.findOne({
        where: { organizationId: orgId, partCode: id, isDeleted: false },
      });
    }

    if (!existing) {
      res.status(404).json({ success: false, message: 'Spare part record not found' });
      return;
    }

    const {
      partName,
      partCategory,
      partCode,
      sku,
      quantity,
      salePrice,
      unitPrice,
      totalPrice,
      saleDate,
      replacementDueDate,
      status,
      technicianId,
      technicianName,
      notes,
    } = req.body;

    if (partName) existing.partName = partName;
    if (partCategory) existing.partCategory = partCategory;
    if (partCode) existing.partCode = partCode;
    if (sku) existing.sku = sku;
    if (quantity !== undefined) existing.quantity = Math.max(1, Number(quantity) || 1);
    if (unitPrice !== undefined) {
      existing.unitPrice = unitPrice === null ? null : Number(unitPrice);
    } else if (salePrice !== undefined) {
      existing.unitPrice = salePrice === null ? null : Number(salePrice);
    }
    if (totalPrice !== undefined) {
      existing.totalPrice = totalPrice === null ? null : Number(totalPrice);
    } else if (quantity !== undefined || unitPrice !== undefined || salePrice !== undefined) {
      existing.totalPrice = existing.unitPrice !== null ? existing.unitPrice * existing.quantity : null;
    }
    if (saleDate) existing.saleDate = saleDate;
    if (replacementDueDate !== undefined) existing.replacementDueDate = replacementDueDate;
    if (status) existing.status = status;
    if (technicianId !== undefined) existing.technicianId = isUuid(technicianId) ? technicianId : null;
    if (technicianName !== undefined) existing.technicianName = technicianName;
    if (notes !== undefined) existing.notes = notes;

    existing.updatedDate = Math.floor(Date.now() / 1000);
    existing.updatedBy = isUuid(userId) ? userId : null;

    const saved = await repo.save(existing);
    res.json({ ...saved, id: saved.customerSparePartId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * DELETE /api/customer-spares/:id
 * Soft delete spare part
 */
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const userId = getUserId(res);
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let existing = null;
    if (isUuid(id)) {
      existing = await repo.findOne({
        where: { organizationId: orgId, customerSparePartId: id, isDeleted: false },
      });
    }
    if (!existing) {
      existing = await repo.findOne({
        where: { organizationId: orgId, partCode: id, isDeleted: false },
      });
    }

    if (!existing) {
      res.status(404).json({ success: false, message: 'Spare part not found' });
      return;
    }

    existing.isDeleted = true;
    existing.updatedDate = Math.floor(Date.now() / 1000);
    existing.updatedBy = isUuid(userId) ? userId : null;
    await repo.save(existing);

    res.json({ success: true, message: 'Spare part deleted' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

export default router;
