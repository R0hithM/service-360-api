import { Between, EntityManager, FindOperator, LessThanOrEqual, MoreThanOrEqual } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { FollowUp } from '../../models/entities/follow-up';
import { Lead } from '../../models/entities/lead';
import { LeadFollowup } from '../../models/entities/lead-followup';
import { LeadLog } from '../../models/entities/lead-log';
import { LeadSource } from '../../models/entities/lead-source';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { FollowUpType, LeadStatus } from '../../models/entities/simple-masters';
import { normalizeUnixSeconds, unixSeconds } from '../../utils/unix-time';
import { allocateFollowUpCode } from './follow-up-sync.helper';
import type {
  ConvertFollowUpToLeadResultDto,
  CreateFollowUpInput,
  FollowUpDto,
  FollowUpListResponseDto,
  FollowUpStatsDto,
  ListFollowUpsQuery,
  LogFollowUpOutcomeInput,
} from './follow-ups.schema';

function toFollowUpDto(row: FollowUp): FollowUpDto {
  return {
    id: row.followUpId,
    code: row.code,
    sourceType: (row.sourceType as 'lead' | 'customer' | 'manual') || 'manual',
    leadId: row.leadId,
    leadFollowupId: row.leadFollowupId,
    customerId: row.customerId,
    convertedLeadId: row.convertedLeadId,
    contactName: row.contactName,
    phone: row.phone,
    productInterest: row.productInterest || 'General Inquiry',
    address: row.address,
    channel: row.channel,
    scheduledAt: row.scheduledAt,
    status: row.status,
    notes: row.notes,
    outcome: row.outcome,
    completedAt: row.completedAt,
    createdDate: row.createdDate,
    updatedDate: row.updatedDate,
  };
}

function parseDateBound(bound: string | undefined, isUpper: boolean): number | undefined {
  if (!bound || !bound.trim()) return undefined;
  const trimmed = bound.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const utcMs = isUpper
      ? Date.UTC(y, m - 1, d, 23, 59, 59)
      : Date.UTC(y, m - 1, d, 0, 0, 0);
    return Math.floor(utcMs / 1000) - 330 * 60;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? undefined : Math.floor(parsed / 1000);
}

function buildScheduledFilter(
  fromDate?: string,
  toDate?: string,
): FindOperator<number> | undefined {
  const lower = parseDateBound(fromDate, false);
  const upper = parseDateBound(toDate, true);
  if (lower !== undefined && upper !== undefined && lower <= upper) {
    return Between(lower, upper);
  }
  if (lower !== undefined) return MoreThanOrEqual(lower);
  if (upper !== undefined) return LessThanOrEqual(upper);
  return undefined;
}

async function allocateOrgCode(
  manager: EntityManager,
  organizationId: string,
  masterTable: string,
  codePrefix: string,
  now: number,
): Promise<string> {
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
    throw new Error(`Unable to allocate sequence for ${codePrefix}`);
  }

  const nextNumber = (seq.lastNumber || 0) + 1;
  seq.lastNumber = nextNumber;
  seq.updatedDate = now;
  await manager.getRepository(OrganizationCodeSequence).save(seq);
  return `${codePrefix}${String(nextNumber).padStart(5, '0')}`;
}

async function resolveFollowUpTypeId(
  manager: EntityManager,
  organizationId: string,
  channel: string,
): Promise<string | null> {
  const types = await manager.getRepository(FollowUpType).find({
    where: { organizationId, isActive: true },
  });
  const lower = channel.trim().toLowerCase();
  const exact = types.find(
    (t) =>
      t.name.trim().toLowerCase() === lower ||
      t.code.trim().toLowerCase() === lower ||
      t.name.trim().toLowerCase().includes(lower),
  );
  return exact?.followUpTypeId ?? types[0]?.followUpTypeId ?? null;
}

