import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { MasterBase } from './master-base';

@Entity({ name: 'taxes' })
@Index('uq_taxes_org_id', ['organizationId', 'taxId'], { unique: true })
@Index('uq_taxes_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_taxes_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_taxes_organization_id', ['organizationId'])
@Index('idx_taxes_is_active', ['isActive'])
export class Tax extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'tax_id' })
  taxId!: string;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  rate!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  cgst!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  sgst!: number;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  igst!: number;
}
