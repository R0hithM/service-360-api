import { createHash, randomBytes } from 'node:crypto';
import { Container, Service } from 'typedi';
import { In, IsNull, QueryFailedError } from 'typeorm';
import { dbConfig } from '../../config/db';
import { env } from '../../config/env';
import { ApiError } from '../../models/api-error';
import { Organization } from '../../models/entities/organization';
import { PasswordResetToken } from '../../models/entities/password-reset-token';
import { Role } from '../../models/entities/role';
import { StaffAttendanceBreak } from '../../models/entities/staff-attendance-break';
import { StaffAttendanceLog } from '../../models/entities/staff-attendance-log';
import { GeofenceLocation } from '../../models/entities/geofence-location';
import { StaffGeofenceLocation } from '../../models/entities/staff-geofence-location';
import { StaffMember } from '../../models/entities/staff-member';
import { StaffSalaryStructure } from '../../models/entities/staff-salary-structure';
import { User } from '../../models/entities/user';
import { hashPassword } from '../../utils/password';
import { unixSeconds } from '../../utils/unix-time';
import { EmailService } from '../email/email.service';
import { OtpService } from '../otp/otp.service';
import { SessionTrackingService } from '../superadmin/sessions/sessions.service';
import { CreateStaffRow, StaffRepository } from './staff.repository';
import {
  CreateStaffInput,
  StaffDetailDto,
  StaffListFilter,
  StaffListResult,
  StaffOption,
  StaffOptionsFilter,
  StaffStats,
  StaffType,
  UpdateStaffInput,
} from './staff.schema';

const STAFF_TYPES: StaffType[] = ['Field Agent', 'Office / Sales Staff'];

function isUniquePhoneViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) {
    return false;
  }
  const driverError = error.driverError as { code?: string; constraint?: string };
  return driverError.code === '23505' && driverError.constraint === 'uq_staff_members_org_phone';
}

/** Accepts HH:mm or HH:mm:ss and stores HH:mm:ss. */
function normalizeShiftTime(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  return value.length === 5 ? `${value}:00` : value;
}

@Service()
export class StaffService {
  constructor(private readonly staffRepository: StaffRepository) {}

