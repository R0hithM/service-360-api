import { Request, Response, Router } from 'express';
import { dbConfig } from '../../config/db';
import { CustomerSparePart } from '../../models/entities/customer-spare-part';
import { Customer } from '../../models/entities/customer';

const router = Router();

function getOrgId(res: Response, req: Request): string {
  return res.locals.user?.organizationId || req.headers['x-organization-id'] as string || '69fcc13f-7399-44f6-a17d-edd409bf5a3e';
}

function getUserId(res: Response): string | null {
  return res.locals.user?.userId || null;
}

const isUuid = (val?: string | null): boolean =>
  Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val).trim()));

async function resolveCustomerUuid(idOrCode: string): Promise<{ customerId: string; orgId?: string }> {
  try {
    const custRepo = dbConfig.getRepository(Customer);
    if (isUuid(idOrCode)) {
      const found = await custRepo.findOne({ where: { customerId: idOrCode } });
      if (found) return { customerId: found.customerId, orgId: found.organizationId };
      return { customerId: idOrCode };
    }
    const found = await custRepo.findOne({ where: { code: idOrCode } });
    if (found) return { customerId: found.customerId, orgId: found.organizationId };
  } catch {}
  return { customerId: idOrCode };
}

/**
 * GET /api/customer-spares/customer/:customerId
 * Get all spare parts purchased/installed for a customer
 */
router.get('/customer/:customerId', async (req: Request, res: Response) => {
  try {
    const defaultOrg = getOrgId(res, req);
    const { customerId: idOrCode } = req.params;
    const resolved = await resolveCustomerUuid(idOrCode);
    const targetCustId = resolved.customerId;

    if (!isUuid(targetCustId)) {
      // If neither the parameter nor the resolved customer has a valid UUID, return empty array
      res.json([]);
      return;
    }

    const repo = dbConfig.getRepository(CustomerSparePart);
    const items = await repo.find({
      where: { customerId: targetCustId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });
    res.json(items.map((i) => ({ ...i, id: i.customerSparePartId })));
  } catch (err: unknown) {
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
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let item = null;
    if (isUuid(id)) {
      item = await repo.findOne({
        where: { customerSparePartId: id, isDeleted: false },
      });
    }
    if (!item) {
      item = await repo.findOne({
        where: { partCode: id, isDeleted: false },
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

    const resolved = await resolveCustomerUuid(rawCustId);
    const effOrgId = resolved.orgId || tokenOrg;
    const effCustId = resolved.customerId;

    // Check if spare is already mapped to this customer product to prevent duplicate rows
    if (isUuid(customerProductId) && partName) {
      const existing = await repo.findOne({
        where: {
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

    const nowEpoch = Math.floor(Date.now() / 1000);
    const item = repo.create({
      organizationId: effOrgId,
      customerId: effCustId,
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
    const userId = getUserId(res);
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let existing = null;
    if (isUuid(id)) {
      existing = await repo.findOne({
        where: { customerSparePartId: id, isDeleted: false },
      });
    }
    if (!existing) {
      existing = await repo.findOne({
        where: { partCode: id, isDeleted: false },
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
    const userId = getUserId(res);
    const { id } = req.params;
    const repo = dbConfig.getRepository(CustomerSparePart);

    let existing = null;
    if (isUuid(id)) {
      existing = await repo.findOne({
        where: { customerSparePartId: id, isDeleted: false },
      });
    }
    if (!existing) {
      existing = await repo.findOne({
        where: { partCode: id, isDeleted: false },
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
