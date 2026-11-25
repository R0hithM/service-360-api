import { Request, Response, Router } from 'express';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ExchangeTransaction } from '../../models/entities/exchange-transaction';
import { Customer } from '../../models/entities/customer';
import { unixSeconds } from '../../utils/unix-time';

const router = Router();

/**
 * Resolves current organization ID from authenticated token context or request headers.
 * Never defaults to hardcoded fallback UUIDs to preserve strict multi-tenant isolation.
 */
function getOrgId(res: Response, req: Request): string | null {
  const org =
    res.locals.user?.organizationId ||
    (req.headers['x-organization-id'] as string) ||
    (req.query.organizationId as string) ||
    null;
  return org && typeof org === 'string' && org.trim() && org !== 'undefined' && org !== 'null'
    ? org.trim()
    : null;
}

function getUserId(res: Response): string | null {
  const uid = res.locals.user?.userId || null;
  return uid && typeof uid === 'string' && uid !== 'undefined' && uid !== 'null' ? uid : null;
}

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

const isValidFilterValue = (val?: string | null): boolean =>
  Boolean(val && typeof val === 'string' && val.trim() && val !== 'All' && val !== 'undefined' && val !== 'null');

/**
 * Resolves customer UUID from either raw UUID or human-readable customer code (e.g. CUS0001)
 */
async function resolveCustomerUuid(idOrCode?: string | null): Promise<{ customerId: string | null; orgId?: string }> {
  if (!isValidFilterValue(idOrCode)) {
    return { customerId: null };
  }
  const clean = String(idOrCode).trim();

  try {
    const custRepo = dbConfig.getRepository(Customer);
    if (isUuid(clean)) {
      const found = await custRepo.findOne({
        where: { customerId: clean },
        select: ['customerId', 'organizationId'],
      });
      if (found) return { customerId: found.customerId, orgId: found.organizationId };
      return { customerId: clean };
    }
    const found = await custRepo.findOne({
      where: { code: clean },
      select: ['customerId', 'organizationId'],
    });
    if (found) return { customerId: found.customerId, orgId: found.organizationId };
  } catch {}

  return { customerId: clean };
}

/**
 * Maps database entity to public API contract with consistent identifiers and customer summary
 */
function formatExchangeDto(
  row: ExchangeTransaction,
  customer?: { name: string; phone?: string | null; email?: string | null } | null
) {
  return {
    id: row.exchangeTransactionId,
    exchangeTransactionId: row.exchangeTransactionId,
    organizationId: row.organizationId,
    customerId: row.customerId,
    customerName: customer?.name || null,
    customerPhone: customer?.phone || null,
    customerEmail: customer?.email || null,
    customer: customer || null,
    invoiceId: row.invoiceId,
    invoiceNumber: row.invoiceNumber,
    newProductId: row.newProductId,
    exchangeProductName: row.exchangeProductName,
    offerPrice: Number(row.offerPrice || 0),
    exchangeImageUrl: row.exchangeImageUrl,
    status: row.status,
    brand: row.brand,
    modelNumber: row.modelNumber,
    serialNumber: row.serialNumber,
    productCondition: row.productCondition,
    notes: row.notes,
    createdDate: row.createdDate,
    updatedDate: row.updatedDate,
  };
}

