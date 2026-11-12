import { Body, Delete, Get, Hidden, Patch, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { OrderRequestService } from './order-request.service';
import {
  CreateOrderRequestInput,
  OrderRequestDto,
  OrderRequestListResult,
  UpdateOrderRequestInput,
  ConvertOrderRequestInput,
} from './order-request.schema';

@Route('api/order-requests')
@Tags('OrderRequests')
@Security('token')
@Service()
export class OrderRequestController {
  constructor(private readonly orderRequestService: OrderRequestService) {}

  /**
   * Creates a new purchase requisition / order request.
   */
  @Post('/')
  public async createOrderRequest(
    @Body() body: CreateOrderRequestInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<OrderRequestDto> {
    return this.orderRequestService.create(organizationId, userId, body);
  }

  /**
   * Retrieves a paginated and filtered list of order requests.
   */
  @Get('/')
  public async listOrderRequests(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: string,
    @Query() supplierId?: string,
    @Query() sortBy?: string,
    @Query() sortOrder?: 'asc' | 'desc',
    @Hidden() @Query() organizationId = '',
  ): Promise<OrderRequestListResult> {
    return this.orderRequestService.list(organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      status,
      supplierId,
      sortBy: sortBy ?? 'createdDate',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /**
   * Retrieves statistics KPIs for order requests.
   */
  @Get('/stats')
  public async stats(
    @Hidden() @Query() organizationId = '',
  ): Promise<{ total: number; pending: number; convertedToPo: number }> {
    return this.orderRequestService.stats(organizationId);
  }

  /**
   * Retrieves single order request by ID or requestNo.
   */
  @Get('/{id}')
  public async getOrderRequestById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<OrderRequestDto> {
    const item = await this.orderRequestService.getById(organizationId, id);
    if (!item) {
      throw new Error(`Order request not found: ${id}`);
    }
    return item;
  }

  /**
   * Updates an existing order request.
   */
  @Put('/{id}')
  @Patch('/{id}')
  public async updateOrderRequest(
    @Path() id: string,
    @Body() body: UpdateOrderRequestInput,
    @Hidden() @Query() organizationId = '',
  ): Promise<OrderRequestDto> {
    const item = await this.orderRequestService.update(organizationId, id, body);
    if (!item) {
      throw new Error(`Order request not found for update: ${id}`);
    }
    return item;
  }

  /**
   * Marks an order request as Converted to PO.
   */
  @Patch('/{id}/convert')
  public async convertOrderRequest(
    @Path() id: string,
    @Body() body: ConvertOrderRequestInput,
    @Hidden() @Query() organizationId = '',
  ): Promise<OrderRequestDto> {
    const item = await this.orderRequestService.convertToPo(organizationId, id, body?.purchaseOrderId);
    if (!item) {
      throw new Error(`Order request not found to convert: ${id}`);
    }
    return item;
  }

  /**
   * Deletes an order request.
   */
  @Delete('/{id}')
  public async deleteOrderRequest(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<{ success: boolean }> {
    const ok = await this.orderRequestService.delete(organizationId, id);
    return { success: ok };
  }
}

