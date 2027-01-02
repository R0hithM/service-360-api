import { Between, EntityManager, MoreThanOrEqual, LessThanOrEqual, FindOperator } from 'typeorm';
import { dbConfig } from '../../config/db';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { AmcServiceVisit, type AmcVisitStatus } from '../../models/entities/amc-service-visit';
import { CalendarEvent } from '../../models/entities/calendar-event';
import { Complaint, type ComplaintStatus } from '../../models/entities/complaint';
import {
  CustomerServiceRequest,
  type ServiceRequestStatus,
} from '../../models/entities/customer-service-request';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import {
  VALID_STATUSES_BY_SOURCE,
  type CalendarEventDto,
  type CalendarEventSourceType,
  type CreateCalendarEventInput,
  type ListCalendarEventsQuery,
  type UpdateCalendarEventInput,
} from './calendar.schema';

function resolveCategoryTone(category: string, status?: string): string {
  if (status === 'Cancelled') return 'destructive';
  if (status === 'Completed' || status === 'Resolved') return 'success';
  const lower = category.trim().toLowerCase();
  if (lower.includes('amc')) return 'info';
  if (lower.includes('complaint') || lower.includes('repair')) return 'destructive';
  if (lower.includes('warranty')) return 'success';
  if (lower.includes('meeting')) return 'warning';
  return 'primary';
}

function parseTimeSlotToHour(slot?: string | null): number {
  if (!slot) return 9;
  const trimmed = slot.trim();
  const match24 = trimmed.match(/\b(\d{1,2})(?::\d{2})?\s*(AM|PM)?/i);
  if (match24) {
    let hour = Number(match24[1]);
    const meridiem = match24[2]?.toUpperCase();
    if (meridiem === 'PM' && hour < 12) hour += 12;
    if (meridiem === 'AM' && hour === 12) hour = 0;
    if (hour >= 8 && hour <= 19) return hour;
    if (hour >= 0 && hour < 8) return 8;
    if (hour > 19) return 19;
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('morning')) return 9;
  if (lower.includes('afternoon')) return 14;
  if (lower.includes('evening')) return 17;
  return 9;
}

function formatHourToTimeSlot(hour: number): string {
  const normalized = Math.max(0, Math.min(23, Math.floor(hour)));
  if (normalized === 0) return '12:00 AM';
  if (normalized < 12) return `${String(normalized).padStart(2, '0')}:00 AM`;
  if (normalized === 12) return '12:00 PM';
  return `${String(normalized - 12).padStart(2, '0')}:00 PM`;
}

function buildDateStrFilter(
  fromDate?: string,
  toDate?: string,
): FindOperator<string> | undefined {
  if (fromDate && toDate) {
    if (fromDate > toDate) {
      throw new Error('fromDate must be less than or equal to toDate');
    }
    return Between(fromDate, toDate);
  }
  if (fromDate) return MoreThanOrEqual(fromDate);
  if (toDate) return LessThanOrEqual(toDate);
  return undefined;
}

async function syncAmcContractCompletedVisits(
  manager: EntityManager,
  organizationId: string,
  amcContractId: string,
  delta: 1 | -1,
  now: number,
): Promise<void> {
  const contractRepo = manager.getRepository(CustomerAmcContract);
  const contract = await contractRepo.findOne({
    where: { organizationId, amcContractId },
    lock: { mode: 'pessimistic_write' },
  });
  if (contract) {
    contract.completedVisits = Math.max(0, (contract.completedVisits || 0) + delta);
    contract.updatedDate = now;
    await contractRepo.save(contract);
  }
}

async function allocateEventCode(
  manager: EntityManager,
  organizationId: string,
  now: number,
): Promise<string> {
  const masterTable = 'calendar_events';
  const codePrefix = 'EVT';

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
    throw new Error('Unable to allocate sequence for calendar_events');
  }

  const nextNumber = (seq.lastNumber || 0) + 1;
  seq.lastNumber = nextNumber;
  seq.updatedDate = now;
  await manager.getRepository(OrganizationCodeSequence).save(seq);
  return `${codePrefix}${String(nextNumber).padStart(5, '0')}`;
}

function toCustomEventDto(row: CalendarEvent): CalendarEventDto {
  return {
    id: row.calendarEventId,
    code: row.code,
    sourceType: 'calendar_event',
    sourceId: row.calendarEventId,
    customerId: null,
    dateStr: row.dateStr,
    start: row.startHour,
    dur: row.durationHours,
    title: row.title,
    tone: resolveCategoryTone(row.category, row.status),
    tech: row.technicianName,
    techId: row.technicianId,
    type: row.category,
    categoryId: row.categoryId,
    status: row.status,
    remarks: row.remarks,
    rescheduleReason: row.rescheduleReason,
    completedAt: row.completedAt,
  };
}

