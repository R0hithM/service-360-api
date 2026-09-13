import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { requiredNumericTransformer } from '../../utils/numeric';
import { MasterBase } from './master-base';

@Entity({ name: 'payment_modes' })
@Index('uq_payment_modes_org_id', ['organizationId', 'paymentModeId'], { unique: true })
@Index('uq_payment_modes_org_code', ['organizationId', 'code'], { unique: true })
@Index('uq_payment_modes_org_name', ['organizationId', 'name'], { unique: true })
@Index('idx_payment_modes_organization_id', ['organizationId'])
@Index('idx_payment_modes_is_active', ['isActive'])
export class PaymentMode extends MasterBase {
  @PrimaryGeneratedColumn('uuid', { name: 'payment_mode_id' })
  paymentModeId!: string;

  @Column({ type: 'varchar', length: 20, name: 'payment_type' })
  paymentType!: 'Cash' | 'UPI' | 'Bank' | 'Card';

  @Column({ type: 'varchar', length: 10, default: 'INR' })
  currency!: string;

  @Column({ type: 'varchar', length: 100, name: 'upi_id', nullable: true })
  upiId!: string | null;

  @Column({ type: 'varchar', length: 150, name: 'bank_name', nullable: true })
  bankName!: string | null;

  @Column({ type: 'varchar', length: 50, name: 'account_no', nullable: true })
  accountNo!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  ifsc!: string | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  gateway!: string | null;

  @Column({
    type: 'numeric',
    precision: 5,
    scale: 2,
    default: 0,
    transformer: requiredNumericTransformer,
  })
  charge!: number;

  @Column({ type: 'varchar', length: 100, name: 'ledger_account', nullable: true })
  ledgerAccount!: string | null;

  @Column({ type: 'boolean', name: 'instant_settlement', default: false })
  instantSettlement!: boolean;
}
