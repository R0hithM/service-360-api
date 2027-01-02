import { Service } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { DuePayment } from '../../models/entities/due-payment';
import { Invoice } from '../../models/entities/invoice';
import { unixSeconds } from '../../utils/unix-time';
import {
  DEFAULT_IMPORT_SOURCE,
  IMPORT_BATCH_SIZE,
  chunkArray,
  cleanCsvText,
  normalizeOptionalPhone,
  parseIstDateToEpochSeconds,
} from '../imports/csv-import.utils';

export const openingDueImportRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalCustomerRef: z.string().max(120).optional().nullable(),
  srNo: z.string().max(60).optional().nullable(),
  callsRef: z.string().max(100).optional().nullable(),
  callRegDate: z.string().max(50).optional().nullable(),
  appointmentDate: z.string().max(50).optional().nullable(),
  customerName: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  mainArea: z.string().max(200).optional().nullable(),
  jobCategory: z.string().max(150).optional().nullable(),
  technician: z.string().max(150).optional().nullable(),
  machineDetails: z.string().max(500).optional().nullable(),
  complaint: z.string().max(1000).optional().nullable(),
  totalAmt: z.string().max(40).optional().nullable(),
  amountReceived: z.string().max(40).optional().nullable(),
  balanceAmt: z.string().max(40).optional().nullable(),
  paymentMode: z.string().max(60).optional().nullable(),
  address: z.string().max(1000).optional().nullable(),
});

export const openingDueBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(openingDueImportRowSchema).min(1).max(5000),
});

export type OpeningDueBulkImportBody = z.infer<typeof openingDueBulkImportBodySchema>;

export interface OpeningDueImportError {
  rowNum: number;
  externalRef: string | null;
  customerName: string | null;
  reason: string;
}

export interface OpeningDueBulkImportResult {
  mode: 'dry_run' | 'commit';
  total: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  totalBalanceSum: number;
  skipped: number;
  errors: OpeningDueImportError[];
}

interface ResolvedDueRow {
  rowNum: number;
  externalRef: string;
  invoiceNumber: string;
  existingInvoiceId: string | null;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  customerAddress: string | null;
  invoiceDate: number;
  originalAmount: number;
  paidAmount: number;
  balanceAmount: number;
  status: 'Pending' | 'Partially Paid';
  notes: string | null;
}

function parseMoney(raw: string | null | undefined): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

