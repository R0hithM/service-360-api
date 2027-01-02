import crypto from 'crypto';
import { Service } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { PaymentTransaction } from '../../models/entities/payment-transaction';
import { unixSeconds } from '../../utils/unix-time';
import {
  DEFAULT_IMPORT_SOURCE,
  IMPORT_BATCH_SIZE,
  chunkArray,
  cleanCsvText,
  normalizeIsoDate,
  normalizeOptionalPhone,
  parseIstDateToEpochSeconds,
} from '../imports/csv-import.utils';

export const paymentReceiptRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalCustomerRef: z.string().max(120).optional().nullable(),
  srNo: z.string().max(40).optional().nullable(),
  paidDate: z.string().max(50).optional().nullable(),
  cardNo: z.string().max(80).optional().nullable(),
  customerName: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  receiptNo: z.string().max(80).optional().nullable(),
  paidAmount: z.string().max(40).optional().nullable(),
  pendingAmount: z.string().max(40).optional().nullable(),
  gstAmount: z.string().max(40).optional().nullable(),
  paymentMode: z.string().max(60).optional().nullable(),
  chequeDetails: z.string().max(255).optional().nullable(),
  comment: z.string().max(2000).optional().nullable(),
});

export const paymentReceiptsBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(paymentReceiptRowSchema).min(1).max(5000),
});

export type PaymentReceiptsBulkImportBody = z.infer<typeof paymentReceiptsBulkImportBodySchema>;

export interface PaymentReceiptImportError {
  rowNum: number;
  externalRef: string | null;
  customerName: string | null;
  receiptNo: string | null;
  reason: string;
}

export interface PaymentReceiptsBulkImportResult {
  mode: 'dry_run' | 'commit';
  total: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  totalPaidSum: number;
  skipped: number;
  errors: PaymentReceiptImportError[];
}

interface ResolvedReceiptRow {
  rowNum: number;
  externalRef: string;
  rawReceiptNo: string;
  paidDateIso: string;
  receiptNumber: string;
  existingId: string | null;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  paymentDate: number;
  paymentMode: string;
  transactionReference: string | null;
  totalAmount: number;
  gstAmount: number;
  notes: string | null;
}

function parseMoney(raw: string | null | undefined): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

function normalizePayMode(raw: string | null | undefined): string {
  const clean = cleanCsvText(raw);
  if (!clean) return 'Cash';
  return clean.slice(0, 50);
}

function makeUniqueReceiptCode(rawReceiptNo: string, paidDateIso: string, externalRef: string): string {
  const safeNo = rawReceiptNo.replace(/[^A-Za-z0-9-_]/g, '').slice(0, 20) || 'RCPT';
  const compactDate = paidDateIso.replace(/-/g, '');
  const hash = crypto.createHash('sha1').update(externalRef).digest('hex').slice(0, 6).toUpperCase();
  return `IMP-${safeNo}-${compactDate}-${hash}`.slice(0, 50);
}

