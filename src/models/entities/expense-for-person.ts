import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { MasterBase } from './master-base';

@Entity({ name: 'expense_for_persons' })
@Index('uq_efp_org_id', ['organizationId', 'expenseForPersonId'], { unique: true })
@Index('uq_efp_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_efp_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_efp_organization_id', ['organizationId'])
@Index('idx_efp_is_active', ['isActive'])
export class ExpenseForPerson extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'expense_for_person_id' })
  expenseForPersonId!: string;

  @Column({ type: 'varchar', length: 20, nullable: true })
  phone!: string | null;

  @Column({ type: 'varchar', length: 120, name: 'reason_category', nullable: true })
  reasonCategory!: string | null;
}
