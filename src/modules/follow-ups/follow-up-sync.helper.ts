import { EntityManager } from 'typeorm';
import { FollowUp } from '../../models/entities/follow-up';
import { Lead } from '../../models/entities/lead';
import { LeadProduct } from '../../models/entities/lead-product';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Product } from '../../models/entities/product';
import { FollowUpType } from '../../models/entities/simple-masters';
import { normalizeUnixSeconds } from '../../utils/unix-time';

export type FollowUpChannel = 'Call' | 'WhatsApp' | 'Email' | 'In-person';

/** Allocates the next org-scoped `FU00001`-style code using a row lock. */
export async function allocateFollowUpCode(
  manager: EntityManager,
  organizationId: string,
  now: number,
): Promise<string> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(OrganizationCodeSequence)
    .values({
      organizationId,
      masterTable: 'follow_ups',
      codePrefix: 'FU',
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
      masterTable: 'follow_ups',
    })
    .getOne();

  if (!seq) {
    throw new Error('Unable to allocate sequence for FU');
  }

  const nextNumber = (seq.lastNumber || 0) + 1;
  seq.lastNumber = nextNumber;
  seq.updatedDate = now;
  await manager.getRepository(OrganizationCodeSequence).save(seq);
  return `FU${String(nextNumber).padStart(5, '0')}`;
}

/** Maps a `follow_up_types.name` to a canonical `follow_ups.channel` value. */
export async function resolveChannelFromFollowUpTypeId(
  manager: EntityManager,
  organizationId: string,
  followUpTypeId: string | null | undefined,
): Promise<FollowUpChannel> {
  if (!followUpTypeId) return 'Call';
  const type = await manager.getRepository(FollowUpType).findOne({
    where: { organizationId, followUpTypeId },
  });
  if (!type) return 'Call';
  const name = `${type.name} ${type.code}`.toLowerCase();
  if (name.includes('whatsapp') || name.includes('wa')) return 'WhatsApp';
  if (name.includes('email') || name.includes('mail')) return 'Email';
  if (
    name.includes('in-person') ||
    name.includes('in person') ||
    name.includes('visit') ||
    name.includes('meeting') ||
    name.includes('demo')
  ) {
    return 'In-person';
  }
  return 'Call';
}

/** Builds a comma-joined product summary for `follow_ups.product_interest`. */
export async function resolveLeadProductInterest(
  manager: EntityManager,
  organizationId: string,
  leadId: string,
): Promise<string> {
  const rows = (await manager
    .getRepository(LeadProduct)
    .createQueryBuilder('lp')
    .innerJoin(Product, 'p', 'p.productId = lp.productId')
    .select('p.name', 'productName')
    .addSelect('lp.quantity', 'quantity')
    .where('lp.organizationId = :organizationId', { organizationId })
    .andWhere('lp.leadId = :leadId', { leadId })
    .orderBy('lp.createdDate', 'ASC')
    .getRawMany()) as Array<{ productName: string | null; quantity: string | number | null }>;

  if (rows.length === 0) return 'General Inquiry';
  return rows
    .map((r) => {
      const name = (r.productName || '').trim();
      const qty = Number(r.quantity || 1);
      if (!name) return '';
      return qty > 1 ? `${name} x${qty}` : name;
    })
    .filter(Boolean)
    .join(', ') || 'General Inquiry';
}

export interface UpsertFromLeadFollowUpParams {
  organizationId: string;
  userId: string | null;
  now: number;
  lead: Pick<Lead, 'leadId' | 'customerName' | 'phone' | 'address' | 'initialNote' | 'convertedCustomerId'>;
  leadFollowupId: string;
  followUpTypeId?: string | null;
  scheduledAt: number;
  status: string;
  outcome?: string | null;
  completedAt?: number | null;
  productInterest?: string | null;
  channel?: FollowUpChannel;
}

/**
 * Creates or updates the standalone `follow_ups` row linked to a `lead_followups`
 * record. Runs strictly inside the caller's `EntityManager` transaction so it
 * never triggers recursive cross-service calls.
 */
