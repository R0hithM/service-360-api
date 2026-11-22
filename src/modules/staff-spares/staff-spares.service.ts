import { Service } from 'typedi';
import { StaffSparesRepository } from './staff-spares.repository';
import {
  AssignStaffSpareInput,
  ReturnStaffSpareInput,
  StaffTrunkItemDto,
  StaffSpareTransferDto,
  assignStaffSpareSchema,
  returnStaffSpareSchema,
} from './staff-spares.schema';

@Service()
export class StaffSparesService {
  constructor(private readonly repository: StaffSparesRepository) {}

  async getStaffTrunk(organizationId: string, staffMemberId: string): Promise<StaffTrunkItemDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getStaffTrunk(organizationId, staffMemberId);
  }

  async assignSparePart(
    organizationId: string,
    userId: string,
    input: AssignStaffSpareInput,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = assignStaffSpareSchema.parse(input);
    const now = Date.now();
    return this.repository.assignSparePart(organizationId, userId, now, validated);
  }

  async returnSparePart(
    organizationId: string,
    userId: string,
    input: ReturnStaffSpareInput,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = returnStaffSpareSchema.parse(input);
    const now = Date.now();
    return this.repository.returnSparePart(organizationId, userId, now, validated);
  }

  async getTransfers(
    organizationId: string,
    staffMemberId: string,
    limit?: number,
  ): Promise<StaffSpareTransferDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getTransfers(organizationId, staffMemberId, limit);
  }
}