function toServiceRequestDto(row: CustomerServiceRequest): CalendarEventDto {
  const category = row.serviceCategory || row.serviceType || 'Service Visit';
  const productMatch = row.requestNumber?.startsWith('IMP-REM-')
    ? row.internalNotes?.match(/(?:^|\|\s*)Product:\s*([^|]+)/i)
    : null;
  const readableTitle = productMatch?.[1]?.trim()
    ? `${productMatch[1].trim()} — ${category}`
    : `${row.requestNumber} — ${category}`;
  return {
    id: row.serviceRequestId,
    code: row.requestNumber,
    sourceType: 'service_request',
    sourceId: row.serviceRequestId,
    customerId: row.customerId,
    dateStr: row.scheduledDate,
    start: parseTimeSlotToHour(row.timeSlot),
    dur: 2,
    title: readableTitle,
    tone: resolveCategoryTone(category, row.status),
    tech: row.technicianName || 'Unassigned',
    techId: row.technicianId,
    type: category,
    categoryId: null,
    status: row.status,
    remarks: row.completionNotes || row.internalNotes || row.complaintRemarks,
    rescheduleReason: null,
    completedAt: null,
  };
}

function toAmcVisitDto(row: AmcServiceVisit): CalendarEventDto {
  const category = row.serviceType || 'AMC Visits';
  return {
    id: row.amcServiceVisitId,
    code: row.visitNumber,
    sourceType: 'amc_visit',
    sourceId: row.amcServiceVisitId,
    customerId: row.customerId,
    dateStr: row.scheduledDate,
    start: 10,
    dur: 2,
    title: `${row.visitNumber} — ${category}`,
    tone: resolveCategoryTone('AMC Visits', row.status),
    tech: row.technicianName || 'Unassigned',
    techId: row.technicianId,
    type: category,
    categoryId: null,
    status: row.status,
    remarks: row.completionNotes || row.cancellationReason,
    rescheduleReason: null,
    completedAt: null,
  };
}

function toComplaintDto(row: Complaint): CalendarEventDto {
  return {
    id: row.complaintId,
    code: row.complaintNumber,
    sourceType: 'complaint',
    sourceId: row.complaintId,
    customerId: row.customerId,
    dateStr: row.scheduledDate || '',
    start: parseTimeSlotToHour(row.timeSlot),
    dur: 2,
    title: `${row.complaintNumber} — ${row.customerName}`,
    tone: resolveCategoryTone('Complaints', row.status),
    tech: row.assignedAgentName || 'Unassigned',
    techId: row.assignedAgentId,
    type: 'Complaints',
    categoryId: null,
    status: row.status,
    remarks: row.remarks,
    rescheduleReason: null,
    completedAt: null,
  };
}

