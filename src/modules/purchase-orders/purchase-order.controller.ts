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
import { PurchaseOrderService } from './purchase-order.service';
import {
  CreatePurchaseOrderInput,
  PurchaseOrderDetailDto,
  PurchaseOrderListResult,
  PurchaseOrderPaymentInput,
  PurchaseOrderSortBy,
  PurchaseOrderSortOrder,
  PurchaseOrderStats,
  PurchaseOrderStatus,
  UpdatePurchaseOrderInput,
} from './purchase-orders.schema';

@Route('api/purchase-orders')
@Tags('Purchase Orders')
@Security('token')
@Service()
export class PurchaseOrderController {
  constructor(private readonly purchaseOrderService: PurchaseOrderService) {}

  /**
   * Paginated, filterable purchase order list for the caller's organization.
   * Hides soft-deleted rows; items are summarised as a count per row.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: PurchaseOrderStatus,
    @Query() supplierId?: string,
    @Query() poDateFrom?: number,
    @Query() poDateTo?: number,
    @Query() sortBy?: PurchaseOrderSortBy,
    @Query() sortOrder?: PurchaseOrderSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<PurchaseOrderListResult> {
    return this.purchaseOrderService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      status,
      supplierId,
      poDateFrom,
      poDateTo,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate purchase order KPIs: per-status counts, value, paid and balance due. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<PurchaseOrderStats> {
    return this.purchaseOrderService.stats(organizationId);
  }

  /** Fetch a single purchase order by ID including line items and payments. */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.getById(id, organizationId);
  }

  /**
   * Creates a purchase order (header + lines + optional payments). Created as
   * Draft by default; status Completed posts line quantities into stock.
   */
  @Post('/')
  public async create(
    @Body() body: CreatePurchaseOrderInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.create(body, organizationId, userId);
  }

  /**
   * Edits a Draft purchase order. Partial header edit; when `items` is present
   * the whole set is replaced. Completed purchase orders are read-only.
   */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdatePurchaseOrderInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.update(id, body, organizationId, userId);
  }

  /** Moves a Draft purchase order to Completed and posts line quantities into stock. */
  @Patch('/{id}/complete')
  public async complete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.complete(id, organizationId, userId);
  }

  /** Soft delete — only Draft purchase orders can be deleted. */
  @Delete('/{id}')
  public async softDelete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.purchaseOrderService.softDelete(id, organizationId, userId);
  }

  /** Records a payment to the supplier; it must not exceed the outstanding balance. */
  @Post('/{id}/payments')
  public async addPayment(
    @Path() id: string,
    @Body() body: PurchaseOrderPaymentInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.addPayment(id, body, organizationId, userId);
  }

  /** Removes a payment and recomputes amountPaid / balanceDue. */
  @Delete('/{id}/payments/{paymentId}')
  public async deletePayment(
    @Path() id: string,
    @Path() paymentId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PurchaseOrderDetailDto> {
    return this.purchaseOrderService.deletePayment(id, paymentId, organizationId, userId);
  }
}