export class FollowUpsService {
  static async list(
    organizationId: string,
    query: ListFollowUpsQuery,
  ): Promise<FollowUpListResponseDto> {
    const scheduledFilter = buildScheduledFilter(query.fromDate, query.toDate);
    const allRows = await dbConfig.getRepository(FollowUp).find({
      where: scheduledFilter
        ? { organizationId, isDeleted: false, scheduledAt: scheduledFilter }
        : { organizationId, isDeleted: false },
      order: { scheduledAt: 'DESC', createdDate: 'DESC' },
    });

    const stats: FollowUpStatsDto = {
      total: allRows.length,
      scheduled: allRows.filter((r) => r.status === 'Scheduled').length,
      missed: allRows.filter((r) => r.status === 'Missed').length,
      completed: allRows.filter((r) => r.status === 'Completed').length,
      pending: allRows.filter((r) => r.status === 'Pending').length,
    };

    const searchLower = (query.search || '').trim().toLowerCase();
    const filtered = allRows.filter((row) => {
      if (query.status && query.status !== 'All' && row.status !== query.status) {
        return false;
      }
      if (query.channel && query.channel !== 'All' && row.channel !== query.channel) {
        return false;
      }
      if (query.sourceType && row.sourceType !== query.sourceType) {
        return false;
      }
      if (searchLower) {
        const haystack = [
          row.code,
          row.contactName,
          row.phone,
          row.productInterest || '',
          row.address || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchLower)) return false;
      }
      return true;
    });

