import { DataSource } from 'typeorm';
import { env } from './env';
import { Organization } from '../models/entities/organization';
import { Permission } from '../models/entities/permission';
import { Role } from '../models/entities/role';
import { RolePermission } from '../models/entities/role-permission';
import { User } from '../models/entities/user';
import { UserPermission } from '../models/entities/user-permission';
import { Location } from '../models/entities/location';
import { LeadSource } from '../models/entities/lead-source';
import { MasterAuditLog } from '../models/entities/master-audit-log';
import {
  Brand,
  Color,
  CustomerCategory,
  CustomerTag,
  CustomerType,
  FollowUpResult,
  FollowUpType,
  LeadStatus,
  LostReason,
  Priority,
  Unit,
} from '../models/entities/simple-masters';

export const dbConfig = new DataSource({
  type: 'postgres',
  host: env.DATABASE_HOST,
  port: env.DATABASE_PORT,
  username: env.DATABASE_USER,
  password: env.DATABASE_PASSWORD,
  database: env.DATABASE_NAME,
  entities: [
    Organization,
    Permission,
    Role,
    RolePermission,
    User,
    UserPermission,
    Location,
    Color,
    CustomerCategory,
    CustomerType,
    CustomerTag,
    LeadSource,
    LeadStatus,
    FollowUpType,
    FollowUpResult,
    Priority,
    LostReason,
    Brand,
    Unit,
    MasterAuditLog,
  ],
  logging: false,
});

/**
 * Initialise the database connection.  Call once during app bootstrap.
 */
export async function initializeDatabase(): Promise<DataSource> {
  if (!dbConfig.isInitialized) {
    await dbConfig.initialize();
  }
  return dbConfig;
}
