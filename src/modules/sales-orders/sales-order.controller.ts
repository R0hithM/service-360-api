import {
  Body,
  Delete,
  Get,
  Hidden,
  Patch,
  Path,
  Post,
  Put,
  Query,
  Route,
  Security,
  Tags,
} from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { SalesOrderService } from './sales-order.service';
import {
  CreateSalesOrderInput,
  SalesAnalyticsDto,
  SalesOrderDetailDto,
  SalesOrderListResult,
  SalesOrderPaymentInput,
  SalesOrderSortBy,
  SalesOrderSortOrder,
  SalesOrderStats,
  SalesOrderStatus,
  UpdateSalesOrderInput,
  CreateSalesReturnInput,
  SalesReturnDto,
} from './sales-orders.schema';

@Route('api/sales-orders')
@Tags('Sales Orders')
@Security('token')
@Service()
export class SalesOrderController {
  constructor(private readonly salesOrderService: SalesOrderService) {}

  /**
   * Paginated, filterable sales order list for the caller's organization.
   * Hides soft-deleted rows; items are summarised as a count per row.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: SalesOrderStatus,
    @Query() customerId?: string,
    @Query() orderDateFrom?: number,
    @Query() orderDateTo?: number,
    @Query() sortBy?: SalesOrderSortBy,
    @Query() sortOrder?: SalesOrderSortOrder,
    @Hidden() @Query() organizationId = '',
    @Query() paymentStatus?: 'paid' | 'due',
    @Query() customerSegment?: 'B2B' | 'B2C',
    @Query() categoryId?: string,
  ): Promise<SalesOrderListResult> {
    return this.salesOrderService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      status,
      paymentStatus,
      customerSegment,
      categoryId,
      customerId,
      orderDateFrom,
      orderDateTo,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate sales order KPIs: per-status counts, value, paid and balance due. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<SalesOrderStats> {
    return this.salesOrderService.stats(organizationId);
  }

  /** Fetch a single sales order by ID including line items and payments. */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.getById(id, organizationId);
  }

  /**
   * Creates a sales order (header + lines + optional payments). Created as
   * Draft by default; status Completed deducts stock and updates customer roll-ups.
   */
  @Post('/')
  public async create(
    @Body() body: CreateSalesOrderInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.create(body, organizationId, userId);
  }

  /**
   * Edits a Draft sales order. Partial header edit; when `items` is present
   * the whole set is replaced. Completed sales orders are read-only.
   */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateSalesOrderInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.update(id, body, organizationId, userId);
  }

  /** Moves a Draft sales order to Completed, deducting stock and updating customer roll-ups. */
  @Patch('/{id}/complete')
  public async complete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.complete(id, organizationId, userId);
  }

  /** Soft delete — only Draft sales orders can be deleted. */
  @Delete('/{id}')
  public async softDelete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.salesOrderService.softDelete(id, organizationId, userId);
  }

  /** Records a payment received from the customer; it must not exceed the outstanding balance. */
  @Post('/{id}/payments')
  public async addPayment(
    @Path() id: string,
    @Body() body: SalesOrderPaymentInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.addPayment(id, body, organizationId, userId);
  }

  /** Removes a payment and recomputes amountPaid / balanceDue. */
  @Delete('/{id}/payments/{paymentId}')
  public async deletePayment(
    @Path() id: string,
    @Path() paymentId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesOrderDetailDto> {
    return this.salesOrderService.deletePayment(id, paymentId, organizationId, userId);
  }

  /** Aggregated Quote-to-Cash analytics for the Sales Command Center. */
  @Get('/analytics')
  public async analytics(
    @Query() fromDate?: number,
    @Query() toDate?: number,
    @Hidden() @Query() organizationId = '',
  ): Promise<SalesAnalyticsDto> {
    return this.salesOrderService.getAnalytics(organizationId, fromDate, toDate);
  }

  /** Fetches all product returns recorded against this sales order. */
  @Get('/{id}/returns')
  public async getReturns(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SalesReturnDto[]> {
    return this.salesOrderService.getReturns(id, organizationId);
  }

  /**
   * Processes a product return against a completed sales order.
   * Updates inventory for restockable items and adjusts customer roll-ups.
   */
  @Post('/{id}/returns')
  public async createReturn(
    @Path() id: string,
    @Body() body: CreateSalesReturnInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SalesReturnDto> {
    return this.salesOrderService.createReturn(id, body, organizationId, userId);
  }

}
