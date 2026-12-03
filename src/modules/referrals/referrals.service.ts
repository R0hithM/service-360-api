import { EntityManager, In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { Invoice } from '../../models/entities/invoice';
import { Lead } from '../../models/entities/lead';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Referral } from '../../models/entities/referral';
import {
  ReferralCommission,
  type ReferralCommissionStatus,
} from '../../models/entities/referral-commission';
import { ReferralPayout } from '../../models/entities/referral-payout';
import { LeadStatus } from '../../models/entities/simple-masters';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
import type {
  CreateReferralInput,
  EditCommissionInput,
  ListReferralsQuery,
  RedeemCommissionInput,
  ReferralDto,
  ReferralOptionDto,
  ReferralPayoutDto,
  ReferralPerformanceDto,
  UpdateCommissionStatusInput,
  UpdateReferralInput,
} from './referrals.schema';

export function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function computeProductCommissionPaise(
  taxableValueRupees: number,
  quantity: number,
  commissionType: 'Fixed Amount' | 'Percentage',
  rateOrAmount: number,
): number {
  if (quantity <= 0 || rateOrAmount <= 0) return 0;
  if (commissionType === 'Fixed Amount') {
    return Math.round(toPaise(rateOrAmount) * quantity);
  }
  const taxablePaise = Math.max(0, toPaise(taxableValueRupees));
  return Math.round((taxablePaise * rateOrAmount) / 100);
}

async function allocateReferralCode(
  manager: EntityManager,
  organizationId: string,
  now: number,
): Promise<string> {
  const masterTable = 'referrals';
  const codePrefix = 'REF';

  await manager
    .createQueryBuilder()
    .insert()
    .into(OrganizationCodeSequence)
    .values({
      organizationId,
      masterTable,
      codePrefix,
      lastNumber: 0,
      createdDate: now,
      updatedDate: now,
    })
    .orIgnore()
    .execute();

  const seq = await manager
    .getRepository(OrganizationCodeSequence)
    .createQueryBuilder('seq')
    .setLock('pessimistic_write')
    .where('seq.organizationId = :organizationId AND seq.masterTable = :masterTable', {
      organizationId,
      masterTable,
    })
    .getOne();

  if (!seq) {
    throw new Error('Unable to allocate sequence for referrals');
  }

  const nextNumber = (seq.lastNumber || 0) + 1;
  seq.lastNumber = nextNumber;
  seq.updatedDate = now;
  await manager.getRepository(OrganizationCodeSequence).save(seq);
  return `${codePrefix}${String(nextNumber).padStart(5, '0')}`;
}

function toReferralDto(row: Referral): ReferralDto {
  return {
    id: row.referralId,
    code: row.code,
    name: row.name,
    companyName: row.companyName,
    referralCategory: row.referralCategory,
    phone: row.phone,
    email: row.email,
    address: row.address,
    city: row.city,
    state: row.state,
    status: row.status,
    remarks: row.remarks,
    createdDate: Number(row.createdDate),
    updatedDate: Number(row.updatedDate),
  };
}

export class ReferralsService {
  static async listOptions(organizationId: string): Promise<ReferralOptionDto[]> {
    const rows = await dbConfig.getRepository(Referral).find({
      where: { organizationId, status: 'Active', isDeleted: false },
      order: { name: 'ASC' },
    });
    return rows.map((r) => ({
      id: r.referralId,
      code: r.code,
      name: r.name,
      companyName: r.companyName,
      referralCategory: r.referralCategory,
      phone: r.phone,
    }));
  }

