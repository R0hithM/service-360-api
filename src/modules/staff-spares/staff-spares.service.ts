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

  /**
   * Retrieves all spare parts currently held in a staff member's handheld trunk.
   * Signature aligns with controller and Express route conventions: (staffMemberId, organizationId).
   */
  async getStaffTrunk(staffMemberId: string, organizationId: string): Promise<StaffTrunkItemDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getStaffTrunk(staffMemberId, organizationId);
  }

  /**
   * Issues/assigns spare parts from main store to technician's handheld trunk.
   * Signature aligns with controller: (body, organizationId, userId).
   */
  async assignSparePart(
    input: AssignStaffSpareInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = assignStaffSpareSchema.parse(input);
    const now = Date.now();
    return this.repository.assignSparePart(validated, organizationId, userId, now);
  }

  /**
   * Returns unused spare parts from technician's trunk back to main store inventory.
   * Signature aligns with controller: (body, organizationId, userId).
   */
  async returnSparePart(
    input: ReturnStaffSpareInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = returnStaffSpareSchema.parse(input);
    const now = Date.now();
    return this.repository.returnSparePart(validated, organizationId, userId, now);
  }

  /**
   * Retrieves transfer history (issues, returns, consumption) for a staff member.
   * Signature aligns with controller: (staffMemberId, limit, organizationId).
   */
  async getTransfers(
    staffMemberId: string,
    limit?: number,
    organizationId?: string,
  ): Promise<StaffSpareTransferDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getTransfers(staffMemberId, limit, organizationId);
  }
}
