import { Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { AmcServiceVisit } from '../../models/entities/amc-service-visit';
import { CustomerProduct } from '../../models/entities/customer-product';
import { NextServiceDateHistory } from '../../models/entities/next-service-date-history';
import { Invoice } from '../../models/entities/invoice';
import { InvoicePayment } from '../../models/entities/invoice-payment';
import { DuePayment } from '../../models/entities/due-payment';
import { fromPaise, toPaise } from '../../utils/currency';
import { unixSeconds } from '../../utils/unix-time';
import { AmcContractRepository } from './amc-contract.repository';
import {
  AmcContractDto,
  AmcServiceVisitDto,
  AssignVisitInput,
  CompleteVisitInput,
  CreateAmcContractInput,
  ListAmcContractsResponseDto,
} from './amc-contract.schema';

function computeDaysRemaining(endDateStr: string): number {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const end = new Date(endDateStr);
  end.setHours(0, 0, 0, 0);
  const diffTime = end.getTime() - today.getTime();
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
}

function computeContractStatus(startDateStr: string, endDateStr: string): 'Active' | 'Scheduled' | 'Expiring' | 'Expired' {
  const days = computeDaysRemaining(endDateStr);
  const today = new Date().toISOString().slice(0, 10);
  if (startDateStr > today) return 'Scheduled';
  if (days < 0) return 'Expired';
  if (days <= 30) return 'Expiring';
  return 'Active';
}

function distributeVisitDates(startDateStr: string, endDateStr: string, totalVisits: number): string[] {
  if (totalVisits <= 1) return [startDateStr];

  const start = new Date(startDateStr);
  const end = new Date(endDateStr);
  const totalMs = end.getTime() - start.getTime();
  const stepMs = totalMs / totalVisits;

  const dates: string[] = [];
  for (let i = 1; i <= totalVisits; i++) {
    const visitDate = new Date(start.getTime() + stepMs * i);
    // Ensure last visit doesn't exceed end date
    if (i === totalVisits || visitDate > end) {
      dates.push(endDateStr);
    } else {
      dates.push(visitDate.toISOString().slice(0, 10));
    }
  }
  return dates;
}

function toVisitDto(v: AmcServiceVisit): AmcServiceVisitDto {
  return {
    amcServiceVisitId: v.amcServiceVisitId,
    organizationId: v.organizationId,
    amcContractId: v.amcContractId,
    customerId: v.customerId,
    customerProductId: v.customerProductId,
    visitNumber: v.visitNumber,
    sequenceNumber: v.sequenceNumber,
    serviceType: v.serviceType,
    coverage: v.coverage,
    scheduledDate: v.scheduledDate,
    technicianId: v.technicianId,
    technicianName: v.technicianName,
    status: v.status,
    startedDate: v.startedDate,
    completedDate: v.completedDate,
    completedBy: v.completedBy,
    completionNotes: v.completionNotes,
    cancellationReason: v.cancellationReason,
    serviceRequestId: v.serviceRequestId ?? null,
    invoiceId: v.invoiceId ?? null,
    invoiceNumber: v.invoiceNumber ?? null,
    createdDate: Number(v.createdDate),
    updatedDate: Number(v.updatedDate),
  };
}

export function computeAmcMissedSummary(
  visits: AmcServiceVisitDto[],
  contractStatus: string,
  totalVisits: number,
  todayIso: string,
): {
  activeMissedVisits: AmcServiceVisitDto[];
  activeMissedCount: number;
  historicalMissedCount: number;
  expiredUnusedVisits: number;
} {
  const completedVisits = visits.filter((v) => v.status === 'Completed');
  const latestCompleted = completedVisits.reduce<AmcServiceVisitDto | null>((best, curr) => {
    if (!best) return curr;
    if (curr.sequenceNumber !== best.sequenceNumber) {
      return curr.sequenceNumber > best.sequenceNumber ? curr : best;
    }
    const currDate = (curr.completedDate || curr.scheduledDate || '').slice(0, 10);
    const bestDate = (best.completedDate || best.scheduledDate || '').slice(0, 10);
    return currDate > bestDate ? curr : best;
  }, null);

  const overdueUncompleted = visits.filter(
    (v) => v.status !== 'Completed' && v.status !== 'Cancelled' && v.scheduledDate < todayIso,
  );

  const activeMissedVisits = overdueUncompleted.filter((v) => {
    if (!latestCompleted) return true;
    if (v.sequenceNumber > latestCompleted.sequenceNumber) return true;
    const latestDate = (latestCompleted.completedDate || latestCompleted.scheduledDate || '').slice(0, 10);
    return v.sequenceNumber === latestCompleted.sequenceNumber && v.scheduledDate > latestDate;
  });

  const activeIds = new Set(activeMissedVisits.map((v) => v.amcServiceVisitId));
  const historicalMissedCount = overdueUncompleted.filter((v) => !activeIds.has(v.amcServiceVisitId)).length;
  const expiredUnusedVisits =
    contractStatus === 'Expired' ? Math.max(0, totalVisits - completedVisits.length) : 0;

  return {
    activeMissedVisits,
    activeMissedCount: activeMissedVisits.length,
    historicalMissedCount,
    expiredUnusedVisits,
  };
}

@Service()
export class AmcContractService {
  constructor(private readonly amcRepo: AmcContractRepository) {}

  async createContract(
    organizationId: string,
    input: CreateAmcContractInput,
    userId?: string | null
  ): Promise<AmcContractDto> {
    // 1. Verify Customer
    const customer = await this.amcRepo.customerRepo.findOne({
      where: { organizationId, customerId: input.customerId, isDeleted: false },
    });
    if (!customer) {
      throw new ApiError('AMC.createContract', 'Customer not found or does not belong to this organization');
    }

    // 2. Verify Covered Product
    const product = await this.amcRepo.productRepo.findOne({
      where: { organizationId, customerProductId: input.customerProductId, isDeleted: false },
    });
    if (!product) {
      throw new ApiError('AMC.createContract', 'Customer product not found');
    }

    // 3. Verify Master AMC Plan
    const plan = await this.amcRepo.planRepo.findOne({
      where: { organizationId, amcPlanId: input.amcPlanId },
    });
    if (!plan) {
      throw new ApiError('AMC.createContract', 'AMC Master Plan not found');
    }

    // 4. Eligibility & Overlap Validation
    const todayStr = new Date().toISOString().slice(0, 10);

    // Scenario A: Check Active Warranty Overlap
    if (product.warrantyEndDate && product.warrantyEndDate >= todayStr) {
      if (input.startDate <= product.warrantyEndDate) {
        const nextDay = new Date(product.warrantyEndDate);
        nextDay.setDate(nextDay.getDate() + 1);
        const nextDayStr = nextDay.toISOString().slice(0, 10);
        throw new ApiError(
          'AMC.createContract',
          `Product has active warranty until ${product.warrantyEndDate}. AMC contract cannot start before warranty expiry. Next eligible start date is ${nextDayStr}.`
        );
      }
    }

    // Scenario B: Check Active AMC Overlap
    const existingActiveAmcs = await this.amcRepo.findActiveContractsForProduct(organizationId, input.customerProductId);
    for (const existing of existingActiveAmcs) {
      if (existing.endDate >= input.startDate) {
        const nextDay = new Date(existing.endDate);
        nextDay.setDate(nextDay.getDate() + 1);
        const nextDayStr = nextDay.toISOString().slice(0, 10);
        throw new ApiError(
          'AMC.createContract',
          `Product already has an active AMC contract (${existing.contractNumber}) valid until ${existing.endDate}. Next eligible renewal start date is ${nextDayStr}.`
        );
      }
    }

    const now = unixSeconds();
    const contractNumber =
      input.contractNumber?.trim() ||
      `AMC-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

    const totalVisits = Number(plan.visits) > 0 ? Number(plan.visits) : 4;
    const initialStatus = computeContractStatus(input.startDate, input.endDate);

    const normalizedPayments = Array.isArray(input.payments)
      ? input.payments.filter((p) => Number(p.amount) > 0 && String(p.paymentMode || '').trim().length > 0)
      : [];
    const paidPaise = toPaise(Number(input.amountPaid || 0));
    if (normalizedPayments.length > 0) {
      const splitSumPaise = normalizedPayments.reduce((sum, p) => sum + toPaise(Number(p.amount)), 0);
      if (Math.abs(splitSumPaise - paidPaise) > 1) {
        throw new ApiError(
          'AMC.createContract',
          'Sum of split payment amounts must match amountPaid',
        );
      }
    }

    const effectivePaymentMethod =
      normalizedPayments.length > 0
        ? normalizedPayments.map((p) => p.paymentMode.trim()).join(' + ').slice(0, 255)
        : input.paymentMethod || null;

    let createdInvoiceId: string | null = null;
    let createdInvoiceNumber: string | null = null;

    // Use transaction for atomic multi-table persistence
    return dbConfig.transaction(async (tx) => {
      // Step A: Create Unified Invoice if requested
      if (input.generateInvoice) {
        const invoiceNumber = `INV-AMC-${Date.now().toString().slice(-6)}`;
        const invoiceRepo = tx.getRepository(Invoice);
        const dueRepo = tx.getRepository(DuePayment);

        const invoice = invoiceRepo.create({
          organizationId,
          invoiceNumber,
          customerId: customer.customerId,
          customerName: customer.name,
          customerPhone: customer.phone || null,
          customerEmail: customer.email || null,
          customerAddress: customer.address || null,
          invoiceCategory: input.invoiceCategory?.trim() || 'AMC',
          sourceType: 'amc_contract',
          sourceId: contractNumber,
          invoiceDate: now,
          dueDate: input.dueDate ? Math.floor(new Date(input.dueDate).getTime() / 1000) : null,
          subtotal: input.basePrice,
          taxAmount: input.taxAmount,
          discountAmount: input.discountAmount,
          grandTotal: input.grandTotal,
          amountPaid: input.amountPaid,
          balanceDue: input.balanceDue,
          status: input.balanceDue <= 0 ? 'Paid' : input.amountPaid > 0 ? 'Partially Paid' : 'Pending',
          createdDate: now,
          updatedDate: now,
          createdBy: userId || null,
          notes: input.notes || `${plan.name} Contract for ${product.productName}`,
        });

        const savedInvoice = await invoiceRepo.save(invoice);
        createdInvoiceId = savedInvoice.invoiceId;
        createdInvoiceNumber = savedInvoice.invoiceNumber;

        const paymentRepo = tx.getRepository(InvoicePayment);
        if (normalizedPayments.length > 0) {
          for (const p of normalizedPayments) {
            const invPayment = paymentRepo.create({
              organizationId,
              invoiceId: savedInvoice.invoiceId,
              customerId: customer.customerId,
              paymentMode: p.paymentMode.trim().slice(0, 50),
              amount: fromPaise(toPaise(Number(p.amount))),
              paymentDate: now,
              referenceNo: contractNumber,
              paymentTransactionId: null,
              receiptNumber: null,
              paymentSource: 'amc_activation',
              isReversed: false,
              notes: `Initial AMC settlement (${contractNumber})`,
              createdDate: now,
              updatedDate: now,
              createdBy: userId || null,
              updatedBy: userId || null,
            });
            await paymentRepo.save(invPayment);
          }
        } else if (paidPaise > 0) {
          const invPayment = paymentRepo.create({
            organizationId,
            invoiceId: savedInvoice.invoiceId,
            customerId: customer.customerId,
            paymentMode: (input.paymentMethod || 'Cash').slice(0, 50),
            amount: fromPaise(paidPaise),
            paymentDate: now,
            referenceNo: contractNumber,
            paymentTransactionId: null,
            receiptNumber: null,
            paymentSource: 'amc_activation',
            isReversed: false,
            notes: `Initial AMC settlement (${contractNumber})`,
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
            updatedBy: userId || null,
          });
          await paymentRepo.save(invPayment);
        }

        // Create Due Payment record if balance > 0
        if (input.balanceDue > 0) {
          const dueTimestamp = input.dueDate
            ? Math.floor(new Date(input.dueDate).getTime() / 1000)
            : input.endDate
            ? Math.floor(new Date(input.endDate).getTime() / 1000)
            : null;

          const due = dueRepo.create({
            organizationId,
            invoiceId: savedInvoice.invoiceId,
            customerId: customer.customerId,
            customerName: customer.name,
            customerPhone: customer.phone || null,
            invoiceCategory: input.invoiceCategory?.trim() || 'AMC',
            originalAmount: input.grandTotal,
            paidAmount: input.amountPaid,
            outstandingAmount: input.balanceDue,
            dueDate: dueTimestamp,
            status: paidPaise > 0 ? 'Partially Paid' : 'Pending',
            notes: input.dueNote?.trim() || input.notes || `${plan.name} Contract for ${product.productName}`,
            isDeleted: false,
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
          });
          await dueRepo.save(due);
        }
      }

      // Step B: Create Customer AMC Contract
      const contractRepo = tx.getRepository(CustomerAmcContract);
      const contract = contractRepo.create({
        organizationId,
        contractNumber,
        customerId: customer.customerId,
        customerProductId: product.customerProductId,
        amcPlanId: plan.amcPlanId,
        invoiceId: createdInvoiceId,
        startDate: input.startDate,
        endDate: input.endDate,
        basePrice: input.basePrice,
        taxAmount: input.taxAmount,
        discountAmount: input.discountAmount,
        grandTotal: input.grandTotal,
        amountPaid: input.amountPaid,
        balanceDue: input.balanceDue,
        totalVisits,
        completedVisits: 0,
        status: initialStatus,
        paymentMethod: effectivePaymentMethod,
        dueDate: input.dueDate || null,
        nextServiceDate: input.nextServiceDate,
        notes: input.notes || null,
        isDeleted: false,
        createdBy: userId || null,
        createdDate: now,
        updatedDate: now,
      });

      const savedContract = await contractRepo.save(contract);

      // Step C: Update Customer Product tracking date & record NextServiceDateHistory (no auto-generated visits)
      const previousNextDate = product.nextServiceDate ?? null;
      const cpRepo = tx.getRepository(CustomerProduct);
      product.nextServiceDate = input.nextServiceDate;
      product.nextServiceDateUpdatedAt = now;
      product.nextServiceDateUpdatedBy = userId || null;
      product.updatedBy = userId || null;
      product.updatedDate = now;
      await cpRepo.save(product);

      const historyRepo = tx.getRepository(NextServiceDateHistory);
      await historyRepo.save(
        historyRepo.create({
          organizationId,
          customerId: customer.customerId,
          customerProductId: product.customerProductId,
          serviceRequestId: null,
          amcContractId: savedContract.amcContractId,
          serviceCategory: 'AMC',
          previousDate: previousNextDate,
          newDate: input.nextServiceDate,
          changeSource: 'AMC_ACTIVATION',
          reason: `Initial next service date set on AMC activation (${contractNumber})`,
          changedBy: null,
          changedById: userId || null,
          changedAt: now,
        }),
      );

      const visitsDto: AmcServiceVisitDto[] = [];

      return {
        amcContractId: savedContract.amcContractId,
        organizationId: savedContract.organizationId,
        contractNumber: savedContract.contractNumber,
        customerId: savedContract.customerId,
        customerName: customer.name,
        customerPhone: customer.phone,
        customerAddress: customer.address || null,
        customerProductId: savedContract.customerProductId,
        productName: product.productName,
        serialNumber: product.serialNumber,
        amcPlanId: savedContract.amcPlanId,
        planName: plan.name,
        planCoverage: plan.coverage || null,
        validityMonths: plan.validityMonths || 12,
        invoiceId: savedContract.invoiceId,
        invoiceNumber: createdInvoiceNumber,
        startDate: savedContract.startDate,
        endDate: savedContract.endDate,
        basePrice: Number(savedContract.basePrice),
        taxAmount: Number(savedContract.taxAmount),
        discountAmount: Number(savedContract.discountAmount),
        grandTotal: Number(savedContract.grandTotal),
        amountPaid: Number(savedContract.amountPaid),
        balanceDue: Number(savedContract.balanceDue),
        totalVisits: savedContract.totalVisits,
        completedVisits: savedContract.completedVisits,
        visitsRatio: `0/${savedContract.totalVisits}`,
        daysRemaining: computeDaysRemaining(savedContract.endDate),
        status: savedContract.status,
        paymentMethod: savedContract.paymentMethod,
        dueDate: savedContract.dueDate,
        nextServiceDate: savedContract.nextServiceDate ?? null,
        notes: savedContract.notes,
        visits: visitsDto,
        createdDate: Number(savedContract.createdDate),
        updatedDate: Number(savedContract.updatedDate),
      };
    });
  }

  async listContracts(
    organizationId: string,
    opts: {
      status?: string;
      search?: string;
      page?: number;
      limit?: number;
    }
  ): Promise<ListAmcContractsResponseDto> {
    const page = opts.page || 1;
    const limit = opts.limit || 50;

    const {
      contracts,
      totalCount,
      customersMap,
      productsMap,
      plansMap,
      invoicesMap,
      visitsMap,
    } = await this.amcRepo.listContracts(organizationId, {
      status: opts.status,
      search: opts.search,
      page,
      limit,
    });

    const catalogProductIds = Array.from(
      new Set(
        Array.from(productsMap.values())
          .map((p) => p.productId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const productCategoryByProductId = new Map<string, string>();
    if (catalogProductIds.length > 0) {
      const catRows = (await dbConfig.query(
        `SELECT p.product_id AS "productId", pc.name AS "categoryName"
         FROM products p
         INNER JOIN product_categories pc ON pc.product_category_id = p.category_id
         WHERE p.organization_id = $1 AND p.product_id = ANY($2::uuid[])`,
        [organizationId, catalogProductIds],
      )) as Array<{ productId: string; categoryName: string | null }>;
      for (const r of catRows) {
        if (r.categoryName) productCategoryByProductId.set(r.productId, r.categoryName);
      }
    }

    let totalActive = 0;
    let totalExpiring = 0;
    let totalExpired = 0;

    const items: AmcContractDto[] = contracts.map((c) => {
      const cust = customersMap.get(c.customerId);
      const prod = productsMap.get(c.customerProductId);
      const plan = plansMap.get(c.amcPlanId);
      const inv = c.invoiceId ? invoicesMap.get(c.invoiceId) : undefined;
      const visits = visitsMap.get(c.amcContractId) || [];

      const completedCount = visits.filter((v) => v.status === 'Completed').length;
      const days = computeDaysRemaining(c.endDate);

      // Evaluate live status
      const effStatus = c.status === 'Cancelled' ? 'Cancelled' : computeContractStatus(c.startDate, c.endDate);

      if (effStatus === 'Active') totalActive++;
      else if (effStatus === 'Expiring') totalExpiring++;
      else if (effStatus === 'Expired') totalExpired++;

      const visitsDto: AmcServiceVisitDto[] = visits.map((v) => ({
        amcServiceVisitId: v.amcServiceVisitId,
        organizationId: v.organizationId,
        amcContractId: v.amcContractId,
        customerId: v.customerId,
        customerProductId: v.customerProductId,
        visitNumber: v.visitNumber,
        sequenceNumber: v.sequenceNumber,
        serviceType: v.serviceType,
        coverage: v.coverage,
        scheduledDate: v.scheduledDate,
        technicianId: v.technicianId,
        technicianName: v.technicianName,
        status: v.status,
        startedDate: v.startedDate,
        completedDate: v.completedDate,
        completedBy: v.completedBy,
        completionNotes: v.completionNotes,
        cancellationReason: v.cancellationReason,
        serviceRequestId: v.serviceRequestId ?? null,
        invoiceId: v.invoiceId ?? null,
        invoiceNumber: v.invoiceNumber ?? null,
        createdDate: Number(v.createdDate),
        updatedDate: Number(v.updatedDate),
      }));

      const todayIso = new Date().toISOString().slice(0, 10);
      const missedSummary = computeAmcMissedSummary(visitsDto, effStatus, c.totalVisits, todayIso);

      return {
        amcContractId: c.amcContractId,
        organizationId: c.organizationId,
        contractNumber: c.contractNumber,
        customerId: c.customerId,
        customerName: cust?.name || 'Unknown Customer',
        customerPhone: cust?.phone || null,
        customerAddress: cust?.address || null,
        customerProductId: c.customerProductId,
        productName: prod?.productName || 'Equipment',
        productCategoryName: prod?.productId ? (productCategoryByProductId.get(prod.productId) ?? null) : null,
        serialNumber: prod?.serialNumber || null,
        amcPlanId: c.amcPlanId,
        planName: plan?.name || 'AMC Plan',
        planCoverage: plan?.coverage || null,
        validityMonths: plan?.validityMonths || 12,
        invoiceId: c.invoiceId,
        invoiceNumber: inv?.invoiceNumber || null,
        startDate: c.startDate,
        endDate: c.endDate,
        basePrice: Number(c.basePrice),
        taxAmount: Number(c.taxAmount),
        discountAmount: Number(c.discountAmount),
        grandTotal: Number(c.grandTotal),
        amountPaid: Number(c.amountPaid),
        balanceDue: Number(c.balanceDue),
        totalVisits: c.totalVisits,
        completedVisits: completedCount,
        activeMissedCount: missedSummary.activeMissedCount,
        activeMissedVisits: missedSummary.activeMissedVisits,
        historicalMissedCount: missedSummary.historicalMissedCount,
        expiredUnusedVisits: missedSummary.expiredUnusedVisits,
        visitsRatio: `${completedCount}/${c.totalVisits}`,
        daysRemaining: days,
        status: effStatus,
        paymentMethod: c.paymentMethod,
        dueDate: c.dueDate,
        nextServiceDate: c.nextServiceDate ?? null,
        notes: c.notes,
        visits: visitsDto,
        createdDate: Number(c.createdDate),
        updatedDate: Number(c.updatedDate),
      };
    });

    return {
      items,
      summary: {
        totalActive,
        totalExpiring,
        totalExpired,
        totalContracts: totalCount,
      },
      pagination: {
        page,
        limit,
        totalCount,
        totalPages: Math.ceil(totalCount / limit) || 1,
      },
    };
  }

  async getContractById(
    organizationId: string,
    amcContractId: string
  ): Promise<AmcContractDto> {
    const contract = await this.amcRepo.findContractById(organizationId, amcContractId);
    if (!contract) {
      throw new ApiError('AMC.getContractById', 'AMC Contract not found');
    }

    const [customer, product, plan, invoice, visits] = await Promise.all([
      this.amcRepo.customerRepo.findOne({ where: { organizationId, customerId: contract.customerId } }),
      this.amcRepo.productRepo.findOne({ where: { organizationId, customerProductId: contract.customerProductId } }),
      this.amcRepo.planRepo.findOne({ where: { organizationId, amcPlanId: contract.amcPlanId } }),
      contract.invoiceId ? this.amcRepo.invoiceRepo.findOne({ where: { organizationId, invoiceId: contract.invoiceId } }) : null,
      this.amcRepo.findVisitsByContract(organizationId, contract.amcContractId),
    ]);

    const completedCount = visits.filter((v) => v.status === 'Completed').length;
    const days = computeDaysRemaining(contract.endDate);
    const effStatus = contract.status === 'Cancelled' ? 'Cancelled' : computeContractStatus(contract.startDate, contract.endDate);

    const visitsDto: AmcServiceVisitDto[] = visits.map(toVisitDto);

    const todayIso = new Date().toISOString().slice(0, 10);
    const missedSummary = computeAmcMissedSummary(visitsDto, effStatus, contract.totalVisits, todayIso);

    return {
      amcContractId: contract.amcContractId,
      organizationId: contract.organizationId,
      contractNumber: contract.contractNumber,
      customerId: contract.customerId,
      customerName: customer?.name || 'Unknown Customer',
      customerPhone: customer?.phone || null,
      customerAddress: customer?.address || null,
      customerProductId: contract.customerProductId,
      productName: product?.productName || 'Equipment',
      serialNumber: product?.serialNumber || null,
      amcPlanId: contract.amcPlanId,
      planName: plan?.name || 'AMC Plan',
      planCoverage: plan?.coverage || null,
      validityMonths: plan?.validityMonths || 12,
      invoiceId: contract.invoiceId,
      invoiceNumber: invoice?.invoiceNumber || null,
      startDate: contract.startDate,
      endDate: contract.endDate,
      basePrice: Number(contract.basePrice),
      taxAmount: Number(contract.taxAmount),
      discountAmount: Number(contract.discountAmount),
      grandTotal: Number(contract.grandTotal),
      amountPaid: Number(contract.amountPaid),
      balanceDue: Number(contract.balanceDue),
      totalVisits: contract.totalVisits,
      completedVisits: completedCount,
      activeMissedCount: missedSummary.activeMissedCount,
      activeMissedVisits: missedSummary.activeMissedVisits,
      historicalMissedCount: missedSummary.historicalMissedCount,
      expiredUnusedVisits: missedSummary.expiredUnusedVisits,
      visitsRatio: `${completedCount}/${contract.totalVisits}`,
      daysRemaining: days,
      status: effStatus,
      paymentMethod: contract.paymentMethod,
      dueDate: contract.dueDate,
      notes: contract.notes,
      visits: visitsDto,
      createdDate: Number(contract.createdDate),
      updatedDate: Number(contract.updatedDate),
    };
  }

  async getContractsByCustomer(
    organizationId: string,
    customerId: string
  ): Promise<AmcContractDto[]> {
    try {
      const contracts = await this.amcRepo.findContractsByCustomer(organizationId, customerId);
      if (!contracts || !contracts.length) return [];

      const contractIds = contracts.map((c) => c.amcContractId);
      const productIds = Array.from(new Set(contracts.map((c) => c.customerProductId))).filter(Boolean);
      const planIds = Array.from(new Set(contracts.map((c) => c.amcPlanId))).filter(Boolean);

      const [customer, products, plans, visits] = await Promise.all([
        this.amcRepo.customerRepo.findOne({ where: { organizationId, customerId } }),
        productIds.length > 0 ? this.amcRepo.productRepo.find({ where: { customerProductId: In(productIds) } }) : [],
        planIds.length > 0 ? this.amcRepo.planRepo.find({ where: { amcPlanId: In(planIds) } }) : [],
        contractIds.length > 0 ? this.amcRepo.visitRepo.find({ where: { amcContractId: In(contractIds), isDeleted: false } }) : [],
      ]);

      const productsMap = new Map(products.map((p) => [p.customerProductId, p]));
      const plansMap = new Map(plans.map((pl) => [pl.amcPlanId, pl]));
      const visitsMap = new Map<string, AmcServiceVisit[]>();
      for (const v of visits) {
        const list = visitsMap.get(v.amcContractId) || [];
        list.push(v);
        visitsMap.set(v.amcContractId, list);
      }

      const cpIdsForCat = products.map((p) => p.customerProductId);
      const productCategoryByCpId = new Map<string, string>();
      if (cpIdsForCat.length > 0 && dbConfig.isInitialized) {
        const catRows = (await dbConfig
          .query(
            `SELECT cp.customer_product_id AS "customerProductId", pc.name AS "categoryName"
             FROM customer_products cp
             LEFT JOIN products p ON p.product_id = cp.product_id
             INNER JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
             WHERE cp.organization_id = $1 AND cp.customer_product_id = ANY($2::uuid[])`,
            [organizationId, cpIdsForCat],
          )
          .catch(() => [])) as Array<{ customerProductId: string; categoryName: string | null }>;
        for (const r of catRows) {
          if (r.customerProductId && r.categoryName) {
            productCategoryByCpId.set(r.customerProductId, r.categoryName);
          }
        }
      }

      return contracts.map((c) => {
        const prod = productsMap.get(c.customerProductId);
        const plan = plansMap.get(c.amcPlanId);
        const cVisits = visitsMap.get(c.amcContractId) || [];
        const completedCount = cVisits.filter((v) => v.status === 'Completed').length;
        const days = computeDaysRemaining(c.endDate);
        const effStatus = c.status === 'Cancelled' ? 'Cancelled' : computeContractStatus(c.startDate, c.endDate);

        return {
          amcContractId: c.amcContractId,
          organizationId: c.organizationId,
          contractNumber: c.contractNumber,
          customerId: c.customerId,
          customerName: customer?.name || 'Unknown Customer',
          customerPhone: customer?.phone || null,
          customerAddress: customer?.address || null,
          customerProductId: c.customerProductId,
          productName: prod?.productName || 'Equipment',
          productCategoryName: productCategoryByCpId.get(c.customerProductId) ?? null,
          serialNumber: prod?.serialNumber || null,
          amcPlanId: c.amcPlanId,
          planName: plan?.name || 'AMC Plan',
          planCoverage: plan?.coverage || null,
          validityMonths: plan?.validityMonths || 12,
          invoiceId: c.invoiceId,
          startDate: c.startDate,
          endDate: c.endDate,
          basePrice: Number(c.basePrice),
          taxAmount: Number(c.taxAmount),
          discountAmount: Number(c.discountAmount),
          grandTotal: Number(c.grandTotal),
          amountPaid: Number(c.amountPaid),
          balanceDue: Number(c.balanceDue),
          totalVisits: c.totalVisits,
          completedVisits: completedCount,
          visitsRatio: `${completedCount}/${c.totalVisits}`,
          daysRemaining: days,
          status: effStatus,
          paymentMethod: c.paymentMethod,
          dueDate: c.dueDate,
          nextServiceDate: c.nextServiceDate ?? null,
          notes: c.notes,
          visits: cVisits.map(toVisitDto),
          createdDate: Number(c.createdDate),
          updatedDate: Number(c.updatedDate),
        };
      });
    } catch (err: unknown) {
      console.error('[AmcContractService.getContractsByCustomer] Error:', err);
      return [];
    }
  }

  async assignVisit(
    organizationId: string,
    visitId: string,
    input: AssignVisitInput
  ): Promise<AmcServiceVisitDto> {
    const visit = await this.amcRepo.visitRepo.findOne({
      where: { organizationId, amcServiceVisitId: visitId, isDeleted: false },
    });
    if (!visit) {
      throw new ApiError('AMC.assignVisit', 'AMC visit record not found');
    }

    const tech = await this.amcRepo.staffRepo.findOne({
      where: { staffMemberId: input.technicianId },
    });
    const techName = input.technicianName || tech?.name || 'Technician';

    visit.technicianId = input.technicianId;
    visit.technicianName = techName;
    visit.status = 'Assigned';
    visit.updatedDate = unixSeconds();

    const saved = await this.amcRepo.visitRepo.save(visit);

    return toVisitDto(saved);
  }

  async completeVisit(
    organizationId: string,
    visitId: string,
    input: CompleteVisitInput
  ): Promise<AmcServiceVisitDto> {
    const saved = await dbConfig.transaction(async (manager) => {
      const visitRepo = manager.getRepository(AmcServiceVisit);
      const contractRepo = manager.getRepository(CustomerAmcContract);

      const visit = await visitRepo.findOne({
        where: { organizationId, amcServiceVisitId: visitId, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (!visit) {
        throw new ApiError('AMC.completeVisit', 'AMC visit record not found', 404);
      }
      if (visit.status === 'Completed') {
        throw new ApiError('AMC.completeVisit', 'AMC visit is already completed', 409);
      }
      if (visit.status === 'Cancelled') {
        throw new ApiError('AMC.completeVisit', 'Cancelled AMC visits cannot be completed', 400);
      }

      const now = unixSeconds();
      const nowStr = new Date().toISOString().slice(0, 10);
      visit.status = 'Completed';
      visit.completedDate = input.completedDate || nowStr;
      visit.completedBy = input.completedBy || visit.technicianName || 'Technician';
      visit.completionNotes = input.completionNotes || null;
      visit.updatedDate = now;

      const savedVisit = await visitRepo.save(visit);

      const contract = await contractRepo.findOne({
        where: { organizationId, amcContractId: visit.amcContractId, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (contract) {
        const completedCount = await visitRepo.count({
          where: {
            organizationId,
            amcContractId: visit.amcContractId,
            status: 'Completed',
            isDeleted: false,
          },
        });
        contract.completedVisits = completedCount;
        contract.updatedDate = now;
        await contractRepo.save(contract);
      }

      return savedVisit;
    });

    return toVisitDto(saved);
  }
}
