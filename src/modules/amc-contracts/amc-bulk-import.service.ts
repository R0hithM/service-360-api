import { Service } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { AmcPlan } from '../../models/entities/amc-plan';
import {
  CustomerAmcContract,
  type AmcContractStatus,
} from '../../models/entities/customer-amc-contract';
import { CustomerProduct } from '../../models/entities/customer-product';
import { Product } from '../../models/entities/product';
import { unixSeconds } from '../../utils/unix-time';
import {
  DEFAULT_IMPORT_SOURCE,
  IMPORT_BATCH_SIZE,
  chunkArray,
  cleanCsvText,
  normalizeIsoDate,
  normalizeLookupKey,
  normalizeOptionalPhone,
  parseIstDateToEpochSeconds,
} from '../imports/csv-import.utils';

export const amcBulkImportRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalCustomerRef: z.string().max(120).optional().nullable(),
  externalSr: z.string().max(120).optional().nullable(),
  customerName: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  productName: z.string().max(255).optional().nullable(),
  serialId: z.string().max(120).optional().nullable(),
  startDate: z.string().max(50).optional().nullable(),
  endDate: z.string().max(50).optional().nullable(),
  durationYears: z.string().max(30).optional().nullable(),
  serviceFrequency: z.string().max(60).optional().nullable(),
  amount: z.string().max(40).optional().nullable(),
  contractStatus: z.string().max(50).optional().nullable(),
  moduleType: z.string().max(60).optional().nullable(),
  recommendedPlan: z.string().max(150).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
});

export const amcBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(amcBulkImportRowSchema).min(1).max(5000),
});

export type AmcBulkImportBody = z.infer<typeof amcBulkImportBodySchema>;

export interface AmcBulkImportError {
  rowNum: number;
  externalRef: string | null;
  customerName: string | null;
  productName: string | null;
  reason: string;
}

export interface AmcBulkImportResult {
  mode: 'dry_run' | 'commit';
  total: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  activeCount: number;
  expiredCount: number;
  warrantyCount: number;
  paidServiceCount: number;
  skipped: number;
  errors: AmcBulkImportError[];
}

interface ResolvedAmcRow {
  rowNum: number;
  cpExternalRef: string;
  amcExternalRef: string;
  existingCpId: string | null;
  existingAmcId: string | null;
  customerId: string;
  productId: string;
  productName: string;
  serialNumber: string | null;
  startDate: string;
  endDate: string | null;
  createdDate: number;
  amount: number;
  totalVisits: number;
  moduleKind: 'amc' | 'warranty' | 'paid_service';
  amcPlanId: string | null;
  status: AmcContractStatus;
  notes: string | null;
}

function parseAmount(raw: string | null | undefined): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

function parseVisits(rawFreq: string | null | undefined, rawDuration: string | null | undefined): number {
  const f = cleanCsvText(rawFreq);
  if (f) {
    const n = parseInt(f.replace(/\D/g, ''), 10);
    if (Number.isFinite(n) && n >= 1 && n <= 24) return n;
  }
  const d = parseFloat(String(rawDuration ?? '').replace(/[^0-9.]/g, ''));
  if (Number.isFinite(d) && d > 0) return Math.min(20, Math.max(1, Math.round(d * 4)));
  return 4;
}