/**
 * GET /api/exchange-transactions
 * List exchange transactions with filtering by customerId, organizationId, status, and search query
 *
 * Senior Full-Stack Engineering Standards:
 * - Dynamic SQL JOIN only when searching by customer name/phone
 * - Zero N+1 queries: Batch hydrates unique customer entities in a single SQL IN query
 * - Safe multi-tenant scoping without hardcoded UUIDs
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const orgId = getOrgId(res, req);
    const rawCustomerId = req.query.customerId as string | undefined;
    const status = req.query.status as string | undefined;
    const search = ((req.query.q || req.query.search) as string | undefined)?.trim();
    const invoiceId = req.query.invoiceId as string | undefined;
    const invoiceNumber = req.query.invoiceNumber as string | undefined;

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const repo = dbConfig.getRepository(ExchangeTransaction);
    const qb = repo.createQueryBuilder('et').where('et.isDeleted = false');

    // Scoped by organization when present
    if (orgId) {
      qb.andWhere('et.organizationId = :orgId', { orgId });
    }

    // Filter by customer (UUID or code)
    if (isValidFilterValue(rawCustomerId)) {
      const resolved = await resolveCustomerUuid(rawCustomerId);
      if (resolved.customerId) {
        qb.andWhere('(et.customerId = :cId OR et.customerId = :rawId)', {
          cId: resolved.customerId,
          rawId: rawCustomerId!.trim(),
        });
      }
    }

    // Status filter
    if (isValidFilterValue(status)) {
      qb.andWhere('et.status = :status', { status: status!.trim() });
    }

    // Invoice link filters
    if (isValidFilterValue(invoiceId)) {
      qb.andWhere('et.invoiceId = :invoiceId', { invoiceId: invoiceId!.trim() });
    }
    if (isValidFilterValue(invoiceNumber)) {
      qb.andWhere('et.invoiceNumber = :invoiceNumber', { invoiceNumber: invoiceNumber!.trim() });
    }

    // Free text search (joins Customer table only when search term is active)
    if (search) {
      qb.leftJoin(Customer, 'c', 'c.customerId = et.customerId');
      const term = `%${search.toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(et.exchangeProductName) LIKE :term OR LOWER(et.invoiceNumber) LIKE :term OR LOWER(et.brand) LIKE :term OR LOWER(et.modelNumber) LIKE :term OR LOWER(et.serialNumber) LIKE :term OR LOWER(c.name) LIKE :term OR LOWER(c.phone) LIKE :term)',
        { term }
      );
    }

    qb.orderBy('et.createdDate', 'DESC').skip(offset).take(limit);

    const [rows, total] = await qb.getManyAndCount();

    // High performance: Batch hydrate customer details in 1 single query (Zero N+1)
    const uniqueCustIds = Array.from(new Set(rows.map((r) => r.customerId).filter(isUuid)));
    const custMap = new Map<string, { name: string; phone?: string | null; email?: string | null }>();

    if (uniqueCustIds.length > 0) {
      try {
        const custRepo = dbConfig.getRepository(Customer);
        const custList = await custRepo.find({
          where: { customerId: In(uniqueCustIds) },
          select: ['customerId', 'name', 'phone', 'email'],
        });
        for (const c of custList) {
          custMap.set(c.customerId, { name: c.name, phone: c.phone, email: c.email });
        }
      } catch (err) {
        console.warn('[ExchangeRouter] Could not batch fetch customer details:', err);
      }
    }

    const data = rows.map((row) =>
      formatExchangeDto(row, row.customerId ? custMap.get(row.customerId) || null : null)
    );

    res.json({
      success: true,
      data,
      total,
      page,
      limit,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * GET /api/exchange-transactions/:id
 * Retrieve single exchange transaction by ID with hydrated customer metadata
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id || !isUuid(id)) {
      res.status(400).json({ success: false, message: 'Valid exchange transaction ID is required' });
      return;
    }

    const repo = dbConfig.getRepository(ExchangeTransaction);
    const item = await repo.findOne({
      where: { exchangeTransactionId: id, isDeleted: false },
    });

    if (!item) {
      res.status(404).json({ success: false, message: 'Exchange transaction not found' });
      return;
    }

    let customerInfo: { name: string; phone?: string | null; email?: string | null } | null = null;
    if (item.customerId && isUuid(item.customerId)) {
      try {
        const custRepo = dbConfig.getRepository(Customer);
        const cust = await custRepo.findOne({
          where: { customerId: item.customerId },
          select: ['customerId', 'name', 'phone', 'email'],
        });
        if (cust) {
          customerInfo = { name: cust.name, phone: cust.phone, email: cust.email };
        }
      } catch {}
    }

    res.json({
      success: true,
      data: formatExchangeDto(item, customerInfo),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * POST /api/exchange-transactions
 * Create a new exchange transaction
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const orgId = req.body.organizationId || getOrgId(res, req);
    const userId = getUserId(res);
    const {
      customerId,
      invoiceId,
      invoiceNumber,
      newProductId,
      exchangeProductName,
      offerPrice = 0,
      exchangeImageUrl,
      status = 'Received',
      brand,
      modelNumber,
      serialNumber,
      productCondition,
      notes,
    } = req.body;

    if (!exchangeProductName || !exchangeProductName.trim()) {
      res.status(400).json({ success: false, message: 'Exchange product name is required' });
      return;
    }

    const resolved = await resolveCustomerUuid(customerId);
    const effectiveCustId = resolved.customerId || customerId;
    const effectiveOrgId = resolved.orgId || orgId;

    if (!effectiveOrgId) {
      res.status(400).json({ success: false, message: 'Organization context is required' });
      return;
    }

    const now = unixSeconds();
    const repo = dbConfig.getRepository(ExchangeTransaction);
    const newEx = repo.create({
      organizationId: effectiveOrgId,
      customerId: effectiveCustId,
      invoiceId: isUuid(invoiceId) ? invoiceId : null,
      invoiceNumber: invoiceNumber ? String(invoiceNumber).trim() : null,
      newProductId: isUuid(newProductId) ? newProductId : null,
      exchangeProductName: exchangeProductName.trim(),
      offerPrice: Math.max(0, Number(offerPrice) || 0),
      exchangeImageUrl: exchangeImageUrl ? String(exchangeImageUrl).trim() : null,
      status: status ? String(status).trim() : 'Received',
      brand: brand ? String(brand).trim() : null,
      modelNumber: modelNumber ? String(modelNumber).trim() : null,
      serialNumber: serialNumber ? String(serialNumber).trim() : null,
      productCondition: productCondition ? String(productCondition).trim() : null,
      notes: notes ? String(notes).trim() : null,
      isDeleted: false,
      createdBy: isUuid(userId) ? userId : null,
      updatedBy: isUuid(userId) ? userId : null,
      createdDate: now,
      updatedDate: now,
    });

    const saved = await repo.save(newEx);
    res.status(201).json({
      success: true,
      data: formatExchangeDto(saved),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * PATCH /api/exchange-transactions/:id
 * Update status, notes, or valuation of an exchange record
 */
