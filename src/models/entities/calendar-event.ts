import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'calendar_events' })
@Index('uq_calendar_events_org_code', ['organizationId', 'code'], { unique: true })
@Index('idx_calendar_events_org_date', ['organizationId', 'dateStr'], {
  where: 'is_deleted = FALSE',
})
@Index('idx_calendar_events_tech', ['organizationId', 'technicianId'], {
  where: 'technician_id IS NOT NULL',
})
export class CalendarEvent {
  @PrimaryGeneratedColumn('uuid', { name: 'calendar_event_id' })
  calendarEventId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50 })
  code!: string;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'varchar', length: 100 })
  category!: string;

  @Column({ type: 'uuid', name: 'category_id', nullable: true })
  categoryId!: string | null;

  @Column({ type: 'varchar', length: 20, name: 'date_str' })
  dateStr!: string;

  @Column({ type: 'int', name: 'start_hour', default: 9 })
  startHour!: number;

  @Column({ type: 'int', name: 'duration_hours', default: 2 })
  durationHours!: number;

  @Column({ type: 'uuid', name: 'technician_id', nullable: true })
  technicianId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'technician_name' })
  technicianName!: string;

  @Column({ type: 'varchar', length: 30, default: 'Scheduled' })
  status!: string;

  @Column({ type: 'text', nullable: true })
  remarks!: string | null;

  @Column({ type: 'text', name: 'reschedule_reason', nullable: true })
  rescheduleReason!: string | null;

  @Column({
    type: 'bigint',
    name: 'completed_at',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  completedAt!: number | null;

  @Column({ type: 'boolean', name: 'is_deleted', default: false })
  isDeleted!: boolean;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
