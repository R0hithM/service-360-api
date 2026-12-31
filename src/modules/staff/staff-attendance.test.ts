import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dbConfig } from '../../config/db';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { Role } from '../../models/entities/role';
import { StaffAttendanceBreak } from '../../models/entities/staff-attendance-break';
import { StaffAttendanceLog } from '../../models/entities/staff-attendance-log';
import { StaffLeaveRequest } from '../../models/entities/staff-leave-request';
import { StaffMember } from '../../models/entities/staff-member';
import { User } from '../../models/entities/user';
import { staffAttendanceSchemas } from './staff-attendance.schema';
import { StaffAttendanceService, toIsoDateLocal } from './staff-attendance.service';

const _now = new Date();
const FUTURE_YEAR = _now.getMonth() === 11 ? _now.getFullYear() + 1 : _now.getFullYear();
const FUTURE_MONTH = _now.getMonth() === 11 ? 1 : _now.getMonth() + 2;
const futureDate = (day: number) =>
  `${FUTURE_YEAR}-${String(FUTURE_MONTH).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const futureSundays = (() => {
  const out: string[] = [];
  const days = new Date(FUTURE_YEAR, FUTURE_MONTH, 0).getDate();
  for (let d = 1; d <= days; d += 1) {
    if (new Date(FUTURE_YEAR, FUTURE_MONTH - 1, d).getDay() === 0) out.push(futureDate(d));
  }
  return out;
})();
const FUTURE_SUN_1 = futureSundays[1];
const FUTURE_SUN_1_PREV = futureDate(Number(FUTURE_SUN_1.slice(8)) - 1);
const FUTURE_SUN_2 = futureSundays[2];

const ORG = '11111111-1111-4111-8111-111111111111';
const STAFF = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';

function setupAttendanceHarness() {
  const staffRow: StaffMember = {
    staffMemberId: STAFF,
    organizationId: ORG,
    code: 'STF00001',
    name: 'Ravi Kumar',
    phone: '9999999999',
    email: null,
    emergencyContact: null,
    residentialAddress: null,
    staffType: 'Field Agent',
    roleId: '44444444-4444-4444-8444-444444444444',
    joiningDate: null,
    experienceYears: null,
    monthlyBaseSalary: 15000,
    shiftStartTime: '09:30:00',
    shiftEndTime: '18:30:00',
    dailyWorkingHours: 8,
    monthlyWeekOffs: 4,
    weeklyOffEnabled: false,
    weeklyOffWeekday: 6,
    geofenceMode: 'everywhere',
    notes: null,
    reportsTo: null,
    bloodGroup: null,
    skills: null,
    isActive: true,
    isDeleted: false,
    createdDate: 1700000000,
    updatedDate: 1700000000,
    createdBy: null,
    updatedBy: null,
  };

  const logs: StaffAttendanceLog[] = [];
  const breaks: StaffAttendanceBreak[] = [];
  const leaves: StaffLeaveRequest[] = [];
  const sequences: OrganizationCodeSequence[] = [];
  const roles: Role[] = [
    {
      roleId: '55555555-5555-4555-8555-555555555555',
      organizationId: ORG,
      name: 'Technician',
      isSystem: false,
      isActive: true,
    } as unknown as Role,
    {
      roleId: '66666666-6666-4666-8666-666666666666',
      organizationId: ORG,
      name: 'Manager',
      isSystem: false,
      isActive: true,
    } as unknown as Role,
  ];
  const users: User[] = [
    {
      userId: USER,
      organizationId: ORG,
      roleId: '66666666-6666-4666-8666-666666666666',
      fullName: 'Ravi Kumar',
      email: 'ravi@example.com',
      mobileNumber: '9999999999',
      isActive: true,
    } as unknown as User,
  ];
  let uuidCounter = 1;

  const nextId = () =>
    `00000000-0000-4000-8000-${String(uuidCounter++).padStart(12, '0')}`;

  const matchWhere = (row: Record<string, unknown>, where: Record<string, unknown>) => {
    return Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && '_value' in v) {
        const arr = (v as { _value: unknown[] })._value;
        return arr.includes(row[k]);
      }
      return row[k] === v;
    });
  };

  const makeRepo = (entity: unknown) => {
    const store =
      entity === StaffMember
        ? [staffRow]
        : entity === StaffAttendanceLog
          ? logs
          : entity === StaffAttendanceBreak
            ? breaks
            : entity === StaffLeaveRequest
              ? leaves
              : entity === Role
                ? roles
                : entity === User
                  ? users
                  : sequences;

    return {
      create: (data: Record<string, unknown>) => ({ ...data }),
      find: async (opts?: { where?: Record<string, unknown> }) => {
        if (!opts?.where) return [...store];
        return store.filter((r) =>
          matchWhere(r as unknown as Record<string, unknown>, opts.where!),
        );
      },
      findOne: async (opts?: { where?: Record<string, unknown> }) => {
        if (!opts?.where) return store[0] ?? null;
        return (
          store.find((r) =>
            matchWhere(r as unknown as Record<string, unknown>, opts.where!),
          ) ?? null
        );
      },
      save: async (item: Record<string, unknown>) => {
        if (entity === StaffAttendanceLog && !item.attendanceLogId) {
          item.attendanceLogId = nextId();
        }
        if (entity === StaffAttendanceBreak && !item.attendanceBreakId) {
          item.attendanceBreakId = nextId();
        }
        if (entity === StaffLeaveRequest && !item.leaveRequestId) {
          item.leaveRequestId = nextId();
        }
        if (entity === OrganizationCodeSequence && !item.sequenceId) {
          item.sequenceId = nextId();
        }
        if (!store.includes(item as never)) {
          store.push(item as never);
        }
        return item;
      },
    };
  };

  const origGetRepo = dbConfig.getRepository.bind(dbConfig);
  const origTx = dbConfig.transaction.bind(dbConfig);

  (dbConfig as unknown as { getRepository: (e: unknown) => unknown }).getRepository = (
    entity: unknown,
  ) => makeRepo(entity);
  (dbConfig as unknown as { transaction: (cb: (m: unknown) => Promise<unknown>) => Promise<unknown> }).transaction =
    async (cb) => cb({ getRepository: (entity: unknown) => makeRepo(entity) });

  return {
    staffRow,
    logs,
    breaks,
    leaves,
    restore: () => {
      dbConfig.getRepository = origGetRepo;
      dbConfig.transaction = origTx;
    },
  };
}

describe('Staff Attendance & Leave Service', () => {
  it('validates shift, week-off, and leave schemas', () => {
    assert.equal(
      staffAttendanceSchemas.shiftAction.safeParse({ action: 'login' }).success,
      true,
    );
    assert.equal(
      staffAttendanceSchemas.createLeave.safeParse({
        leaveType: 'Full Day Leave',
        fromDate: '2026-12-15',
        reason: 'Personal work',
      }).success,
      true,
    );
    assert.equal(
      staffAttendanceSchemas.updateLeave.safeParse({ action: 'cancel' }).success,
      true,
    );
  });

  it('records full 5-stage shift lifecycle (login -> break_request -> break_start -> break_end -> logout)', async () => {
    const harness = setupAttendanceHarness();
    try {
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'login', workDate: '2026-12-08', location: 'Main Hub' },
        USER,
      );
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'break_request', workDate: '2026-12-08', breakType: 'Lunch', plannedMinutes: 30 },
        USER,
      );
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'break_start', workDate: '2026-12-08' },
        USER,
      );
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'break_end', workDate: '2026-12-08' },
        USER,
      );
      const out = await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'logout', workDate: '2026-12-08' },
        USER,
      );

      assert.equal(out.status, 'logged_out');
      assert.equal(harness.logs.length, 1);
      assert.ok(harness.logs[0].logoutAt);
      assert.equal(harness.breaks.length, 1);
      assert.ok(harness.breaks[0].endedAt);
    } finally {
      harness.restore();
    }
  });

  it('applies leave excluding week-off dates and supports post-approval edit & cancel', async () => {
    const harness = setupAttendanceHarness();
    try {
      await StaffAttendanceService.updateWeekOffs(
        ORG,
        STAFF,
        { action: 'mark', date: futureDate(15) },
        USER,
      );

      const created = await StaffAttendanceService.applyLeave(
        ORG,
        STAFF,
        {
          leaveType: 'Full Day Leave',
          fromDate: futureDate(14),
          toDate: futureDate(16),
          reason: 'Family event',
        },
        USER,
      );
      assert.equal(created.status, 'Pending');
      assert.equal(created.days, 2); // Excludes day 15 Week Off

      const approved = await StaffAttendanceService.updateLeave(
        ORG,
        STAFF,
        created.id,
        { action: 'approve' },
        USER,
      );
      assert.equal(approved.status, 'Approved');

      const edited = await StaffAttendanceService.updateLeave(
        ORG,
        STAFF,
        created.id,
        { action: 'edit', fromDate: futureDate(14), toDate: futureDate(14), reason: 'Single day only' },
        USER,
      );
      assert.equal(edited.status, 'Approved');
      assert.equal(edited.days, 1);

      const cancelled = await StaffAttendanceService.updateLeave(
        ORG,
        STAFF,
        created.id,
        { action: 'cancel' },
        USER,
      );
      assert.equal(cancelled.status, 'Cancelled');
    } finally {
      harness.restore();
    }
  });

  it('returns team monthly roster filtered by staffType and staffId with week-offs and leaves', async () => {
    const harness = setupAttendanceHarness();
    try {
      await StaffAttendanceService.updateWeekOffs(
        ORG,
        STAFF,
        { action: 'mark', date: futureDate(15) },
        USER,
      );
      await StaffAttendanceService.applyLeave(
        ORG,
        STAFF,
        {
          leaveType: 'Full Day Leave',
          fromDate: futureDate(18),
          toDate: futureDate(18),
          reason: 'Personal work',
        },
        USER,
      );

      const roster = await StaffAttendanceService.getTeamMonthlyRoster(ORG, FUTURE_YEAR, FUTURE_MONTH, {
        staffType: 'Field Agent',
        staffId: STAFF,
      });

      assert.equal(roster.summary.totalStaff, 1);
      assert.equal(roster.summary.weekOffEntries, 1);
      assert.equal(roster.summary.leaveEntries, 1);
      assert.equal(
        roster.days.find((d) => d.date === futureDate(15))?.entries[0]?.kind,
        'week_off',
      );
      assert.equal(
        roster.days.find((d) => d.date === futureDate(18))?.entries[0]?.kind,
        'leave',
      );
    } finally {
      harness.restore();
    }
  });

  it('keeps vacated auto-Sunday as Upcoming (not Present) when moved or removed with Weekly Off toggle ON', async () => {
    const harness = setupAttendanceHarness();
    try {
      await StaffAttendanceService.updateWeekOffs(
        ORG,
        STAFF,
        { action: 'toggle_weekday', enabled: true, weekdayIndex: 6, year: FUTURE_YEAR, month: FUTURE_MONTH },
        USER,
      );

      // Move auto-Sunday -> previous day
      await StaffAttendanceService.updateWeekOffs(
        ORG,
        STAFF,
        { action: 'move', fromDate: FUTURE_SUN_1, toDate: FUTURE_SUN_1_PREV },
        USER,
      );

      // Remove second auto-Sunday
      await StaffAttendanceService.updateWeekOffs(
        ORG,
        STAFF,
        { action: 'remove', date: FUTURE_SUN_2 },
        USER,
      );

      const monthly = await StaffAttendanceService.getMonthlyAttendance(ORG, STAFF, FUTURE_YEAR, FUTURE_MONTH);
      assert.equal(monthly.days.find((d) => d.date === FUTURE_SUN_1_PREV)?.status, 'Week Off');
      assert.equal(monthly.days.find((d) => d.date === FUTURE_SUN_1)?.status, 'Upcoming');
      assert.equal(monthly.days.find((d) => d.date === FUTURE_SUN_2)?.status, 'Upcoming');

      const roster = await StaffAttendanceService.getTeamMonthlyRoster(ORG, FUTURE_YEAR, FUTURE_MONTH, {
        staffId: STAFF,
      });
      assert.equal(roster.days.find((d) => d.date === FUTURE_SUN_1)?.presentCount, 0);
      assert.equal(roster.days.find((d) => d.date === FUTURE_SUN_1)?.entries.length, 0);
      assert.equal(roster.days.find((d) => d.date === FUTURE_SUN_2)?.entries.length, 0);
    } finally {
      harness.restore();
    }
  });

  it('rejects duplicate active shifts, duplicate breaks, overlapping leaves, self-approval, and week-off overwrites', async () => {
    const harness = setupAttendanceHarness();
    try {
      // 1. Duplicate login & duplicate/missing break
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'login', workDate: futureDate(9) },
        USER,
      );
      await assert.rejects(
        () =>
          StaffAttendanceService.recordShiftAction(
            ORG,
            STAFF,
            { action: 'login', workDate: futureDate(9) },
            USER,
          ),
        /already logged in/,
      );
      await assert.rejects(
        () =>
          StaffAttendanceService.recordShiftAction(
            ORG,
            STAFF,
            { action: 'break_end', workDate: futureDate(9) },
            USER,
          ),
        /No active break/,
      );
      await StaffAttendanceService.recordShiftAction(
        ORG,
        STAFF,
        { action: 'break_start', workDate: futureDate(9) },
        USER,
      );
      await assert.rejects(
        () =>
          StaffAttendanceService.recordShiftAction(
            ORG,
            STAFF,
            { action: 'break_start', workDate: futureDate(9) },
            USER,
          ),
        /already in progress/,
      );

      // 2. Week-off overwrite protection against Present record
      await assert.rejects(
        () =>
          StaffAttendanceService.updateWeekOffs(
            ORG,
            STAFF,
            { action: 'mark', date: futureDate(9) },
            USER,
          ),
        /Cannot overwrite existing Present/,
      );

      // 3. Overlapping leave rejection
      const created = await StaffAttendanceService.applyLeave(
        ORG,
        STAFF,
        {
          leaveType: 'Full Day Leave',
          fromDate: futureDate(22),
          toDate: futureDate(23),
          reason: 'Travel',
        },
        USER,
      );
      await assert.rejects(
        () =>
          StaffAttendanceService.applyLeave(
            ORG,
            STAFF,
            {
              leaveType: 'Full Day Leave',
              fromDate: futureDate(23),
              toDate: futureDate(24),
              reason: 'Overlap',
            },
            USER,
          ),
        /overlaps with existing/,
      );

      // 4. Non-approver role & self-approval rejection
      await assert.rejects(
        () =>
          StaffAttendanceService.updateLeave(
            ORG,
            STAFF,
            created.id,
            { action: 'approve' },
            { userId: USER, roleId: '55555555-5555-4555-8555-555555555555' },
          ),
        /do not have permission/,
      );
      await assert.rejects(
        () =>
          StaffAttendanceService.updateLeave(
            ORG,
            STAFF,
            created.id,
            { action: 'approve' },
            { userId: USER, roleId: '66666666-6666-4666-8666-666666666666' },
          ),
        /cannot approve or reject their own/,
      );

      // 5. IST date boundary (2026-12-08T20:00:00Z = 2026-12-09 01:30 AM IST)
      assert.equal(
        toIsoDateLocal(new Date('2026-12-08T20:00:00.000Z'), 'Asia/Kolkata'),
        '2026-12-09',
      );
    } finally {
      harness.restore();
    }
  });
});
