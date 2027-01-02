import { Service } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import {
  CustomerServiceRequest,
  type PaymentStatus,
  type ServiceRequestType,
} from '../../models/entities/customer-service-request';
import { StaffMember } from '../../models/entities/staff-member';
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

export const serviceBulkImportRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalCustomerRef: z.string().max(120).optional().nullable(),
  externalRef: z.string().max(120).optional().nullable(),
  customerName: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  area: z.string().max(200).optional().nullable(),
  productName: z.string().max(255).optional().nullable(),
  contractType: z.string().max(100).optional().nullable(),
  scheduledDate: z.string().max(50).optional().nullable(),
  callRegDate: z.string().max(50).optional().nullable(),
  serviceCount: z.string().max(40).optional().nullable(),
  technician: z.string().max(150).optional().nullable(),
  complaint: z.string().max(2000).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  address: z.string().max(1000).optional().nullable(),
  totalAmt: z.string().max(40).optional().nullable(),
  amountReceived: z.string().max(40).optional().nullable(),
  balanceAmt: z.string().max(40).optional().nullable(),
  paymentMode: z.string().max(60).optional().nullable(),
});

export const serviceBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importMode: z.enum(['reminder', 'history']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(serviceBulkImportRowSchema).min(1).max(5000),
});

export type ServiceBulkImportBody = z.infer<typeof serviceBulkImportBodySchema>;

export interface ServiceBulkImportError {
  rowNum: number;
  externalRef: string | null;
  customerName: string | null;
  reason: string;
}

export interface ServiceBulkImportResult {
  mode: 'dry_run' | 'commit';
  importMode: 'reminder' | 'history';
  total: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: ServiceBulkImportError[];
}

interface ResolvedServiceRow {
  rowNum: number;
  externalRef: string;
  requestNumber: string;
  existingId: string | null;
  customerId: string;
  customerProductId: string | null;
  serviceCategory: string;
  serviceType: ServiceRequestType;
  serviceLocation: string;
  scheduledDate: string;
  completedDate: string | null;
  technicianId: string | null;
  technicianName: string | null;
  status: 'Scheduled' | 'Completed';
  complaintRemarks: string | null;
  internalNotes: string | null;
  totalCharges: number | null;
  customerPaidAmount: number | null;
  customerBalanceDue: number | null;
  paymentStatus: PaymentStatus;
  paymentMode: string | null;
  isHistorical: boolean;
  createdDate: number;
}

function parseMoney(raw: string | null | undefined): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

function normalizeServiceType(raw: string | null | undefined): ServiceRequestType {
  const s = normalizeLookupKey(raw);
  if (s.includes('amc')) return 'AMC';
  if (s.includes('warrant')) return 'Warranty';
  return 'Paid Service';
}

