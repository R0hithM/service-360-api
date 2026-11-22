import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Organization } from './organization';
import { StaffMember } from './staff-member';
import { SparePart } from './spare-part';
import { User } from './user';

@Entity({ name: 'staff_spare_parts' })
@Index('idx_ssp_org_staff', ['organizationId', 'staffMemberId'])
@Index('idx_ssp_org_spare', ['organizationId', 'sparePartId'])
export class StaffSparePart {
  @PrimaryGeneratedColumn('uuid', { name: 'staff_spare_part_id' })
  staffSparePartId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @ManyToOne(() => Organization, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id' })
  organization?: Organization;

  @Column({ type: 'uuid', name: 'staff_member_id' })
  staffMemberId!: string;

  @ManyToOne(() => StaffMember, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'staff_member_id' })
  staffMember?: StaffMember;

  @Column({ type: 'uuid', name: 'spare_part_id' })
  sparePartId!: string;

  @ManyToOne(() => SparePart, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'spare_part_id' })
  sparePart?: SparePart;

  @Column({ type: 'int', default: 0 })
  quantity!: number;

  @Column({
    type: 'bigint',
    name: 'created_date',
    transformer: unixTimestampTransformer,
  })
  createdDate!: number;

  @Column({
    type: 'bigint',
    name: 'updated_date',
    transformer: unixTimestampTransformer,
  })
  updatedDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;

  @Column({ type: 'uuid', name: 'updated_by', nullable: true })
  updatedBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'updated_by' })
  updater?: User | null;
}
