import { Service } from 'typedi';
import { EntityManager } from 'typeorm';
import { dbConfig } from '../../config/db';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Role } from '../../models/entities/role';
import { StaffMember } from '../../models/entities/staff-member';
import { User } from '../../models/entities/user';
import { unixSeconds } from '../../utils/unix-time';
import {
  deactivateReferralForStaffMember,
  upsertReferralFromStaffMember,
} from '../referrals/staff-referral-sync.helper';
import { StaffListFilter, StaffOptionsFilter } from './staff.schema';

/** Staff codes (STF00001 style) are allocated per organization. */
const STAFF_CODE_PREFIX = 'STF';
const STAFF_TABLE = 'staff_members';
const SECONDS_PER_DAY = 86_400;

const SORT_COLUMNS: Record<string, string> = {
  createdAt: 's.createdDate',
  name: 's.name',
  code: 's.code',
  joiningDate: 's.joiningDate',
  monthlyBaseSalary: 's.monthlyBaseSalary',
};

/** Fully-validated create payload handed to create(); nulls normalized. */
export interface CreateStaffRow {
  name: string;
  phone: string;
  email: string | null;
  emergencyContact: string | null;
  residentialAddress: string | null;
  staffType: string;
  roleId: string;
  joiningDate: number | null;
  experienceYears: number | null;
  monthlyBaseSalary: number;
  shiftStartTime: string | null;
  shiftEndTime: string | null;
  dailyWorkingHours: number | null;
  monthlyWeekOffs: number;
  notes: string | null;
  reportsTo?: string | null;
  bloodGroup?: string | null;
  skills?: string[] | null;
  isActive: boolean;
  portalPasswordHash?: string | null;
}

/** Raw aggregates for GET /api/staff/stats. */
export interface StaffStatsRaw {
  total: number;
  active: number;
  inactive: number;
  newThisMonth: number;
  typeCounts: Map<string, number>;
}

/**
 * Flat row returned by GET /api/staff/options - only the columns needed to
 * populate a UI select, fetched via a raw select so no full entities are
 * hydrated.
 */
export interface StaffOptionRow {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string | null;
  staffType: string;
  /** Role id taken from the staff row itself (always set), used as role ref id. */
  roleId: string;
  /** Role name resolved via a left join, null when the role row is missing. */
  roleName: string | null;
  hasPortalAccount?: boolean;
  hasErpAccess?: boolean;
}

@Service()
export class StaffRepository {
  // -------------------------------------------------------------- list + stats

  async list(filter: StaffListFilter): Promise<{ rows: StaffMember[]; total: number }> {
    return this.listWithSearch(filter);
  }

