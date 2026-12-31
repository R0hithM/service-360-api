import { In } from 'typeorm';
import { AUTH } from '../../config/constants';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Role } from '../../models/entities/role';
import { StaffAttendanceBreak } from '../../models/entities/staff-attendance-break';
import { StaffAttendanceLog } from '../../models/entities/staff-attendance-log';
import { GeofenceLocation } from '../../models/entities/geofence-location';
import { StaffGeofenceLocation } from '../../models/entities/staff-geofence-location';
import { StaffLeaveRequest } from '../../models/entities/staff-leave-request';
import { StaffMember } from '../../models/entities/staff-member';
import { User } from '../../models/entities/user';
import {
  evaluateGeofenceMatch,
  formatDistanceLabel,
  isValidCoords,
  type GeofenceCandidate,
} from '../../utils/geofence.utils';
import { unixSeconds } from '../../utils/unix-time';
import {
  AdminNotificationService,
  type CreateAdminNotificationInput,
} from '../notifications/notifications.service';
import type {
  CreateLeaveRequestInput,
  ShiftActionInput,
  UpdateLeaveRequestInput,
  WeekOffMutationInput,
} from './staff-attendance.schema';

export type AttendanceDayStatus =
  | 'Present'
  | 'Late'
  | 'Half Day'
  | 'Absent'
  | 'Week Off'
  | 'Leave'
  | 'Upcoming';

export type ShiftLifecycleState =
  | 'not_logged_in'
  | 'on_shift'
  | 'break_requested'
  | 'on_break'
  | 'logged_out';

export interface AttendanceBreakDto {
  id: string;
  type: 'Lunch' | 'Short Break' | 'Personal';
  requestedAt: string;
  requestStatus: 'Pending' | 'Approved' | 'Rejected';
  startAt?: string;
  endAt?: string;
  durationMinutes: number;
}

export interface AttendanceDayDto {
  date: string;
  dayOfMonth: number;
  weekdayIndex: number;
  isToday: boolean;
  isFuture: boolean;
  status: AttendanceDayStatus;
  loginTime?: string;
  logoutTime?: string;
  location?: string;
  loginLatitude?: number | null;
  loginLongitude?: number | null;
  loginAccuracyMeters?: number | null;
  loginGeofenceName?: string | null;
  loginDistanceMeters?: number | null;
  loginSource?: string;
  loginOverrideReason?: string | null;
  logoutLatitude?: number | null;
  logoutLongitude?: number | null;
  logoutAccuracyMeters?: number | null;
  logoutGeofenceName?: string | null;
  logoutDistanceMeters?: number | null;
  logoutSource?: string | null;
  logoutOverrideReason?: string | null;
  isMissedPunchOut?: boolean;
  breaks: AttendanceBreakDto[];
  totalBreakMinutes: number;
  grossMinutes: number;
  netMinutes: number;
  weekOffMovedFrom?: string;
  weekOffMovedReason?: string;
  leaveType?: string;
  leaveReason?: string;
  leaveStatus?: 'Pending' | 'Approved';
  leaveRequestId?: string;
}

export interface LeaveRequestDto {
  id: string;
  code: string;
  type: 'Full Day Leave' | 'Half Day Leave';
  from: string;
  to: string;
  days: number;
  isHalfDay: boolean;
  reason: string;
  appliedOn: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
}

export interface MonthlyAttendanceSummaryDto {
  scheduledWorkingDays: number;
  presentDays: number;
  lateDays: number;
  weekOffDays: number;
  upcomingWeekOffs: number;
  nextWeekOffDate: string | null;
  leaveDays: number;
  absentDays: number;
  avgWorkingMinutes: number;
  avgBreakMinutes: number;
}

export interface StaffMonthlyAttendanceResponseDto {
  staffId: string;
  year: number;
  month: number;
  days: AttendanceDayDto[];
  summary: MonthlyAttendanceSummaryDto;
  weeklyOffConfig: {
    enabled: boolean;
    weekdayIndex: number;
  };
  leaveRequests: LeaveRequestDto[];
  todayShift: {
    date: string;
    state: ShiftLifecycleState;
    loginTime: string | null;
    logoutTime: string | null;
    breaks: AttendanceBreakDto[];
    activeBreakId: string | null;
  };
}

export interface YearlyMonthBreakdownDto {
  monthIdx: number;
  monthLabel: string;
  presentDays: number;
  scheduledWorkingDays: number;
  weekOffDays: number;
  leaveDays: number;
  avgWorkingMinutes: number;
}

export interface TeamRosterStaffDto {
  staffId: string;
  code: string;
  name: string;
  staffType: string;
  weeklyOffEnabled: boolean;
  weeklyOffWeekday: number;
}

export interface TeamRosterEntryDto {
  staffId: string;
  staffName: string;
  staffType: string;
  kind: 'week_off' | 'leave';
  weekOffMovedFrom?: string;
  weekOffMovedReason?: string;
  leaveRequestId?: string;
  leaveType?: 'Full Day Leave' | 'Half Day Leave';
  leaveStatus?: 'Pending' | 'Approved';
  leaveReason?: string;
  fromDate?: string;
  toDate?: string;
}

export interface TeamRosterPresentStaffDto {
  staffId: string;
  staffName: string;
  staffType: string;
  isOnDuty: boolean;
}

export interface TeamRosterDayDto {
  date: string;
  dayOfMonth: number;
  weekdayIndex: number;
  isToday: boolean;
  isFuture: boolean;
  presentCount: number;
  presentStaff: TeamRosterPresentStaffDto[];
  entries: TeamRosterEntryDto[];
}