@Service()
export class ServiceBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: ServiceBulkImportBody,
  ): Promise<ServiceBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;
    const isHistory = body.importMode === 'history';
    const prefix = isHistory ? 'HIS' : 'REM';

    const [customers, customerProducts, staffRows, existingSrs] = await Promise.all([
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", phone,
                LOWER(TRIM(name)) AS "normName", COALESCE(address, main_area, 'Customer Site') AS address
         FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<
        Array<{
          customerId: string;
          externalRef: string | null;
          phone: string;
          normName: string;
          address: string;
        }>
      >,
      dbConfig.query(
        `SELECT customer_product_id AS "id", customer_id AS "customerId", LOWER(TRIM(product_name)) AS "normName"
         FROM customer_products WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<Array<{ id: string; customerId: string; normName: string }>>,
      dbConfig.getRepository(StaffMember).find({
        where: { organizationId, isDeleted: false },
        select: { staffMemberId: true, name: true },
      }),
      dbConfig.query(
        `SELECT service_request_id AS "id", external_ref AS "externalRef"
         FROM customer_service_requests WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ id: string; externalRef: string }>>,
    ]);

    const custByExt = new Map<string, { id: string; address: string }>();
    const custByPhoneName = new Map<string, { id: string; address: string }>();
    const custByPhone = new Map<string, { id: string; address: string }>();
    for (const c of customers) {
      const entry = { id: c.customerId, address: c.address || 'Customer Site' };
      if (c.externalRef) custByExt.set(c.externalRef.trim(), entry);
      const p = normalizeOptionalPhone(c.phone);
      if (p) {
        if (c.normName) custByPhoneName.set(`${p}::${c.normName}`, entry);
        if (!custByPhone.has(p)) custByPhone.set(p, entry);
      }
    }

    const cpMap = new Map<string, string>();
    for (const cp of customerProducts) {
      if (cp.normName) cpMap.set(`${cp.customerId}::${cp.normName}`, cp.id);
    }

    const staffMap = new Map(staffRows.map((s) => [normalizeLookupKey(s.name), s]));
    const existingByExt = new Map(existingSrs.map((r) => [r.externalRef.trim(), r.id]));

    const resolved: ResolvedServiceRow[] = [];
    const errors: ServiceBulkImportError[] = [];
    const seenKeys = new Set<string>();
    const activeCpKeys = new Set<string>();
    const usedActiveCpInBatch = new Set<string>();

    if (!isHistory) {
      const activeRows = (await dbConfig.query(
        `SELECT customer_id AS "customerId", customer_product_id AS "customerProductId", service_request_id AS "serviceRequestId"
         FROM customer_service_requests
         WHERE organization_id = $1
           AND is_deleted = FALSE
           AND customer_product_id IS NOT NULL
           AND (status IN ('Scheduled', 'Assigned', 'In Progress') OR (status = 'Completed' AND COALESCE(approval_status, 'approved') = 'pending'))`,
        [organizationId],
      )) as Array<{ customerId: string; customerProductId: string; serviceRequestId: string }>;
      for (const a of activeRows) {
        activeCpKeys.add(`${a.customerId}::${a.customerProductId}::${a.serviceRequestId}`);
      }
    }

    for (const row of body.rows) {
      const rowErrors: string[] = [];
      const extCustRef = cleanCsvText(row.externalCustomerRef);
      const custName = cleanCsvText(row.customerName);
      const phone = normalizeOptionalPhone(row.phone);
      const prodName = cleanCsvText(row.productName);
      const scheduledIso = normalizeIsoDate(row.scheduledDate) ?? normalizeIsoDate(row.callRegDate);

      const cust =
        (extCustRef ? custByExt.get(extCustRef) : undefined) ??
        (phone && custName ? custByPhoneName.get(`${phone}::${custName.toLowerCase()}`) : undefined) ??
        (phone ? custByPhone.get(phone) : undefined) ??
        null;

      if (!cust) {
        rowErrors.push(`Customer not found (${extCustRef || phone || custName || 'missing key'})`);
      }
      if (!scheduledIso) {
        rowErrors.push(
          `Valid date is required (got "${cleanCsvText(row.scheduledDate) || cleanCsvText(row.callRegDate) || ''}")`,
        );
      }

      const rawKey = cleanCsvText(row.externalRef);
      const stableKey =
        rawKey ||
        `${extCustRef || cust?.id || 'C'}::${normalizeLookupKey(prodName)}::${scheduledIso || 'NODATE'}::${cleanCsvText(row.serviceCount) || row.rowNum}`;
      const externalRef = `${prefix}:${stableKey}`.slice(0, 120);

      if (seenKeys.has(externalRef)) {
        rowErrors.push(`Duplicate key "${stableKey}" inside file`);
      } else {
        seenKeys.add(externalRef);
      }

      if (rowErrors.length > 0) {
        errors.push({
          rowNum: row.rowNum,
          externalRef: rawKey ?? extCustRef,
          customerName: custName,
          reason: rowErrors.join('; '),
        });
        continue;
      }

      const staffMatch = row.technician
        ? staffMap.get(normalizeLookupKey(row.technician))
        : undefined;
      let cpId = prodName
        ? cpMap.get(`${cust!.id}::${prodName.trim().toLowerCase()}`) ?? null
        : null;
      const existingId = existingByExt.get(externalRef) ?? null;
      let internalNotes = cleanCsvText(row.notes);
      if (!isHistory && cpId) {
        const pairKey = `${cust!.id}::${cpId}`;
        const hasOtherDbActive = Array.from(activeCpKeys).some(
          (k) => k.startsWith(`${pairKey}::`) && k !== `${pairKey}::${existingId ?? ''}`,
        );
        if (hasOtherDbActive || usedActiveCpInBatch.has(pairKey)) {
          // Avoid uq_csr_active_customer_product collision for multiple future reminders
          cpId = null;
          if (prodName) {
            internalNotes = [`Product: ${prodName}`, internalNotes].filter(Boolean).join(' | ');
          }
        } else {
          usedActiveCpInBatch.add(pairKey);
        }
      }
      const reqNum = `IMP-${prefix}-${stableKey.replace(/[^A-Za-z0-9-]/g, '').slice(0, 36)}-${row.rowNum}`;
      const createdDate = parseIstDateToEpochSeconds(row.callRegDate ?? scheduledIso!) ?? now;

      const histTotal = isHistory ? parseMoney(row.totalAmt) : 0;
      const histReceived = isHistory ? parseMoney(row.amountReceived) : 0;
      const histBalance = isHistory ? parseMoney(row.balanceAmt) : 0;
      const histPaymentStatus: PaymentStatus = !isHistory
        ? 'not_applicable'
        : histBalance === 0 && histTotal > 0
          ? 'settled'
          : histBalance > 0
            ? 'customer_unpaid'
            : 'not_applicable';

      resolved.push({
        rowNum: row.rowNum,
        externalRef,
        requestNumber: reqNum.slice(0, 50),
        existingId,
        customerId: cust!.id,
        customerProductId: cpId,
        serviceCategory: cleanCsvText(row.contractType) || (isHistory ? 'Service History' : 'Scheduled Service'),
        serviceType: normalizeServiceType(row.contractType),
        serviceLocation: cleanCsvText(row.address) ?? cleanCsvText(row.area) ?? cust!.address,
        scheduledDate: scheduledIso!,
        completedDate: isHistory ? scheduledIso! : null,
        technicianId: staffMatch?.staffMemberId ?? null,
        technicianName: staffMatch?.name ?? cleanCsvText(row.technician),
        status: isHistory ? 'Completed' : 'Scheduled',
        complaintRemarks: cleanCsvText(row.complaint),
        internalNotes,
        totalCharges: isHistory ? histTotal : null,
        customerPaidAmount: isHistory ? (histBalance === 0 && histTotal > 0 ? histTotal : histReceived) : null,
        customerBalanceDue: isHistory ? histBalance : null,
        paymentStatus: histPaymentStatus,
        paymentMode: isHistory ? cleanCsvText(row.paymentMode) : null,
        isHistorical: isHistory,
        createdDate,
      });
    }

    const toInsert = resolved.filter((r) => !r.existingId).length;
    const toUpdate = resolved.length - toInsert;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        importMode: body.importMode,
        total: body.rows.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    for (const chunk of chunkArray(resolved, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const repo = manager.getRepository(CustomerServiceRequest);
        for (const r of chunk) {
          const patch = {
            customerId: r.customerId,
            customerProductId: r.customerProductId,
            serviceCategory: r.serviceCategory,
            serviceType: r.serviceType,
            serviceLocation: r.serviceLocation,
            scheduledDate: r.scheduledDate,
            completedDate: r.completedDate,
            technicianId: r.technicianId,
            technicianName: r.technicianName,
            status: r.status,
            complaintRemarks: r.complaintRemarks,
            internalNotes: r.internalNotes,
            totalCharges: r.totalCharges,
            customerPaidAmount: r.customerPaidAmount,
            customerBalanceDue: r.customerBalanceDue,
            paymentStatus: r.paymentStatus,
            paymentMode: r.paymentMode,
            isHistorical: r.isHistorical,
            importSource,
            externalRef: r.externalRef,
            updatedDate: now,
            updatedBy: actorUserId,
          };
          if (r.existingId) {
            await repo.update({ serviceRequestId: r.existingId, organizationId }, patch);
            updated++;
          } else {
            await repo.save(
              repo.create({
                organizationId,
                requestNumber: r.requestNumber,
                timeSlot: 'Morning (09:00 - 13:00)',
                priority: 'Medium',
                customerType: 'Existing',
                isDeleted: false,
                createdDate: r.createdDate,
                createdBy: actorUserId,
                ...patch,
              }),
            );
            inserted++;
          }
        }
      });
    }

    return {
      mode: 'commit',
      importMode: body.importMode,
      total: body.rows.length,
      toInsert,
      toUpdate,
      inserted,
      updated,
      skipped: errors.length,
      errors,
    };
  }
}
