import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { MasterBase } from './master-base';

@Entity({ name: 'amc_plans' })
@Index('uq_amc_plans_org_id', ['organizationId', 'amcPlanId'], { unique: true })
@Index('uq_amc_plans_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_amc_plans_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_amc_plans_organization_id', ['organizationId'])
@Index('idx_amc_plans_is_active', ['isActive'])
export class AmcPlan extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'amc_plan_id' })
  amcPlanId!: string;

  @Column({ type: 'int', default: 0 })
  visits!: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  price!: number;

  @Column({ type: 'varchar', length: 50, nullable: true })
  coverage!: 'Spare Parts' | 'Labor' | 'Both' | null;

  @Column({ type: 'int', name: 'validity_months', default: 12 })
  validityMonths!: number;

  @Column({ type: 'boolean', name: 'include_under_warranty', default: true })
  includeUnderWarranty!: boolean;
}
