import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';

export type CoverageBucket = 'Paid' | 'Warranty' | 'AMC';

function classifyCoverage(
  serviceType: string | null | undefined,
  isFullCoverage: boolean | null | undefined,
): CoverageBucket {
  const raw = String(serviceType || '').toLowerCase();
  if (raw.includes('amc')) return 'AMC';
  if (raw.includes('warranty')) return 'Warranty';
  if (isFullCoverage) return 'Warranty';
  return 'Paid';
}

function classifySpareCoverage(
  coverageType: string | null | undefined,
  isCovered: boolean | null | undefined,
): CoverageBucket {
  const raw = String(coverageType || '').toLowerCase();
  if (raw.includes('amc')) return 'AMC';
  if (raw.includes('warranty')) return 'Warranty';
  if (isCovered) return 'Warranty';
  return 'Paid';
}

function toNum(v: unknown): number {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function formatEpochIso(v: unknown): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v;
  const num = Number(v);
  if (!Number.isFinite(num) || num <= 0) return null;
  const ms = num > 1e11 ? num : num * 1000;
  return new Date(ms).toISOString();
}

export class CustomerFullReportService {
  static async getFullReport(organizationId: string, customerId: string) {
    const [customerRows, orgRows, settingsRows] = await Promise.all([
      dbConfig.query(
        `SELECT
           c.customer_id AS id,
           c.code,
           c.name,
           c.contact_person AS "contactPerson",
           c.phone,
           c.whatsapp,
           c.email,
           c.gstin,
           c.pan,
           c.address,
           c.city,
           c.pincode,
           c.status,
           c.customer_segment AS "customerSegment",
           c.created_date AS "createdDate"
         FROM customers c
         WHERE c.organization_id = $1
           AND c.customer_id = $2
           AND c.is_deleted = FALSE
         LIMIT 1`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `SELECT
           name, legal_name AS "legalName", gstin, pan,
           contact_email AS "contactEmail", contact_mobile AS "contactMobile",
           website, address_line1 AS "addressLine1", address_line2 AS "addressLine2",
           city, state, zip_code AS "zipCode"
         FROM organizations
         WHERE organization_id = $1
         LIMIT 1`,
        [organizationId],
      ) as Promise<Array<Record<string, unknown>>>,
      dbConfig.query(
        `SELECT
           company_tagline AS "companyTagline",
           bank_name AS "bankName",
           account_number AS "accountNumber",
           ifsc_code AS "ifscCode",
           branch_name AS "branchName",
           upi_id AS "upiId",
           upi_payee_name AS "upiPayeeName",
           terms_and_conditions AS "termsAndConditions",
           footer_text AS "footerText"
         FROM organization_invoice_settings
         WHERE organization_id = $1
         LIMIT 1`,
        [organizationId],
      ) as Promise<Array<Record<string, unknown>>>,
    ]);

    const customer = customerRows[0];
    if (!customer) {
      throw new ApiError('Customer.notFound', 'Customer not found.', 404);
    }

    const [
      productsRows,
      scheduleRows,
      servicesRows,
      sparesRows,
      complaintsRows,
      invoicesRows,
      invoicePaymentsRows,
      creditNotesRows,
      refundsRows,
      historicalPtRows,
    ] = await Promise.all([
      dbConfig.query(
        `SELECT
           cp.customer_product_id AS id,
           cp.product_name AS "productName",
           cp.brand,
           cp.model_name AS "modelName",
           cp.serial_number AS "serialNumber",
           cp.quantity,
           cp.price,
           cp.invoice_number AS "invoiceNumber",
           cp.purchase_date AS "purchaseDate",
           cp.warranty_start_date AS "warrantyStartDate",
           cp.warranty_end_date AS "warrantyEndDate",
           cp.warranty_timeline AS "warrantyTimeline",
           cp.service_interval_months AS "serviceIntervalMonths",
           cp.next_service_date AS "nextServiceDate",
           cp.status,
           cp.notes,
           amc.contract_number AS "amcContractNumber",
           amc.status AS "amcStatus",
           amc.start_date AS "amcStartDate",
           amc.end_date AS "amcEndDate"
         FROM customer_products cp
         LEFT JOIN LATERAL (
           SELECT contract_number, status, start_date, end_date
           FROM customer_amc_contracts c_amc
           WHERE c_amc.organization_id = cp.organization_id
             AND c_amc.customer_product_id = cp.customer_product_id
             AND c_amc.is_deleted = FALSE
           ORDER BY c_amc.created_date DESC
           LIMIT 1
         ) amc ON TRUE
         WHERE cp.organization_id = $1
           AND cp.customer_id = $2
           AND cp.is_deleted = FALSE
         ORDER BY cp.purchase_date ASC NULLS LAST, cp.created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           v.amc_service_visit_id AS id,
           cp.product_name AS "productName",
           v.visit_number AS "visitNumber",
           v.service_type AS "serviceType",
           v.coverage,
           v.scheduled_date AS "scheduledDate",
           v.technician_name AS "technicianName",
           v.status
         FROM amc_service_visits v
         LEFT JOIN customer_products cp ON cp.customer_product_id = v.customer_product_id
         WHERE v.organization_id = $1
           AND v.customer_id = $2
           AND v.is_deleted = FALSE
         ORDER BY v.scheduled_date ASC NULLS LAST, v.sequence_number ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           sr.service_request_id AS id,
           sr.request_number AS "requestNumber",
           cp.product_name AS "productName",
           sr.service_category AS "serviceCategory",
           sr.service_type AS "serviceType",
           sr.scheduled_date AS "scheduledDate",
           sr.time_slot AS "timeSlot",
           sr.technician_name AS "technicianName",
           sr.status,
           sr.complaint_remarks AS "complaintRemarks",
           sr.completion_notes AS "completionNotes",
           sr.started_at AS "startedAt",
           sr.completed_date AS "completedDate",
           sr.closure_timestamp AS "closureTimestamp",
           sr.total_charges AS "totalCharges",
           sr.customer_paid_amount AS "customerPaidAmount",
           sr.customer_balance_due AS "customerBalanceDue",
           sr.is_full_coverage AS "isFullCoverage",
           sr.coverage_waiver_amount AS "coverageWaiverAmount",
           sr.payment_mode AS "paymentMode",
           sr.payment_status AS "paymentStatus",
           sr.internal_notes AS "internalNotes",
           sr.is_historical AS "isHistorical",
           (
             SELECT STRING_AGG(sp.part_name || ' (x' || COALESCE(sp.quantity, 1) || ')', ', ')
             FROM customer_spare_parts sp
             WHERE sp.organization_id = sr.organization_id
               AND sp.service_request_id = sr.service_request_id
               AND sp.is_deleted = FALSE
           ) AS "sparesUsed"
         FROM customer_service_requests sr
         LEFT JOIN customer_products cp ON cp.customer_product_id = sr.customer_product_id
         WHERE sr.organization_id = $1
           AND sr.customer_id = $2
           AND sr.is_deleted = FALSE
         ORDER BY sr.scheduled_date ASC NULLS LAST, sr.created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           sp.customer_spare_part_id AS id,
           sp.part_name AS "partName",
           sp.part_code AS "partCode",
           sp.part_category AS "partCategory",
           sp.quantity,
           sp.unit_price AS "unitPrice",
           sp.total_price AS "totalPrice",
           sp.sale_date AS "saleDate",
           sp.technician_name AS "technicianName",
           sp.is_covered AS "isCovered",
           sp.coverage_type AS "coverageType",
           sp.status,
           sp.notes,
           sp.parent_product_name AS "parentProductName",
           sr.request_number AS "serviceRequestNumber",
           sr.service_type AS "serviceType"
         FROM customer_spare_parts sp
         LEFT JOIN customer_service_requests sr ON sr.service_request_id = sp.service_request_id
         WHERE sp.organization_id = $1
           AND sp.customer_id = $2
           AND sp.is_deleted = FALSE
         ORDER BY sp.sale_date ASC NULLS LAST, sp.created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           c.complaint_id AS id,
           c.complaint_number AS "complaintNumber",
           c.subject,
           c.priority,
           c.status,
           c.assigned_agent_name AS "assignedAgentName",
           c.scheduled_date AS "scheduledDate",
           c.remarks,
           c.remark_notes AS "remarkNotes",
           c.is_remark AS "isRemark",
           c.created_date AS "createdDate"
         FROM complaints c
         WHERE c.organization_id = $1
           AND c.customer_id = $2
           AND c.is_deleted = FALSE
         ORDER BY c.created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           invoice_id AS id,
           invoice_number AS "invoiceNumber",
           invoice_category AS "invoiceCategory",
           source_type AS "sourceType",
           invoice_date AS "invoiceDate",
           grand_total AS "grandTotal",
           amount_paid AS "amountPaid",
           balance_due AS "balanceDue",
           advance_applied_amount AS "advanceAppliedAmount",
           status,
           created_date AS "createdDate"
         FROM invoices
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
         ORDER BY invoice_date ASC NULLS LAST, created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           ip.payment_id AS id,
           ip.receipt_number AS "receiptNumber",
           ip.reference_no AS "referenceNo",
           ip.payment_mode AS "paymentMode",
           ip.payment_source AS "paymentSource",
           ip.amount,
           ip.payment_date AS "paymentDate",
           ip.notes,
           ip.created_date AS "createdDate",
           inv.invoice_number AS "invoiceNumber"
         FROM invoice_payments ip
         LEFT JOIN invoices inv ON inv.invoice_id = ip.invoice_id
         WHERE ip.organization_id = $1
           AND ip.customer_id = $2
           AND COALESCE(ip.is_reversed, FALSE) = FALSE
         ORDER BY ip.payment_date ASC NULLS LAST, ip.created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           credit_note_id AS id,
           code,
           issue_date AS "issueDate",
           note_type AS "noteType",
           credit_amount AS "creditAmount",
           remaining_credit AS "remainingCredit",
           retained_advance_amount AS "retainedAdvanceAmount",
           status,
           reason,
           created_date AS "createdDate"
         FROM credit_notes
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
         ORDER BY issue_date ASC NULLS LAST, created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           refund_id AS id,
           code,
           refund_date AS "refundDate",
           refund_amount AS "refundAmount",
           payment_mode AS "paymentMode",
           reference_no AS "referenceNo",
           status,
           notes,
           created_date AS "createdDate"
         FROM customer_refunds
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
         ORDER BY refund_date ASC NULLS LAST, created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,

      dbConfig.query(
        `SELECT
           payment_transaction_id AS id,
           receipt_number AS "receiptNumber",
           transaction_reference AS "referenceNo",
           payment_mode AS "paymentMode",
           'historical_import' AS "paymentSource",
           total_amount AS amount,
           payment_date AS "paymentDate",
           notes,
           created_date AS "createdDate",
           NULL AS "invoiceNumber"
         FROM payment_transactions
         WHERE organization_id = $1
           AND customer_id = $2
           AND is_deleted = FALSE
           AND status = 'Completed'
           AND is_historical = TRUE
         ORDER BY payment_date ASC NULLS LAST, created_date ASC`,
        [organizationId, customerId],
      ) as Promise<Array<Record<string, unknown>>>,
    ]);

    // Merge live invoice_payments with imported historical payment_transactions (dedup by receiptNumber)
    const seenReceipts = new Set(
      invoicePaymentsRows.map((p) => String(p.receiptNumber || '').trim()).filter(Boolean),
    );
    const paymentsRows = [
      ...invoicePaymentsRows,
      ...historicalPtRows.filter((p) => {
        const rn = String(p.receiptNumber || '').trim();
        return !rn || !seenReceipts.has(rn);
      }),
    ].sort((a, b) => Number(a.paymentDate || a.createdDate || 0) - Number(b.paymentDate || b.createdDate || 0));

    // Helper: parse read-only Spares entries from historical service call internal_notes
    const parseHistoricalSpares = (notes: unknown): Array<{ name: string; quantity: number; remark?: string }> => {
      if (typeof notes !== 'string' || !notes) return [];
      const m = notes.match(/(?:^|\|\s*)Spares:\s*([^|]+)/i);
      if (!m || !m[1]) return [];
      return m[1]
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((entry) => {
          const parsed = entry.match(/^(.*?)\s+x(\d+(?:\.\d+)?)(?:\s*\(([^)]+)\))?$/i);
          if (parsed) {
            return {
              name: parsed[1].trim(),
              quantity: Number(parsed[2]) > 0 ? Number(parsed[2]) : 1,
              remark: parsed[3]?.trim() || undefined,
            };
          }
          return { name: entry, quantity: 1 };
        });
    };

    // Map Services & compute coverage breakdown
    let paidServicesCount = 0;
    let warrantyServicesCount = 0;
    let amcServicesCount = 0;
    let paidCoveredAmount = 0;
    let warrantyCoveredAmount = 0;
    let amcCoveredAmount = 0;

    const services = servicesRows.map((sr) => {
      const coverage = classifyCoverage(
        sr.serviceType as string | null,
        Boolean(sr.isFullCoverage),
      );
      const total = toNum(sr.totalCharges);
      const waiver = toNum(sr.coverageWaiverAmount);
      const paid = toNum(sr.customerPaidAmount);
      const due = toNum(sr.customerBalanceDue);

      if (coverage === 'AMC') {
        amcServicesCount += 1;
        amcCoveredAmount += waiver > 0 ? waiver : total;
      } else if (coverage === 'Warranty') {
        warrantyServicesCount += 1;
        warrantyCoveredAmount += waiver > 0 ? waiver : total;
      } else {
        paidServicesCount += 1;
        paidCoveredAmount += paid;
      }

      const parsedHistSpares = !sr.sparesUsed ? parseHistoricalSpares(sr.internalNotes) : [];
      const sparesUsedText = sr.sparesUsed
        ? String(sr.sparesUsed)
        : parsedHistSpares.length > 0
          ? parsedHistSpares
              .map((s) => `${s.name} (x${s.quantity}${s.remark ? `, ${s.remark}` : ''})`)
              .join(', ')
          : null;

      return {
        id: String(sr.id),
        requestNumber: String(sr.requestNumber || '—'),
        productName: sr.productName ? String(sr.productName) : '—',
        serviceCategory: sr.serviceCategory ? String(sr.serviceCategory) : '—',
        serviceType: sr.serviceType ? String(sr.serviceType) : '—',
        coverage,
        scheduledDate: formatEpochIso(sr.scheduledDate),
        timeSlot: sr.timeSlot ? String(sr.timeSlot) : null,
        technicianName: sr.technicianName ? String(sr.technicianName) : 'Unassigned',
        status: String(sr.status || 'Scheduled'),
        complaintRemarks: sr.complaintRemarks ? String(sr.complaintRemarks) : null,
        completionNotes: sr.completionNotes ? String(sr.completionNotes) : null,
        sparesUsed: sparesUsedText,
        checkInAt: formatEpochIso(sr.startedAt),
        checkOutAt: formatEpochIso(sr.completedDate ?? sr.closureTimestamp),
        totalAmount: total,
        paidAmount: paid,
        balanceDue: due,
        waiverAmount: waiver,
        paymentMode: sr.paymentMode ? String(sr.paymentMode) : null,
      };
    });

    // Map Spare Parts
    let totalSparesValue = 0;
    const spares = sparesRows.map((sp) => {
      const totalPrice = toNum(sp.totalPrice);
      totalSparesValue += totalPrice;
      return {
        id: String(sp.id),
        partName: String(sp.partName || 'Spare Part'),
        partCode: sp.partCode ? String(sp.partCode) : null,
        quantity: toNum(sp.quantity) || 1,
        unitPrice: toNum(sp.unitPrice),
        totalPrice,
        saleDate: formatEpochIso(sp.saleDate),
        technicianName: sp.technicianName ? String(sp.technicianName) : '—',
        coverage: classifySpareCoverage(
          sp.coverageType as string | null,
          Boolean(sp.isCovered),
        ),
        parentProductName: sp.parentProductName ? String(sp.parentProductName) : null,
        serviceRequestNumber: sp.serviceRequestNumber ? String(sp.serviceRequestNumber) : null,
        status: sp.status ? String(sp.status) : null,
        notes: sp.notes ? String(sp.notes) : null,
      };
    });

    // Append read-only historical spare parts parsed from IMP-HIS-* internal_notes
    for (const sr of servicesRows) {
      const parsedHist = parseHistoricalSpares(sr.internalNotes);
      if (parsedHist.length === 0) continue;
      for (let i = 0; i < parsedHist.length; i++) {
        const hs = parsedHist[i];
        spares.push({
          id: `hist-sp-${String(sr.id)}-${i}`,
          partName: hs.name,
          partCode: null,
          quantity: hs.quantity,
          unitPrice: 0,
          totalPrice: 0,
          saleDate: formatEpochIso(sr.completedDate ?? sr.scheduledDate),
          technicianName: sr.technicianName ? String(sr.technicianName) : '—',
          coverage: classifySpareCoverage(
            hs.remark || null,
            Boolean(hs.remark && /amc|warrant/i.test(hs.remark)),
          ),
          parentProductName: sr.productName ? String(sr.productName) : null,
          serviceRequestNumber: sr.requestNumber ? String(sr.requestNumber) : null,
          status: 'Historical',
          notes: hs.remark || null,
        });
      }
    }

    // Map Products
    const products = productsRows.map((cp) => ({
      id: String(cp.id),
      productName: String(cp.productName || 'Product'),
      brand: cp.brand ? String(cp.brand) : null,
      modelName: cp.modelName ? String(cp.modelName) : null,
      serialNumber: cp.serialNumber ? String(cp.serialNumber) : '—',
      quantity: toNum(cp.quantity) || 1,
      amount: toNum(cp.price),
      invoiceNumber: cp.invoiceNumber ? String(cp.invoiceNumber) : null,
      purchaseDate: formatEpochIso(cp.purchaseDate),
      warrantyStartDate: formatEpochIso(cp.warrantyStartDate),
      warrantyEndDate: formatEpochIso(cp.warrantyEndDate),
      warrantyTimeline: cp.warrantyTimeline ? String(cp.warrantyTimeline) : null,
      serviceIntervalMonths: cp.serviceIntervalMonths ? Number(cp.serviceIntervalMonths) : null,
      nextServiceDate: formatEpochIso(cp.nextServiceDate),
      status: String(cp.status || 'Active'),
      amcContractNumber: cp.amcContractNumber ? String(cp.amcContractNumber) : null,
      amcStatus: cp.amcStatus ? String(cp.amcStatus) : null,
      notes: cp.notes ? String(cp.notes) : null,
    }));

    // Build Schedule (AMC visits + imported/scheduled IMP-REM-* service reminders)
    const schedule = scheduleRows.map((v) => ({
      id: String(v.id),
      productName: v.productName ? String(v.productName) : '—',
      visitNumber: v.visitNumber ? String(v.visitNumber) : '—',
      serviceType: v.serviceType ? String(v.serviceType) : 'AMC Visit',
      coverage: v.coverage ? String(v.coverage) : 'AMC',
      scheduledDate: formatEpochIso(v.scheduledDate),
      technicianName: v.technicianName ? String(v.technicianName) : null,
      status: String(v.status || 'Scheduled'),
    }));

    for (const sr of servicesRows) {
      const reqNo = String(sr.requestNumber || '');
      const statusStr = String(sr.status || '');
      if (reqNo.startsWith('IMP-REM-') || statusStr === 'Scheduled' || statusStr === 'Assigned') {
        const prodMatch =
          typeof sr.internalNotes === 'string'
            ? sr.internalNotes.match(/(?:^|\|\s*)Product:\s*([^|]+)/i)
            : null;
        schedule.push({
          id: `sr-sched-${String(sr.id)}`,
          productName:
            sr.productName && String(sr.productName) !== '—'
              ? String(sr.productName)
              : prodMatch?.[1]?.trim() || '—',
          visitNumber: reqNo || '—',
          serviceType: sr.serviceCategory ? String(sr.serviceCategory) : 'Scheduled Service',
          coverage: sr.serviceType ? String(sr.serviceType) : 'AMC',
          scheduledDate: formatEpochIso(sr.scheduledDate),
          technicianName: sr.technicianName ? String(sr.technicianName) : 'Unassigned',
          status: statusStr || 'Scheduled',
        });
      }
    }
    schedule.sort((a, b) => (a.scheduledDate || '').localeCompare(b.scheduledDate || ''));

    // Map Complaints
    const complaints = complaintsRows.map((c) => ({
      id: String(c.id),
      complaintNumber: String(c.complaintNumber || '—'),
      subject: String(c.subject || '—'),
      priority: String(c.priority || 'Medium'),
      status: String(c.status || 'Open'),
      assignedAgentName: c.assignedAgentName ? String(c.assignedAgentName) : 'Unassigned',
      scheduledDate: formatEpochIso(c.scheduledDate),
      remarks: c.remarks ? String(c.remarks) : null,
      resolutionNotes: c.remarkNotes ? String(c.remarkNotes) : null,
      isRemark: Boolean(c.isRemark),
      createdDate: formatEpochIso(c.createdDate),
    }));

    // Financial KPIs & unified chronological transaction ledger
    const activeInvoices = invoicesRows.filter(
      (i) => !['Cancelled', 'Void', 'Draft'].includes(String(i.status || '')),
    );
    const totalBilled = activeInvoices.reduce((s, i) => s + toNum(i.grandTotal), 0);
    const totalDue = activeInvoices.reduce((s, i) => s + toNum(i.balanceDue), 0);
    const totalPaidFromInvoices = activeInvoices.reduce((s, i) => s + toNum(i.amountPaid), 0);
    const totalPaymentsReceived = paymentsRows.reduce((s, p) => s + toNum(p.amount), 0);
    const totalPaid = Math.max(totalPaidFromInvoices, totalPaymentsReceived);

    const creditNoteBalance = creditNotesRows.reduce((s, cn) => s + toNum(cn.remainingCredit), 0);
    const advanceBalance = creditNotesRows.reduce(
      (s, cn) => s + toNum(cn.retainedAdvanceAmount),
      0,
    );

    type LedgerEntry = {
      sortTs: number;
      date: string | null;
      refNumber: string;
      type: 'Invoice' | 'Payment' | 'Credit Note' | 'Refund';
      description: string;
      mode: string;
      debit: number;
      credit: number;
      status: string;
    };

    const cleanInvoiceDescription = (rawCategory: string | null | undefined, rawSource: string | null | undefined): string => {
      const cat = String(rawCategory || rawSource || 'Sales').trim();
      if (/historical\s*invoice/i.test(cat)) return 'Historical Invoice';
      if (/opening\s*balance/i.test(cat)) return 'Opening Balance';
      if (/invoice$/i.test(cat)) return cat;
      return `${cat} Invoice`;
    };

    const rawLedger: LedgerEntry[] = [];
    for (const inv of activeInvoices) {
      const iso = formatEpochIso(inv.invoiceDate ?? inv.createdDate);
      rawLedger.push({
        sortTs: iso ? new Date(iso).getTime() : 0,
        date: iso,
        refNumber: String(inv.invoiceNumber || '—'),
        type: 'Invoice',
        description: cleanInvoiceDescription(inv.invoiceCategory as string | null, inv.sourceType as string | null),
        mode: 'Billed',
        debit: toNum(inv.grandTotal),
        credit: 0,
        status: String(inv.status || 'Issued'),
      });
    }
    for (const pay of paymentsRows) {
      const iso = formatEpochIso(pay.paymentDate ?? pay.createdDate);
      rawLedger.push({
        sortTs: iso ? new Date(iso).getTime() : 0,
        date: iso,
        refNumber: String(pay.receiptNumber || pay.referenceNo || 'PAY'),
        type: 'Payment',
        description: pay.invoiceNumber
          ? `Payment for ${String(pay.invoiceNumber)}`
          : String(pay.notes || 'Payment Received'),
        mode: String(pay.paymentMode || 'Cash'),
        debit: 0,
        credit: toNum(pay.amount),
        status: 'Received',
      });
    }
    for (const cn of creditNotesRows) {
      const iso = formatEpochIso(cn.issueDate ?? cn.createdDate);
      rawLedger.push({
        sortTs: iso ? new Date(iso).getTime() : 0,
        date: iso,
        refNumber: String(cn.code || 'CN'),
        type: 'Credit Note',
        description: String(cn.reason || cn.noteType || 'Credit Note Issued'),
        mode: 'Credit',
        debit: 0,
        credit: toNum(cn.creditAmount),
        status: String(cn.status || 'Issued'),
      });
    }
    for (const ref of refundsRows) {
      const iso = formatEpochIso(ref.refundDate ?? ref.createdDate);
      rawLedger.push({
        sortTs: iso ? new Date(iso).getTime() : 0,
        date: iso,
        refNumber: String(ref.code || 'REF'),
        type: 'Refund',
        description: String(ref.notes || 'Refund to Customer'),
        mode: String(ref.paymentMode || 'Cash'),
        debit: toNum(ref.refundAmount),
        credit: 0,
        status: String(ref.status || 'Completed'),
      });
    }

    // Chronological sort with same-day Invoice -> matching Payment pairing
    const extractRefToken = (ref: string): string | null => {
      const m1 = ref.match(/^IMP-INV-([A-Za-z0-9]+)/i);
      if (m1) return m1[1].toLowerCase();
      const m2 = ref.match(/^IMP-([A-Za-z0-9]+)-/i);
      if (m2 && !/^DUE/i.test(m2[1])) return m2[1].toLowerCase();
      return null;
    };

    const byDate = new Map<string, LedgerEntry[]>();
    for (const e of rawLedger) {
      const key = e.date || '0000-00-00';
      const bucket = byDate.get(key);
      if (bucket) bucket.push(e);
      else byDate.set(key, [e]);
    }

    const pairedLedger: LedgerEntry[] = [];
    const sortedDates = [...byDate.keys()].sort((a, b) => a.localeCompare(b));
    for (const dateKey of sortedDates) {
      const dayItems = byDate.get(dateKey)!;
      const invoices = dayItems.filter((e) => e.type === 'Invoice');
      const payments = dayItems.filter((e) => e.type === 'Payment');
      const others = dayItems.filter((e) => e.type !== 'Invoice' && e.type !== 'Payment');
      const usedPayments = new Set<number>();

      for (const inv of invoices) {
        pairedLedger.push(inv);
        const invToken = extractRefToken(inv.refNumber);
        const matchIdx = payments.findIndex((p, i) => {
          if (usedPayments.has(i)) return false;
          const payToken = extractRefToken(p.refNumber);
          if (invToken && payToken && invToken === payToken) return true;
          if (p.description.includes(inv.refNumber)) return true;
          if (inv.debit > 0 && Math.abs(inv.debit - p.credit) < 0.01) return true;
          return false;
        });
        if (matchIdx >= 0) {
          usedPayments.add(matchIdx);
          pairedLedger.push(payments[matchIdx]);
        }
      }
      payments.forEach((p, i) => {
        if (!usedPayments.has(i)) pairedLedger.push(p);
      });
      pairedLedger.push(...others);
    }

    let runningBalance = 0;
    const transactions = pairedLedger.map((entry) => {
      runningBalance = Math.round((runningBalance + entry.debit - entry.credit) * 100) / 100;
      return {
        date: entry.date,
        refNumber: entry.refNumber,
        type: entry.type,
        description: entry.description,
        mode: entry.mode,
        debit: entry.debit,
        credit: entry.credit,
        runningBalance,
        status: entry.status,
      };
    });

    const org = orgRows[0] ?? {};
    const settings = settingsRows[0] ?? {};

    return {
      generatedAt: new Date().toISOString(),
      organization: {
        name: String(org.name || org.legalName || 'VYAVAST'),
        gstin: org.gstin ? String(org.gstin) : null,
        pan: org.pan ? String(org.pan) : null,
        phone: org.contactMobile ? String(org.contactMobile) : null,
        email: org.contactEmail ? String(org.contactEmail) : null,
        website: org.website ? String(org.website) : null,
        address: [org.addressLine1, org.addressLine2, org.city, org.state, org.zipCode]
          .filter(Boolean)
          .join(', '),
        tagline: settings.companyTagline ? String(settings.companyTagline) : null,
        bankName: settings.bankName ? String(settings.bankName) : null,
        accountNumber: settings.accountNumber ? String(settings.accountNumber) : null,
        ifscCode: settings.ifscCode ? String(settings.ifscCode) : null,
        branchName: settings.branchName ? String(settings.branchName) : null,
        upiId: settings.upiId ? String(settings.upiId) : null,
        upiPayeeName: settings.upiPayeeName ? String(settings.upiPayeeName) : null,
        termsAndConditions: settings.termsAndConditions
          ? String(settings.termsAndConditions)
          : null,
        footerText: settings.footerText ? String(settings.footerText) : null,
      },
      customer: {
        id: String(customer.id),
        code: String(customer.code || '—'),
        name: String(customer.name || 'Customer'),
        contactPerson: customer.contactPerson ? String(customer.contactPerson) : null,
        phone: customer.phone ? String(customer.phone) : null,
        whatsapp: customer.whatsapp ? String(customer.whatsapp) : null,
        email: customer.email ? String(customer.email) : null,
        gstin: customer.gstin ? String(customer.gstin) : null,
        pan: customer.pan ? String(customer.pan) : null,
        address:
          [customer.address, customer.city, customer.pincode].filter(Boolean).join(', ') || null,
        status: String(customer.status || 'Active'),
        customerSegment: customer.customerSegment ? String(customer.customerSegment) : null,
        createdDate: formatEpochIso(customer.createdDate),
      },
      summary: {
        totalProducts: products.length,
        totalBilled: Math.round(totalBilled * 100) / 100,
        totalPaid: Math.round(totalPaid * 100) / 100,
        totalDue: Math.round(totalDue * 100) / 100,
        advanceBalance: Math.round(advanceBalance * 100) / 100,
        creditNoteBalance: Math.round(creditNoteBalance * 100) / 100,
        totalServices: services.length,
        paidServicesCount,
        warrantyServicesCount,
        amcServicesCount,
        paidCoveredAmount: Math.round(paidCoveredAmount * 100) / 100,
        warrantyCoveredAmount: Math.round(warrantyCoveredAmount * 100) / 100,
        amcCoveredAmount: Math.round(amcCoveredAmount * 100) / 100,
        totalSparesCount: spares.length,
        totalSparesValue: Math.round(totalSparesValue * 100) / 100,
        totalComplaints: complaints.length,
        openComplaints: complaints.filter(
          (c) => !['Closed', 'Resolved', 'Cancelled'].includes(c.status),
        ).length,
        resolvedComplaints: complaints.filter((c) =>
          ['Closed', 'Resolved'].includes(c.status),
        ).length,
      },
      products,
      schedule,
      services,
      spares,
      complaints,
      transactions,
    };
  }
}
