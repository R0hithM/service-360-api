import { Service } from 'typedi';
import { unixSeconds } from '../../utils/unix-time';
import { StaffSparesRepository } from './staff-spares.repository';
import {
  AssignBulkStaffSparesInput,
  AssignStaffSpareInput,
  ConsumeStaffSpareInput,
  DailyMovementResponseDto,
  FieldStaffSpareDashboardDto,
  ReturnStaffSpareInput,
  StaffSpareTransferDto,
  StaffTrunkItemDto,
  TransferHistoryFilter,
  assignBulkStaffSparesSchema,
  assignStaffSpareSchema,
  consumeStaffSpareSchema,
  returnStaffSpareSchema,
} from './staff-spares.schema';

@Service()
export class StaffSparesService {
  constructor(private readonly repository: StaffSparesRepository) {}

  async getDashboard(
    organizationId: string,
    opts?: {
      search?: string;
      status?: 'all' | 'active' | 'inactive';
      stockFilter?: 'all' | 'with_stock' | 'zero_stock';
      date?: string;
    },
  ): Promise<FieldStaffSpareDashboardDto> {
    return this.repository.getDashboard(organizationId, opts);
  }

  async getStaffTrunk(staffMemberId: string, organizationId: string): Promise<StaffTrunkItemDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getStaffTrunk(staffMemberId, organizationId);
  }

  async assignSparePart(
    input: AssignStaffSpareInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = assignStaffSpareSchema.parse(input);
    const now = unixSeconds();
    return this.repository.assignSparePart(validated, organizationId, userId, now);
  }

  async assignBulkSpareParts(
    input: AssignBulkStaffSparesInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = assignBulkStaffSparesSchema.parse(input);
    const now = unixSeconds();
    return this.repository.assignBulkSpareParts(validated, organizationId, userId, now);
  }

  async returnSparePart(
    input: ReturnStaffSpareInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = returnStaffSpareSchema.parse(input);
    const now = unixSeconds();
    return this.repository.returnSparePart(validated, organizationId, userId, now);
  }

  async consumeSparePart(
    input: ConsumeStaffSpareInput,
    organizationId: string,
    userId?: string | null,
  ): Promise<StaffTrunkItemDto[]> {
    const validated = consumeStaffSpareSchema.parse(input);
    const now = unixSeconds();
    return this.repository.consumeSparePart(validated, organizationId, userId, now);
  }

  async getDailyMovement(
    staffMemberId: string,
    organizationId: string,
    date?: string,
  ): Promise<DailyMovementResponseDto> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getDailyMovement(staffMemberId, organizationId, date);
  }

  async getTransfers(
    staffMemberId: string,
    limit?: number,
    organizationId?: string,
    filters?: TransferHistoryFilter,
  ): Promise<StaffSpareTransferDto[]> {
    if (!staffMemberId) {
      throw new Error('staffMemberId is required');
    }
    return this.repository.getTransfers(staffMemberId, limit, organizationId, filters);
  }
}