export class CalendarService {
  static async listEvents(
    organizationId: string,
    query: ListCalendarEventsQuery,
  ): Promise<CalendarEventDto[]> {
    const dateFilter = buildDateStrFilter(query.fromDate, query.toDate);

    const [customEvents, serviceRequests, amcVisits, complaints] = await Promise.all([
      dbConfig.getRepository(CalendarEvent).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, dateStr: dateFilter }
          : { organizationId, isDeleted: false },
        order: { dateStr: 'ASC', startHour: 'ASC' },
      }),
      dbConfig.getRepository(CustomerServiceRequest).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, scheduledDate: dateFilter }
          : { organizationId, isDeleted: false },
        order: { scheduledDate: 'ASC' },
      }),
      dbConfig.getRepository(AmcServiceVisit).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, scheduledDate: dateFilter }
          : { organizationId, isDeleted: false },
        order: { scheduledDate: 'ASC' },
      }),
      dbConfig.getRepository(Complaint).find({
        where: dateFilter
          ? { organizationId, isDeleted: false, scheduledDate: dateFilter }
          : { organizationId, isDeleted: false },
        order: { createdDate: 'DESC' },
      }),
    ]);

    const combined: CalendarEventDto[] = [
      ...customEvents.map(toCustomEventDto),
      ...serviceRequests
        .filter((sr) => /^\d{4}-\d{2}-\d{2}$/.test(sr.scheduledDate || ''))
        .map(toServiceRequestDto),
      ...amcVisits
        .filter((v) => /^\d{4}-\d{2}-\d{2}$/.test(v.scheduledDate || ''))
        .map(toAmcVisitDto),
      ...complaints
        .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.scheduledDate || ''))
        .map(toComplaintDto),
    ];

    combined.sort((a, b) => {
      if (a.dateStr !== b.dateStr) return a.dateStr.localeCompare(b.dateStr);
      return a.start - b.start;
    });

    return combined;
  }

  static async createEvent(
    organizationId: string,
    userId: string | null,
    input: CreateCalendarEventInput,
  ): Promise<CalendarEventDto> {
    const now = unixSeconds();

    const saved = await dbConfig.transaction(async (manager) => {
      const code = await allocateEventCode(manager, organizationId, now);
      return manager.getRepository(CalendarEvent).save(
        manager.getRepository(CalendarEvent).create({
          organizationId,
          code,
          title: input.title,
          category: input.category,
          categoryId: input.categoryId ?? null,
          dateStr: input.dateStr,
          startHour: input.start,
          durationHours: input.dur,
          technicianId: input.techId ?? null,
          technicianName: input.tech,
          status: 'Scheduled',
          remarks: input.remarks ?? null,
          rescheduleReason: null,
          completedAt: null,
          isDeleted: false,
          createdBy: userId,
          updatedBy: userId,
          createdDate: now,
          updatedDate: now,
        }),
      );
    });

    return toCustomEventDto(saved);
  }

  static async updateEvent(
    organizationId: string,
    userId: string | null,
    sourceType: CalendarEventSourceType,
    id: string,
    input: UpdateCalendarEventInput,
  ): Promise<CalendarEventDto> {
    if (input.status !== undefined && !VALID_STATUSES_BY_SOURCE[sourceType].has(input.status)) {
      throw new Error(`Invalid status "${input.status}" for sourceType "${sourceType}"`);
    }

    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      if (sourceType === 'calendar_event') {
        const repo = manager.getRepository(CalendarEvent);
        const existing = await repo.findOne({
          where: { organizationId, calendarEventId: id, isDeleted: false },
          lock: { mode: 'pessimistic_write' },
        });
        if (!existing) throw new Error('Calendar event not found');

        const isRescheduling =
          (input.dateStr !== undefined && input.dateStr !== existing.dateStr) ||
          (input.start !== undefined && input.start !== existing.startHour);

        if (input.title !== undefined) existing.title = input.title;
        if (input.category !== undefined) existing.category = input.category;
        if (input.categoryId !== undefined) existing.categoryId = input.categoryId ?? null;
        if (input.dateStr !== undefined) existing.dateStr = input.dateStr;
        if (input.start !== undefined) existing.startHour = input.start;
        if (input.dur !== undefined) existing.durationHours = input.dur;
        if (input.tech !== undefined) existing.technicianName = input.tech;
        if (input.techId !== undefined) existing.technicianId = input.techId ?? null;
        if (input.remarks !== undefined) existing.remarks = input.remarks ?? null;
        if (input.rescheduleReason !== undefined) {
          existing.rescheduleReason = input.rescheduleReason ?? null;
        }
        if (input.status !== undefined) {
          existing.status = input.status;
          existing.completedAt =
            input.status === 'Completed' ? (existing.completedAt ?? now) : null;
        } else if (isRescheduling && existing.status === 'Pending') {
          existing.status = 'Scheduled';
        }
        existing.updatedBy = userId;
        existing.updatedDate = now;

        const saved = await repo.save(existing);
        return toCustomEventDto(saved);
      }

      if (sourceType === 'service_request') {
        const repo = manager.getRepository(CustomerServiceRequest);
        const existing = await repo.findOne({
          where: { organizationId, serviceRequestId: id, isDeleted: false },
          lock: { mode: 'pessimistic_write' },
        });
        if (!existing) throw new Error('Service request not found');

        if (input.dateStr !== undefined) existing.scheduledDate = input.dateStr;
        if (input.start !== undefined) existing.timeSlot = formatHourToTimeSlot(input.start);
        if (input.tech !== undefined) existing.technicianName = input.tech;
        if (input.techId !== undefined) existing.technicianId = input.techId ?? null;
        if (input.category !== undefined) existing.serviceCategory = input.category;
        if (input.status !== undefined) {
          existing.status = input.status as ServiceRequestStatus;
          if (input.status === 'Completed') {
            existing.completedDate = new Date(now * 1000).toISOString().slice(0, 10);
          }
        }
        if (input.remarks !== undefined) {
          if (existing.status === 'Completed') {
            existing.completionNotes = input.remarks ?? null;
          } else if (existing.status === 'Cancelled') {
            existing.cancellationReason = input.remarks ?? null;
          } else {
            existing.internalNotes = input.remarks ?? null;
          }
        }
        existing.updatedBy = userId;
        existing.updatedDate = now;
        const saved = await repo.save(existing);
        return toServiceRequestDto(saved);
      }

      if (sourceType === 'amc_visit') {
        const repo = manager.getRepository(AmcServiceVisit);
        const existing = await repo.findOne({
          where: { organizationId, amcServiceVisitId: id, isDeleted: false },
          lock: { mode: 'pessimistic_write' },
        });
        if (!existing) throw new Error('AMC visit not found');

        const wasCompleted = existing.status === 'Completed';
        if (input.dateStr !== undefined) existing.scheduledDate = input.dateStr;
        if (input.tech !== undefined) existing.technicianName = input.tech;
        if (input.techId !== undefined) existing.technicianId = input.techId ?? null;
        if (input.status !== undefined) {
          existing.status = input.status as AmcVisitStatus;
          if (input.status === 'Completed') {
            existing.completedDate = new Date(now * 1000).toISOString().slice(0, 10);
            existing.completedBy = existing.technicianName || 'Office Admin';
          }
        }
        if (input.remarks !== undefined) {
          if (existing.status === 'Cancelled') {
            existing.cancellationReason = input.remarks ?? null;
          } else {
            existing.completionNotes = input.remarks ?? null;
          }
        }
        existing.updatedBy = userId;
        existing.updatedDate = now;
        const saved = await repo.save(existing);

        const isNowCompleted = saved.status === 'Completed';
        if (wasCompleted !== isNowCompleted) {
          await syncAmcContractCompletedVisits(
            manager,
            organizationId,
            saved.amcContractId,
            isNowCompleted ? 1 : -1,
            now,
          );
        }

        return toAmcVisitDto(saved);
      }

      const compRepo = manager.getRepository(Complaint);
      const existingComp = await compRepo.findOne({
        where: { organizationId, complaintId: id, isDeleted: false },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existingComp) throw new Error('Complaint not found');

      if (input.dateStr !== undefined) existingComp.scheduledDate = input.dateStr;
      if (input.start !== undefined) existingComp.timeSlot = formatHourToTimeSlot(input.start);
      if (input.tech !== undefined) existingComp.assignedAgentName = input.tech;
      if (input.techId !== undefined) existingComp.assignedAgentId = input.techId ?? null;
      if (input.remarks !== undefined) existingComp.remarks = input.remarks ?? '';
      if (input.status !== undefined) {
        existingComp.status = input.status as ComplaintStatus;
        existingComp.history = [
          ...(existingComp.history || []),
          {
            status: input.status as ComplaintStatus,
            note: input.rescheduleReason || input.remarks || 'Updated from Calendar',
            date: new Date(now * 1000).toISOString().slice(0, 10),
          },
        ];
      }
      existingComp.updatedBy = userId;
      existingComp.updatedDate = now;
      const savedComp = await compRepo.save(existingComp);
      return toComplaintDto(savedComp);
    });
  }

  static async deleteEvent(
    organizationId: string,
    userId: string | null,
    sourceType: CalendarEventSourceType,
    id: string,
  ): Promise<void> {
    const now = unixSeconds();

    await dbConfig.transaction(async (manager) => {
      if (sourceType === 'calendar_event') {
        const res = await manager.getRepository(CalendarEvent).update(
          { organizationId, calendarEventId: id, isDeleted: false },
          { isDeleted: true, updatedBy: userId, updatedDate: now },
        );
        if (!res.affected) throw new Error('Calendar event not found');
        return;
      }

      if (sourceType === 'service_request') {
        const res = await manager.getRepository(CustomerServiceRequest).update(
          { organizationId, serviceRequestId: id, isDeleted: false },
          {
            status: 'Cancelled',
            cancellationReason: 'Cancelled from Calendar',
            updatedBy: userId,
            updatedDate: now,
          },
        );
        if (!res.affected) throw new Error('Service request not found');
        return;
      }

      if (sourceType === 'amc_visit') {
        const visitRepo = manager.getRepository(AmcServiceVisit);
        const existing = await visitRepo.findOne({
          where: { organizationId, amcServiceVisitId: id, isDeleted: false },
          lock: { mode: 'pessimistic_write' },
        });
        if (!existing) throw new Error('AMC visit not found');

        const wasCompleted = existing.status === 'Completed';
        existing.status = 'Cancelled';
        existing.cancellationReason = 'Cancelled from Calendar';
        existing.updatedBy = userId;
        existing.updatedDate = now;
        await visitRepo.save(existing);

        if (wasCompleted) {
          await syncAmcContractCompletedVisits(
            manager,
            organizationId,
            existing.amcContractId,
            -1,
            now,
          );
        }
        return;
      }

      const res = await manager.getRepository(Complaint).update(
        { organizationId, complaintId: id, isDeleted: false },
        { status: 'Cancelled', updatedBy: userId, updatedDate: now },
      );
      if (!res.affected) throw new Error('Complaint not found');
    });
  }
}
