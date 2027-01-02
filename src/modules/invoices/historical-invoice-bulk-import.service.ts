import { Service } from 'typedi';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { Invoice } from '../../models/entities/invoice';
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

export const historicalInvoiceRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalCustomerRef: z.string().max(120).optional().nullable(),
  invoiceNo: z.string().max(100).optional().nullable(),
  invoiceDate: z.string().max(50).optional().nullable(),
  customerName: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  gstin: z.string().max(30).optional().nullable(),
  companyName: z.string().max(255).optional().nullable(),
  productName: z.string().max(255).optional().nullable(),
  hsn: z.string().max(40).optional().nullable(),
  proposedRate: z.string().max(40).optional().nullable(),
  rate: z.string().max(40).optional().nullable(),
  qty: z.string().max(40).optional().nullable(),
  total: z.string().max(40).optional().nullable(),
  discount: z.string().max(40).optional().nullable(),
  gstRate: z.string().max(40).optional().nullable(),
  taxAmount: z.string().max(40).optional().nullable(),
  netTotal: z.string().max(40).optional().nullable(),
});

export const historicalInvoiceBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(historicalInvoiceRowSchema).min(1).max(10000),
});

export type HistoricalInvoiceBulkImportBody = z.infer<typeof historicalInvoiceBulkImportBodySchema>;

export interface HistoricalInvoiceError {
  rowNum: number;
  invoiceNo: string | null;
  customerName: string | null;
  reason: string;
}

export interface HistoricalInvoiceBulkImportResult {
  mode: 'dry_run' | 'commit';
  totalLineItems: number;
  groupedInvoices: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  totalNetSum: number;
  skipped: number;
  errors: HistoricalInvoiceError[];
}

function parseMoney(raw: string | null | undefined): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[,₹\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
}

