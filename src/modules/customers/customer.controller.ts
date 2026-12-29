import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { CustomerService } from './customer.service';
import {
  CreateCustomerInput,
  CustomerDetailDto,
  CUSTOMER_OPTIONS_DEFAULT_LIMIT,
  CustomerListResult,
  CustomerOption,
  CustomerOptionOrderBy,
  CustomerSortBy,
  CustomerSortOrder,
  CustomerStats,
  CustomerStatus,
  UpdateCustomerInput,
} from './customers.schema';

@Route('api/customers')
@Tags('Customers')
@Security('token')
@Service()
export class CustomerController {
  constructor(private readonly customerService: CustomerService) {}

  /**
   * Paginated, filterable customer list for the caller's organization. Hides
   * soft-deleted customers.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: CustomerStatus,
    @Query() typeId?: string,
    @Query() categoryId?: string,
    @Query() tagId?: string,
    @Query() zoneId?: string,
    @Query() sourceId?: string,
    @Query() isGuest?: boolean,
    @Query() sortBy?: CustomerSortBy,
    @Query() sortOrder?: CustomerSortOrder,
    @Hidden() @Query() organizationId = '',
    @Query() customerSegment?: 'B2B' | 'B2C',
    @Query() productCategoryId?: string,
    @Query() productId?: string,
    @Query() serviceCategory?: string,
  ): Promise<CustomerListResult> {
    return this.customerService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      status,
      customerSegment,
      typeId,
      categoryId,
      tagId,
      zoneId,
      sourceId,
      productCategoryId,
      productId,
      serviceCategory,
      isGuest,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate customer KPIs: total, per-status/type counts, spend, recency. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<CustomerStats> {
    return this.customerService.stats(organizationId);
  }

  /**
   * Lightweight dropdown options — Active, non-deleted customers only, minimal
   * payload. Capped by `limit` (default 20, max 100); use `search` to narrow.
   */
  @Get('/options')
  public async options(
    @Query() search?: string,
    @Query() orderBy?: CustomerOptionOrderBy,
    @Query() limit?: number,
    @Query() isActive?: boolean,
    @Query() includeGuests?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerOption[]> {
    return this.customerService.listOptions(
      organizationId,
      limit ?? CUSTOMER_OPTIONS_DEFAULT_LIMIT,
      search,
      orderBy,
      isActive,
      includeGuests,
    );
  }

  /** Creates a customer (staff or lead conversion) after validating all refs. */
  @Post('/')
  public async create(
    @Body() body: CreateCustomerInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CustomerDetailDto> {
    return this.customerService.create(body, organizationId, userId);
  }

  /** Retrieves a single customer profile by ID. */
  @Get('/{id}')
  public async getCustomer(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerDetailDto> {
    return this.customerService.getById(organizationId, id);
  }

  /** Partial profile edit; validates every changed reference before patching. */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateCustomerInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CustomerDetailDto> {
    return this.customerService.update(id, body, organizationId, userId);
  }

  /**
   * Converts a shadow guest customer into a permanent registered customer.
   */
  @Post('/{id}/convert-guest')
  public async convertGuest(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerDetailDto> {
    return this.customerService.convertGuestToRegular(organizationId, id);
  }

  /** Soft delete — hides the customer from all list endpoints. */
  @Delete('/{id}')
  public async softDelete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.customerService.softDelete(id, organizationId, userId);
  }
}
