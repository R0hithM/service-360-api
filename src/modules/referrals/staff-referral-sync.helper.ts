import { EntityManager } from 'typeorm';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Referral } from '../../models/entities/referral';
import { StaffMember } from '../../models/entities/staff-member';

export function mapStaffTypeToReferralCategory(staffType?: string | null): 'Technician' | 'Employee' {
  const lower = (staffType || '').trim().toLowerCase();
  if (lower.includes('field') || lower.includes('tech')) {
    return 'Technician';
  }
  return 'Employee';
}

function normalizePhoneTenDigits(phone?: string | null): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return (phone || '').trim() || '0000000000';
}

async function allocateReferralCode(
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
      masterTable: 'referrals',
      codePrefix: 'REF',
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
      masterTable: 'referrals',
    })
    .getOne();

  if (!seq) {
    throw new Error('Unable to allocate sequence for referrals');
  }

  const nextNumber = (seq.lastNumber || 0) + 1;
  seq.lastNumber = nextNumber;
  seq.updatedDate = now;
  await manager.getRepository(OrganizationCodeSequence).save(seq);
  return `REF${String(nextNumber).padStart(5, '0')}`;
}

/**
 * Ensures every staff member has a linked Referral profile in `referrals`.
 * Matches by `staff_member_id` first, then falls back to linking an unlinked
 * manual referral with the same 10-digit phone to prevent duplicates.
 */
export async function upsertReferralFromStaffMember(
  manager: EntityManager,
  staff: StaffMember,
  userId: string | null,
  now: number,
  options?: { updateCategory?: boolean },
): Promise<Referral> {
  const repo = manager.getRepository(Referral);
  const phone = normalizePhoneTenDigits(staff.phone);
  const category = mapStaffTypeToReferralCategory(staff.staffType);
  const status = staff.isActive ? 'Active' : 'Inactive';

  let existing = await repo.findOne({
    where: {
      organizationId: staff.organizationId,
      staffMemberId: staff.staffMemberId,
      isDeleted: false,
    },
  });

  if (!existing) {
    const candidates = await repo
      .createQueryBuilder('r')
      .where('r.organizationId = :organizationId', { organizationId: staff.organizationId })
      .andWhere('r.isDeleted = FALSE')
      .andWhere('r.staffMemberId IS NULL')
      .getMany();
    existing =
      candidates.find((c) => normalizePhoneTenDigits(c.phone) === phone) ?? null;
  }

  if (existing) {
    existing.staffMemberId = staff.staffMemberId;
    existing.name = staff.name;
    existing.phone = phone;
    existing.email = staff.email?.trim() || existing.email || null;
    existing.address = staff.residentialAddress?.trim() || existing.address || null;
    if (options?.updateCategory !== false) {
      existing.referralCategory = category;
    }
    existing.status = status;
    existing.updatedBy = userId;
    existing.updatedDate = now;
    return repo.save(existing);
  }

  const code = await allocateReferralCode(manager, staff.organizationId, now);
  return repo.save(
    repo.create({
      organizationId: staff.organizationId,
      code,
      name: staff.name,
      companyName: null,
      referralCategory: category,
      phone,
      email: staff.email?.trim() || null,
      address: staff.residentialAddress?.trim() || null,
      city: null,
      state: null,
      status,
      remarks: 'Auto-created from staff profile',
      staffMemberId: staff.staffMemberId,
      isDeleted: false,
      createdBy: userId,
      updatedBy: userId,
      createdDate: now,
      updatedDate: now,
    }),
  );
}

/** Deactivates (never deletes) a linked staff referral to preserve historical attributions. */
export async function deactivateReferralForStaffMember(
  manager: EntityManager,
  organizationId: string,
  staffMemberId: string,
  userId: string | null,
  now: number,
): Promise<void> {
  await manager
    .getRepository(Referral)
    .createQueryBuilder()
    .update(Referral)
    .set({ status: 'Inactive', updatedBy: userId, updatedDate: now })
    .where('organization_id = :organizationId', { organizationId })
    .andWhere('staff_member_id = :staffMemberId', { staffMemberId })
    .andWhere('is_deleted = FALSE')
    .execute();
}
