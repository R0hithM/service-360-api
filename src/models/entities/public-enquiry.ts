import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'public_enquiries' })
@Index('idx_public_enquiries_created_date', ['createdDate'])
export class PublicEnquiry {
  @PrimaryGeneratedColumn('uuid', { name: 'enquiry_id' })
  enquiryId!: string;

  @Column({ type: 'varchar', length: 30, name: 'enquiry_type' })
  enquiryType!: string;

  @Column({ type: 'varchar', length: 200, name: 'full_name' })
  fullName!: string;

  @Column({ type: 'varchar', length: 255, name: 'organization_name', nullable: true })
  organizationName!: string | null;

  @Column({ type: 'varchar', length: 255 })
  email!: string;

  @Column({ type: 'varchar', length: 30, nullable: true })
  phone!: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  industry!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'team_size', nullable: true })
  teamSize!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  subject!: string | null;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  @Column({ type: 'varchar', length: 30, default: 'New' })
  status!: string;

  @Column({ type: 'text', name: 'superadmin_notes', nullable: true })
  superadminNotes!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