  /** Paginated, filterable staff list for the caller's organization. */
  async list(filter: StaffListFilter): Promise<StaffListResult> {
    const { rows, total } = await this.staffRepository.list(filter);

    const dutyMap = new Map<string, { isOnDuty: boolean; todayDutyStatus: 'On Duty' | 'On Break' | 'Off Duty' }>();
    if (rows.length > 0 && dbConfig.isInitialized) {
      try {
        const staffIds = rows.map((r) => r.staffMemberId);
        const nowIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
        const logs = await dbConfig.getRepository(StaffAttendanceLog).find({
          where: {
            organizationId: filter.organizationId,
            staffMemberId: In(staffIds),
            workDate: nowIst,
          },
        });
        const openLogIds = logs
          .filter((log) => Boolean(log.loginAt) && !log.logoutAt)
          .map((log) => log.attendanceLogId);
        const activeBreaks =
          openLogIds.length > 0
            ? await dbConfig.getRepository(StaffAttendanceBreak).find({
                where: {
                  organizationId: filter.organizationId,
                  attendanceLogId: In(openLogIds),
                  endedAt: IsNull(),
                  isDeleted: false,
                },
              })
            : [];
        const onBreakSet = new Set(
          activeBreaks.filter((b) => Boolean(b.startedAt)).map((b) => b.staffMemberId),
        );
        for (const log of logs) {
          const clockedIn = Boolean(log.loginAt) && !log.logoutAt;
          if (clockedIn) {
            dutyMap.set(log.staffMemberId, {
              isOnDuty: true,
              todayDutyStatus: onBreakSet.has(log.staffMemberId) ? 'On Break' : 'On Duty',
            });
          } else {
            dutyMap.set(log.staffMemberId, { isOnDuty: false, todayDutyStatus: 'Off Duty' });
          }
        }
      } catch {
        // ignore if attendance tables unavailable in isolated unit tests
      }
    }

    const dutyRank = (status: 'On Duty' | 'On Break' | 'Off Duty') =>
      status === 'On Duty' ? 0 : status === 'On Break' ? 1 : 2;

    const data = rows
      .map((member) => {
        const duty = dutyMap.get(member.staffMemberId) ?? {
          isOnDuty: false,
          todayDutyStatus: 'Off Duty' as const,
        };
        return {
          ...this.toDetailDto(member),
          ...duty,
        };
      })
      .sort((a, b) => dutyRank(a.todayDutyStatus) - dutyRank(b.todayDutyStatus));

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data,
    };
  }

  /** Aggregate staff KPIs: total, active/inactive, per-type, recency. */
  async stats(organizationId: string): Promise<StaffStats> {
    const raw = await this.staffRepository.statsRaw(organizationId);
    return {
      total: raw.total,
      active: raw.active,
      inactive: raw.inactive,
      byStaffType: STAFF_TYPES.map((staffType) => ({
        staffType,
        count: raw.typeCounts.get(staffType) ?? 0,
      })),
      newThisMonth: raw.newThisMonth,
    };
  }

  /**
   * Lightweight, unpaginated dropdown options - active, non-deleted staff
   * only (server-enforced by the repository), minimal fields, ordered by name.
   */
  async listOptions(filter: StaffOptionsFilter): Promise<StaffOption[]> {
    const rows = await this.staffRepository.listOptions(filter);
    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      phone: row.phone,
      email: row.email ?? null,
      staffType: row.staffType as StaffType,
      role: {
        id: row.roleId,
        name: row.roleName ?? '',
      },
      hasPortalAccount: Boolean(row.hasPortalAccount),
      hasErpAccess: Boolean(row.hasErpAccess),
    }));
  }

  /** One non-deleted staff member, or an error when missing. */
  async getById(staffMemberId: string, organizationId: string): Promise<StaffDetailDto> {
    const member = await this.requireStaff('Staff.getById', organizationId, staffMemberId);
    const dto = this.toDetailDto(member);
    dto.geofenceLocations = await this.loadStaffGeofences(organizationId, staffMemberId);
    return dto;
  }

  private async loadStaffGeofences(
    organizationId: string,
    staffMemberId: string,
  ): Promise<NonNullable<StaffDetailDto['geofenceLocations']>> {
    if (!dbConfig.isInitialized) return [];
    const links = await dbConfig.getRepository(StaffGeofenceLocation).find({
      where: { organizationId, staffMemberId },
    });
    if (links.length === 0) return [];
    const locs = await dbConfig.getRepository(GeofenceLocation).find({
      where: {
        organizationId,
        geofenceLocationId: In(links.map((l) => l.geofenceLocationId)),
        isDeleted: false,
      },
      order: { name: 'ASC' },
    });
    return locs.map((l) => ({
      id: l.geofenceLocationId,
      code: l.code,
      name: l.name,
      radiusMeters: Number(l.radiusMeters || 0),
      isEverywhere: Boolean(l.isEverywhere),
    }));
  }

  private async syncStaffGeofences(
    scope: string,
    organizationId: string,
    staffMemberId: string,
    mode: 'everywhere' | 'restricted',
    locationIds: string[],
  ): Promise<void> {
    const uniqueIds = [...new Set(locationIds.filter(Boolean))];
    if (mode === 'restricted') {
      if (uniqueIds.length === 0) {
        throw new ApiError(
          scope,
          'Select at least one geofence location when restricted mode is enabled.',
          400,
        );
      }
      const validLocs = await dbConfig.getRepository(GeofenceLocation).find({
        where: {
          organizationId,
          geofenceLocationId: In(uniqueIds),
          isDeleted: false,
          isActive: true,
          isEverywhere: false,
        },
      });
      if (validLocs.length !== uniqueIds.length) {
        throw new ApiError(
          scope,
          'One or more selected geofence locations are invalid, inactive, or belong to another organization.',
          400,
        );
      }
    }

    await dbConfig.getRepository(StaffMember).update(
      { organizationId, staffMemberId },
      { geofenceMode: mode },
    );
    await dbConfig.getRepository(StaffGeofenceLocation).delete({ organizationId, staffMemberId });

    if (mode === 'restricted' && uniqueIds.length > 0) {
      const linkRepo = dbConfig.getRepository(StaffGeofenceLocation);
      await linkRepo.save(
        uniqueIds.map((id) =>
          linkRepo.create({
            organizationId,
            staffMemberId,
            geofenceLocationId: id,
          }),
        ),
      );
    }
  }

  /** Creates a staff member after validating the role. */
  async create(
    input: CreateStaffInput,
    organizationId: string,
    userId: string,
  ): Promise<StaffDetailDto> {
    const scope = 'Staff.create';
    await this.requireRole(scope, organizationId, input.roleId);

    const rawPortalPassword =
      input.portalPassword?.trim() ||
      `Vya@${randomBytes(4).toString('hex')}`;
    const portalPasswordHash = await hashPassword(rawPortalPassword);

    let created: { staff: StaffMember; portalEmail: string | null };
    try {
      created = await this.staffRepository.create(organizationId, userId, unixSeconds(), {
        name: input.name,
        phone: input.phone,
        email: input.email ?? null,
        emergencyContact: input.emergencyContact ?? null,
        residentialAddress: input.residentialAddress ?? null,
        staffType: input.staffType ?? 'Field Agent',
        roleId: input.roleId,
        joiningDate: input.joiningDate ?? null,
        experienceYears: input.experienceYears ?? null,
        monthlyBaseSalary: input.monthlyBaseSalary ?? 0,
        shiftStartTime:
          input.shiftStartTime === undefined
            ? '09:00:00'
            : normalizeShiftTime(input.shiftStartTime),
        shiftEndTime:
          input.shiftEndTime === undefined ? '18:00:00' : normalizeShiftTime(input.shiftEndTime),
        dailyWorkingHours: input.dailyWorkingHours === undefined ? 8 : input.dailyWorkingHours,
        monthlyWeekOffs: input.monthlyWeekOffs ?? 4,
        notes: input.notes ?? null,
        reportsTo: input.reportsTo ?? null,
        bloodGroup: input.bloodGroup ?? null,
        skills: input.skills ?? null,
        isActive: input.isActive ?? true,
        portalPasswordHash,
      } satisfies CreateStaffRow);
    } catch (error: unknown) {
      if (isUniquePhoneViolation(error)) {
        throw new ApiError(scope, 'Phone already exists for this organization');
      }
      if (error instanceof Error && error.message.includes('email address already exists')) {
        throw new ApiError(scope, error.message);
      }
      throw error;
    }

    const geofenceMode = input.geofenceMode ?? 'everywhere';
    const geofenceLocationIds = input.geofenceLocationIds ?? [];
    await this.syncStaffGeofences(
      scope,
      organizationId,
      created.staff.staffMemberId,
      geofenceMode,
      geofenceLocationIds,
    );

    const saved = await this.staffRepository.findById(organizationId, created.staff.staffMemberId);
    if (!saved) {
      throw new ApiError(scope, 'Staff member not found');
    }
    const dto = this.toDetailDto(saved);
    dto.geofenceLocations = await this.loadStaffGeofences(organizationId, created.staff.staffMemberId);
    if (created.portalEmail) {
      dto.portalCredentials = {
        email: created.portalEmail,
        password: rawPortalPassword,
      };
    }
    void (async () => {
      try {
        const org = dbConfig.isInitialized
          ? await dbConfig.getRepository(Organization).findOne({ where: { organizationId } })
          : null;
        await Container.get(EmailService).sendNewUserAlert({
          accountType: 'Staff Member',
          name: dto.name,
          email: dto.email ?? created.portalEmail ?? '',
          mobile: dto.phone,
          organizationName: org?.name ?? organizationId,
          roleLabel: dto.role?.name ?? 'Staff',
          staffType: dto.staffType,
        });
      } catch {
        // Non-blocking support alert
      }
    })();
    return dto;
  }

  /** Partial profile edit; validates a changed role before patching. */
  async update(
    staffMemberId: string,
    input: UpdateStaffInput,
    organizationId: string,
    userId: string,
  ): Promise<StaffDetailDto> {
    const scope = 'Staff.update';
    await this.requireStaff(scope, organizationId, staffMemberId);

    const patch: Partial<StaffMember> = {};

    if (input.name !== undefined) patch.name = input.name;
    if (input.phone !== undefined) patch.phone = input.phone;
    if (input.email !== undefined) patch.email = input.email ?? null;
    if (input.emergencyContact !== undefined)
      patch.emergencyContact = input.emergencyContact ?? null;
    if (input.residentialAddress !== undefined) {
      patch.residentialAddress = input.residentialAddress ?? null;
    }
    if (input.staffType !== undefined) patch.staffType = input.staffType;
    if (input.joiningDate !== undefined) patch.joiningDate = input.joiningDate ?? null;
    if (input.experienceYears !== undefined) patch.experienceYears = input.experienceYears ?? null;
    if (input.monthlyBaseSalary !== undefined) patch.monthlyBaseSalary = input.monthlyBaseSalary;
    if (input.shiftStartTime !== undefined) {
      patch.shiftStartTime = normalizeShiftTime(input.shiftStartTime);
    }
    if (input.shiftEndTime !== undefined) {
      patch.shiftEndTime = normalizeShiftTime(input.shiftEndTime);
    }
    if (input.dailyWorkingHours !== undefined) {
      patch.dailyWorkingHours = input.dailyWorkingHours ?? null;
    }
    if (input.monthlyWeekOffs !== undefined) patch.monthlyWeekOffs = input.monthlyWeekOffs;
    if (input.notes !== undefined) patch.notes = input.notes ?? null;
    if (input.reportsTo !== undefined) patch.reportsTo = input.reportsTo ?? null;
    if (input.bloodGroup !== undefined) patch.bloodGroup = input.bloodGroup ?? null;
    if (input.skills !== undefined) patch.skills = input.skills ?? null;
    if (input.isActive !== undefined) patch.isActive = input.isActive;

    if (input.roleId !== undefined) {
      await this.requireRole(scope, organizationId, input.roleId);
      patch.roleId = input.roleId;
    }

    if (Object.keys(patch).length > 0) {
      try {
        await this.staffRepository.update(organizationId, userId, staffMemberId, patch);
      } catch (error: unknown) {
        if (isUniquePhoneViolation(error)) {
          throw new ApiError(scope, 'Phone already exists for this organization');
        }
        throw error;
      }
    }

    if (input.geofenceMode !== undefined || input.geofenceLocationIds !== undefined) {
      const existing = await this.requireStaff(scope, organizationId, staffMemberId);
      const nextMode = (input.geofenceMode ?? existing.geofenceMode ?? 'everywhere') as 'everywhere' | 'restricted';
      const nextIds =
        input.geofenceLocationIds !== undefined
          ? input.geofenceLocationIds
          : (await this.loadStaffGeofences(organizationId, staffMemberId)).map((l) => l.id);
      await this.syncStaffGeofences(scope, organizationId, staffMemberId, nextMode, nextIds);
    }

    const updated = await this.staffRepository.findById(organizationId, staffMemberId);
    if (!updated) {
      throw new ApiError(scope, 'Staff member not found');
    }
    const dto = this.toDetailDto(updated);
    dto.geofenceLocations = await this.loadStaffGeofences(organizationId, staffMemberId);
    return dto;
  }

  /** Soft delete - hides the staff member from all list endpoints. */
  async softDelete(
    staffMemberId: string,
    organizationId: string,
    userId: string,
  ): Promise<{ success: boolean }> {
    const scope = 'Staff.softDelete';
    await this.requireStaff(scope, organizationId, staffMemberId);
    await this.staffRepository.softDelete(organizationId, userId, staffMemberId);
    return { success: true };
  }

  /** Sets or resets the Staff Portal password for a staff member's linked user account. */
  async changePortalPassword(
    staffMemberId: string,
    password: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<{ success: boolean; email: string }> {
    const scope = 'Staff.changePortalPassword';
    const member = await this.requireStaff(scope, organizationId, staffMemberId);
    const passwordHash = await hashPassword(password);
    const now = unixSeconds();

    if (member.userId) {
      // Prevent non-Administrator from resetting an Administrator's password
      const targetRows = (await dbConfig.query(
        `
        SELECT u.user_id, sr.code AS role_code
        FROM users u
        LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
        WHERE u.user_id = $1 AND u.organization_id = $2
        LIMIT 1
        `,
        [member.userId, organizationId],
      )) as Array<{ user_id: string; role_code: string | null }>;

      if (targetRows[0]?.role_code === 'ADMINISTRATOR') {
        const actorRows = (await dbConfig.query(
          `
          SELECT sr.code AS role_code
          FROM users u
          JOIN security_roles sr ON sr.security_role_id = u.security_role_id
          WHERE u.user_id = $1 AND u.organization_id = $2 AND u.is_active = TRUE AND sr.is_active = TRUE
          LIMIT 1
          `,
          [actorUserId, organizationId],
        )) as Array<{ role_code: string }>;

        if (actorRows[0]?.role_code !== 'ADMINISTRATOR') {
          throw new ApiError(
            'Forbidden',
            'Forbidden: only an Administrator can change an Administrator password',
            403,
          );
        }
      }

      await dbConfig.getRepository(User).update(
        { organizationId, userId: member.userId },
        { passwordHash, updatedDate: now, updatedBy: actorUserId || null },
      );
      await Container.get(SessionTrackingService).revokeUserSessions(member.userId);
      const updatedUser = await dbConfig
        .getRepository(User)
        .findOne({ where: { organizationId, userId: member.userId } });
      return { success: true, email: updatedUser?.email ?? member.email ?? '' };
    }

    // Legacy staff without a portal account yet: provision one with security_role_id = NULL
    const portalEmail = member.email?.trim()
      ? member.email.trim().toLowerCase()
      : `${member.code.toLowerCase()}.${organizationId.slice(0, 8)}@staff.vyavastha.local`;

    const existingEmail = await dbConfig
      .getRepository(User)
      .findOne({ where: { email: portalEmail } });
    if (existingEmail) {
      throw new ApiError(scope, 'A user with this email address already exists');
    }

    const existingMobile = member.phone
      ? await dbConfig.getRepository(User).findOne({ where: { mobileNumber: member.phone } })
      : null;

    const createdUser = await dbConfig.getRepository(User).save(
      dbConfig.getRepository(User).create({
        organizationId,
        roleId: member.roleId,
        securityRoleId: null,
        staffMemberId: member.staffMemberId,
        fullName: member.name,
        email: portalEmail,
        mobileNumber: existingMobile ? null : member.phone || null,
        passwordHash,
        isActive: member.isActive,
        mustChangePassword: false,
        createdDate: now,
        updatedDate: now,
        createdBy: actorUserId || null,
        updatedBy: actorUserId || null,
      }),
    );

    await dbConfig
      .getRepository(StaffMember)
      .update(
        { organizationId, staffMemberId: member.staffMemberId },
        { userId: createdUser.userId, email: member.email ?? portalEmail },
      );

    return { success: true, email: portalEmail };
  }

  private async assertCanManageStaffPortalAccount(
    scope: string,
    member: StaffMember,
    organizationId: string,
    actorUserId: string,
  ): Promise<void> {
    if (!member.userId) return;
    const targetRows = (await dbConfig.query(
      `
      SELECT u.user_id, sr.code AS role_code
      FROM users u
      LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
      WHERE u.user_id = $1 AND u.organization_id = $2
      LIMIT 1
      `,
      [member.userId, organizationId],
    )) as Array<{ user_id: string; role_code: string | null }>;

    if (targetRows[0]?.role_code === 'ADMINISTRATOR') {
      const actorRows = (await dbConfig.query(
        `
        SELECT sr.code AS role_code
        FROM users u
        JOIN security_roles sr ON sr.security_role_id = u.security_role_id
        WHERE u.user_id = $1 AND u.organization_id = $2 AND u.is_active = TRUE AND sr.is_active = TRUE
        LIMIT 1
        `,
        [actorUserId, organizationId],
      )) as Array<{ role_code: string }>;

      if (actorRows[0]?.role_code !== 'ADMINISTRATOR') {
        throw new ApiError(
          'Forbidden',
          'Forbidden: only an Administrator can change an Administrator login email',
          403,
        );
      }
    }
  }

  /**
   * Sends a 6-digit OTP to a staff member's proposed new login email address.
   */
  async requestPortalEmailChangeOtp(
    staffMemberId: string,
    newEmail: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<{
    email: string;
    expiresInSeconds: number;
    resendAfterSeconds: number;
    sendsLeft: number;
  }> {
    const scope = 'Staff.requestPortalEmailChangeOtp';
    const member = await this.requireStaff(scope, organizationId, staffMemberId);
    await this.assertCanManageStaffPortalAccount(scope, member, organizationId, actorUserId);

    const normalizedEmail = newEmail.trim().toLowerCase();
    const currentEmail = member.email?.trim().toLowerCase() ?? '';
    if (currentEmail && normalizedEmail === currentEmail) {
      throw new ApiError(scope, 'New email address must be different from the current email address', 400);
    }

    const existingUser = await dbConfig
      .getRepository(User)
      .findOne({ where: { email: normalizedEmail } });
    if (existingUser && existingUser.userId !== member.userId) {
      throw new ApiError(
        scope,
        'This email address is already registered to another user account',
        409,
      );
    }

    const otpResult = await Container.get(OtpService).request({
      email: normalizedEmail,
      purpose: 'staff_email_change',
      recipientName: member.name,
    });

    return {
      email: normalizedEmail,
      ...otpResult,
    };
  }

  /**
   * Verifies the 6-digit OTP and atomically updates both staff_members.email
   * and linked users.email, then revokes active sessions for that user.
   */
  async confirmPortalEmailChange(
    staffMemberId: string,
    newEmail: string,
    otp: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<{ success: boolean; email: string }> {
    const scope = 'Staff.confirmPortalEmailChange';
    const member = await this.requireStaff(scope, organizationId, staffMemberId);
    await this.assertCanManageStaffPortalAccount(scope, member, organizationId, actorUserId);

    const normalizedEmail = newEmail.trim().toLowerCase();
    const existingUser = await dbConfig
      .getRepository(User)
      .findOne({ where: { email: normalizedEmail } });
    if (existingUser && existingUser.userId !== member.userId) {
      throw new ApiError(
        scope,
        'This email address is already registered to another user account',
        409,
      );
    }

    const otpService = Container.get(OtpService);
    const otpId = await otpService.verify({
      email: normalizedEmail,
      purpose: 'staff_email_change',
      otp: otp.trim(),
    });

    const now = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      await otpService.consume(otpId, manager);
      await manager
        .getRepository(StaffMember)
        .update(
          { organizationId, staffMemberId },
          { email: normalizedEmail, updatedDate: now, updatedBy: actorUserId || null },
        );
      if (member.userId) {
        await manager
          .getRepository(User)
          .update(
            { organizationId, userId: member.userId },
            { email: normalizedEmail, updatedDate: now, updatedBy: actorUserId || null },
          );
      }
    });

    if (member.userId) {
      await Container.get(SessionTrackingService).revokeUserSessions(member.userId);
    }

    return { success: true, email: normalizedEmail };
  }

  async getSalaryStructure(staffMemberId: string, organizationId: string) {
    const member = await this.requireStaff('Staff.getSalaryStructure', organizationId, staffMemberId);
    const existing = await dbConfig.getRepository(StaffSalaryStructure).findOne({
      where: { organizationId, staffMemberId },
    });
    if (!existing) {
      return {
        staffMemberId,
        basicSalary: Number(member.monthlyBaseSalary ?? 0),
        hra: 0,
        conveyanceAllowance: 0,
        medicalAllowance: 0,
        specialAllowance: 0,
        pfDeduction: 0,
        esiDeduction: 0,
        tdsDeduction: 0,
        bankAccountNumber: null,
        ifscCode: null,
        panNumber: null,
        uanNumber: null,
      };
    }
    return {
      staffMemberId,
      basicSalary: Number(existing.basicSalary),
      hra: Number(existing.hra),
      conveyanceAllowance: Number(existing.conveyanceAllowance),
      medicalAllowance: Number(existing.medicalAllowance),
      specialAllowance: Number(existing.specialAllowance),
      pfDeduction: Number(existing.pfDeduction),
      esiDeduction: Number(existing.esiDeduction),
      tdsDeduction: Number(existing.tdsDeduction),
      bankAccountNumber: existing.bankAccountNumber,
      ifscCode: existing.ifscCode,
      panNumber: existing.panNumber,
      uanNumber: existing.uanNumber,
    };
  }

  async upsertSalaryStructure(
    staffMemberId: string,
    input: {
      basicSalary: number;
      hra: number;
      conveyanceAllowance: number;
      medicalAllowance?: number;
      specialAllowance: number;
      pfDeduction: number;
      esiDeduction?: number;
      tdsDeduction?: number;
      bankAccountNumber?: string | null;
      ifscCode?: string | null;
      panNumber?: string | null;
      uanNumber?: string | null;
    },
    organizationId: string,
    actorUserId: string,
  ) {
    await this.requireStaff('Staff.upsertSalaryStructure', organizationId, staffMemberId);
    const now = unixSeconds();
    const repo = dbConfig.getRepository(StaffSalaryStructure);
    const existing = await repo.findOne({ where: { organizationId, staffMemberId } });

    if (existing) {
      await repo.update(
        { salaryStructureId: existing.salaryStructureId },
        {
          basicSalary: input.basicSalary,
          hra: input.hra,
          conveyanceAllowance: input.conveyanceAllowance,
          medicalAllowance: input.medicalAllowance ?? existing.medicalAllowance,
          specialAllowance: input.specialAllowance,
          pfDeduction: input.pfDeduction,
          esiDeduction: input.esiDeduction ?? existing.esiDeduction,
          tdsDeduction: input.tdsDeduction ?? existing.tdsDeduction,
          bankAccountNumber:
            input.bankAccountNumber !== undefined
              ? input.bankAccountNumber
              : existing.bankAccountNumber,
          ifscCode: input.ifscCode !== undefined ? input.ifscCode : existing.ifscCode,
          panNumber: input.panNumber !== undefined ? input.panNumber : existing.panNumber,
          uanNumber: input.uanNumber !== undefined ? input.uanNumber : existing.uanNumber,
          updatedDate: now,
          updatedBy: actorUserId || null,
        },
      );
    } else {
      await repo.save(
        repo.create({
          organizationId,
          staffMemberId,
          basicSalary: input.basicSalary,
          hra: input.hra,
          conveyanceAllowance: input.conveyanceAllowance,
          medicalAllowance: input.medicalAllowance ?? 0,
          specialAllowance: input.specialAllowance,
          pfDeduction: input.pfDeduction,
          esiDeduction: input.esiDeduction ?? 0,
          tdsDeduction: input.tdsDeduction ?? 0,
          bankAccountNumber: input.bankAccountNumber ?? null,
          ifscCode: input.ifscCode ?? null,
          panNumber: input.panNumber ?? null,
          uanNumber: input.uanNumber ?? null,
          createdDate: now,
          updatedDate: now,
          updatedBy: actorUserId || null,
        }),
      );
    }

    await dbConfig.getRepository(StaffMember).update(
      { organizationId, staffMemberId },
      { monthlyBaseSalary: input.basicSalary, updatedDate: now, updatedBy: actorUserId || null },
    );

    return this.getSalaryStructure(staffMemberId, organizationId);
  }

  // ------------------------------------------------------------ guard helpers

  /** Existing, non-deleted staff member or an error. */
  private async requireStaff(
    scope: string,
    organizationId: string,
    staffMemberId: string,
  ): Promise<StaffMember> {
    const member = await this.staffRepository.findById(organizationId, staffMemberId);
    if (!member || member.isDeleted) {
      throw new ApiError(scope, 'Staff member not found');
    }
    return member;
  }

  private async requireRole(scope: string, organizationId: string, roleId: string): Promise<Role> {
    const role = await this.staffRepository.findRole(organizationId, roleId);
    if (!role || !role.isActive) {
      throw new ApiError(scope, 'Role not found for this organization');
    }
    return role;
  }

  /**
   * Issues a single-use 24-hour password activation token for a staff member's
   * portal user account and emails the branded activation template.
   */
  async sendActivationEmail(
    staffMemberId: string,
    organizationId: string,
    actorUserId: string,
    requestOrigin?: string,
  ): Promise<{ sent: boolean; email: string; expiresInHours: number }> {
    const scope = 'Staff.sendActivationEmail';
    const member = await this.requireStaff(scope, organizationId, staffMemberId);
    const email = member.email?.trim().toLowerCase();
    if (!email || email.endsWith('@staff.vyavastha.local')) {
      throw new ApiError(
        scope,
        'Please add a valid real email address on this staff profile before sending an activation email.',
        400,
      );
    }

    const now = unixSeconds();
    const EXPIRY_HOURS = 24;
    const rawToken = randomBytes(32).toString('hex');
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');

    let user = member.userId
      ? await dbConfig.getRepository(User).findOne({
          where: { userId: member.userId, organizationId },
        })
      : await dbConfig.getRepository(User).findOne({
          where: { staffMemberId: member.staffMemberId, organizationId },
        });

    if (!user) {
      const existingByEmail = await dbConfig.getRepository(User).findOne({ where: { email } });
      if (existingByEmail) {
        if (existingByEmail.organizationId !== organizationId) {
          throw new ApiError(scope, 'This email address is already registered to another organization.', 409);
        }
        user = existingByEmail;
      } else {
        const unusableHash = await hashPassword(randomBytes(24).toString('hex'));
        user = await dbConfig.getRepository(User).save(
          dbConfig.getRepository(User).create({
            organizationId,
            roleId: member.roleId,
            securityRoleId: null,
            staffMemberId: member.staffMemberId,
            fullName: member.name,
            email,
            mobileNumber: member.phone || null,
            passwordHash: unusableHash,
            isActive: member.isActive,
            mustChangePassword: true,
            createdDate: now,
            updatedDate: now,
            createdBy: actorUserId,
            updatedBy: actorUserId,
          }),
        );
        await dbConfig.getRepository(StaffMember).update(
          { organizationId, staffMemberId: member.staffMemberId },
          { userId: user.userId },
        );
      }
    }

    await dbConfig.transaction(async (manager) => {
      const tokenRepo = manager.getRepository(PasswordResetToken);
      await tokenRepo
        .createQueryBuilder()
        .update(PasswordResetToken)
        .set({ consumedDate: now })
        .where('user_id = :userId', { userId: user!.userId })
        .andWhere("purpose = 'staff_activation'")
        .andWhere('consumed_date IS NULL')
        .execute();

      await tokenRepo.save(
        tokenRepo.create({
          organizationId,
          userId: user!.userId,
          tokenHash,
          purpose: 'staff_activation',
          expiresDate: now + EXPIRY_HOURS * 3600,
          consumedDate: null,
          createdBy: actorUserId,
          createdDate: now,
        }),
      );
      await manager.getRepository(User).update(
        { userId: user!.userId },
        { mustChangePassword: true, updatedDate: now },
      );
    });

    const org = await dbConfig.getRepository(Organization).findOne({
      where: { organizationId },
    });
    const allowedOrigin =
      requestOrigin && env.UI_URL.includes(requestOrigin)
        ? requestOrigin
        : env.UI_URL[0] || 'http://localhost:8080';
    const resetUrl = `${allowedOrigin}/reset-password?token=${encodeURIComponent(rawToken)}&email=${encodeURIComponent(email)}`;

    const emailService = Container.get(EmailService);
    const result = await emailService.sendStaffActivation({
      to: email,
      recipientName: member.name,
      organizationName: org?.name || 'VYAVAST',
      roleName: member.role?.name || member.staffType || 'Staff Member',
      resetUrl,
      expiryHours: EXPIRY_HOURS,
    });

    return {
      sent: result.sent,
      email,
      expiresInHours: EXPIRY_HOURS,
    };
  }

  // ------------------------------------------------------------------ mappers

  /**
   * Maps the full profile. The role reference is eager-loaded via a typeorm
   * relation, so this is a pure mapper with no extra queries.
   */
  private toDetailDto(member: StaffMember): StaffDetailDto {
    const role = member.role;
    return {
      id: member.staffMemberId,
      code: member.code,
      name: member.name,
      phone: member.phone,
      email: member.email,
      emergencyContact: member.emergencyContact,
      residentialAddress: member.residentialAddress,
      staffType: member.staffType as StaffType,
      role: {
        id: role?.roleId ?? member.roleId,
        name: role?.name ?? '',
      },
      joiningDate: member.joiningDate,
      experienceYears: member.experienceYears,
      monthlyBaseSalary: member.monthlyBaseSalary,
      shiftStartTime: member.shiftStartTime,
      shiftEndTime: member.shiftEndTime,
      dailyWorkingHours: member.dailyWorkingHours,
      monthlyWeekOffs: member.monthlyWeekOffs,
      notes: member.notes,
      reportsTo: member.reportsTo ?? null,
      bloodGroup: member.bloodGroup ?? null,
      skills: Array.isArray(member.skills) ? member.skills : [],
      isActive: member.isActive,
      geofenceMode: (member.geofenceMode === 'restricted' ? 'restricted' : 'everywhere'),
      createdAt: member.createdDate,
      updatedAt: member.updatedDate,
    };
  }
}
