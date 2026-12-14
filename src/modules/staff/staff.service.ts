import { Service } from 'typedi';
import { QueryFailedError } from 'typeorm';
import { ApiError } from '../../models/api-error';
import { Role } from '../../models/entities/role';
import { StaffMember } from '../../models/entities/staff-member';
import { unixSeconds } from '../../utils/unix-time';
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

    return {
      totalPages: total === 0 ? 0 : Math.ceil(total / filter.limit),
      totalElements: total,
      pageOffset: filter.page,
      pageSize: filter.limit,
      data: rows.map((member) => this.toDetailDto(member)),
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
    }));
  }

  /** One non-deleted staff member, or an error when missing. */
  async getById(staffMemberId: string, organizationId: string): Promise<StaffDetailDto> {
    const member = await this.requireStaff('Staff.getById', organizationId, staffMemberId);
    return this.toDetailDto(member);
  }

  /** Creates a staff member after validating the role. */
  async create(
    input: CreateStaffInput,
    organizationId: string,
    userId: string,
  ): Promise<StaffDetailDto> {
    const scope = 'Staff.create';
    await this.requireRole(scope, organizationId, input.roleId);

    let member: StaffMember;
    try {
      member = await this.staffRepository.create(organizationId, userId, unixSeconds(), {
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
        isActive: input.isActive ?? true,
      } satisfies CreateStaffRow);
    } catch (error: unknown) {
      if (isUniquePhoneViolation(error)) {
        throw new ApiError(scope, 'Phone already exists for this organization');
      }
      throw error;
    }

    const saved = await this.staffRepository.findById(organizationId, member.staffMemberId);
    if (!saved) {
      throw new ApiError(scope, 'Staff member not found');
    }
    return this.toDetailDto(saved);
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

    const updated = await this.staffRepository.findById(organizationId, staffMemberId);
    if (!updated) {
      throw new ApiError(scope, 'Staff member not found');
    }
    return this.toDetailDto(updated);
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
      isActive: member.isActive,
      createdAt: member.createdDate,
      updatedAt: member.updatedDate,
    };
  }
}