@Service()
export class OpeningDuesBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: OpeningDueBulkImportBody,
  ): Promise<OpeningDueBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;

    const [customers, existingInvoices] = await Promise.all([
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", phone, LOWER(TRIM(name)) AS "normName"
         FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<
        Array<{ customerId: string; externalRef: string | null; phone: string; normName: string }>
      >,
      dbConfig.query(
        `SELECT invoice_id AS "invoiceId", external_ref AS "externalRef"
         FROM invoices WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ invoiceId: string; externalRef: string }>>,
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

    const invByExt = new Map(existingInvoices.map((r) => [r.externalRef.trim(), r.invoiceId]));
    const resolved: ResolvedDueRow[] = [];
    const errors: OpeningDueImportError[] = [];
    const seenKeys = new Set<string>();
    let totalBalanceSum = 0;

    for (const row of body.rows) {
      const rowErrors: string[] = [];
      const extCustRef = cleanCsvText(row.externalCustomerRef);
      const callsRef = cleanCsvText(row.callsRef) ?? cleanCsvText(row.srNo);
      const custName = cleanCsvText(row.customerName);
      const phone = normalizeOptionalPhone(row.phone);

      const balanceAmount = parseMoney(row.balanceAmt);
      const paidAmount = Math.max(0, parseMoney(row.amountReceived));
      const rawTotal = parseMoney(row.totalAmt);
      const originalAmount = rawTotal > 0 ? rawTotal : Math.round((balanceAmount + paidAmount) * 100) / 100;

      if (!callsRef) rowErrors.push('Calls Ref. / Sr No. is required for deduplication');
      if (!custName) rowErrors.push('Customer Name is required');
      if (balanceAmount <= 0) rowErrors.push('Balance Amt must be greater than 0');

      const externalRef = callsRef ? `DUE:${callsRef}`.slice(0, 120) : '';
      if (externalRef) {
        if (seenKeys.has(externalRef)) {
          rowErrors.push(`Duplicate Calls Ref. "${callsRef}" in uploaded file`);
        } else {
          seenKeys.add(externalRef);
        }
      }

      if (rowErrors.length > 0) {
        errors.push({
          rowNum: row.rowNum,
          externalRef: callsRef,
          customerName: custName,
          reason: rowErrors.join('; '),
        });
        continue;
      }

      const customerId =
        (extCustRef ? custByExt.get(extCustRef) : undefined) ??
        (phone && custName ? custByPhoneName.get(`${phone}::${custName.toLowerCase()}`) : undefined) ??
        (phone ? custByPhone.get(phone) : undefined) ??
        null;

      const invoiceDate =
        parseIstDateToEpochSeconds(row.callRegDate) ??
        parseIstDateToEpochSeconds(row.appointmentDate) ??
        now;

      const noteParts = [
        row.jobCategory ? `Category: ${row.jobCategory.trim()}` : '',
        row.technician ? `Tech: ${row.technician.trim()}` : '',
        row.machineDetails ? `Machine: ${row.machineDetails.trim()}` : '',
        row.complaint ? `Complaint: ${row.complaint.trim()}` : '',
        row.mainArea ? `Area: ${row.mainArea.trim()}` : '',
      ].filter(Boolean);

      const safeInvNo = `IMP-DUE-${callsRef!.replace(/[^A-Za-z0-9-_]/g, '').slice(0, 80)}`;
      totalBalanceSum = Math.round((totalBalanceSum + balanceAmount) * 100) / 100;

      resolved.push({
        rowNum: row.rowNum,
        externalRef,
        invoiceNumber: safeInvNo,
        existingInvoiceId: invByExt.get(externalRef) ?? null,
        customerId,
        customerName: custName!,
        customerPhone: phone ?? cleanCsvText(row.phone),
        customerAddress: cleanCsvText(row.address),
        invoiceDate,
        originalAmount,
        paidAmount,
        balanceAmount,
        status: paidAmount > 0 ? 'Partially Paid' : 'Pending',
        notes: noteParts.length ? noteParts.join(' | ') : null,
      });
    }

    const toInsert = resolved.filter((r) => !r.existingInvoiceId).length;
    const toUpdate = resolved.length - toInsert;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        total: body.rows.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        totalBalanceSum,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    for (const chunk of chunkArray(resolved, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const invRepo = manager.getRepository(Invoice);
        const dueRepo = manager.getRepository(DuePayment);

        for (const r of chunk) {
          let invoiceId = r.existingInvoiceId;
          if (invoiceId) {
            await invRepo.update(
              { invoiceId, organizationId },
              {
                customerId: r.customerId,
                customerName: r.customerName,
                customerPhone: r.customerPhone,
                customerAddress: r.customerAddress,
                subtotal: r.originalAmount,
                grandTotal: r.originalAmount,
                amountPaid: r.paidAmount,
                balanceDue: r.balanceAmount,
                status: r.status,
                notes: r.notes,
                importSource,
                updatedDate: now,
                updatedBy: actorUserId,
              },
            );
            const existingDue = await dueRepo.findOne({ where: { invoiceId, organizationId } });
            if (existingDue) {
              await dueRepo.update(
                { duePaymentId: existingDue.duePaymentId, organizationId },
                {
                  customerId: r.customerId,
                  customerName: r.customerName,
                  customerPhone: r.customerPhone,
                  originalAmount: r.originalAmount,
                  paidAmount: r.paidAmount,
                  outstandingAmount: r.balanceAmount,
                  status: r.status,
                  notes: r.notes,
                  updatedDate: now,
                  updatedBy: actorUserId,
                },
              );
            } else {
              await dueRepo.save(
                dueRepo.create({
                  organizationId,
                  invoiceId,
                  customerId: r.customerId,
                  customerName: r.customerName,
                  customerPhone: r.customerPhone,
                  invoiceCategory: 'Opening Balance',
                  originalAmount: r.originalAmount,
                  paidAmount: r.paidAmount,
                  outstandingAmount: r.balanceAmount,
                  dueDate: r.invoiceDate,
                  status: r.status,
                  notes: r.notes,
                  isDeleted: false,
                  createdDate: r.invoiceDate,
                  updatedDate: now,
                  createdBy: actorUserId,
                  updatedBy: actorUserId,
                }),
              );
            }
            updated++;
          } else {
            const savedInv = await invRepo.save(
              invRepo.create({
                organizationId,
                invoiceNumber: r.invoiceNumber,
                customerId: r.customerId,
                customerName: r.customerName,
                customerPhone: r.customerPhone,
                customerAddress: r.customerAddress,
                invoiceCategory: 'Opening Balance',
                sourceType: 'legacy_import',
                sourceId: r.externalRef,
                invoiceDate: r.invoiceDate,
                dueDate: r.invoiceDate,
                subtotal: r.originalAmount,
                taxAmount: 0,
                discountAmount: 0,
                exchangeAmount: 0,
                grandTotal: r.originalAmount,
                amountPaid: r.paidAmount,
                balanceDue: r.balanceAmount,
                status: r.status,
                notes: r.notes,
                isHistorical: true,
                importSource,
                externalRef: r.externalRef,
                isDeleted: false,
                createdDate: r.invoiceDate,
                updatedDate: now,
                createdBy: actorUserId,
                updatedBy: actorUserId,
              }),
            );
            invoiceId = savedInv.invoiceId;
            await dueRepo.save(
              dueRepo.create({
                organizationId,
                invoiceId,
                customerId: r.customerId,
                customerName: r.customerName,
                customerPhone: r.customerPhone,
                invoiceCategory: 'Opening Balance',
                originalAmount: r.originalAmount,
                paidAmount: r.paidAmount,
                outstandingAmount: r.balanceAmount,
                dueDate: r.invoiceDate,
                status: r.status,
                notes: r.notes,
                isDeleted: false,
                createdDate: r.invoiceDate,
                updatedDate: now,
                createdBy: actorUserId,
                updatedBy: actorUserId,
              }),
            );
            inserted++;
          }
        }
      });
    }

    return {
      mode: 'commit',
      total: body.rows.length,
      toInsert,
      toUpdate,
      inserted,
      updated,
      totalBalanceSum,
      skipped: errors.length,
      errors,
    };
  }
}
