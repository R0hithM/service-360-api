import { Body, Get, Hidden, Path, Post, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { InventoryService } from './inventory.service';
import {
  AdjustmentItemType,
  AdjustmentSortBy,
  AdjustmentSortOrder,
  CreateStockAdjustmentInput,
  StockAdjustmentDto,
  StockAdjustmentListResult,
} from './inventory.schema';

@Route('api/inventory')
@Tags('Inventory')
@Security('token')
@Service()
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  /**
   * Records a stock damage / adjustment, deducting on-hand inventory.
   */
  @Post('/stock-adjustments')
  public async createAdjustment(
    @Body() body: CreateStockAdjustmentInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<StockAdjustmentDto> {
    return this.inventoryService.createAdjustment(organizationId, userId, body);
  }

  /**
   * Retrieves a paginated list of stock adjustments with filters.
   */
  @Get('/stock-adjustments')
  public async listAdjustments(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() itemId?: string,
    @Query() productId?: string,
    @Query() sparePartId?: string,
    @Query() itemType?: AdjustmentItemType,
    @Query() adjustmentType?: string,
    @Query() status?: string,
    @Query() fromDate?: number,
    @Query() toDate?: number,
    @Query() sortBy?: AdjustmentSortBy,
    @Query() sortOrder?: AdjustmentSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<StockAdjustmentListResult> {
    return this.inventoryService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      itemId,
      productId,
      sparePartId,
      itemType,
      adjustmentType,
      status,
      fromDate,
      toDate,
      sortBy: sortBy ?? 'createdDate',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /**
   * Retrieves a single stock adjustment by ID or adjustmentNumber.
   */
  @Get('/stock-adjustments/{id}')
  public async getAdjustmentById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<StockAdjustmentDto> {
    const adj = await this.inventoryService.getById(organizationId, id);
    if (!adj) {
      throw new Error(`Stock adjustment not found: ${id}`);
    }
    return adj;
  }
}

