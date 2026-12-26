import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';
import { Organization } from './organization';
import { StaffMember } from './staff-member';
import { SparePart } from './spare-part';
import { User } from './user';

@Entity({ name: 'staff_spare_transfers' })
@Index('idx_sst_staff_date', ['organizationId', 'staffMemberId', 'transferDate'])
@Index('idx_sst_spare_date', ['organizationId', 'sparePartId', 'transferDate'])
export class StaffSpareTransfer {
  @PrimaryGeneratedColumn('uuid', { name: 'transfer_id' })
  transferId!: string;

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

  /** 'ISSUE' | 'RETURN' | 'CONSUME' */
  @Column({ type: 'varchar', length: 30, name: 'transfer_type' })
  transferType!: 'ISSUE' | 'RETURN' | 'CONSUME';

  @Column({ type: 'int' })
  quantity!: number;

  @Column({ type: 'int', name: 'source_balance' })
  sourceBalance!: number;

  @Column({ type: 'int', name: 'target_balance' })
  targetBalance!: number;

  @Column({ type: 'uuid', name: 'reference_id', nullable: true })
  referenceId!: string | null;

  /** Return condition for RETURN transfers: 'Good' | 'Damaged' | 'Defective' | 'Scrap' */
  @Column({ type: 'varchar', length: 20, nullable: true, default: 'Good' })
  condition!: 'Good' | 'Damaged' | 'Defective' | 'Scrap' | null;

  /** Optional client-supplied key to prevent duplicate ledger transactions */
  @Column({ type: 'varchar', length: 120, name: 'idempotency_key', nullable: true })
  idempotencyKey!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({
    type: 'bigint',
    name: 'transfer_date',
    transformer: unixTimestampTransformer,
  })
  transferDate!: number;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by' })
  creator?: User | null;
}
