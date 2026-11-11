import { Service } from 'typedi';
import { InventoryRepository } from './inventory.repository';
import {
  CreateStockAdjustmentInput,
  StockAdjustmentDto,
  StockAdjustmentListFilter,
  StockAdjustmentListResult,
} from './inventory.schema';

@Service()
export class InventoryService {
  constructor(private readonly inventoryRepository: InventoryRepository) {}

  /**
   * Records a stock damage/adjustment, reducing inventory and generating an audit transaction.
   */
  async createAdjustment(
    organizationId: string,
    userId: string,
    input: CreateStockAdjustmentInput,
  ): Promise<StockAdjustmentDto> {
    const now = Math.floor(Date.now() / 1000);
    return this.inventoryRepository.createAdjustment(organizationId, userId, now, input);
  }

  /**
   * Retrieves a paginated list of stock adjustments.
   */
  async list(filter: StockAdjustmentListFilter): Promise<StockAdjustmentListResult> {
    const { rows, total } = await this.inventoryRepository.list(filter);
    const totalPages = Math.ceil(total / filter.limit) || 1;
    return {
      data: rows,
      total,
      page: filter.page,
      limit: filter.limit,
      totalPages,
    };
  }

  /**
   * Retrieves a single stock adjustment by ID or number.
   */
  async getById(organizationId: string, id: string): Promise<StockAdjustmentDto | null> {
    return this.inventoryRepository.getById(organizationId, id);
  }
}