  static async listReferrals(
    organizationId: string,
    query: ListReferralsQuery,
  ): Promise<ReferralDto[]> {
    const rows = await dbConfig.getRepository(Referral).find({
      where: { organizationId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });

    const filtered = rows.filter((r) => {
      if (query.status && query.status !== 'all' && r.status !== query.status) {
        return false;
      }
      if (
        query.category &&
        query.category !== 'all' &&
        r.referralCategory.toLowerCase() !== query.category.toLowerCase()
      ) {
        return false;
      }
      if (query.search) {
        const q = query.search.toLowerCase();
        const matches = [r.name, r.companyName, r.code, r.phone, r.city, r.referralCategory].some(
          (v) => v && v.toLowerCase().includes(q),
        );
        if (!matches) return false;
      }
      return true;
    });

    if (filtered.length === 0) return [];
    const referralIds = filtered.map((r) => r.referralId);

    const [leads, customers, commissions, payouts, attributedInvoices] = await Promise.all([
      dbConfig.getRepository(Lead).find({
        where: { organizationId, referralId: In(referralIds), isDeleted: false },
      }),
      dbConfig.getRepository(Customer).find({
        where: { organizationId, referralId: In(referralIds), isDeleted: false },
      }),
      dbConfig.getRepository(ReferralCommission).find({
        where: { organizationId, referralId: In(referralIds) },
      }),
      dbConfig.getRepository(ReferralPayout).find({
        where: { organizationId, referralId: In(referralIds), status: 'Completed' },
      }),
      dbConfig.getRepository(Invoice).find({
        where: { organizationId, salesReferralId: In(referralIds), isDeleted: false },
      }),
    ]);

    return filtered.map((r) => {
      const refLeads = leads.filter((l) => l.referralId === r.referralId);
      const refCusts = customers.filter((c) => c.referralId === r.referralId);
      const refComms = commissions.filter((c) => c.referralId === r.referralId);
      const refPayouts = payouts.filter((p) => p.referralId === r.referralId);
      const refInvs = attributedInvoices.filter(
        (inv) => inv.salesReferralId === r.referralId && inv.status !== 'Cancelled',
      );

      let earnedPaise = 0;
      let pendingPaise = 0;
      let approvedPaise = 0;
      let legacyPaidPaise = 0;

      for (const comm of refComms) {
        if (comm.status === 'Reversed') continue;
        const amtPaise = toPaise(Number(comm.commissionAmount || 0));
        earnedPaise += amtPaise;
        if (comm.status === 'Pending') pendingPaise += amtPaise;
        else if (comm.status === 'Approved') approvedPaise += amtPaise;
        else if (comm.status === 'Paid') legacyPaidPaise += amtPaise;
      }

      const walletPaidPaise = refPayouts.reduce(
        (sum, p) => sum + toPaise(Number(p.amount || 0)),
        0,
      );
      const totalPaidPaise = legacyPaidPaise + walletPaidPaise;
      const redeemablePaise = Math.max(0, earnedPaise - totalPaidPaise);

      const invPaise = refInvs.reduce(
        (sum, inv) => sum + toPaise(Number(inv.subtotal || inv.grandTotal || 0)),
        0,
      );

      return {
        ...toReferralDto(r),
        referredLeadsCount: refLeads.length,
        convertedLeadsCount: refLeads.filter(
          (l) => Boolean(l.convertedCustomerId || l.convertedAt),
        ).length,
        acquiredCustomersCount: refCusts.length,
        productSalesCount: refComms.filter((c) => c.status !== 'Reversed').length,
        totalBusinessGenerated: fromPaise(invPaise),
        totalCommissionEarned: fromPaise(earnedPaise),
        pendingCommission: fromPaise(pendingPaise),
        approvedCommission: fromPaise(approvedPaise),
        paidCommission: fromPaise(totalPaidPaise),
        redeemableCommission: fromPaise(redeemablePaise),
      };
    });
  }

  static async createReferral(
    organizationId: string,
    userId: string | null,
    input: CreateReferralInput,
  ): Promise<ReferralDto> {
    const now = unixSeconds();
    const saved = await dbConfig.transaction(async (manager) => {
      const code = await allocateReferralCode(manager, organizationId, now);
      const repo = manager.getRepository(Referral);
      return repo.save(
        repo.create({
          organizationId,
          code,
          name: input.name,
          companyName: input.companyName || null,
          referralCategory: input.referralCategory,
          phone: input.phone,
          email: input.email || null,
          address: input.address || null,
          city: input.city || null,
          state: input.state || null,
          status: input.status || 'Active',
          remarks: input.remarks || null,
          isDeleted: false,
          createdBy: userId,
          updatedBy: userId,
          createdDate: now,
          updatedDate: now,
        }),
      );
    });
    return toReferralDto(saved);
  }

  static async updateReferral(
    organizationId: string,
    userId: string | null,
    referralId: string,
    input: UpdateReferralInput,
  ): Promise<ReferralDto> {
    const now = unixSeconds();
    const repo = dbConfig.getRepository(Referral);
    const existing = await repo.findOne({
      where: { organizationId, referralId, isDeleted: false },
    });
    if (!existing) {
      throw new Error('Referral profile not found');
    }

    if (input.name !== undefined) existing.name = input.name;
    if (input.companyName !== undefined) existing.companyName = input.companyName || null;
    if (input.referralCategory !== undefined) existing.referralCategory = input.referralCategory;
    if (input.phone !== undefined) existing.phone = input.phone;
    if (input.email !== undefined) existing.email = input.email || null;
    if (input.address !== undefined) existing.address = input.address || null;
    if (input.city !== undefined) existing.city = input.city || null;
    if (input.state !== undefined) existing.state = input.state || null;
    if (input.status !== undefined) existing.status = input.status;
    if (input.remarks !== undefined) existing.remarks = input.remarks || null;
    existing.updatedBy = userId;
    existing.updatedDate = now;

    const saved = await repo.save(existing);
    return toReferralDto(saved);
  }

  static async updateReferralStatus(
    organizationId: string,
    userId: string | null,
    referralId: string,
    status: 'Active' | 'Inactive',
  ): Promise<ReferralDto> {
    return this.updateReferral(organizationId, userId, referralId, { status });
  }

  static async getProfilePerformance(
    organizationId: string,
    referralId: string,
  ): Promise<ReferralPerformanceDto> {
    const referral = await dbConfig.getRepository(Referral).findOne({
      where: { organizationId, referralId, isDeleted: false },
    });
    if (!referral) {
      throw new Error('Referral profile not found');
    }

    const [leads, acquiredCustomers, commissions, payouts, txInvoices, leadStatuses, staffMembers] =
      await Promise.all([
        dbConfig.getRepository(Lead).find({
          where: { organizationId, referralId, isDeleted: false },
          order: { createdDate: 'DESC' },
        }),
        dbConfig.getRepository(Customer).find({
          where: { organizationId, referralId, isDeleted: false },
          order: { createdDate: 'DESC' },
        }),
        dbConfig.getRepository(ReferralCommission).find({
          where: { organizationId, referralId },
          order: { createdDate: 'DESC' },
        }),
        dbConfig.getRepository(ReferralPayout).find({
          where: { organizationId, referralId },
          order: { paidAt: 'DESC', createdDate: 'DESC' },
        }),
        dbConfig.getRepository(Invoice).find({
          where: { organizationId, salesReferralId: referralId, isDeleted: false },
          order: { invoiceDate: 'DESC' },
        }),
        dbConfig.getRepository(LeadStatus).find({ where: { organizationId } }),
        dbConfig.getRepository(StaffMember).find({ where: { organizationId } }),
      ]);

    const statusNameById = new Map(leadStatuses.map((s) => [s.leadStatusId, s.name]));
    const staffNameById = new Map(staffMembers.map((s) => [s.staffMemberId, s.name]));

    const acquiredCustomerIds = acquiredCustomers.map((c) => c.customerId);
    const acqInvoices =
      acquiredCustomerIds.length > 0
        ? await dbConfig.getRepository(Invoice).find({
            where: {
              organizationId,
              customerId: In(acquiredCustomerIds),
              isDeleted: false,
            },
          })
        : [];

    // Also look up converted customers linked to leads (in case any lead's customer is queried)
    const leadCustomerIds = leads
      .map((l) => l.convertedCustomerId)
      .filter((id): id is string => Boolean(id));
    const leadCustomers =
      leadCustomerIds.length > 0
        ? await dbConfig.getRepository(Customer).find({
            where: { organizationId, customerId: In(leadCustomerIds) },
          })
        : [];
    const customerMap = new Map<string, Customer>();
    for (const c of acquiredCustomers) customerMap.set(c.customerId, c);
    for (const c of leadCustomers) customerMap.set(c.customerId, c);

    // Also lookup customer names for commissions / sales
    const commCustomerIds = commissions
      .map((c) => c.customerId)
      .filter((id): id is string => Boolean(id && !customerMap.has(id)));
    if (commCustomerIds.length > 0) {
      const extraCustomers = await dbConfig.getRepository(Customer).find({
        where: { organizationId, customerId: In(commCustomerIds) },
      });
      for (const c of extraCustomers) customerMap.set(c.customerId, c);
    }

    const leadCodeById = new Map(leads.map((l) => [l.leadId, l.code]));

    // Deduplicate invoices by invoiceId for total business generated (never double-count!)
    const distinctInvoiceMap = new Map<string, Invoice>();
    for (const inv of txInvoices) {
      if (inv.status !== 'Cancelled') distinctInvoiceMap.set(inv.invoiceId, inv);
    }
    for (const inv of acqInvoices) {
      if (inv.status !== 'Cancelled') distinctInvoiceMap.set(inv.invoiceId, inv);
    }
    let totalBusinessPaise = 0;
    for (const inv of distinctInvoiceMap.values()) {
      totalBusinessPaise += toPaise(Number(inv.subtotal || inv.grandTotal || 0));
    }

    let totalCommissionPaise = 0;
    let pendingCommissionPaise = 0;
    let approvedCommissionPaise = 0;
    let legacyPaidCommissionPaise = 0;

    for (const c of commissions) {
      if (c.status === 'Reversed') continue;
      const amtPaise = toPaise(Number(c.commissionAmount || 0));
      totalCommissionPaise += amtPaise;
      if (c.status === 'Pending') pendingCommissionPaise += amtPaise;
      else if (c.status === 'Approved') approvedCommissionPaise += amtPaise;
      else if (c.status === 'Paid') legacyPaidCommissionPaise += amtPaise;
    }

    const walletPaidPaise = payouts
      .filter((p) => p.status === 'Completed')
      .reduce((sum, p) => sum + toPaise(Number(p.amount || 0)), 0);
    const totalPaidPaise = legacyPaidCommissionPaise + walletPaidPaise;
    const redeemablePaise = Math.max(0, totalCommissionPaise - totalPaidPaise);

    let convertedLeads = 0;
    let lostLeads = 0;
    let pendingLeads = 0;

    const referredLeads = leads.map((l) => {
      const statusLabel = statusNameById.get(l.leadStatusId) || 'New';
      const isConverted = Boolean(l.convertedCustomerId || l.convertedAt);
      const isLost = statusLabel.toLowerCase().includes('lost') || Boolean(l.lostReasonId);
      if (isConverted) convertedLeads++;
      else if (isLost) lostLeads++;
      else pendingLeads++;

      const cust = l.convertedCustomerId ? customerMap.get(l.convertedCustomerId) : undefined;
      const actualClosedPaise = l.convertedCustomerId
        ? acqInvoices
            .filter((inv) => inv.customerId === l.convertedCustomerId && inv.status !== 'Cancelled')
            .reduce((sum, inv) => sum + toPaise(Number(inv.subtotal || inv.grandTotal || 0)), 0)
        : 0;

      return {
        leadId: l.leadId,
        code: l.code,
        customerName: l.customerName,
        phone: l.phone,
        createdDate: Number(l.createdDate),
        assignedEmployee: l.assignedTo ? staffNameById.get(l.assignedTo) || null : null,
        status: statusLabel,
        estimatedDealValue: Number(l.estimatedValue || 0),
        conversionDate: l.convertedAt ? Number(l.convertedAt) : null,
        convertedCustomerId: l.convertedCustomerId,
        convertedCustomerName: cust?.name || null,
        actualClosedSalesValue: fromPaise(actualClosedPaise),
      };
    });

    const mappedAcquiredCustomers = acquiredCustomers.map((c) => {
      const custInvs = acqInvoices.filter(
        (inv) => inv.customerId === c.customerId && inv.status !== 'Cancelled',
      );
      const custBusinessPaise = custInvs.reduce(
        (sum, inv) => sum + toPaise(Number(inv.subtotal || inv.grandTotal || 0)),
        0,
      );
      const lastPurchaseDate =
        custInvs.length > 0
          ? Math.max(...custInvs.map((inv) => Number(inv.invoiceDate)))
          : null;

      return {
        customerId: c.customerId,
        code: c.code,
        name: c.name,
        phone: c.phone,
        createdDate: Number(c.createdDate),
        sourceLeadId: c.sourceLeadId,
        sourceLeadCode: c.sourceLeadId ? leadCodeById.get(c.sourceLeadId) || null : null,
        totalPurchases: custInvs.length,
        totalBusinessGenerated: fromPaise(custBusinessPaise),
        lastPurchaseDate,
      };
    });

    const directCustomersAcquired = acquiredCustomers.filter((c) => !c.sourceLeadId).length;

    const productSales = commissions.map((c) => {
      const inv = c.invoiceId ? distinctInvoiceMap.get(c.invoiceId) : undefined;
      return {
        referralCommissionId: c.referralCommissionId,
        saleDate: c.saleDate,
        invoiceId: c.invoiceId,
        invoiceNumber: c.invoiceNumber,
        customerId: c.customerId,
        customerName: c.customerId ? customerMap.get(c.customerId)?.name || null : null,
        productId: c.productId,
        productName: c.productName,
        sku: c.sku,
        quantity: Number(c.quantity),
        unitSellingPrice: Number(c.unitSellingPrice),
        taxableValue: Number(c.taxableValue),
        commissionType: c.commissionType,
        commissionRateOrAmount: Number(c.commissionRateOrAmount),
        commissionAmount: Number(c.commissionAmount),
        status: c.status,
        invoiceBalanceDue: inv ? Number(inv.balanceDue || 0) : 0,
        invoiceGrandTotal: inv ? Number(inv.grandTotal || 0) : 0,
      };
    });

    const commissionHistory = commissions.map((c) => ({
      referralCommissionId: c.referralCommissionId,
      saleDate: c.saleDate,
      invoiceId: c.invoiceId,
      invoiceNumber: c.invoiceNumber,
      customerId: c.customerId,
      customerName: c.customerId ? customerMap.get(c.customerId)?.name || null : null,
      productName: c.productName,
      commissionType: c.commissionType,
      commissionRateOrAmount: Number(c.commissionRateOrAmount),
      commissionAmount: Number(c.commissionAmount),
      status: c.status,
      approvedAt: c.approvedAt ? Number(c.approvedAt) : null,
      paidAt: c.paidAt ? Number(c.paidAt) : null,
      paymentMode: c.paymentMode ?? null,
      paymentReference: c.paymentReference,
      paymentNotes: c.paymentNotes,
      reversedAt: c.reversedAt ? Number(c.reversedAt) : null,
      reversalReason: c.reversalReason,
    }));

    return {
      profile: toReferralDto(referral),
      overview: {
        totalLeadsGenerated: leads.length,
        convertedLeads,
        pendingLeads,
        lostLeads,
        directCustomersAcquired,
        totalProductSales: commissions.filter((c) => c.status !== 'Reversed').length,
        totalBusinessGenerated: fromPaise(totalBusinessPaise),
        totalCommissionEarned: fromPaise(totalCommissionPaise),
        pendingCommission: fromPaise(pendingCommissionPaise),
        approvedCommission: fromPaise(approvedCommissionPaise),
        paidCommission: fromPaise(totalPaidPaise),
        redeemableCommission: fromPaise(redeemablePaise),
      },
      referredLeads,
      acquiredCustomers: mappedAcquiredCustomers,
      productSales,
      commissionHistory,
      payoutHistory: payouts.map((p) => ({
        id: p.referralPayoutId,
        payoutCode: p.payoutCode,
        referralId: p.referralId,
        amount: Number(p.amount),
        paymentMode: p.paymentMode,
        paymentReference: p.paymentReference,
        notes: p.notes,
        paidAt: Number(p.paidAt),
        status: p.status,
      })),
    };
  }

  static async updateCommissionStatus(
    organizationId: string,
    userId: string | null,
    commissionId: string,
    input: UpdateCommissionStatusInput,
  ): Promise<ReferralCommission> {
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(ReferralCommission);
      const existing = await repo.findOne({
        where: { organizationId, referralCommissionId: commissionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) {
        throw new Error('Referral commission record not found');
      }
      if (existing.status === 'Reversed') {
        throw new Error('Reversed commission records cannot be modified');
      }

      existing.status = input.status as ReferralCommissionStatus;
      if (input.status === 'Approved') {
        existing.approvedBy = userId;
        existing.approvedAt = existing.approvedAt ?? now;
      } else if (input.status === 'Paid') {
        existing.approvedBy = existing.approvedBy ?? userId;
        existing.approvedAt = existing.approvedAt ?? now;
        existing.paidAt = now;
        existing.paymentMode = input.paymentMode?.trim() || 'Bank Transfer';
        existing.paymentReference = input.paymentReference || null;
        existing.paymentNotes = input.paymentNotes || null;
      } else if (input.status === 'Reversed') {
        existing.reversedBy = userId;
        existing.reversedAt = now;
        existing.reversalReason = input.reversalReason || 'Reversed by admin';
      }
      existing.updatedBy = userId;
      existing.updatedDate = now;

      return repo.save(existing);
    });
  }

  static async redeemCommission(
    organizationId: string,
    userId: string | null,
    referralId: string,
    input: RedeemCommissionInput,
  ): Promise<ReferralPayoutDto> {
    const now = unixSeconds();
    const redeemPaise = toPaise(Number(input.amount));
    if (redeemPaise <= 0) {
      throw new Error('Redeem amount must be greater than 0');
    }

    return dbConfig.transaction(async (manager) => {
      const ref = await manager.getRepository(Referral).findOne({
        where: { organizationId, referralId, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ref) {
        throw new Error('Referral profile not found');
      }

      const [comms, payouts] = await Promise.all([
        manager.getRepository(ReferralCommission).find({
          where: { organizationId, referralId },
        }),
        manager.getRepository(ReferralPayout).find({
          where: { organizationId, referralId, status: 'Completed' },
        }),
      ]);

      let earnedPaise = 0;
      let legacyPaidPaise = 0;
      for (const c of comms) {
        if (c.status === 'Reversed') continue;
        const amtPaise = toPaise(Number(c.commissionAmount || 0));
        earnedPaise += amtPaise;
        if (c.status === 'Paid') legacyPaidPaise += amtPaise;
      }
      const walletPaidPaise = payouts.reduce(
        (sum, p) => sum + toPaise(Number(p.amount || 0)),
        0,
      );
      const redeemablePaise = Math.max(0, earnedPaise - (legacyPaidPaise + walletPaidPaise));
      if (redeemPaise > redeemablePaise) {
        throw new Error(
          `Redeem amount (₹${fromPaise(redeemPaise)}) exceeds available balance (₹${fromPaise(redeemablePaise)})`,
        );
      }

      const masterTable = 'referral_payouts';
      const codePrefix = 'RPAY';
      await manager
        .createQueryBuilder()
        .insert()
        .into(OrganizationCodeSequence)
        .values({
          organizationId,
          masterTable,
          codePrefix,
          lastNumber: 0,
          createdDate: now,
          updatedDate: now,
        })
        .orIgnore()
        .execute();

      const seq = await manager
        .getRepository(OrganizationCodeSequence)
        .createQueryBuilder('seq')
        .setLock('pessimistic_write')
        .where('seq.organization_id = :orgId AND seq.master_table = :table', {
          orgId: organizationId,
          table: masterTable,
        })
        .getOneOrFail();

      seq.lastNumber += 1;
      seq.updatedDate = now;
      await manager.getRepository(OrganizationCodeSequence).save(seq);
      const payoutCode = `${seq.codePrefix}${String(seq.lastNumber).padStart(5, '0')}`;

      const payoutRepo = manager.getRepository(ReferralPayout);
      const saved = await payoutRepo.save(
        payoutRepo.create({
          organizationId,
          referralId,
          payoutCode,
          amount: fromPaise(redeemPaise),
          paymentMode: input.paymentMode?.trim() || 'Bank Transfer',
          paymentReference: input.paymentReference?.trim() || null,
          notes: input.notes?.trim() || null,
          paidAt: now,
          status: 'Completed',
          createdBy: userId,
          updatedBy: userId,
          createdDate: now,
          updatedDate: now,
        }),
      );

      return {
        id: saved.referralPayoutId,
        payoutCode: saved.payoutCode,
        referralId: saved.referralId,
        amount: Number(saved.amount),
        paymentMode: saved.paymentMode,
        paymentReference: saved.paymentReference,
        notes: saved.notes,
        paidAt: Number(saved.paidAt),
        status: saved.status,
      };
    });
  }

  static async editCommission(
    organizationId: string,
    userId: string | null,
    commissionId: string,
    input: EditCommissionInput,
  ): Promise<ReferralCommission> {
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const repo = manager.getRepository(ReferralCommission);
      const existing = await repo.findOne({
        where: { organizationId, referralCommissionId: commissionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) {
        throw new Error('Referral commission record not found');
      }
      if (existing.status === 'Reversed') {
        throw new Error('Reversed commission records cannot be edited');
      }

      if (input.commissionAmount !== undefined) {
        const nextPaise = toPaise(Number(input.commissionAmount));
        if (nextPaise < 0) {
          throw new Error('Commission amount cannot be negative');
        }
        const [comms, payouts] = await Promise.all([
          repo.find({ where: { organizationId, referralId: existing.referralId } }),
          manager.getRepository(ReferralPayout).find({
            where: { organizationId, referralId: existing.referralId, status: 'Completed' },
          }),
        ]);
        let newEarnedPaise = nextPaise;
        let legacyPaidPaise = 0;
        for (const c of comms) {
          if (c.status === 'Reversed' || c.referralCommissionId === existing.referralCommissionId) {
            if (c.status === 'Paid' && c.referralCommissionId === existing.referralCommissionId) {
              legacyPaidPaise += nextPaise;
            }
            continue;
          }
          const p = toPaise(Number(c.commissionAmount || 0));
          newEarnedPaise += p;
          if (c.status === 'Paid') legacyPaidPaise += p;
        }
        const walletPaidPaise = payouts.reduce(
          (sum, p) => sum + toPaise(Number(p.amount || 0)),
          0,
        );
        if (newEarnedPaise < legacyPaidPaise + walletPaidPaise) {
          throw new Error(
            'Commission amount cannot be reduced below total already redeemed payouts',
          );
        }
        existing.commissionAmount = fromPaise(nextPaise);
      }

      if (input.status !== undefined) {
        existing.status = input.status;
        if (input.status === 'Approved') {
          existing.approvedBy = userId;
          existing.approvedAt = existing.approvedAt ?? now;
        }
      }
      if (input.paymentNotes !== undefined) {
        existing.paymentNotes = input.paymentNotes?.trim() || null;
      }
      existing.updatedBy = userId;
      existing.updatedDate = now;

      return repo.save(existing);
    });
  }
}