export interface TeamMonthlyRosterResponseDto {
  year: number;
  month: number;
  staff: TeamRosterStaffDto[];
  days: TeamRosterDayDto[];
  summary: {
    totalStaff: number;
    weekOffEntries: number;
    leaveEntries: number;
    pendingLeaveRequests: number;
  };
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

const DEFAULT_ATTENDANCE_TZ = process.env.APP_TIMEZONE || 'Asia/Kolkata';

export function toIsoDateLocal(
  d: Date,
  timeZone: string = DEFAULT_ATTENDANCE_TZ,
): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatEpochClock(
  epochSec?: number | null,
  timeZone: string = DEFAULT_ATTENDANCE_TZ,
): string | undefined {
  if (!epochSec) return undefined;
  return new Date(epochSec * 1000).toLocaleTimeString('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function getMondayFirstWeekday(year: number, monthIndex0: number, day: number): number {
  const jsDay = new Date(Date.UTC(year, monthIndex0, day)).getUTCDay();
  return (jsDay + 6) % 7;
}

function enumerateIsoDates(fromDate: string, toDate: string): string[] {
  const result: string[] = [];
  const [fy, fm, fd] = fromDate.split('-').map(Number);
  const [ty, tm, td] = toDate.split('-').map(Number);
  const start = new Date(Date.UTC(fy, fm - 1, fd));
  const end = new Date(Date.UTC(ty, tm - 1, td));
  for (let cur = new Date(start); cur <= end; cur.setUTCDate(cur.getUTCDate() + 1)) {
    result.push(cur.toISOString().slice(0, 10));
  }
  return result;
}

export class StaffAttendanceService {
  private static async assertStaffExists(
    organizationId: string,
    staffId: string,
  ): Promise<StaffMember> {
    const staff = await dbConfig.getRepository(StaffMember).findOne({
      where: { organizationId, staffMemberId: staffId, isDeleted: false },
    });
    if (!staff) {
      throw new ApiError('StaffAttendance.notFound', 'Staff member not found.');
    }
    return staff;
  }

  private static mapBreakDto(b: StaffAttendanceBreak): AttendanceBreakDto {
    const duration =
      b.durationMinutes > 0
        ? b.durationMinutes
        : b.startedAt && b.endedAt
          ? Math.max(1, Math.round((b.endedAt - b.startedAt) / 60))
          : b.plannedMinutes;
    return {
      id: b.attendanceBreakId,
      type: (b.breakType as AttendanceBreakDto['type']) || 'Short Break',
      requestedAt: formatEpochClock(b.requestedAt) || '—',
      requestStatus: (b.requestStatus as AttendanceBreakDto['requestStatus']) || 'Approved',
      startAt: formatEpochClock(b.startedAt),
      endAt: formatEpochClock(b.endedAt),
      durationMinutes: duration,
    };
  }

  private static buildMonthDays(
    year: number,
    month1: number,
    todayIso: string,
    staff: StaffMember,
    logs: StaffAttendanceLog[],
    breaksByLogId: Map<string, StaffAttendanceBreak[]>,
    leaves: StaffLeaveRequest[],
  ): { days: AttendanceDayDto[]; summary: MonthlyAttendanceSummaryDto } {
    const monthIndex0 = month1 - 1;
    const totalDays = new Date(year, monthIndex0 + 1, 0).getDate();
    const logByDate = new Map(logs.map((l) => [l.workDate, l]));
    const activeLeaves = leaves.filter(
      (lv) => lv.status === 'Pending' || lv.status === 'Approved',
    );

    const days: AttendanceDayDto[] = [];
    for (let day = 1; day <= totalDays; day += 1) {
      const date = `${year}-${pad2(month1)}-${pad2(day)}`;
      const weekdayIndex = getMondayFirstWeekday(year, monthIndex0, day);
      const isToday = date === todayIso;
      const isFuture = date > todayIso;
      const log = logByDate.get(date);
      const matchingLeave = activeLeaves.find(
        (lv) => date >= lv.fromDate && date <= lv.toDate,
      );

      if (log) {
        const logBreaks = (breaksByLogId.get(log.attendanceLogId) ?? []).map((b) =>
          this.mapBreakDto(b),
        );
        days.push({
          date,
          dayOfMonth: day,
          weekdayIndex,
          isToday,
          isFuture,
          status: (log.status as AttendanceDayStatus) || 'Present',
          loginTime: formatEpochClock(log.loginAt),
          logoutTime: formatEpochClock(log.logoutAt),
          location: log.location || undefined,
          loginLatitude: log.loginLatitude ?? null,
          loginLongitude: log.loginLongitude ?? null,
          loginAccuracyMeters: log.loginAccuracyMeters ?? null,
          loginGeofenceName: log.loginGeofenceName ?? null,
          loginDistanceMeters: log.loginDistanceMeters ?? null,
          loginSource: log.loginSource || 'staff_portal',
          loginOverrideReason: log.loginOverrideReason ?? null,
          logoutLatitude: log.logoutLatitude ?? null,
          logoutLongitude: log.logoutLongitude ?? null,
          logoutAccuracyMeters: log.logoutAccuracyMeters ?? null,
          logoutGeofenceName: log.logoutGeofenceName ?? null,
          logoutDistanceMeters: log.logoutDistanceMeters ?? null,
          logoutSource: log.logoutSource ?? null,
          logoutOverrideReason: log.logoutOverrideReason ?? null,
          isMissedPunchOut: Boolean(log.loginAt && !log.logoutAt && date < todayIso),
          breaks: logBreaks,
          totalBreakMinutes: log.totalBreakMinutes || 0,
          grossMinutes: log.grossMinutes || 0,
          netMinutes: log.netMinutes || 0,
          weekOffMovedFrom: log.weekOffMovedFrom || undefined,
          weekOffMovedReason: log.weekOffMovedReason || undefined,
          leaveType:
            log.status === 'Leave' ? matchingLeave?.leaveType : undefined,
          leaveReason:
            log.status === 'Leave' ? matchingLeave?.reason : undefined,
          leaveStatus:
            log.status === 'Leave'
              ? (matchingLeave?.status as 'Pending' | 'Approved' | undefined)
              : undefined,
          leaveRequestId:
            log.status === 'Leave' ? matchingLeave?.leaveRequestId : undefined,
        });
        continue;
      }

      if (matchingLeave) {
        days.push({
          date,
          dayOfMonth: day,
          weekdayIndex,
          isToday,
          isFuture,
          status: 'Leave',
          breaks: [],
          totalBreakMinutes: 0,
          grossMinutes: 0,
          netMinutes: 0,
          leaveType: matchingLeave.leaveType,
          leaveReason: matchingLeave.reason,
          leaveStatus: matchingLeave.status as 'Pending' | 'Approved',
          leaveRequestId: matchingLeave.leaveRequestId,
        });
        continue;
      }

      if (
        staff.weeklyOffEnabled &&
        date >= todayIso &&
        weekdayIndex === Number(staff.weeklyOffWeekday ?? 6)
      ) {
        days.push({
          date,
          dayOfMonth: day,
          weekdayIndex,
          isToday,
          isFuture,
          status: 'Week Off',
          breaks: [],
          totalBreakMinutes: 0,
          grossMinutes: 0,
          netMinutes: 0,
        });
        continue;
      }

      days.push({
        date,
        dayOfMonth: day,
        weekdayIndex,
        isToday,
        isFuture,
        status: 'Upcoming',
        breaks: [],
        totalBreakMinutes: 0,
        grossMinutes: 0,
        netMinutes: 0,
      });
    }

    let scheduledWorkingDays = 0;
    let presentDays = 0;
    let lateDays = 0;
    let weekOffDays = 0;
    let upcomingWeekOffs = 0;
    let nextWeekOffDate: string | null = null;
    let leaveDays = 0;
    let absentDays = 0;
    let totalNetMinutes = 0;
    let totalBreakMinutes = 0;
    let workedDaysWithHours = 0;

    for (const d of days) {
      if (d.status === 'Week Off') {
        weekOffDays += 1;
        if (d.date >= todayIso) {
          upcomingWeekOffs += 1;
          if (!nextWeekOffDate || d.date < nextWeekOffDate) {
            nextWeekOffDate = d.date;
          }
        }
        continue;
      }
      scheduledWorkingDays += 1;
      if (d.status === 'Present' || d.status === 'Late' || d.status === 'Half Day') {
        presentDays += 1;
        if (d.status === 'Late') lateDays += 1;
        if (d.netMinutes > 0) {
          totalNetMinutes += d.netMinutes;
          totalBreakMinutes += d.totalBreakMinutes;
          workedDaysWithHours += 1;
        }
      } else if (d.status === 'Leave') {
        leaveDays += 1;
      } else if (d.status === 'Absent') {
        absentDays += 1;
      }
    }

    return {
      days,
      summary: {
        scheduledWorkingDays,
        presentDays,
        lateDays,
        weekOffDays,
        upcomingWeekOffs,
        nextWeekOffDate,
        leaveDays,
        absentDays,
        avgWorkingMinutes:
          workedDaysWithHours > 0 ? Math.round(totalNetMinutes / workedDaysWithHours) : 0,
        avgBreakMinutes:
          workedDaysWithHours > 0 ? Math.round(totalBreakMinutes / workedDaysWithHours) : 0,
      },
    };
  }

  static async getMonthlyAttendance(
    organizationId: string,
    staffId: string,
    year: number,
    month1: number,
  ): Promise<StaffMonthlyAttendanceResponseDto> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const todayIso = toIsoDateLocal(new Date());
    const monthPrefix = `${year}-${pad2(month1)}`;

    const [allLogs, leaveRows] = await Promise.all([
      dbConfig.getRepository(StaffAttendanceLog).find({
        where: { organizationId, staffMemberId: staffId, isDeleted: false },
        order: { workDate: 'ASC' },
      }),
      dbConfig.getRepository(StaffLeaveRequest).find({
        where: { organizationId, staffMemberId: staffId, isDeleted: false },
        order: { createdDate: 'DESC' },
      }),
    ]);

    const monthLogs = allLogs.filter(
      (l) => l.workDate.startsWith(monthPrefix) || l.workDate === todayIso,
    );
    const logIds = monthLogs.map((l) => l.attendanceLogId);
    const allBreaks =
      logIds.length > 0
        ? await dbConfig.getRepository(StaffAttendanceBreak).find({
            where: {
              organizationId,
              attendanceLogId: In(logIds),
              isDeleted: false,
            },
            order: { requestedAt: 'ASC' },
          })
        : [];

    const breaksByLogId = new Map<string, StaffAttendanceBreak[]>();
    for (const b of allBreaks) {
      const list = breaksByLogId.get(b.attendanceLogId) ?? [];
      list.push(b);
      breaksByLogId.set(b.attendanceLogId, list);
    }

    const { days, summary } = this.buildMonthDays(
      year,
      month1,
      todayIso,
      staff,
      monthLogs.filter((l) => l.workDate.startsWith(monthPrefix)),
      breaksByLogId,
      leaveRows,
    );

    const todayLog = monthLogs.find((l) => l.workDate === todayIso) || null;
    const todayBreakRows = todayLog ? breaksByLogId.get(todayLog.attendanceLogId) ?? [] : [];
    const todayBreaks = todayBreakRows.map((b) => this.mapBreakDto(b));
    const openBreak = todayBreakRows.find((b) => !b.endedAt) || null;

    let state: ShiftLifecycleState = 'not_logged_in';
    if (todayLog?.logoutAt) state = 'logged_out';
    else if (openBreak?.startedAt && !openBreak.endedAt) state = 'on_break';
    else if (openBreak && !openBreak.startedAt) state = 'break_requested';
    else if (todayLog?.loginAt) state = 'on_shift';

    return {
      staffId,
      year,
      month: month1,
      days,
      summary,
      weeklyOffConfig: {
        enabled: Boolean(staff.weeklyOffEnabled),
        weekdayIndex: Number(staff.weeklyOffWeekday ?? 6),
      },
      leaveRequests: leaveRows.map((lv) => ({
        id: lv.leaveRequestId,
        code: lv.code,
        type: (lv.leaveType as LeaveRequestDto['type']) || 'Full Day Leave',
        from: lv.fromDate,
        to: lv.toDate,
        days: Number(lv.days),
        isHalfDay: Boolean(lv.isHalfDay),
        reason: lv.reason,
        appliedOn: toIsoDateLocal(new Date(lv.createdDate * 1000)),
        status: (lv.status as LeaveRequestDto['status']) || 'Pending',
      })),
      todayShift: {
        date: todayIso,
        state,
        loginTime: formatEpochClock(todayLog?.loginAt) ?? null,
        logoutTime: formatEpochClock(todayLog?.logoutAt) ?? null,
        breaks: todayBreaks,
        activeBreakId: openBreak?.attendanceBreakId ?? null,
      },
    };
  }

  static async getYearlyOverview(
    organizationId: string,
    staffId: string,
    year: number,
  ): Promise<YearlyMonthBreakdownDto[]> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const todayIso = toIsoDateLocal(new Date());
    const yearPrefix = `${year}-`;

    const [logs, leaves] = await Promise.all([
      dbConfig.getRepository(StaffAttendanceLog).find({
        where: { organizationId, staffMemberId: staffId, isDeleted: false },
      }),
      dbConfig.getRepository(StaffLeaveRequest).find({
        where: { organizationId, staffMemberId: staffId, isDeleted: false },
      }),
    ]);

    const yearLogs = logs.filter((l) => l.workDate.startsWith(yearPrefix));
    const emptyBreaks = new Map<string, StaffAttendanceBreak[]>();

    return MONTH_NAMES.map((monthName, idx) => {
      const month1 = idx + 1;
      const prefix = `${year}-${pad2(month1)}`;
      const { summary } = this.buildMonthDays(
        year,
        month1,
        todayIso,
        staff,
        yearLogs.filter((l) => l.workDate.startsWith(prefix)),
        emptyBreaks,
        leaves,
      );
      return {
        monthIdx: idx,
        monthLabel: `${monthName} ${year}`,
        presentDays: summary.presentDays,
        scheduledWorkingDays: summary.scheduledWorkingDays,
        weekOffDays: summary.weekOffDays,
        leaveDays: summary.leaveDays,
        avgWorkingMinutes: summary.avgWorkingMinutes,
      };
    });
  }