    return {
      data: filtered.map(toFollowUpDto),
      stats,
    };
  }

  static async create(
    organizationId: string,
    userId: string | null,
    input: CreateFollowUpInput,
  ): Promise<FollowUpDto> {
    const now = unixSeconds();
    const normalizedScheduledAt = normalizeUnixSeconds(input.scheduledAt);

    const targetStatus = input.status ?? 'Scheduled';
    const isCompletedOrMissed = targetStatus === 'Completed' || targetStatus === 'Missed';

    const saved = await dbConfig.transaction(async (manager) => {
      let leadId: string | null = null;
      let customerId: string | null = null;
      let leadFollowupId: string | null = null;
      let existingLinkedFollowUp: FollowUp | null = null;

      if (input.sourceType === 'lead' && input.sourceId) {
        const lead = await manager
          .getRepository(Lead)
          .createQueryBuilder('l')
          .setLock('pessimistic_write')
          .where('l.organizationId = :organizationId AND l.leadId = :leadId AND l.isDeleted = false', {
            organizationId,
            leadId: input.sourceId,
          })
          .getOne();
        if (!lead) {
          throw new Error('Selected lead not found for this organization');
        }
        leadId = lead.leadId;

        // Sync follow-up schedule/outcome to Lead Profile (lead_followups + leads.next_follow_up_at + lead_logs)
        const openLeadFollowUp = await manager.getRepository(LeadFollowup).findOne({
          where: { organizationId, leadId: lead.leadId, status: 'Scheduled' },
        });
        const followUpTypeId = await resolveFollowUpTypeId(
          manager,
          organizationId,
          input.channel,
        );

        if (isCompletedOrMissed) {
          if (openLeadFollowUp) {
            openLeadFollowUp.status = targetStatus;
            openLeadFollowUp.callHappened = targetStatus === 'Completed';
            openLeadFollowUp.outcomeNotes = input.outcome || null;
            openLeadFollowUp.completedAt = targetStatus === 'Completed' ? now : null;
            openLeadFollowUp.updatedDate = now;
            await manager.getRepository(LeadFollowup).save(openLeadFollowUp);
            leadFollowupId = openLeadFollowUp.leadFollowupId;
          } else {
            const insertedLf = await manager.getRepository(LeadFollowup).save(
              manager.getRepository(LeadFollowup).create({
                organizationId,
                leadId: lead.leadId,
                followUpTypeId,
                scheduledAt: normalizedScheduledAt,
                status: targetStatus,
                callHappened: targetStatus === 'Completed',
                outcomeNotes: input.outcome || null,
                completedAt: targetStatus === 'Completed' ? now : null,
                createdBy: userId,
                createdDate: now,
                updatedDate: now,
              }),
            );
            leadFollowupId = insertedLf.leadFollowupId;
          }

          await manager.getRepository(Lead).update(
            { organizationId, leadId: lead.leadId },
            { nextFollowUpAt: null, updatedBy: userId, updatedDate: now },
          );
        } else if (targetStatus === 'Scheduled') {
          if (openLeadFollowUp) {
            openLeadFollowUp.scheduledAt = normalizedScheduledAt;
            openLeadFollowUp.followUpTypeId = followUpTypeId ?? openLeadFollowUp.followUpTypeId;
            openLeadFollowUp.updatedDate = now;
            await manager.getRepository(LeadFollowup).save(openLeadFollowUp);
            leadFollowupId = openLeadFollowUp.leadFollowupId;
          } else {
            const insertedLf = await manager.getRepository(LeadFollowup).save(
              manager.getRepository(LeadFollowup).create({
                organizationId,
                leadId: lead.leadId,
                followUpTypeId,
                scheduledAt: normalizedScheduledAt,
                status: 'Scheduled',
                createdBy: userId,
                createdDate: now,
                updatedDate: now,
              }),
            );
            leadFollowupId = insertedLf.leadFollowupId;
          }

          await manager.getRepository(Lead).update(
            { organizationId, leadId: lead.leadId },
            { nextFollowUpAt: normalizedScheduledAt, updatedBy: userId, updatedDate: now },
          );
        }

        if (leadFollowupId) {
          existingLinkedFollowUp = await manager.getRepository(FollowUp).findOne({
            where: { organizationId, leadFollowupId, isDeleted: false },
          });
        }

        await manager.getRepository(LeadLog).insert({
          organizationId,
          leadId: lead.leadId,
          logType: 'follow_up',
          message: `Follow-up (${input.channel}) ${targetStatus.toLowerCase()} for lead ${lead.code}`,
          metadata: {
            scheduledAt: normalizedScheduledAt,
            status: targetStatus,
            channel: input.channel,
            productInterest: input.productInterest || '',
            outcome: input.outcome || '',
            notes: input.notes || '',
          },
          performedBy: userId,
          createdDate: now,
          updatedDate: now,
        });
      } else if (input.sourceType === 'customer' && input.sourceId) {
        const customer = await manager.getRepository(Customer).findOne({
          where: { organizationId, customerId: input.sourceId, isDeleted: false },
        });
        if (!customer) {
          throw new Error('Selected customer not found for this organization');
        }
        customerId = customer.customerId;
      }

      if (existingLinkedFollowUp) {
        existingLinkedFollowUp.contactName = input.contactName;
        existingLinkedFollowUp.phone = input.phone;
        existingLinkedFollowUp.productInterest =
          input.productInterest || existingLinkedFollowUp.productInterest || null;
        existingLinkedFollowUp.address = input.address || existingLinkedFollowUp.address || null;
        existingLinkedFollowUp.channel = input.channel;
        existingLinkedFollowUp.scheduledAt = normalizedScheduledAt;
        existingLinkedFollowUp.status = targetStatus;
        existingLinkedFollowUp.notes = input.notes || existingLinkedFollowUp.notes || null;
        existingLinkedFollowUp.outcome = input.outcome || existingLinkedFollowUp.outcome || null;
        existingLinkedFollowUp.completedAt =
          targetStatus === 'Completed' ? now : targetStatus === 'Scheduled' ? null : existingLinkedFollowUp.completedAt;
        existingLinkedFollowUp.updatedBy = userId;
        existingLinkedFollowUp.updatedDate = now;
        return manager.getRepository(FollowUp).save(existingLinkedFollowUp);
      }

      const code = await allocateFollowUpCode(manager, organizationId, now);

      return manager.getRepository(FollowUp).save(
        manager.getRepository(FollowUp).create({
          organizationId,
          code,
          sourceType: input.sourceType,
          leadId,
          leadFollowupId,
          customerId,
          convertedLeadId: null,
          contactName: input.contactName,
          phone: input.phone,
          productInterest: input.productInterest || null,
          address: input.address || null,
          channel: input.channel,
          scheduledAt: normalizedScheduledAt,
          status: targetStatus,
          notes: input.notes || null,
          outcome: input.outcome || null,
          completedAt: targetStatus === 'Completed' ? now : null,
          isDeleted: false,
          createdBy: userId,
          updatedBy: userId,
          createdDate: now,
          updatedDate: now,
        }),
      );
    });

    return toFollowUpDto(saved);
  }

  static async logOutcome(
    organizationId: string,
    userId: string | null,
    followUpId: string,
    input: LogFollowUpOutcomeInput,
  ): Promise<FollowUpDto> {
    const now = unixSeconds();

    const updated = await dbConfig.transaction(async (manager) => {
      const followUp = await manager.getRepository(FollowUp).findOne({
        where: { organizationId, followUpId, isDeleted: false },
      });
      if (!followUp) {
        throw new Error('Follow-up record not found');
      }

      const isRescheduled = input.outcomeType === 'Rescheduled';
      const normalizedRescheduledAt = input.rescheduledAt
        ? normalizeUnixSeconds(input.rescheduledAt)
        : null;
      if (isRescheduled && normalizedRescheduledAt) {
        followUp.status = 'Scheduled';
        followUp.scheduledAt = normalizedRescheduledAt;
        followUp.outcome = `Rescheduled: ${input.outcomeRemarks}`;
        followUp.completedAt = null;
      } else {
        followUp.status = input.outcomeType;
        followUp.outcome = input.outcomeRemarks;
        followUp.completedAt = input.outcomeType === 'Completed' ? now : followUp.completedAt;
      }
      followUp.updatedBy = userId;
      followUp.updatedDate = now;
      await manager.getRepository(FollowUp).save(followUp);

      // Sync outcome back to Lead Profile ONLY when linked to a Lead (never for customers or unconverted manual)
      if (followUp.sourceType === 'lead' && followUp.leadId) {
        const lead = await manager
          .getRepository(Lead)
          .createQueryBuilder('l')
          .setLock('pessimistic_write')
          .where('l.organizationId = :organizationId AND l.leadId = :leadId AND l.isDeleted = false', {
            organizationId,
            leadId: followUp.leadId,
          })
          .getOne();
        if (lead) {
          const lfRepo = manager.getRepository(LeadFollowup);
          const targetLf = followUp.leadFollowupId
            ? await lfRepo.findOne({
                where: { organizationId, leadFollowupId: followUp.leadFollowupId },
              })
            : await lfRepo.findOne({
                where: { organizationId, leadId: lead.leadId, status: 'Scheduled' },
              });

          if (isRescheduled && normalizedRescheduledAt) {
            if (targetLf && targetLf.status === 'Scheduled') {
              targetLf.scheduledAt = normalizedRescheduledAt;
              targetLf.updatedDate = now;
              await lfRepo.save(targetLf);
            } else {
              const newLf = await lfRepo.save(
                lfRepo.create({
                  organizationId,
                  leadId: lead.leadId,
                  followUpTypeId: await resolveFollowUpTypeId(
                    manager,
                    organizationId,
                    followUp.channel,
                  ),
                  scheduledAt: normalizedRescheduledAt,
                  status: 'Scheduled',
                  createdBy: userId,
                  createdDate: now,
                  updatedDate: now,
                }),
              );
              followUp.leadFollowupId = newLf.leadFollowupId;
              await manager.getRepository(FollowUp).save(followUp);
            }
            await manager.getRepository(Lead).update(
              { organizationId, leadId: lead.leadId },
              { nextFollowUpAt: normalizedRescheduledAt, updatedBy: userId, updatedDate: now },
            );
          } else if (
            input.outcomeType === 'Completed' ||
            input.outcomeType === 'Missed' ||
            input.outcomeType === 'Cancelled'
          ) {
            if (targetLf && targetLf.status === 'Scheduled') {
              targetLf.status = input.outcomeType;
              targetLf.callHappened = input.outcomeType === 'Completed';
              targetLf.outcomeNotes = input.outcomeRemarks;
              targetLf.completedAt = input.outcomeType === 'Completed' ? now : null;
              targetLf.updatedDate = now;
              await lfRepo.save(targetLf);
            }
            await manager.getRepository(Lead).update(
              { organizationId, leadId: lead.leadId },
              { nextFollowUpAt: null, updatedBy: userId, updatedDate: now },
            );
          }

          await manager.getRepository(LeadLog).insert({
            organizationId,
            leadId: lead.leadId,
            logType: 'follow_up',
            message: `Follow-up ${followUp.code} marked ${followUp.status.toLowerCase()}`,
            metadata: {
              followUpId: followUp.followUpId,
              outcomeType: input.outcomeType,
              outcomeRemarks: input.outcomeRemarks,
              scheduledAt: followUp.scheduledAt,
            },
            performedBy: userId,
            createdDate: now,
            updatedDate: now,
          });
        }
      }

      return followUp;
    });

    return toFollowUpDto(updated);
  }

  static async convertToLead(
    organizationId: string,
    userId: string | null,
    followUpId: string,
  ): Promise<ConvertFollowUpToLeadResultDto> {
    const now = unixSeconds();

    return dbConfig.transaction(async (manager) => {
      const followUp = await manager.getRepository(FollowUp).findOne({
        where: { organizationId, followUpId, isDeleted: false },
      });
      if (!followUp) {
        throw new Error('Follow-up record not found');
      }
      if (followUp.sourceType !== 'manual' || followUp.convertedLeadId) {
        throw new Error('Only unconverted manual follow-ups can be converted to a lead');
      }

      const statuses = await manager.getRepository(LeadStatus).find({
        where: { organizationId, isActive: true },
        order: { createdDate: 'ASC' },
      });
      const defaultStatus = statuses.find((s) => s.isDefault) || statuses[0];
      if (!defaultStatus) {
        throw new Error('No active lead status configured for this organization');
      }

      const sources = await manager.getRepository(LeadSource).find({
        where: { organizationId, isActive: true },
        order: { createdDate: 'ASC' },
      });
      const preferredSource =
        sources.find((s) => /follow|call|direct|manual/i.test(s.name)) || sources[0];
      if (!preferredSource) {
        throw new Error('No active lead source configured for this organization');
      }

      const leadCode = await allocateOrgCode(manager, organizationId, 'leads', 'LD', now);
      const isStillScheduled = followUp.status === 'Scheduled';
      const normalizedFollowUpScheduledAt = normalizeUnixSeconds(followUp.scheduledAt);

      const lead = await manager.getRepository(Lead).save(
        manager.getRepository(Lead).create({
          organizationId,
          code: leadCode,
          customerName: followUp.contactName,
          phone: followUp.phone,
          email: null,
          address: followUp.address || '—',
          leadSourceId: preferredSource.leadSourceId,
          referrerName: null,
          referrerPhone: null,
          leadStatusId: defaultStatus.leadStatusId,
          assignedTo: null,
          catalogMrp: 0,
          estimatedValue: 0,
          initialNote: followUp.notes || followUp.productInterest || null,
          nextFollowUpAt: isStillScheduled ? normalizedFollowUpScheduledAt : null,
          origin: 'manual',
          isDeleted: false,
          createdDate: now,
          updatedDate: now,
          createdBy: userId,
          updatedBy: userId,
        }),
      );

      let leadFollowupId: string | null = null;
      if (isStillScheduled) {
        const lf = await manager.getRepository(LeadFollowup).save(
          manager.getRepository(LeadFollowup).create({
            organizationId,
            leadId: lead.leadId,
            followUpTypeId: await resolveFollowUpTypeId(
              manager,
              organizationId,
              followUp.channel,
            ),
            scheduledAt: normalizedFollowUpScheduledAt,
            status: 'Scheduled',
            createdBy: userId,
            createdDate: now,
            updatedDate: now,
          }),
        );
        leadFollowupId = lf.leadFollowupId;
      }

      await manager.getRepository(LeadLog).insert({
        organizationId,
        leadId: lead.leadId,
        logType: 'system',
        message: `Lead ${leadCode} created from manual follow-up ${followUp.code}`,
        metadata: {
          followUpId: followUp.followUpId,
          followUpCode: followUp.code,
          productInterest: followUp.productInterest || '',
        },
        performedBy: userId,
        createdDate: now,
        updatedDate: now,
      });

      followUp.sourceType = 'lead';
      followUp.leadId = lead.leadId;
      followUp.leadFollowupId = leadFollowupId;
      followUp.convertedLeadId = lead.leadId;
      followUp.updatedBy = userId;
      followUp.updatedDate = now;
      await manager.getRepository(FollowUp).save(followUp);

      return {
        followUp: toFollowUpDto(followUp),
        leadId: lead.leadId,
        leadCode,
      };
    });
  }

  static async softDelete(
    organizationId: string,
    userId: string | null,
    followUpId: string,
  ): Promise<void> {
    const now = unixSeconds();
    await dbConfig.transaction(async (manager) => {
      const followUp = await manager.getRepository(FollowUp).findOne({
        where: { organizationId, followUpId, isDeleted: false },
      });
      if (!followUp) {
        throw new Error('Follow-up record not found');
      }

      followUp.isDeleted = true;
      followUp.updatedBy = userId;
      followUp.updatedDate = now;
      await manager.getRepository(FollowUp).save(followUp);

      if (followUp.sourceType === 'lead' && followUp.leadId) {
        const lead = await manager
          .getRepository(Lead)
          .createQueryBuilder('l')
          .setLock('pessimistic_write')
          .where('l.organizationId = :organizationId AND l.leadId = :leadId AND l.isDeleted = false', {
            organizationId,
            leadId: followUp.leadId,
          })
          .getOne();

        if (lead) {
          const lfRepo = manager.getRepository(LeadFollowup);
          const targetLf = followUp.leadFollowupId
            ? await lfRepo.findOne({
                where: { organizationId, leadFollowupId: followUp.leadFollowupId },
              })
            : await lfRepo.findOne({
                where: { organizationId, leadId: lead.leadId, status: 'Scheduled' },
              });

          if (targetLf && targetLf.status === 'Scheduled') {
            targetLf.status = 'Cancelled';
            targetLf.outcomeNotes = 'Follow-up deleted';
            targetLf.updatedDate = now;
            await lfRepo.save(targetLf);
          }

          const remainingOpen = await lfRepo.findOne({
            where: { organizationId, leadId: lead.leadId, status: 'Scheduled' },
          });
          await manager.getRepository(Lead).update(
            { organizationId, leadId: lead.leadId },
            {
              nextFollowUpAt: remainingOpen ? remainingOpen.scheduledAt : null,
              updatedBy: userId,
              updatedDate: now,
            },
          );

          await manager.getRepository(LeadLog).insert({
            organizationId,
            leadId: lead.leadId,
            logType: 'follow_up',
            message: `Follow-up ${followUp.code} deleted`,
            metadata: {
              followUpId: followUp.followUpId,
              leadFollowupId: followUp.leadFollowupId || '',
            },
            performedBy: userId,
            createdDate: now,
            updatedDate: now,
          });
        }
      }
    });
  }
}