@Service()
export class AmcBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: AmcBulkImportBody,
  ): Promise<AmcBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;
    const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(),
    );

    const [customers, products, plans, existingCps, existingAmcs] = await Promise.all([
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", phone, LOWER(TRIM(name)) AS "normName"
         FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<
        Array<{ customerId: string; externalRef: string | null; phone: string; normName: string }>
      >,
      dbConfig.getRepository(Product).find({
        where: { organizationId },
        select: { productId: true, name: true },
      }),
      dbConfig.getRepository(AmcPlan).find({
        where: { organizationId },
        select: { amcPlanId: true, name: true },
      }),
      dbConfig.query(
        `SELECT customer_product_id AS "id", external_ref AS "externalRef"
         FROM customer_products WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ id: string; externalRef: string }>>,
      dbConfig.query(
        `SELECT amc_contract_id AS "id", external_ref AS "externalRef"
         FROM customer_amc_contracts WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ id: string; externalRef: string }>>,
    ]);

    const custByExt = new Map<string, string>();
    const custByPhoneName = new Map<string, string>();
    const custByPhone = new Map<string, string>();
    for (const c of customers) {
      if (c.externalRef) custByExt.set(c.externalRef.trim(), c.customerId);
      const p = normalizeOptionalPhone(c.phone);
      if (p) {
        if (c.normName) custByPhoneName.set(`${p}::${c.normName}`, c.customerId);
        if (!custByPhone.has(p)) custByPhone.set(p, c.customerId);
      }
    }

    const productMap = new Map(products.map((p) => [normalizeLookupKey(p.name), p]));
    const planMap = new Map(plans.map((p) => [normalizeLookupKey(p.name), p.amcPlanId]));
    const cpByExt = new Map(existingCps.map((r) => [r.externalRef.trim(), r.id]));
    const amcByExt = new Map(existingAmcs.map((r) => [r.externalRef.trim(), r.id]));

    const resolved: ResolvedAmcRow[] = [];
    const errors: AmcBulkImportError[] = [];
    const seenKeys = new Set<string>();

    let activeCount = 0;
    let expiredCount = 0;
    let warrantyCount = 0;
    let paidServiceCount = 0;

    for (const row of body.rows) {
      const rowErrors: string[] = [];
      const extCustRef = cleanCsvText(row.externalCustomerRef);
      const extSr = cleanCsvText(row.externalSr);
      const custName = cleanCsvText(row.customerName);
      const phone = normalizeOptionalPhone(row.phone);
      const prodName = cleanCsvText(row.productName);
      const serialId = cleanCsvText(row.serialId);
      const startIso = normalizeIsoDate(row.startDate);
      const endIso = normalizeIsoDate(row.endDate);
      const rawEnd = cleanCsvText(row.endDate);
      const rawMod = normalizeLookupKey(row.moduleType);
      const rawPlan = cleanCsvText(row.recommendedPlan);
      const rawStatus = normalizeLookupKey(row.contractStatus);

      const customerId =
        (extCustRef ? custByExt.get(extCustRef) : undefined) ??
        (phone && custName ? custByPhoneName.get(`${phone}::${custName.toLowerCase()}`) : undefined) ??
        (phone ? custByPhone.get(phone) : undefined) ??
        null;

      if (!customerId) {
        rowErrors.push(
          `Customer not found (${extCustRef || phone || custName || 'missing key'})`,
        );
      }

      const product = prodName ? productMap.get(normalizeLookupKey(prodName)) : undefined;
      if (!product) {
        rowErrors.push(`Product "${prodName || ''}" not found in Inventory → Products`);
      }

      if (!startIso) {
        rowErrors.push(`Valid Start Date is required (got "${cleanCsvText(row.startDate) || ''}")`);
      }
      if (rawEnd && !endIso) {
        rowErrors.push(`Invalid End Date "${rawEnd}" (use YYYY-MM-DD)`);
      }

      let moduleKind: 'amc' | 'warranty' | 'paid_service' = 'paid_service';
      if (rawMod.includes('amc')) moduleKind = 'amc';
      else if (rawMod.includes('warrant')) moduleKind = 'warranty';
      else if (rawPlan) moduleKind = 'amc';

      let amcPlanId: string | null = null;
      if (moduleKind === 'amc') {
        if (!rawPlan) {
          rowErrors.push('Recommended Plan is required for AMC rows');
        } else {
          amcPlanId = planMap.get(normalizeLookupKey(rawPlan)) ?? null;
          if (!amcPlanId) {
            rowErrors.push(`AMC Plan "${rawPlan}" not found in Masters → AMC Plan`);
          }
        }
        if (!endIso) {
          rowErrors.push('End Date is required for AMC rows');
        }
      }

      const stableKey =
        extSr ||
        `${extCustRef || customerId || 'C'}::${normalizeLookupKey(prodName)}::${serialId || 'NOSN'}::${startIso || 'NODATE'}`;
      const cpExternalRef = `CP:${stableKey}`.slice(0, 120);
      const amcExternalRef = `AMC:${stableKey}`.slice(0, 120);

      if (seenKeys.has(stableKey)) {
        rowErrors.push(`Duplicate contract key "${stableKey}" inside file`);
      } else {
        seenKeys.add(stableKey);
      }

      if (rowErrors.length > 0) {
        errors.push({
          rowNum: row.rowNum,
          externalRef: extSr ?? extCustRef,
          customerName: custName,
          productName: prodName,
          reason: rowErrors.join('; '),
        });
        continue;
      }

      const isExpired =
        rawStatus.includes('expir') || (endIso ? endIso < todayIso : false);
      const status: AmcContractStatus = isExpired ? 'Expired' : 'Active';

      if (moduleKind === 'amc') {
        if (status === 'Active') activeCount++;
        else expiredCount++;
      } else if (moduleKind === 'warranty') {
        warrantyCount++;
      } else {
        paidServiceCount++;
      }

      const createdDate = parseIstDateToEpochSeconds(startIso!) ?? now;

      resolved.push({
        rowNum: row.rowNum,
        cpExternalRef,
        amcExternalRef,
        existingCpId: cpByExt.get(cpExternalRef) ?? null,
        existingAmcId: amcByExt.get(amcExternalRef) ?? null,
        customerId: customerId!,
        productId: product!.productId,
        productName: product!.name,
        serialNumber: serialId,
        startDate: startIso!,
        endDate: endIso,
        createdDate,
        amount: parseAmount(row.amount),
        totalVisits: parseVisits(row.serviceFrequency, row.durationYears),
        moduleKind,
        amcPlanId,
        status,
        notes: cleanCsvText(row.notes),
      });
    }

    const toInsert = resolved.filter((r) => !r.existingCpId && !r.existingAmcId).length;
    const toUpdate = resolved.length - toInsert;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        total: body.rows.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        activeCount,
        expiredCount,
        warrantyCount,
        paidServiceCount,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    for (const chunk of chunkArray(resolved, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const cpRepo = manager.getRepository(CustomerProduct);
        const amcRepo = manager.getRepository(CustomerAmcContract);

        for (const r of chunk) {
          let cpId = r.existingCpId;
          const cpPatch = {
            productId: r.productId,
            productName: r.productName,
            serialNumber: r.serialNumber,
            purchaseDate: r.startDate,
            ...(r.moduleKind === 'warranty'
              ? {
                  warrantyStartDate: r.startDate,
                  warrantyEndDate: r.endDate,
                }
              : {}),
            notes: r.notes,
            status: 'Active',
            installationRequired: false,
            importSource,
            externalRef: r.cpExternalRef,
            updatedDate: now,
            updatedBy: actorUserId,
          };

          if (cpId) {
            await cpRepo.update({ customerProductId: cpId, organizationId }, cpPatch);
            updated++;
          } else {
            const savedCp = await cpRepo.save(
              cpRepo.create({
                organizationId,
                customerId: r.customerId,
                productType: 'existing',
                quantity: 1,
                price: r.amount,
                registrationStatus: 'Completed',
                installationStatus: 'Completed',
                isDeleted: false,
                createdDate: r.createdDate,
                createdBy: actorUserId,
                ...cpPatch,
              }),
            );
            cpId = savedCp.customerProductId;
            inserted++;
          }

          if (r.moduleKind === 'amc' && r.amcPlanId && r.endDate) {
            const contractNum = `IMP-${r.amcExternalRef.replace(/[^A-Za-z0-9-]/g, '').slice(0, 44)}`;
            const amcPatch = {
              customerProductId: cpId,
              amcPlanId: r.amcPlanId,
              startDate: r.startDate,
              endDate: r.endDate,
              basePrice: r.amount,
              grandTotal: r.amount,
              amountPaid: r.amount,
              balanceDue: 0,
              totalVisits: r.totalVisits,
              status: r.status,
              notes: r.notes,
              isHistorical: true,
              importSource,
              externalRef: r.amcExternalRef,
              updatedDate: now,
              updatedBy: actorUserId,
            };

            if (r.existingAmcId) {
              await amcRepo.update(
                { amcContractId: r.existingAmcId, organizationId },
                amcPatch,
              );
            } else {
              await amcRepo.save(
                amcRepo.create({
                  organizationId,
                  contractNumber: contractNum,
                  customerId: r.customerId,
                  taxAmount: 0,
                  discountAmount: 0,
                  completedVisits: 0,
                  isDeleted: false,
                  createdDate: r.createdDate,
                  createdBy: actorUserId,
                  ...amcPatch,
                }),
              );
            }
          }
        }
      });
    }

    // Recalculate cached customers.products_count for all affected customers so
    // /customers list and overview KPIs match live customer_products immediately.
    const affectedCustomerIds = [...new Set(resolved.map((r) => r.customerId))];
    if (affectedCustomerIds.length > 0) {
      await dbConfig.query(
        `UPDATE customers c
         SET products_count = (
           SELECT COUNT(*)::int
           FROM customer_products cp
           WHERE cp.organization_id = c.organization_id
             AND cp.customer_id = c.customer_id
             AND cp.is_deleted = FALSE
         )
         WHERE c.organization_id = $1
           AND c.customer_id = ANY($2::uuid[])`,
        [organizationId, affectedCustomerIds],
      );
    }

    return {
      mode: 'commit',
      total: body.rows.length,
      toInsert,
      toUpdate,
      inserted,
      updated,
      activeCount,
      expiredCount,
      warrantyCount,
      paidServiceCount,
      skipped: errors.length,
      errors,
    };
  }
}
