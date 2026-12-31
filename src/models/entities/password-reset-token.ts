import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { unixTimestampTransformer } from '../../utils/unix-time';

@Entity({ name: 'password_reset_tokens' })
@Index('uq_prt_token_hash', ['tokenHash'], { unique: true })
@Index('idx_prt_user_purpose', ['userId', 'purpose'], {
  where: 'consumed_date IS NULL',
})
export class PasswordResetToken {
  @PrimaryGeneratedColumn('uuid', { name: 'token_id' })
  tokenId!: string;

  @Column({ type: 'uuid', name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'uuid', name: 'user_id' })
  userId!: string;

  @Column({ type: 'varchar', length: 128, name: 'token_hash' })
  tokenHash!: string;

  @Column({ type: 'varchar', length: 30, default: 'staff_activation' })
  purpose!: string;

  @Column({ type: 'bigint', name: 'expires_date', transformer: unixTimestampTransformer })
  expiresDate!: number;

  @Column({
    type: 'bigint',
    name: 'consumed_date',
    nullable: true,
    transformer: unixTimestampTransformer,
  })
  consumedDate!: number | null;

  @Column({ type: 'uuid', name: 'created_by', nullable: true })
  createdBy!: string | null;

  @Column({ type: 'bigint', name: 'created_date', transformer: unixTimestampTransformer })
  createdDate!: number;
}