export async function upsertFollowUpFromLeadFollowUp(
  manager: EntityManager,
  params: UpsertFromLeadFollowUpParams,
): Promise<FollowUp> {
  const repo = manager.getRepository(FollowUp);
  const normalizedScheduledAt = normalizeUnixSeconds(params.scheduledAt);
  const existing = await repo.findOne({
    where: {
      organizationId: params.organizationId,
      leadFollowupId: params.leadFollowupId,
      isDeleted: false,
    },
  });

  const channel =
    params.channel ??
    (params.followUpTypeId !== undefined
      ? await resolveChannelFromFollowUpTypeId(
          manager,
          params.organizationId,
          params.followUpTypeId,
        )
      : existing?.channel ?? 'Call');

  const productInterest =
    params.productInterest !== undefined
      ? params.productInterest
      : existing?.productInterest ??
        (await resolveLeadProductInterest(manager, params.organizationId, params.lead.leadId));

  if (existing) {
    existing.leadId = params.lead.leadId;
    existing.sourceType = 'lead';
    existing.contactName = params.lead.customerName;
    existing.phone = params.lead.phone;
    existing.address = params.lead.address || null;
    existing.productInterest = productInterest || 'General Inquiry';
    existing.channel = channel;
    existing.scheduledAt = normalizedScheduledAt;
    existing.status = params.status;
    if (params.outcome !== undefined) {
      existing.outcome = params.outcome;
    }
    if (params.completedAt !== undefined) {
      existing.completedAt = params.completedAt;
    } else if (params.status === 'Scheduled') {
      existing.completedAt = null;
    }
    if (params.lead.convertedCustomerId && !existing.customerId) {
      existing.customerId = params.lead.convertedCustomerId;
    }
    existing.updatedBy = params.userId;
    existing.updatedDate = params.now;
    return repo.save(existing);
  }

  const code = await allocateFollowUpCode(manager, params.organizationId, params.now);
  return repo.save(
    repo.create({
      organizationId: params.organizationId,
      code,
      sourceType: 'lead',
      leadId: params.lead.leadId,
      leadFollowupId: params.leadFollowupId,
      customerId: params.lead.convertedCustomerId ?? null,
      convertedLeadId: null,
      contactName: params.lead.customerName,
      phone: params.lead.phone,
      productInterest: productInterest || 'General Inquiry',
      address: params.lead.address || null,
      channel,
      scheduledAt: normalizedScheduledAt,
      status: params.status,
      notes: params.lead.initialNote || null,
      outcome: params.outcome ?? null,
      completedAt: params.completedAt ?? (params.status === 'Completed' ? params.now : null),
      isDeleted: false,
      createdBy: params.userId,
      updatedBy: params.userId,
      createdDate: params.now,
      updatedDate: params.now,
    }),
  );
}

/** Updates a linked `follow_ups` row when a lead follow-up is closed (Completed/Cancelled/Missed). */
export async function closeLinkedFollowUp(
  manager: EntityManager,
  organizationId: string,
  leadFollowupId: string,
  status: 'Completed' | 'Cancelled' | 'Missed',
  outcome: string | null | undefined,
  userId: string | null,
  now: number,
): Promise<void> {
  const repo = manager.getRepository(FollowUp);
  const existing = await repo.findOne({
    where: { organizationId, leadFollowupId, isDeleted: false },
  });
  if (!existing) return;

  existing.status = status;
  if (outcome !== undefined) {
    existing.outcome = outcome;
  }
  existing.completedAt = status === 'Completed' ? now : existing.completedAt;
  existing.updatedBy = userId;
  existing.updatedDate = now;
  await repo.save(existing);
}

/** Soft-deletes open (`Scheduled`) linked `follow_ups` rows when a lead is soft-deleted. */
export async function softDeleteOpenFollowUpsForLead(
  manager: EntityManager,
  organizationId: string,
  leadId: string,
  userId: string | null,
  now: number,
): Promise<void> {
  await manager
    .getRepository(FollowUp)
    .createQueryBuilder()
    .update(FollowUp)
    .set({ isDeleted: true, updatedBy: userId, updatedDate: now })
    .where('organization_id = :organizationId', { organizationId })
    .andWhere('lead_id = :leadId', { leadId })
    .andWhere("status = 'Scheduled'")
    .andWhere('is_deleted = FALSE')
    .execute();
}

/** Syncs updated lead contact details onto open (`Scheduled`) linked `follow_ups` rows. */
export async function syncLeadContactToOpenFollowUps(
  manager: EntityManager,
  organizationId: string,
  leadId: string,
  patch: Partial<Pick<Lead, 'customerName' | 'phone' | 'address' | 'convertedCustomerId'>>,
  userId: string | null,
  now: number,
): Promise<void> {
  const updateSet: Record<string, unknown> = {};
  if (patch.customerName !== undefined) updateSet.contactName = patch.customerName;
  if (patch.phone !== undefined) updateSet.phone = patch.phone;
  if (patch.address !== undefined) updateSet.address = patch.address || null;
  if (patch.convertedCustomerId !== undefined) updateSet.customerId = patch.convertedCustomerId;
  if (Object.keys(updateSet).length === 0) return;

  updateSet.updatedBy = userId;
  updateSet.updatedDate = now;

  await manager
    .getRepository(FollowUp)
    .createQueryBuilder()
    .update(FollowUp)
    .set(updateSet)
    .where('organization_id = :organizationId', { organizationId })
    .andWhere('lead_id = :leadId', { leadId })
    .andWhere("status = 'Scheduled'")
    .andWhere('is_deleted = FALSE')
    .execute();
}