  /**
   * Unified staff list query builder supporting optional free-text search
   * and SQL-level duty status ordering (On Duty -> On Break -> Off Duty).
   */
  private async listWithSearch(
    filter: StaffListFilter,
  ): Promise<{ rows: StaffMember[]; total: number }> {
    const qb = dbConfig
      .getRepository(StaffMember)
      .createQueryBuilder('s')
      .leftJoinAndSelect('s.role', 'role')
      .where('s.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('s.isDeleted = false');

    if (filter.search) {
      qb.andWhere(
        `(
          s.name ILIKE :search
          OR s.phone ILIKE :search
          OR s.code ILIKE :search
          OR s.email ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );
    }

    if (filter.staffType) {
      qb.andWhere('s.staffType = :staffType', { staffType: filter.staffType });
    }
    if (filter.roleId) qb.andWhere('s.roleId = :roleId', { roleId: filter.roleId });
    if (filter.isActive !== undefined) {
      qb.andWhere('s.isActive = :isActive', { isActive: filter.isActive });
    }

    const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    qb.addSelect(
      `CASE
        WHEN EXISTS (
          SELECT 1 FROM staff_attendance_logs sal
          WHERE sal.organization_id = s.organization_id
            AND sal.staff_member_id = s.staff_member_id
            AND sal.work_date = :nowIst
            AND sal.login_at IS NOT NULL
            AND sal.logout_at IS NULL
            AND EXISTS (
              SELECT 1 FROM staff_attendance_breaks sab
              WHERE sab.organization_id = s.organization_id
                AND sab.attendance_log_id = sal.attendance_log_id
                AND sab.started_at IS NOT NULL
                AND sab.ended_at IS NULL
                AND sab.is_deleted = FALSE
            )
        ) THEN 1
        WHEN EXISTS (
          SELECT 1 FROM staff_attendance_logs sal
          WHERE sal.organization_id = s.organization_id
            AND sal.staff_member_id = s.staff_member_id
            AND sal.work_date = :nowIst
            AND sal.login_at IS NOT NULL
            AND sal.logout_at IS NULL
        ) THEN 0
        ELSE 2
      END`,
      'duty_sort_rank',
    ).setParameter('nowIst', nowIst);

    qb.orderBy('duty_sort_rank', 'ASC').addOrderBy(
      SORT_COLUMNS[filter.sortBy] ?? SORT_COLUMNS.createdAt,
      filter.sortOrder === 'asc' ? 'ASC' : 'DESC',
    );

    const total = await qb.getCount();
    const rows = await qb
      .offset((filter.page - 1) * filter.limit)
      .limit(filter.limit)
      .getMany();

    return { rows, total };
  }

  /**
   * Lightweight, unpaginated dropdown options - active, non-deleted staff
   * only (server-enforced), minimal columns, ordered by name. The role name
   * is left-joined; a raw select is used so full entities are never hydrated.
   */
  async listOptions(filter: StaffOptionsFilter): Promise<StaffOptionRow[]> {
    const qb = dbConfig
      .getRepository(StaffMember)
      .createQueryBuilder('s')
      .leftJoin('s.role', 'role')
      .leftJoin(User, 'u', 'u.userId = s.userId')
      .select('s.staffMemberId', 'id')
      .addSelect('s.code', 'code')
      .addSelect('s.name', 'name')
      .addSelect('s.phone', 'phone')
      .addSelect('COALESCE(u.email, s.email)', 'email')
      .addSelect('s.staffType', 'staffType')
      .addSelect('s.roleId', 'roleId')
      .addSelect('role.name', 'roleName')
      .addSelect('(u.user_id IS NOT NULL)', 'hasPortalAccount')
      .addSelect('(u.security_role_id IS NOT NULL)', 'hasErpAccess')
      .where('s.organizationId = :organizationId', { organizationId: filter.organizationId })
      .andWhere('s.isDeleted = false')
      .andWhere('s.isActive = true');

    if (filter.forErpRegistration) {
      qb.andWhere('u.security_role_id IS NULL');
    }

    if (filter.search) {
      qb.andWhere(
        `(
          s.name ILIKE :search
          OR s.phone ILIKE :search
          OR s.code ILIKE :search
          OR s.email ILIKE :search
        )`,
        { search: `%${filter.search}%` },
      );
    }
    if (filter.staffType) {
      qb.andWhere('s.staffType = :staffType', { staffType: filter.staffType });
    }
    if (filter.roleId) qb.andWhere('s.roleId = :roleId', { roleId: filter.roleId });

    qb.orderBy('s.name', 'ASC');

    return (await qb.getRawMany()) as StaffOptionRow[];
  }

  /** Raw counts for GET /api/staff/stats (excludes soft-deleted rows). */
  async statsRaw(organizationId: string): Promise<StaffStatsRaw> {
    const monthStart =
      Math.floor(Date.now() / (SECONDS_PER_DAY * 1000)) * SECONDS_PER_DAY - 29 * SECONDS_PER_DAY;

    const totals = (await dbConfig
      .getRepository(StaffMember)
      .createQueryBuilder('s')
      .select('COUNT(*)', 'total')
      .addSelect('COUNT(*) FILTER (WHERE s.isActive = true)', 'active')
      .addSelect('COUNT(*) FILTER (WHERE s.isActive = false)', 'inactive')
      .addSelect('COUNT(*) FILTER (WHERE s.createdDate >= :monthStart)', 'newThisMonth')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.isDeleted = false')
      .setParameters({ monthStart })
      .getRawOne()) as Record<string, string | number | null>;

    const typeRows = (await dbConfig
      .getRepository(StaffMember)
      .createQueryBuilder('s')
      .select('s.staffType', 'staffType')
      .addSelect('COUNT(*)', 'count')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.isDeleted = false')
      .groupBy('s.staffType')
      .getRawMany()) as Array<Record<string, string | number>>;

    const typeCounts = new Map<string, number>();
    for (const row of typeRows) {
      typeCounts.set(String(row.staffType), Number(row.count));
    }

    return {
      total: Number(totals?.total ?? 0),
      active: Number(totals?.active ?? 0),
      inactive: Number(totals?.inactive ?? 0),
      newThisMonth: Number(totals?.newThisMonth ?? 0),
      typeCounts,
    };
  }

  // ------------------------------------------------------------------ lookups

  /** Existing staff row with the role relation loaded (deleted rows included). */
  async findById(organizationId: string, staffMemberId: string): Promise<StaffMember | null> {
    return dbConfig.getRepository(StaffMember).findOne({
      where: { organizationId, staffMemberId },
      relations: { role: true },
    });
  }

  async findRole(organizationId: string, roleId: string): Promise<Role | null> {
    return dbConfig.getRepository(Role).findOneBy({ organizationId, roleId });
  }

  // ------------------------------------------------------------------- writes

  /**
   * Creates the staff member in a single transaction. The code (STF00001
   * style) is allocated from organization_code_sequences with a row lock,
   * exactly like the masters, leads and customers.
   */
  async create(
    organizationId: string,
    userId: string,
    now: number,
    row: CreateStaffRow,
  ): Promise<{ staff: StaffMember; portalEmail: string | null }> {
    return dbConfig.transaction(async (manager) => {
      const code = await this.allocateNextStaffCode(manager, organizationId, now);

      const savedStaff = await manager.getRepository(StaffMember).save(
        manager.getRepository(StaffMember).create({
          organizationId,
          code,
          name: row.name,
          phone: row.phone,
          email: row.email,
          emergencyContact: row.emergencyContact,
          residentialAddress: row.residentialAddress,
          staffType: row.staffType,
          roleId: row.roleId,
          joiningDate: row.joiningDate,
          experienceYears: row.experienceYears,
          monthlyBaseSalary: row.monthlyBaseSalary,
          shiftStartTime: row.shiftStartTime,
          shiftEndTime: row.shiftEndTime,
          dailyWorkingHours: row.dailyWorkingHours,
          monthlyWeekOffs: row.monthlyWeekOffs,
          notes: row.notes,
          reportsTo: row.reportsTo ?? null,
          bloodGroup: row.bloodGroup ?? null,
          skills: row.skills ?? null,
          isActive: row.isActive,
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      let portalEmail: string | null = null;
      if (row.portalPasswordHash) {
        portalEmail = row.email?.trim()
          ? row.email.trim().toLowerCase()
          : `${code.toLowerCase()}.${organizationId.slice(0, 8)}@staff.vyavastha.local`;

        const userRepo = manager.getRepository(User);
        const existingEmail = await userRepo.findOne({ where: { email: portalEmail } });
        if (existingEmail) {
          throw new Error('A user with this email address already exists');
        }

        const existingMobile = row.phone
          ? await userRepo.findOne({ where: { mobileNumber: row.phone } })
          : null;

        const createdUser = await userRepo.save(
          userRepo.create({
            organizationId,
            roleId: row.roleId,
            securityRoleId: null,
            staffMemberId: savedStaff.staffMemberId,
            fullName: row.name,
            email: portalEmail,
            mobileNumber: existingMobile ? null : row.phone || null,
            passwordHash: row.portalPasswordHash,
            isActive: row.isActive,
            mustChangePassword: false,
            createdDate: now,
            updatedDate: now,
            createdBy: userId || null,
            updatedBy: userId || null,
          }),
        );

        await manager.update(
          StaffMember,
          { organizationId, staffMemberId: savedStaff.staffMemberId },
          { userId: createdUser.userId, email: savedStaff.email ?? portalEmail },
        );
        savedStaff.userId = createdUser.userId;
      }

      await upsertReferralFromStaffMember(manager, savedStaff, userId, now, {
        updateCategory: true,
      });

      return { staff: savedStaff, portalEmail };
    });
  }

  /** Applies a partial profile patch and keeps linked referral profile synced. */
  async update(
    organizationId: string,
    userId: string,
    staffMemberId: string,
    patch: Partial<StaffMember>,
  ): Promise<void> {
    const now = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(StaffMember)
        .update({ organizationId, staffMemberId }, { ...patch, updatedBy: userId });

      const updatedStaff = await manager.getRepository(StaffMember).findOne({
        where: { organizationId, staffMemberId, isDeleted: false },
      });
      if (updatedStaff) {
        await upsertReferralFromStaffMember(manager, updatedStaff, userId, now, {
          updateCategory: patch.staffType !== undefined,
        });
      }
    });
  }

  /** Soft delete (sets is_deleted and marks linked referral Inactive). */
  async softDelete(organizationId: string, userId: string, staffMemberId: string): Promise<void> {
    const now = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      await manager
        .getRepository(StaffMember)
        .update({ organizationId, staffMemberId }, { isDeleted: true, updatedBy: userId });
      await deactivateReferralForStaffMember(manager, organizationId, staffMemberId, userId, now);
    });
  }

  /**
   * Reserves the next org-scoped staff code inside the caller's transaction
   * (row lock on organization_code_sequences).
   */
  private async allocateNextStaffCode(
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
        masterTable: STAFF_TABLE,
        codePrefix: STAFF_CODE_PREFIX,
        lastNumber: 0,
        createdDate: now,
        updatedDate: now,
      })
      .orIgnore()
      .execute();

    const seq = await manager
      .getRepository(OrganizationCodeSequence)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.masterTable = :masterTable', { masterTable: STAFF_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = STAFF_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return `${STAFF_CODE_PREFIX}${String(nextNumber).padStart(5, '0')}`;
  }
}
