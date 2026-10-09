import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { Role } from '../../models/entities/role';

@Service()
export class RoleRepository {
  private readonly roleRepo = dbConfig.getRepository(Role);

  findByIdForOrganization(roleId: string, organizationId: string): Promise<Role | null> {
    return this.roleRepo.findOne({ where: { roleId, organizationId } });
  }

  findByNameForOrganization(organizationId: string, name: string): Promise<Role | null> {
    return this.roleRepo.findOne({ where: { organizationId, name } });
  }

  listForOrganization(organizationId: string): Promise<Role[]> {
    return this.roleRepo.find({ where: { organizationId }, order: { name: 'ASC' } });
  }

  async create(input: {
    organizationId: string;
    name: string;
    description: string | null;
    isActive: boolean;
    createdBy: string;
    updatedBy: string;
    now: number;
  }): Promise<Role> {
    const role = this.roleRepo.create({
      organizationId: input.organizationId,
      name: input.name,
      description: input.description,
      // API-created roles are always custom; system roles are only seeded by
      // the auth register flow or set manually in the database.
      isSystem: false,
      isActive: input.isActive,
      createdDate: input.now,
      updatedDate: input.now,
      createdBy: input.createdBy,
      updatedBy: input.updatedBy,
    });
    return this.roleRepo.save(role);
  }

  save(role: Role): Promise<Role> {
    return this.roleRepo.save(role);
  }
}