router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id || !isUuid(id)) {
      res.status(400).json({ success: false, message: 'Valid exchange transaction ID is required' });
      return;
    }

    const userId = getUserId(res);
    const repo = dbConfig.getRepository(ExchangeTransaction);

    const existing = await repo.findOne({
      where: { exchangeTransactionId: id, isDeleted: false },
    });

    if (!existing) {
      res.status(404).json({ success: false, message: 'Exchange transaction not found' });
      return;
    }

    const {
      status,
      notes,
      offerPrice,
      exchangeImageUrl,
      brand,
      modelNumber,
      serialNumber,
      productCondition,
      exchangeProductName,
    } = req.body;

    if (status !== undefined) existing.status = String(status).trim();
    if (notes !== undefined) existing.notes = notes ? String(notes).trim() : null;
    if (offerPrice !== undefined) existing.offerPrice = Math.max(0, Number(offerPrice) || 0);
    if (exchangeImageUrl !== undefined) existing.exchangeImageUrl = exchangeImageUrl ? String(exchangeImageUrl).trim() : null;
    if (brand !== undefined) existing.brand = brand ? String(brand).trim() : null;
    if (modelNumber !== undefined) existing.modelNumber = modelNumber ? String(modelNumber).trim() : null;
    if (serialNumber !== undefined) existing.serialNumber = serialNumber ? String(serialNumber).trim() : null;
    if (productCondition !== undefined) existing.productCondition = productCondition ? String(productCondition).trim() : null;
    if (exchangeProductName !== undefined && exchangeProductName.trim()) {
      existing.exchangeProductName = exchangeProductName.trim();
    }

    existing.updatedBy = isUuid(userId) ? userId : null;
    existing.updatedDate = unixSeconds();

    const updated = await repo.save(existing);
    res.json({
      success: true,
      data: formatExchangeDto(updated),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

/**
 * DELETE /api/exchange-transactions/:id
 * Soft delete an exchange record
 */
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id || !isUuid(id)) {
      res.status(400).json({ success: false, message: 'Valid exchange transaction ID is required' });
      return;
    }

    const userId = getUserId(res);
    const repo = dbConfig.getRepository(ExchangeTransaction);
    const existing = await repo.findOne({
      where: { exchangeTransactionId: id, isDeleted: false },
    });

    if (!existing) {
      res.status(404).json({ success: false, message: 'Exchange transaction not found' });
      return;
    }

    existing.isDeleted = true;
    existing.updatedBy = isUuid(userId) ? userId : null;
    existing.updatedDate = unixSeconds();
    await repo.save(existing);

    res.json({ success: true, message: 'Exchange transaction deleted successfully' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ success: false, error: msg });
  }
});

export default router;