@Service()
export class HistoricalInvoiceBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: HistoricalInvoiceBulkImportBody,
  ): Promise<HistoricalInvoiceBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;

    const [customers, existingInvoices] = await Promise.all([
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", phone,
                email, address
         FROM customers WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<
        Array<{
          customerId: string;
          externalRef: string | null;
          phone: string;
          email: string | null;
          address: string | null;
        }>
      >,
      dbConfig.query(
        `SELECT invoice_id AS "invoiceId", external_ref AS "externalRef"
         FROM invoices WHERE organization_id = $1 AND external_ref IS NOT NULL`,
        [organizationId],
      ) as Promise<Array<{ invoiceId: string; externalRef: string }>>,
    ]);

    type CustLookup = {
      customerId: string;
      phone: string | null;
      email: string | null;
      address: string | null;
    };
    const custByExt = new Map<string, CustLookup>();
    const custByPhone = new Map<string, CustLookup>();
    for (const c of customers) {
      const entry: CustLookup = {
        customerId: c.customerId,
        phone: normalizeOptionalPhone(c.phone),
        email: cleanCsvText(c.email),
        address: cleanCsvText(c.address),
      };
      if (c.externalRef) custByExt.set(c.externalRef.trim(), entry);
      if (entry.phone && !custByPhone.has(entry.phone)) custByPhone.set(entry.phone, entry);
    }

    const invByExt = new Map(existingInvoices.map((r) => [r.externalRef.trim(), r.invoiceId]));
    const errors: HistoricalInvoiceError[] = [];

    const groups = new Map<
      string,
      {
        externalRef: string;
        invoiceNumber: string;
        customerId: string | null;
        customerName: string;
        customerPhone: string | null;
        customerEmail: string | null;
        customerAddress: string | null;
        invoiceDate: number;
        subtotal: number;
        discountAmount: number;
        taxAmount: number;
        grandTotal: number;
        items: string[];
        lineItems: Array<{
          name: string;
          hsn: string;
          quantity: number;
          unitPrice: number;
          discountAmount: number;
          taxableAmount: number;
          gstRate: number;
          taxAmount: number;
          lineTotal: number;
        }>;
      }
    >();

    for (const row of body.rows) {
      const invNo = cleanCsvText(row.invoiceNo);
      const invDateIso = normalizeIsoDate(row.invoiceDate);
      const custName = cleanCsvText(row.customerName) ?? 'Legacy Customer';
      const phone = normalizeOptionalPhone(row.phone);
      const extCustRef = cleanCsvText(row.externalCustomerRef);

      if (!invNo) {
        errors.push({
          rowNum: row.rowNum,
          invoiceNo: null,
          customerName: custName,
          reason: 'Invoice No. is required',
        });
        continue;
      }
      if (!invDateIso) {
        errors.push({
          rowNum: row.rowNum,
          invoiceNo: invNo,
          customerName: custName,
          reason: `Valid Invoice Date is required (got "${cleanCsvText(row.invoiceDate) || ''}")`,
        });
        continue;
      }

      const externalRef = `INV:${invNo}:${invDateIso}`.slice(0, 120);
      const qtyRaw = parseMoney(row.qty);
      const quantity = qtyRaw > 0 ? qtyRaw : 1;
      const lineSub = parseMoney(row.total);
      const lineDisc = parseMoney(row.discount);
      const lineTax = parseMoney(row.taxAmount);
      const lineNet = parseMoney(row.netTotal) || Math.round((lineSub - lineDisc + lineTax) * 100) / 100;
      const unitPrice = parseMoney(row.rate) || parseMoney(row.proposedRate) || (quantity > 0 ? Math.round((lineSub / quantity) * 100) / 100 : 0);
      const gstRate = parseMoney(row.gstRate);
      const lineItem = {
        name: cleanCsvText(row.productName) ?? 'Historical Item',
        hsn: cleanCsvText(row.hsn) ?? '',
        quantity,
        unitPrice,
        discountAmount: lineDisc,
        taxableAmount: lineSub > 0 ? lineSub : Math.max(0, Math.round((lineNet - lineTax) * 100) / 100),
        gstRate,
        taxAmount: lineTax,
        lineTotal: lineNet,
      };

      const existing = groups.get(externalRef);
      if (existing) {
        existing.subtotal = Math.round((existing.subtotal + lineSub) * 100) / 100;
        existing.discountAmount = Math.round((existing.discountAmount + lineDisc) * 100) / 100;
        existing.taxAmount = Math.round((existing.taxAmount + lineTax) * 100) / 100;
        existing.grandTotal = Math.round((existing.grandTotal + lineNet) * 100) / 100;
        if (row.productName) existing.items.push(row.productName.trim());
        existing.lineItems.push(lineItem);
      } else {
        const cust =
          (extCustRef ? custByExt.get(extCustRef) : undefined) ??
          (phone ? custByPhone.get(phone) : undefined) ??
          null;
        groups.set(externalRef, {
          externalRef,
          invoiceNumber: `IMP-INV-${invNo.replace(/[^A-Za-z0-9-_]/g, '').slice(0, 68)}-${invDateIso}`,
          customerId: cust?.customerId ?? null,
          customerName: custName,
          customerPhone: phone ?? cleanCsvText(row.phone) ?? cust?.phone ?? null,
          customerEmail: cust?.email ?? null,
          customerAddress: cust?.address ?? null,
          invoiceDate: parseIstDateToEpochSeconds(invDateIso) ?? now,
          subtotal: lineSub,
          discountAmount: lineDisc,
          taxAmount: lineTax,
          grandTotal: lineNet,
          items: row.productName ? [row.productName.trim()] : [],
          lineItems: [lineItem],
        });
      }
    }

    const groupedList = [...groups.values()];
    const totalNetSum = groupedList.reduce((s, g) => Math.round((s + g.grandTotal) * 100) / 100, 0);
    const toInsert = groupedList.filter((g) => !invByExt.has(g.externalRef)).length;
    const toUpdate = groupedList.length - toInsert;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        totalLineItems: body.rows.length,
        groupedInvoices: groupedList.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        totalNetSum,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    for (const chunk of chunkArray(groupedList, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const repo = manager.getRepository(Invoice);
        for (const g of chunk) {
          const existingId = invByExt.get(g.externalRef);
          const notes = g.items.length
            ? `Historical Archive Items: ${g.items.slice(0, 15).join(', ')}${g.items.length > 15 ? ` (+${g.items.length - 15} more)` : ''}`
            : 'Historical Archive Invoice';
          const patch = {
            customerId: g.customerId,
            customerName: g.customerName,
            customerPhone: g.customerPhone,
            customerEmail: g.customerEmail,
            customerAddress: g.customerAddress,
            subtotal: g.subtotal,
            discountAmount: g.discountAmount,
            taxAmount: g.taxAmount,
            grandTotal: g.grandTotal,
            amountPaid: g.grandTotal,
            balanceDue: 0,
            status: 'Paid',
            notes,
            historicalLineItems: g.lineItems,
            isHistorical: true,
            importSource,
            externalRef: g.externalRef,
            updatedDate: now,
            updatedBy: actorUserId,
          };
          if (existingId) {
            await repo.update({ invoiceId: existingId, organizationId }, patch);
            updated++;
          } else {
            await repo.save(
              repo.create({
                organizationId,
                invoiceNumber: g.invoiceNumber,
                invoiceCategory: 'Historical Invoice',
                sourceType: 'legacy_import',
                sourceId: g.externalRef,
                invoiceDate: g.invoiceDate,
                dueDate: g.invoiceDate,
                exchangeAmount: 0,
                isDeleted: false,
                createdDate: g.invoiceDate,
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
      totalLineItems: body.rows.length,
      groupedInvoices: groupedList.length,
      toInsert,
      toUpdate,
      inserted,
      updated,
      totalNetSum,
      skipped: errors.length,
      errors,
    };
  }
}
