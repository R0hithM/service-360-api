import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { Role } from '../../models/entities/role';

@Service()
export class RoleRepository {
  private readonly roleRepo = dbConfig.getRepository(Role);

  findByIdForOrganization(roleId: string, organizationId: string): Promise<Role | null> {
    return this.roleRepo.findOne({ where: { roleId, organizationId } });
  }
}