  static async getStaffGeofenceStatus(
    organizationId: string,
    staffId: string,
  ): Promise<{
    geofenceMode: 'everywhere' | 'restricted';
    locations: Array<{
      id: string;
      code: string;
      name: string;
      address: string | null;
      latitude: number | null;
      longitude: number | null;
      radiusMeters: number;
      isEverywhere: boolean;
    }>;
  }> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const mode = staff.geofenceMode === 'restricted' ? 'restricted' : 'everywhere';
    if (mode === 'everywhere' || !dbConfig.isInitialized) {
      return { geofenceMode: mode, locations: [] };
    }
    const links = await dbConfig.getRepository(StaffGeofenceLocation).find({
      where: { organizationId, staffMemberId: staffId },
    });
    if (links.length === 0) {
      return { geofenceMode: mode, locations: [] };
    }
    const locs = await dbConfig.getRepository(GeofenceLocation).find({
      where: {
        organizationId,
        geofenceLocationId: In(links.map((l) => l.geofenceLocationId)),
        isDeleted: false,
        isActive: true,
      },
      order: { name: 'ASC' },
    });
    return {
      geofenceMode: mode,
      locations: locs.map((l) => ({
        id: l.geofenceLocationId,
        code: l.code,
        name: l.name,
        address: l.address,
        latitude: l.latitude === null ? null : Number(l.latitude),
        longitude: l.longitude === null ? null : Number(l.longitude),
        radiusMeters: Number(l.radiusMeters || 0),
        isEverywhere: Boolean(l.isEverywhere),
      })),
    };
  }

  private static async resolvePunchGeofence(
    organizationId: string,
    staff: StaffMember,
    input: ShiftActionInput,
    isAdminOverride: boolean,
  ): Promise<{
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
    geofenceId: string | null;
    geofenceName: string | null;
    distanceMeters: number | null;
    source: 'staff_portal' | 'admin_override';
    overrideReason: string | null;
  }> {
    const hasCoords = isValidCoords({
      latitude: input.latitude ?? undefined,
      longitude: input.longitude ?? undefined,
    });
    const lat = hasCoords ? Number(input.latitude) : null;
    const lng = hasCoords ? Number(input.longitude) : null;
    const accuracy =
      typeof input.accuracyMeters === 'number' && Number.isFinite(input.accuracyMeters)
        ? input.accuracyMeters
        : null;

    if (isAdminOverride) {
      const reason = input.overrideReason?.trim() || '';
      if (reason.length < 3) {
        throw new ApiError(
          'StaffAttendance.overrideReasonRequired',
          'Please enter a reason (at least 3 characters) for the administrator punch override.',
          400,
        );
      }
      return {
        latitude: lat,
        longitude: lng,
        accuracyMeters: accuracy,
        geofenceId: null,
        geofenceName: 'Admin Override',
        distanceMeters: null,
        source: 'admin_override',
        overrideReason: reason,
      };
    }

    const mode = staff.geofenceMode === 'restricted' ? 'restricted' : 'everywhere';
    if (mode === 'everywhere') {
      return {
        latitude: lat,
        longitude: lng,
        accuracyMeters: accuracy,
        geofenceId: null,
        geofenceName: 'Everywhere',
        distanceMeters: null,
        source: 'staff_portal',
        overrideReason: null,
      };
    }

    // Restricted mode: MUST provide valid GPS coordinates and fall within an assigned radius
    if (!hasCoords) {
      throw new ApiError(
        'StaffAttendance.gpsRequired',
        'Location permission is required to punch in/out. Please enable GPS on your device and try again.',
        403,
      );
    }

    const status = await this.getStaffGeofenceStatus(organizationId, staff.staffMemberId);
    const candidates: GeofenceCandidate[] = status.locations.map((l) => ({
      id: l.id,
      name: l.name,
      latitude: l.latitude,
      longitude: l.longitude,
      radiusMeters: l.radiusMeters,
      isEverywhere: l.isEverywhere,
    }));

    if (candidates.length === 0) {
      throw new ApiError(
        'StaffAttendance.noGeofenceAssigned',
        'No active geofence location is assigned to your account. Please contact your administrator.',
        403,
      );
    }

    const match = evaluateGeofenceMatch({ latitude: lat!, longitude: lng! }, accuracy, candidates);
    if (!match.allowed || !match.matchedFence) {
      const distText = formatDistanceLabel(match.distanceMeters);
      const nearestName = match.nearestFence?.name ?? 'assigned location';
      const allowedRadius = match.nearestFence?.radiusMeters ?? 0;
      throw new ApiError(
        'StaffAttendance.outsideGeofence',
        `You are outside the allowed punch area (${distText} from ${nearestName}; allowed radius: ${allowedRadius} m). Contact your administrator for an emergency override.`,
        403,
        {
          distanceMeters: match.distanceMeters,
          nearestLocationName: nearestName,
          allowedRadiusMeters: allowedRadius,
        },
      );
    }

    return {
      latitude: lat,
      longitude: lng,
      accuracyMeters: accuracy,
      geofenceId: match.matchedFence.id,
      geofenceName: match.matchedFence.name,
      distanceMeters: match.distanceMeters,
      source: 'staff_portal',
      overrideReason: null,
    };
  }

  static async recordShiftAction(
    organizationId: string,
    staffId: string,
    input: ShiftActionInput,
    userId?: string,
    options?: { isAdminOverride?: boolean },
  ): Promise<{ workDate: string; status: string }> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const now = unixSeconds();
    const workDate = input.workDate || toIsoDateLocal(new Date());
    const isAdminOverride = Boolean(options?.isAdminOverride);
    const punchGeo =
      input.action === 'login' || input.action === 'logout'
        ? await this.resolvePunchGeofence(organizationId, staff, input, isAdminOverride)
        : null;
    // Punch notifications are sent only after the transaction commits, so a rolled-back
    // punch never alerts anyone.
    let punchNotification: CreateAdminNotificationInput | null = null;

    const result = await dbConfig.transaction(async (manager) => {
      const logRepo = manager.getRepository(StaffAttendanceLog);
      const breakRepo = manager.getRepository(StaffAttendanceBreak);

      let log = await logRepo.findOne({
        where: { organizationId, staffMemberId: staffId, workDate, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });

      if (input.action === 'login') {
        if (log && log.loginAt && !log.logoutAt) {
          throw new ApiError(
            'StaffAttendance.duplicateShift',
            'Staff is already logged in for this date.',
          );
        }
        if (!log) {
          log = logRepo.create({
            organizationId,
            staffMemberId: staffId,
            workDate,
            status: 'Present',
            loginAt: now,
            logoutAt: null,
            location: input.location?.trim() || punchGeo?.geofenceName || 'Main Hub',
            loginLatitude: punchGeo?.latitude ?? null,
            loginLongitude: punchGeo?.longitude ?? null,
            loginAccuracyMeters: punchGeo?.accuracyMeters ?? null,
            loginGeofenceId: punchGeo?.geofenceId ?? null,
            loginGeofenceName: punchGeo?.geofenceName ?? null,
            loginDistanceMeters: punchGeo?.distanceMeters ?? null,
            loginSource: punchGeo?.source ?? 'staff_portal',
            loginOverrideBy: punchGeo?.source === 'admin_override' ? userId || null : null,
            loginOverrideReason: punchGeo?.overrideReason ?? null,
            grossMinutes: 0,
            totalBreakMinutes: 0,
            netMinutes: 0,
            isDeleted: false,
            createdBy: userId || null,
            updatedBy: userId || null,
            createdDate: now,
            updatedDate: now,
          });
        } else {
          log.status = 'Present';
          if (!log.loginAt) log.loginAt = now;
          log.logoutAt = null;
          if (input.location?.trim()) log.location = input.location.trim();
          else if (punchGeo?.geofenceName) log.location = punchGeo.geofenceName;
          if (punchGeo) {
            log.loginLatitude = punchGeo.latitude;
            log.loginLongitude = punchGeo.longitude;
            log.loginAccuracyMeters = punchGeo.accuracyMeters;
            log.loginGeofenceId = punchGeo.geofenceId;
            log.loginGeofenceName = punchGeo.geofenceName;
            log.loginDistanceMeters = punchGeo.distanceMeters;
            log.loginSource = punchGeo.source;
            log.loginOverrideBy = punchGeo.source === 'admin_override' ? userId || null : null;
            log.loginOverrideReason = punchGeo.overrideReason;
          }
          log.updatedBy = userId || null;
          log.updatedDate = now;
        }
        await logRepo.save(log);
        punchNotification = {
          organizationId,
          eventType: 'staff_punch_in',
          title: 'Staff Punched In',
          message: `${staff.name} punched in for ${workDate}${input.location?.trim() ? ` (${input.location.trim()})` : ''}.`,
          actorName: staff.name,
          referenceId: staffId,
          referenceRoute: `/staff-list/${staffId}`,
        };
        return { workDate, status: 'on_shift' };
      }

      if (!log || !log.loginAt) {
        throw new ApiError(
          'StaffAttendance.shiftAction',
          'Staff must log in before recording break or logout actions.',
        );
      }

      if (input.action === 'break_request' || input.action === 'request_break') {
        const brk = breakRepo.create({
          organizationId,
          attendanceLogId: log.attendanceLogId,
          staffMemberId: staffId,
          breakType: input.breakType || 'Short Break',
          requestedAt: now,
          requestStatus: 'Approved',
          plannedMinutes: input.plannedMinutes ?? 15,
          startedAt: null,
          endedAt: null,
          durationMinutes: 0,
          isDeleted: false,
          createdBy: userId || null,
          updatedBy: userId || null,
          createdDate: now,
          updatedDate: now,
        });
        await breakRepo.save(brk);
        return { workDate, status: 'break_requested' };
      }

      if (input.action === 'break_start') {
        const activeOpenBreak = await breakRepo.findOne({
          where: {
            organizationId,
            attendanceLogId: log.attendanceLogId,
            isDeleted: false,
          },
          order: { requestedAt: 'DESC' },
        });
        if (activeOpenBreak && activeOpenBreak.startedAt && !activeOpenBreak.endedAt) {
          throw new ApiError(
            'StaffAttendance.duplicateBreak',
            'A break is already in progress. End the current break before starting another.',
          );
        }

        let brk = input.breakId
          ? await breakRepo.findOne({
              where: {
                organizationId,
                attendanceBreakId: input.breakId,
                attendanceLogId: log.attendanceLogId,
                isDeleted: false,
              },
            })
          : await breakRepo.findOne({
              where: {
                organizationId,
                attendanceLogId: log.attendanceLogId,
                isDeleted: false,
              },
              order: { requestedAt: 'DESC' },
            });

        if (!brk || brk.startedAt) {
          brk = breakRepo.create({
            organizationId,
            attendanceLogId: log.attendanceLogId,
            staffMemberId: staffId,
            breakType: input.breakType || 'Short Break',
            requestedAt: now,
            requestStatus: 'Approved',
            plannedMinutes: input.plannedMinutes ?? 15,
            startedAt: now,
            endedAt: null,
            durationMinutes: 0,
            isDeleted: false,
            createdBy: userId || null,
            updatedBy: userId || null,
            createdDate: now,
            updatedDate: now,
          });
        } else {
          brk.startedAt = now;
          brk.updatedBy = userId || null;
          brk.updatedDate = now;
        }
        await breakRepo.save(brk);
        return { workDate, status: 'on_break' };
      }

      if (input.action === 'break_end' || input.action === 'end_break') {
        const openBrk = await breakRepo.findOne({
          where: {
            organizationId,
            attendanceLogId: log.attendanceLogId,
            isDeleted: false,
          },
          order: { requestedAt: 'DESC' },
        });
        if (!openBrk || !openBrk.startedAt || openBrk.endedAt) {
          throw new ApiError(
            'StaffAttendance.noActiveBreak',
            'No active break is currently in progress.',
          );
        }
        if (openBrk && openBrk.startedAt && !openBrk.endedAt) {
          openBrk.endedAt = now;
          openBrk.durationMinutes = Math.max(
            1,
            Math.round((now - openBrk.startedAt) / 60),
          );
          openBrk.updatedBy = userId || null;
          openBrk.updatedDate = now;
          await breakRepo.save(openBrk);
        }
        const allBreaks = await breakRepo.find({
          where: { organizationId, attendanceLogId: log.attendanceLogId, isDeleted: false },
        });
        log.totalBreakMinutes = allBreaks.reduce(
          (sum, b) => sum + Number(b.durationMinutes || 0),
          0,
        );
        log.updatedBy = userId || null;
        log.updatedDate = now;
        await logRepo.save(log);
        return { workDate, status: 'on_shift' };
      }

      // logout
      const allBreaks = await breakRepo.find({
        where: { organizationId, attendanceLogId: log.attendanceLogId, isDeleted: false },
      });
      for (const b of allBreaks) {
        if (b.startedAt && !b.endedAt) {
          b.endedAt = now;
          b.durationMinutes = Math.max(1, Math.round((now - b.startedAt) / 60));
          b.updatedBy = userId || null;
          b.updatedDate = now;
          await breakRepo.save(b);
        }
      }
      const totalBreakMins = allBreaks.reduce(
        (sum, b) => sum + Number(b.durationMinutes || 0),
        0,
      );
      const grossMins = Math.max(0, Math.round((now - log.loginAt) / 60));
      log.logoutAt = now;
      if (punchGeo) {
        log.logoutLatitude = punchGeo.latitude;
        log.logoutLongitude = punchGeo.longitude;
        log.logoutAccuracyMeters = punchGeo.accuracyMeters;
        log.logoutGeofenceId = punchGeo.geofenceId;
        log.logoutGeofenceName = punchGeo.geofenceName;
        log.logoutDistanceMeters = punchGeo.distanceMeters;
        log.logoutSource = punchGeo.source;
        log.logoutOverrideBy = punchGeo.source === 'admin_override' ? userId || null : null;
        log.logoutOverrideReason = punchGeo.overrideReason;
      }
      log.totalBreakMinutes = totalBreakMins;
      log.grossMinutes = grossMins;
      log.netMinutes = Math.max(0, grossMins - totalBreakMins);
      log.updatedBy = userId || null;
      log.updatedDate = now;
      await logRepo.save(log);
      punchNotification = {
        organizationId,
        eventType: 'staff_punch_out',
        title: 'Staff Punched Out',
        message: `${staff.name} punched out for ${workDate} (${log.netMinutes} min net work).`,
        actorName: staff.name,
        referenceId: staffId,
        referenceRoute: `/staff-list/${staffId}`,
      };
      return { workDate, status: 'logged_out' };
    });

    const committed = punchNotification as CreateAdminNotificationInput | null;
    if (committed) {
      void AdminNotificationService.createAndPush(committed, {
        actorUserId: userId ?? null,
        // Same tag per staff/day/event: a repeated event replaces the earlier one on the device.
        tag: `${committed.eventType}-${staffId}-${workDate}`,
      });
    }
    return result;
  }

  static async updateWeekOffs(
    organizationId: string,
    staffId: string,
    input: WeekOffMutationInput,
    userId?: string,
  ): Promise<{ success: boolean }> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const logRepo = manager.getRepository(StaffAttendanceLog);
      const staffRepo = manager.getRepository(StaffMember);

      if (input.action === 'toggle_weekday') {
        const enabled = Boolean(input.enabled);
        const weekdayIndex = input.weekdayIndex ?? 6;
        staff.weeklyOffEnabled = enabled;
        staff.weeklyOffWeekday = weekdayIndex;
        staff.updatedBy = userId || null;
        staff.updatedDate = now;
        await staffRepo.save(staff);

        if (input.year && input.month) {
          const todayIso = toIsoDateLocal(new Date());
          const prefix = `${input.year}-${pad2(input.month)}`;
          const existingLogs = await logRepo.find({
            where: { organizationId, staffMemberId: staffId, isDeleted: false },
          });
          for (const l of existingLogs) {
            if (
              l.workDate.startsWith(prefix) &&
              l.workDate >= todayIso &&
              ((l.status === 'Week Off' && !l.weekOffMovedFrom) || l.status === 'Upcoming')
            ) {
              l.isDeleted = true;
              l.updatedBy = userId || null;
              l.updatedDate = now;
              await logRepo.save(l);
            }
          }
        }
        return { success: true };
      }

      const todayIso = toIsoDateLocal(new Date());

      if (input.action === 'mark' && input.date) {
        if (input.date < todayIso) {
          throw new ApiError(
            'StaffAttendance.pastDate',
            'Cannot mark a week off on a past date.',
          );
        }
        let log = await logRepo.findOne({
          where: {
            organizationId,
            staffMemberId: staffId,
            workDate: input.date,
            isDeleted: false,
          },
        });
        if (log && ['Present', 'Late', 'Half Day', 'Leave'].includes(log.status)) {
          throw new ApiError(
            'StaffAttendance.overwriteGuard',
            `Cannot overwrite existing ${log.status} record on ${input.date} with a Week Off.`,
          );
        }
        if (!log) {
          log = logRepo.create({
            organizationId,
            staffMemberId: staffId,
            workDate: input.date,
            status: 'Week Off',
            isDeleted: false,
            createdBy: userId || null,
            updatedBy: userId || null,
            createdDate: now,
            updatedDate: now,
          });
        } else {
          log.status = 'Week Off';
          log.updatedBy = userId || null;
          log.updatedDate = now;
        }
        await logRepo.save(log);
        return { success: true };
      }

      if (input.action === 'remove' && input.date) {
        if (input.date < todayIso) {
          throw new ApiError(
            'StaffAttendance.pastDate',
            'Cannot remove a week off on a past date.',
          );
        }
        const [ry, rm, rd] = input.date.split('-').map(Number);
        const matchesAutoWeekday =
          staff.weeklyOffEnabled &&
          getMondayFirstWeekday(ry, rm - 1, rd) === Number(staff.weeklyOffWeekday ?? 6);

        const existing = await logRepo.findOne({
          where: {
            organizationId,
            staffMemberId: staffId,
            workDate: input.date,
            isDeleted: false,
          },
        });
        if (existing && existing.status === 'Week Off') {
          if (matchesAutoWeekday) {
            existing.status = 'Upcoming';
            existing.weekOffMovedFrom = null;
            existing.weekOffMovedReason = null;
          } else {
            existing.isDeleted = true;
          }
          existing.updatedBy = userId || null;
          existing.updatedDate = now;
          await logRepo.save(existing);
        } else if (!existing && matchesAutoWeekday) {
          await logRepo.save(
            logRepo.create({
              organizationId,
              staffMemberId: staffId,
              workDate: input.date,
              status: 'Upcoming',
              isDeleted: false,
              createdBy: userId || null,
              updatedBy: userId || null,
              createdDate: now,
              updatedDate: now,
            }),
          );
        }
        return { success: true };
      }

      if (input.action === 'move' && input.fromDate && input.toDate) {
        if (input.fromDate < todayIso || input.toDate < todayIso) {
          throw new ApiError(
            'StaffAttendance.pastDate',
            'Cannot move week offs involving past dates.',
          );
        }
        const [fy, fm, fd] = input.fromDate.split('-').map(Number);
        const matchesAutoWeekday =
          staff.weeklyOffEnabled &&
          getMondayFirstWeekday(fy, fm - 1, fd) === Number(staff.weeklyOffWeekday ?? 6);

        const fromLog = await logRepo.findOne({
          where: {
            organizationId,
            staffMemberId: staffId,
            workDate: input.fromDate,
            isDeleted: false,
          },
        });
        if (fromLog && fromLog.status === 'Week Off') {
          if (matchesAutoWeekday) {
            fromLog.status = 'Upcoming';
            fromLog.weekOffMovedFrom = null;
            fromLog.weekOffMovedReason = null;
          } else {
            fromLog.isDeleted = true;
          }
          fromLog.updatedBy = userId || null;
          fromLog.updatedDate = now;
          await logRepo.save(fromLog);
        } else if (!fromLog && matchesAutoWeekday) {
          await logRepo.save(
            logRepo.create({
              organizationId,
              staffMemberId: staffId,
              workDate: input.fromDate,
              status: 'Upcoming',
              isDeleted: false,
              createdBy: userId || null,
              updatedBy: userId || null,
              createdDate: now,
              updatedDate: now,
            }),
          );
        }

        let toLog = await logRepo.findOne({
          where: {
            organizationId,
            staffMemberId: staffId,
            workDate: input.toDate,
            isDeleted: false,
          },
        });
        if (toLog && ['Present', 'Late', 'Half Day', 'Leave'].includes(toLog.status)) {
          throw new ApiError(
            'StaffAttendance.overwriteGuard',
            `Cannot move Week Off onto ${input.toDate} because an existing ${toLog.status} record exists.`,
          );
        }
        if (!toLog) {
          toLog = logRepo.create({
            organizationId,
            staffMemberId: staffId,
            workDate: input.toDate,
            status: 'Week Off',
            weekOffMovedFrom: input.fromDate,
            weekOffMovedReason: input.reason?.trim() || `Moved from ${input.fromDate}`,
            isDeleted: false,
            createdBy: userId || null,
            updatedBy: userId || null,
            createdDate: now,
            updatedDate: now,
          });
        } else {
          toLog.status = 'Week Off';
          toLog.weekOffMovedFrom = input.fromDate;
          toLog.weekOffMovedReason = input.reason?.trim() || `Moved from ${input.fromDate}`;
          toLog.updatedBy = userId || null;
          toLog.updatedDate = now;
        }
        await logRepo.save(toLog);
        return { success: true };
      }

      throw new ApiError('StaffAttendance.weekOff', 'Invalid week-off mutation payload.');
    });
  }

  static async applyLeave(
    organizationId: string,
    staffId: string,
    input: CreateLeaveRequestInput,
    userId?: string,
  ): Promise<LeaveRequestDto> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const fromDate = input.fromDate;
    const toDate = input.toDate || input.fromDate;
    if (toDate < fromDate) {
      throw new ApiError('StaffLeave.apply', 'End date must be on or after start date.');
    }
    const now = unixSeconds();
    const isHalfDay = input.leaveType === 'Half Day Leave';

    const created = await dbConfig.transaction(async (manager) => {
      const seqRepo = manager.getRepository(OrganizationCodeSequence);
      let seq = await seqRepo.findOne({
        where: { organizationId, masterTable: 'staff_leave_requests' },
        lock: { mode: 'pessimistic_write' },
      });
      if (!seq) {
        seq = seqRepo.create({
          organizationId,
          masterTable: 'staff_leave_requests',
          codePrefix: 'LR-',
          lastNumber: 100,
          createdDate: now,
          updatedDate: now,
        });
      }
      seq.lastNumber += 1;
      seq.updatedDate = now;
      await seqRepo.save(seq);
      const code = `LR-${new Date().getFullYear()}-${String(seq.lastNumber).padStart(3, '0')}`;

      const logRepo = manager.getRepository(StaffAttendanceLog);
      const allDates = enumerateIsoDates(fromDate, toDate);
      const existingLogs = await logRepo.find({
        where: {
          organizationId,
          staffMemberId: staffId,
          workDate: In(allDates),
          isDeleted: false,
        },
      });
      const weekOffDates = new Set(
        existingLogs.filter((l) => l.status === 'Week Off').map((l) => l.workDate),
      );
      const nonWeekOffDates = allDates.filter((d) => {
        if (weekOffDates.has(d)) return false;
        if (staff.weeklyOffEnabled) {
          const [y, m, dd] = d.split('-').map(Number);
          if (getMondayFirstWeekday(y, m - 1, dd) === Number(staff.weeklyOffWeekday ?? 6)) {
            return false;
          }
        }
        return true;
      });

      const leaveRepo = manager.getRepository(StaffLeaveRequest);
      const existingLeaves = await leaveRepo.find({
        where: {
          organizationId,
          staffMemberId: staffId,
          isDeleted: false,
        },
      });
      const overlapping = existingLeaves.find(
        (lv) =>
          (lv.status === 'Pending' || lv.status === 'Approved') &&
          fromDate <= lv.toDate &&
          toDate >= lv.fromDate,
      );
      if (overlapping) {
        throw new ApiError(
          'StaffLeave.overlap',
          `Leave overlaps with existing ${overlapping.status} request (${overlapping.fromDate} to ${overlapping.toDate}).`,
        );
      }

      const days = isHalfDay ? 0.5 : Math.max(1, nonWeekOffDates.length);
      const saved = await leaveRepo.save(
        leaveRepo.create({
          organizationId,
          staffMemberId: staffId,
          code,
          leaveType: input.leaveType,
          fromDate,
          toDate,
          days,
          isHalfDay,
          reason: input.reason.trim(),
          status: 'Pending',
          isDeleted: false,
          createdBy: userId || null,
          updatedBy: userId || null,
          createdDate: now,
          updatedDate: now,
        }),
      );

      return {
        id: saved.leaveRequestId,
        code: saved.code,
        type: saved.leaveType as LeaveRequestDto['type'],
        from: saved.fromDate,
        to: saved.toDate,
        days: Number(saved.days),
        isHalfDay: Boolean(saved.isHalfDay),
        reason: saved.reason,
        appliedOn: toIsoDateLocal(new Date(saved.createdDate * 1000)),
        status: saved.status as LeaveRequestDto['status'],
      };
    });

    void AdminNotificationService.create({
      organizationId,
      eventType: 'staff_leave_applied',
      title: 'Leave Request Applied',
      message: `${staff.name} applied for ${input.leaveType} (${fromDate} to ${toDate}, ${created.days} day${created.days === 1 ? '' : 's'}).`,
      actorName: staff.name,
      referenceId: created.id,
      referenceRoute: `/staff-list/${staffId}`,
    });

    return created;
  }

  static async updateLeave(
    organizationId: string,
    staffId: string,
    leaveId: string,
    input: UpdateLeaveRequestInput,
    actor?: string | { userId?: string; roleId?: string },
  ): Promise<LeaveRequestDto> {
    const staff = await this.assertStaffExists(organizationId, staffId);
    const now = unixSeconds();
    const userId = typeof actor === 'string' ? actor : actor?.userId;
    const roleId = typeof actor === 'object' ? actor?.roleId : undefined;

    return dbConfig.transaction(async (manager) => {
      const leaveRepo = manager.getRepository(StaffLeaveRequest);
      const leave = await leaveRepo.findOne({
        where: {
          organizationId,
          staffMemberId: staffId,
          leaveRequestId: leaveId,
          isDeleted: false,
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!leave) {
        throw new ApiError('StaffLeave.notFound', 'Leave request not found.');
      }

      if (input.action === 'approve' || input.action === 'reject') {
        if (roleId) {
          const role = await manager.getRepository(Role).findOne({
            where: { organizationId, roleId, isActive: true },
          });
          const isApproverRole =
            Boolean(role) &&
            (role!.name === AUTH.DEFAULT_ADMIN_ROLE_NAME ||
              role!.isSystem ||
              role!.name.toLowerCase().includes('admin') ||
              role!.name.toLowerCase().includes('manager'));
          if (!isApproverRole) {
            throw new ApiError(
              'StaffLeave.forbidden',
              'You do not have permission to approve or reject leave requests.',
            );
          }

          if (userId && role!.name !== AUTH.DEFAULT_ADMIN_ROLE_NAME) {
            const callerUser = await manager.getRepository(User).findOne({
              where: { organizationId, userId },
            });
            const isSelf =
              Boolean(callerUser) &&
              ((Boolean(callerUser!.email && staff.email) &&
                callerUser!.email.toLowerCase() === staff.email!.toLowerCase()) ||
                (Boolean(callerUser!.mobileNumber && staff.phone) &&
                  callerUser!.mobileNumber === staff.phone));
            if (isSelf) {
              throw new ApiError(
                'StaffLeave.selfApprovalForbidden',
                'Employees cannot approve or reject their own leave requests.',
              );
            }
          }
        }
        if (leave.status !== 'Pending') {
          throw new ApiError(
            'StaffLeave.update',
            `Cannot ${input.action} leave that is already ${leave.status}.`,
          );
        }
        leave.status = input.action === 'approve' ? 'Approved' : 'Rejected';
        leave.reviewedBy = userId || null;
        leave.reviewedAt = now;
      } else if (input.action === 'cancel') {
        if (leave.status === 'Cancelled' || leave.status === 'Rejected') {
          throw new ApiError(
            'StaffLeave.cancel',
            `Leave is already ${leave.status}.`,
          );
        }
        leave.status = 'Cancelled';
        leave.reviewedBy = userId || null;
        leave.reviewedAt = now;
      } else if (input.action === 'edit') {
        if (leave.status === 'Cancelled' || leave.status === 'Rejected') {
          throw new ApiError(
            'StaffLeave.edit',
            `Cannot edit a ${leave.status} leave request.`,
          );
        }
        const nextFrom = input.fromDate || leave.fromDate;
        const nextTo = input.toDate || nextFrom;
        if (nextTo < nextFrom) {
          throw new ApiError('StaffLeave.edit', 'End date must be on or after start date.');
        }
        const otherLeaves = await leaveRepo.find({
          where: { organizationId, staffMemberId: staffId, isDeleted: false },
        });
        const overlappingEdit = otherLeaves.find(
          (lv) =>
            lv.leaveRequestId !== leaveId &&
            (lv.status === 'Pending' || lv.status === 'Approved') &&
            nextFrom <= lv.toDate &&
            nextTo >= lv.fromDate,
        );
        if (overlappingEdit) {
          throw new ApiError(
            'StaffLeave.overlap',
            `Edited leave overlaps with existing ${overlappingEdit.status} request (${overlappingEdit.fromDate} to ${overlappingEdit.toDate}).`,
          );
        }
        const nextType = input.leaveType || (leave.leaveType as LeaveRequestDto['type']);
        const isHalf = nextType === 'Half Day Leave';
        const allDates = enumerateIsoDates(nextFrom, nextTo);
        leave.leaveType = nextType;
        leave.isHalfDay = isHalf;
        leave.fromDate = nextFrom;
        leave.toDate = nextTo;
        leave.days = isHalf ? 0.5 : Math.max(1, allDates.length);
        if (input.reason?.trim()) leave.reason = input.reason.trim();
      }

      leave.updatedBy = userId || null;
      leave.updatedDate = now;
      const saved = await leaveRepo.save(leave);

      return {
        id: saved.leaveRequestId,
        code: saved.code,
        type: saved.leaveType as LeaveRequestDto['type'],
        from: saved.fromDate,
        to: saved.toDate,
        days: Number(saved.days),
        isHalfDay: Boolean(saved.isHalfDay),
        reason: saved.reason,
        appliedOn: toIsoDateLocal(new Date(saved.createdDate * 1000)),
        status: saved.status as LeaveRequestDto['status'],
      };
    });
  }

  static async getTeamMonthlyRoster(
    organizationId: string,
    year: number,
    month1: number,
    filters?: { staffType?: string; staffId?: string },
  ): Promise<TeamMonthlyRosterResponseDto> {
    const todayIso = toIsoDateLocal(new Date());
    const monthIndex0 = month1 - 1;
    const totalDays = new Date(year, monthIndex0 + 1, 0).getDate();
    const monthPrefix = `${year}-${pad2(month1)}`;

    const allStaff = await dbConfig.getRepository(StaffMember).find({
      where: { organizationId, isDeleted: false, isActive: true },
      order: { name: 'ASC' },
    });

    const filteredStaff = allStaff.filter((s) => {
      if (filters?.staffId && s.staffMemberId !== filters.staffId) return false;
      if (
        filters?.staffType &&
        filters.staffType !== 'all' &&
        s.staffType !== filters.staffType
      ) {
        return false;
      }
      return true;
    });

    const staffIds = filteredStaff.map((s) => s.staffMemberId);
    const [logs, leaves] =
      staffIds.length > 0
        ? await Promise.all([
            dbConfig.getRepository(StaffAttendanceLog).find({
              where: {
                organizationId,
                staffMemberId: In(staffIds),
                isDeleted: false,
              },
            }),
            dbConfig.getRepository(StaffLeaveRequest).find({
              where: {
                organizationId,
                staffMemberId: In(staffIds),
                isDeleted: false,
              },
              order: { createdDate: 'DESC' },
            }),
          ])
        : [[], []];

    const logByStaffDate = new Map<string, StaffAttendanceLog>();
    for (const l of logs) {
      if (l.workDate.startsWith(monthPrefix)) {
        logByStaffDate.set(`${l.staffMemberId}:${l.workDate}`, l);
      }
    }

    const activeLeaves = leaves.filter(
      (lv) => lv.status === 'Pending' || lv.status === 'Approved',
    );

    const days: TeamRosterDayDto[] = [];
    let weekOffEntries = 0;
    let leaveEntries = 0;

    for (let day = 1; day <= totalDays; day += 1) {
      const date = `${year}-${pad2(month1)}-${pad2(day)}`;
      const weekdayIndex = getMondayFirstWeekday(year, monthIndex0, day);
      const isToday = date === todayIso;
      const isFuture = date > todayIso;
      const entries: TeamRosterEntryDto[] = [];
      const presentStaff: TeamRosterPresentStaffDto[] = [];
      let presentCount = 0;

      for (const s of filteredStaff) {
        const log = logByStaffDate.get(`${s.staffMemberId}:${date}`);
        const leave = activeLeaves.find(
          (lv) =>
            lv.staffMemberId === s.staffMemberId &&
            date >= lv.fromDate &&
            date <= lv.toDate,
        );

        if (log) {
          if (log.status === 'Week Off') {
            weekOffEntries += 1;
            entries.push({
              staffId: s.staffMemberId,
              staffName: s.name,
              staffType: s.staffType,
              kind: 'week_off',
              weekOffMovedFrom: log.weekOffMovedFrom || undefined,
              weekOffMovedReason: log.weekOffMovedReason || undefined,
            });
            continue;
          }
          if (log.status === 'Leave') {
            leaveEntries += 1;
            entries.push({
              staffId: s.staffMemberId,
              staffName: s.name,
              staffType: s.staffType,
              kind: 'leave',
              leaveRequestId: leave?.leaveRequestId,
              leaveType: (leave?.leaveType as 'Full Day Leave' | 'Half Day Leave') || 'Full Day Leave',
              leaveStatus: (leave?.status as 'Pending' | 'Approved') || 'Approved',
              leaveReason: leave?.reason,
              fromDate: leave?.fromDate,
              toDate: leave?.toDate,
            });
            continue;
          }
          if (log.status === 'Present' || log.status === 'Late' || log.status === 'Half Day') {
            presentCount += 1;
            presentStaff.push({
              staffId: s.staffMemberId,
              staffName: s.name,
              staffType: s.staffType,
              isOnDuty: Boolean(isToday && log.loginAt && !log.logoutAt),
            });
            continue;
          }
          continue;
        }

        if (leave) {
          leaveEntries += 1;
          entries.push({
            staffId: s.staffMemberId,
            staffName: s.name,
            staffType: s.staffType,
            kind: 'leave',
            leaveRequestId: leave.leaveRequestId,
            leaveType: (leave.leaveType as 'Full Day Leave' | 'Half Day Leave') || 'Full Day Leave',
            leaveStatus: (leave.status as 'Pending' | 'Approved') || 'Pending',
            leaveReason: leave.reason,
            fromDate: leave.fromDate,
            toDate: leave.toDate,
          });
          continue;
        }

        if (
          s.weeklyOffEnabled &&
          date >= todayIso &&
          weekdayIndex === Number(s.weeklyOffWeekday ?? 6)
        ) {
          weekOffEntries += 1;
          entries.push({
            staffId: s.staffMemberId,
            staffName: s.name,
            staffType: s.staffType,
            kind: 'week_off',
          });
        }
      }

      days.push({
        date,
        dayOfMonth: day,
        weekdayIndex,
        isToday,
        isFuture,
        presentCount,
        presentStaff,
        entries,
      });
    }

    const pendingLeaveRequests = activeLeaves.filter((lv) => lv.status === 'Pending').length;

    return {
      year,
      month: month1,
      staff: allStaff.map((s) => ({
        staffId: s.staffMemberId,
        code: s.code,
        name: s.name,
        staffType: s.staffType,
        weeklyOffEnabled: Boolean(s.weeklyOffEnabled),
        weeklyOffWeekday: Number(s.weeklyOffWeekday ?? 6),
      })),
      days,
      summary: {
        totalStaff: filteredStaff.length,
        weekOffEntries,
        leaveEntries,
        pendingLeaveRequests,
      },
    };
  }

  static async getGlobalAttendanceLogs(
    organizationId: string,
    query: {
      page?: number;
      limit?: number;
      fromDate?: string;
      toDate?: string;
      staffId?: string;
      staffType?: string;
      geofenceId?: string;
      source?: 'all' | 'staff_portal' | 'admin_override';
      missedPunchOutOnly?: boolean;
      search?: string;
    },
  ) {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(200, Math.max(1, Number(query.limit || 25)));
    const todayIst = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const conditions: string[] = ['l.organization_id = $1', 'l.is_deleted = FALSE', 'l.login_at IS NOT NULL'];
    const params: unknown[] = [organizationId];
    let idx = 2;

    if (query.fromDate) {
      conditions.push(`l.work_date >= $${idx++}`);
      params.push(query.fromDate);
    }
    if (query.toDate) {
      conditions.push(`l.work_date <= $${idx++}`);
      params.push(query.toDate);
    }
    if (query.staffId) {
      conditions.push(`l.staff_member_id = $${idx++}`);
      params.push(query.staffId);
    }
    if (query.staffType && query.staffType !== 'all') {
      conditions.push(`s.staff_type = $${idx++}`);
      params.push(query.staffType);
    }
    if (query.geofenceId) {
      conditions.push(`(l.login_geofence_id = $${idx} OR l.logout_geofence_id = $${idx})`);
      params.push(query.geofenceId);
      idx += 1;
    }
    if (query.source === 'admin_override') {
      conditions.push(`(l.login_source = 'admin_override' OR l.logout_source = 'admin_override')`);
    } else if (query.source === 'staff_portal') {
      conditions.push(`l.login_source = 'staff_portal' AND (l.logout_source IS NULL OR l.logout_source = 'staff_portal')`);
    }
    if (query.missedPunchOutOnly) {
      conditions.push(`l.logout_at IS NULL AND l.work_date < $${idx++}`);
      params.push(todayIst);
    }
    if (query.search?.trim()) {
      conditions.push(`(LOWER(s.name) LIKE $${idx} OR LOWER(s.code) LIKE $${idx} OR LOWER(COALESCE(l.login_geofence_name, '')) LIKE $${idx} OR LOWER(COALESCE(l.logout_geofence_name, '')) LIKE $${idx})`);
      params.push(`%${query.search.trim().toLowerCase()}%`);
      idx += 1;
    }

    const whereSql = conditions.join(' AND ');

    const [summaryRow] = (await dbConfig.query(
      `SELECT
         COUNT(*)::int AS "totalLogs",
         COUNT(*) FILTER (WHERE l.logout_at IS NULL AND l.work_date = $${idx})::int AS "activeOnShift",
         COUNT(*) FILTER (WHERE l.logout_at IS NULL AND l.work_date < $${idx})::int AS "missedPunchOuts",
         COUNT(*) FILTER (WHERE l.login_source = 'admin_override' OR l.logout_source = 'admin_override')::int AS "adminOverrides"
       FROM staff_attendance_logs l
       INNER JOIN staff_members s ON s.staff_member_id = l.staff_member_id AND s.is_deleted = FALSE
       WHERE ${whereSql}`,
      [...params, todayIst],
    )) as Array<{
      totalLogs: number;
      activeOnShift: number;
      missedPunchOuts: number;
      adminOverrides: number;
    }>;

    const total = Number(summaryRow?.totalLogs ?? 0);
    const offset = (page - 1) * limit;

    const rows = (await dbConfig.query(
      `SELECT
         l.attendance_log_id AS id,
         l.staff_member_id AS "staffId",
         s.code AS "staffCode",
         s.name AS "staffName",
         s.staff_type AS "staffType",
         s.geofence_mode AS "geofenceMode",
         l.work_date AS "workDate",
         l.status,
         l.login_at AS "loginAt",
         l.logout_at AS "logoutAt",
         l.location,
         l.gross_minutes AS "grossMinutes",
         l.total_break_minutes AS "totalBreakMinutes",
         l.net_minutes AS "netMinutes",
         l.login_latitude AS "loginLatitude",
         l.login_longitude AS "loginLongitude",
         l.login_accuracy_meters AS "loginAccuracyMeters",
         l.login_geofence_id AS "loginGeofenceId",
         l.login_geofence_name AS "loginGeofenceName",
         l.login_distance_meters AS "loginDistanceMeters",
         l.login_source AS "loginSource",
         l.login_override_reason AS "loginOverrideReason",
         l.logout_latitude AS "logoutLatitude",
         l.logout_longitude AS "logoutLongitude",
         l.logout_accuracy_meters AS "logoutAccuracyMeters",
         l.logout_geofence_id AS "logoutGeofenceId",
         l.logout_geofence_name AS "logoutGeofenceName",
         l.logout_distance_meters AS "logoutDistanceMeters",
         l.logout_source AS "logoutSource",
         l.logout_override_reason AS "logoutOverrideReason"
       FROM staff_attendance_logs l
       INNER JOIN staff_members s ON s.staff_member_id = l.staff_member_id AND s.is_deleted = FALSE
       WHERE ${whereSql}
       ORDER BY l.work_date DESC, l.login_at DESC NULLS LAST
       LIMIT $${idx} OFFSET $${idx + 1}`,
      [...params, limit, offset],
    )) as Array<Record<string, unknown>>;

    const data = rows.map((r) => {
      const loginAtNum = r.loginAt ? Number(r.loginAt) : null;
      const logoutAtNum = r.logoutAt ? Number(r.logoutAt) : null;
      const workDateStr = String(r.workDate || '');
      return {
        id: String(r.id),
        staffId: String(r.staffId),
        staffCode: String(r.staffCode),
        staffName: String(r.staffName),
        staffType: String(r.staffType),
        geofenceMode: r.geofenceMode === 'restricted' ? 'restricted' : 'everywhere',
        workDate: workDateStr,
        status: String(r.status || 'Present'),
        loginTime: loginAtNum ? formatEpochClock(loginAtNum) ?? null : null,
        logoutTime: logoutAtNum ? formatEpochClock(logoutAtNum) ?? null : null,
        location: r.location ? String(r.location) : null,
        grossMinutes: Number(r.grossMinutes || 0),
        totalBreakMinutes: Number(r.totalBreakMinutes || 0),
        netMinutes: Number(r.netMinutes || 0),
        loginLatitude: r.loginLatitude === null || r.loginLatitude === undefined ? null : Number(r.loginLatitude),
        loginLongitude: r.loginLongitude === null || r.loginLongitude === undefined ? null : Number(r.loginLongitude),
        loginAccuracyMeters: r.loginAccuracyMeters === null || r.loginAccuracyMeters === undefined ? null : Number(r.loginAccuracyMeters),
        loginGeofenceId: r.loginGeofenceId ? String(r.loginGeofenceId) : null,
        loginGeofenceName: r.loginGeofenceName ? String(r.loginGeofenceName) : null,
        loginDistanceMeters: r.loginDistanceMeters === null || r.loginDistanceMeters === undefined ? null : Number(r.loginDistanceMeters),
        loginSource: String(r.loginSource || 'staff_portal'),
        loginOverrideReason: r.loginOverrideReason ? String(r.loginOverrideReason) : null,
        logoutLatitude: r.logoutLatitude === null || r.logoutLatitude === undefined ? null : Number(r.logoutLatitude),
        logoutLongitude: r.logoutLongitude === null || r.logoutLongitude === undefined ? null : Number(r.logoutLongitude),
        logoutAccuracyMeters: r.logoutAccuracyMeters === null || r.logoutAccuracyMeters === undefined ? null : Number(r.logoutAccuracyMeters),
        logoutGeofenceId: r.logoutGeofenceId ? String(r.logoutGeofenceId) : null,
        logoutGeofenceName: r.logoutGeofenceName ? String(r.logoutGeofenceName) : null,
        logoutDistanceMeters: r.logoutDistanceMeters === null || r.logoutDistanceMeters === undefined ? null : Number(r.logoutDistanceMeters),
        logoutSource: r.logoutSource ? String(r.logoutSource) : null,
        logoutOverrideReason: r.logoutOverrideReason ? String(r.logoutOverrideReason) : null,
        isMissedPunchOut: Boolean(loginAtNum && !logoutAtNum && workDateStr < todayIst),
      };
    });

    return {
      page,
      limit,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      summary: {
        totalLogs: total,
        activeOnShift: Number(summaryRow?.activeOnShift ?? 0),
        missedPunchOuts: Number(summaryRow?.missedPunchOuts ?? 0),
        adminOverrides: Number(summaryRow?.adminOverrides ?? 0),
      },
      data,
    };
  }
}