@Service()
export class PaymentReceiptsBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: PaymentReceiptsBulkImportBody,
  ): Promise<PaymentReceiptsBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;

    const [customers, existingRows] = await Promise.all([
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", name, phone
         FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<Array<{ customerId: string; externalRef: string | null; name: string; phone: string }>>,
      dbConfig.query(
        `SELECT payment_transaction_id AS "id", external_ref AS "externalRef"
         FROM payment_transactions WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ id: string; externalRef: string }>>,
    ]);

    const custByExt = new Map<string, { id: string; name: string; phone: string | null }>();
    const custByPhone = new Map<string, { id: string; name: string; phone: string | null }>();
    for (const c of customers) {
      const p = normalizeOptionalPhone(c.phone);
      const entry = { id: c.customerId, name: c.name || 'Customer', phone: p };
      if (c.externalRef) custByExt.set(c.externalRef.trim(), entry);
      if (p && !custByPhone.has(p)) custByPhone.set(p, entry);
    }

    const existingByExt = new Map(existingRows.map((r) => [r.externalRef.trim(), r.id]));

    const resolved: ResolvedReceiptRow[] = [];
    const errors: PaymentReceiptImportError[] = [];
    const seenKeys = new Set<string>();
    let totalPaidSum = 0;

    for (const row of body.rows) {
      const rowErrors: string[] = [];
      const extCustRef = cleanCsvText(row.externalCustomerRef);
      const custName = cleanCsvText(row.customerName);
      const phone = normalizeOptionalPhone(row.phone);
      const paidDateIso = normalizeIsoDate(row.paidDate);
      const rawReceiptNo = cleanCsvText(row.receiptNo) ?? cleanCsvText(row.srNo) ?? String(row.rowNum);
      const paidAmount = parseMoney(row.paidAmount);
      const gstAmount = parseMoney(row.gstAmount);

      const cust =
        (extCustRef ? custByExt.get(extCustRef) : undefined) ??
        (phone ? custByPhone.get(phone) : undefined) ??
        null;

      if (!cust) {
        rowErrors.push(`Customer not found (${extCustRef || phone || custName || 'missing key'})`);
      }
      if (!paidDateIso) {
        rowErrors.push(`Valid Paid Date is required (got "${cleanCsvText(row.paidDate) || ''}")`);
      }
      if (paidAmount <= 0) {
        rowErrors.push(`Paid Amount must be greater than 0 (got "${cleanCsvText(row.paidAmount) || ''}")`);
      }

      const keyPart = extCustRef || cust?.id || phone || 'C';
      const externalRef = `RCPT:${keyPart}:${rawReceiptNo}:${paidDateIso || 'NODATE'}:${paidAmount.toFixed(2)}`.slice(0, 120);

      if (seenKeys.has(externalRef)) {
        rowErrors.push(`Duplicate receipt "${rawReceiptNo}" on ${paidDateIso} for ₹${paidAmount.toFixed(2)} inside file`);
      } else {
        seenKeys.add(externalRef);
      }

      if (rowErrors.length > 0) {
        errors.push({
          rowNum: row.rowNum,
          externalRef: extCustRef ?? rawReceiptNo,
          customerName: custName,
          receiptNo: rawReceiptNo,
          reason: rowErrors.join('; '),
        });
        continue;
      }

      const paymentDate = parseIstDateToEpochSeconds(paidDateIso!) ?? now;
      const chequeDetails = cleanCsvText(row.chequeDetails);
      const cardNo = cleanCsvText(row.cardNo);
      const pendingAmount = cleanCsvText(row.pendingAmount);
      const comment = cleanCsvText(row.comment);
      const notes =
        [
          `Receipt #${rawReceiptNo}`,
          gstAmount > 0 ? `GST: ₹${gstAmount.toFixed(2)}` : null,
          cardNo ? `Card No: ${cardNo}` : null,
          chequeDetails ? `Cheque: ${chequeDetails}` : null,
          pendingAmount ? `Legacy Pending: ₹${pendingAmount}` : null,
          comment ? comment : null,
        ]
          .filter(Boolean)
          .join(' | ') || null;

      totalPaidSum = Math.round((totalPaidSum + paidAmount) * 100) / 100;

      resolved.push({
        rowNum: row.rowNum,
        externalRef,
        rawReceiptNo,
        paidDateIso: paidDateIso!,
        receiptNumber: makeUniqueReceiptCode(rawReceiptNo, paidDateIso!, externalRef),
        existingId: existingByExt.get(externalRef) ?? null,
        customerId: cust!.id,
        customerName: custName ?? cust!.name,
        customerPhone: phone ?? cust!.phone,
        paymentDate,
        paymentMode: normalizePayMode(row.paymentMode),
        transactionReference: (chequeDetails ? `Rcpt #${rawReceiptNo} / ${chequeDetails}` : `Rcpt #${rawReceiptNo}`).slice(0, 100),
        totalAmount: paidAmount,
        gstAmount,
        notes,
      });
    }

    const toInsert = resolved.filter((r) => !r.existingId).length;
    const toUpdate = resolved.length - toInsert;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        total: body.rows.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        totalPaidSum,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    const SEVEN_DAYS_SEC = 7 * 86400;

    for (const chunk of chunkArray(resolved, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const repo = manager.getRepository(PaymentTransaction);
        const affectedCustIds = [...new Set(chunk.map((c) => c.customerId))];
        const candidateInvoices = affectedCustIds.length
          ? ((await manager.query(
              `SELECT invoice_id AS "invoiceId",
                      customer_id AS "customerId",
                      invoice_number AS "invoiceNumber",
                      external_ref AS "externalRef",
                      invoice_date::bigint AS "invoiceDate",
                      grand_total::numeric AS "grandTotal",
                      amount_paid::numeric AS "amountPaid",
                      balance_due::numeric AS "balanceDue",
                      status
               FROM invoices
               WHERE organization_id = $1
                 AND customer_id = ANY($2::uuid[])
                 AND source_type = 'legacy_import'
                 AND is_deleted = FALSE`,
              [organizationId, affectedCustIds],
            )) as Array<{
              invoiceId: string;
              customerId: string;
              invoiceNumber: string;
              externalRef: string | null;
              invoiceDate: string | number;
              grandTotal: string | number;
              amountPaid: string | number;
              balanceDue: string | number;
              status: string;
            }>)
          : [];

        for (const r of chunk) {
          // 1. Try exact INV:<receiptNo>:<YYYY-MM-DD> match for same customer
          const exactExt = `INV:${r.rawReceiptNo}:${r.paidDateIso}`;
          let matchedInv =
            candidateInvoices.find(
              (inv) => inv.customerId === r.customerId && inv.externalRef === exactExt,
            ) ?? null;

          // 2. Fallback: unpaid legacy invoice with exact amount within ±7 days
          if (!matchedInv) {
            matchedInv =
              candidateInvoices.find(
                (inv) =>
                  inv.customerId === r.customerId &&
                  Math.abs(Number(inv.balanceDue || 0) - r.totalAmount) < 0.01 &&
                  Math.abs(Number(inv.invoiceDate || 0) - r.paymentDate) <= SEVEN_DAYS_SEC,
              ) ?? null;
          }

          let allocatedAmount = 0;
          let unallocatedAmount = r.totalAmount;
          let prevBal = 0;

          if (matchedInv) {
            const grand = Number(matchedInv.grandTotal || 0);
            const bal = Number(matchedInv.balanceDue || 0);
            const paid = Number(matchedInv.amountPaid || 0);

            if (grand === 0 && matchedInv.externalRef === exactExt) {
              // Placeholder IMP-INV-* row imported with ₹0 — hydrate from matched receipt
              await manager.query(
                `UPDATE invoices
                 SET subtotal = $1, grand_total = $1, amount_paid = $1, balance_due = 0,
                     status = 'Paid', updated_date = $2, updated_by = $3
                 WHERE invoice_id = $4 AND organization_id = $5`,
                [r.totalAmount, now, actorUserId, matchedInv.invoiceId, organizationId],
              );
              matchedInv.grandTotal = r.totalAmount;
              matchedInv.amountPaid = r.totalAmount;
              matchedInv.balanceDue = 0;
              matchedInv.status = 'Paid';
              allocatedAmount = r.totalAmount;
              unallocatedAmount = 0;
              prevBal = r.totalAmount;
            } else if (bal > 0) {
              const alloc = Math.min(bal, r.totalAmount);
              const nextBal = Math.round((bal - alloc) * 100) / 100;
              const nextPaid = Math.round((paid + alloc) * 100) / 100;
              await manager.query(
                `UPDATE invoices
                 SET amount_paid = $1, balance_due = $2,
                     status = $3, updated_date = $4, updated_by = $5
                 WHERE invoice_id = $6 AND organization_id = $7`,
                [
                  nextPaid,
                  nextBal,
                  nextBal <= 0 ? 'Paid' : 'Partially Paid',
                  now,
                  actorUserId,
                  matchedInv.invoiceId,
                  organizationId,
                ],
              );
              matchedInv.amountPaid = nextPaid;
              matchedInv.balanceDue = nextBal;
              matchedInv.status = nextBal <= 0 ? 'Paid' : 'Partially Paid';
              allocatedAmount = alloc;
              unallocatedAmount = Math.round((r.totalAmount - alloc) * 100) / 100;
              prevBal = bal;
            } else if (grand > 0 && Math.abs(grand - r.totalAmount) < 0.01 && matchedInv.externalRef === exactExt) {
              // Already settled historical invoice (idempotent re-import)
              allocatedAmount = r.totalAmount;
              unallocatedAmount = 0;
              prevBal = r.totalAmount;
            }
          }

          const patch = {
            customerId: r.customerId,
            customerName: r.customerName,
            customerPhone: r.customerPhone,
            paymentDate: r.paymentDate,
            paymentMode: r.paymentMode,
            transactionReference: r.transactionReference,
            totalAmount: r.totalAmount,
            allocatedAmount,
            unallocatedAmount,
            gstAmount: r.gstAmount,
            notes: r.notes,
            status: 'Completed',
            isHistorical: true,
            importSource,
            externalRef: r.externalRef,
            isDeleted: false,
            updatedDate: now,
            updatedBy: actorUserId,
          };

          let ptId: string;
          if (r.existingId) {
            await repo.update({ paymentTransactionId: r.existingId, organizationId }, patch);
            ptId = r.existingId;
            updated++;
          } else {
            const saved = await repo.save(
              repo.create({
                organizationId,
                receiptNumber: r.receiptNumber,
                createdDate: r.paymentDate,
                createdBy: actorUserId,
                ...patch,
              }),
            );
            ptId = saved.paymentTransactionId;
            inserted++;
          }

          if (matchedInv && allocatedAmount > 0) {
            await manager.query(
              `INSERT INTO payment_allocations
                 (organization_id, payment_transaction_id, invoice_id, allocated_amount,
                  previous_balance_due, new_balance_due, notes, created_date)
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
               ON CONFLICT (payment_transaction_id, invoice_id) DO NOTHING`,
              [
                organizationId,
                ptId,
                matchedInv.invoiceId,
                allocatedAmount,
                prevBal,
                Math.max(0, Math.round((prevBal - allocatedAmount) * 100) / 100),
                `Historical receipt match (${r.transactionReference || r.receiptNumber})`,
                now,
              ],
            );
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
      totalPaidSum,
      skipped: errors.length,
      errors,
    };
  }
}
