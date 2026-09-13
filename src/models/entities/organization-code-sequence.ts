import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'organization_code_sequences' })
@Index('uq_organization_code_sequences_org_table', ['organizationId', 'masterTable'], {
  unique: true,
})
@Index('idx_organization_code_sequences_organization_id', ['organizationId'])
export class OrganizationCodeSequence {
  @PrimaryGeneratedColumn('uuid', { name: 'organization_code_sequence_id' })
  organizationCodeSequenceId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 50, name: 'master_table' })
  masterTable!: string;

  @Column({ type: 'varchar', length: 10, name: 'code_prefix' })
  codePrefix!: string;

  @Column({ type: 'int', name: 'last_number', default: 0 })
  lastNumber!: number;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;

  @Column({ type: 'bigint', name: 'updated_date', transformer: unixTimestampTransformer })
  updatedDate!: number;
}
