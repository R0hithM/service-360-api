import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { CustomerProductService } from './customer-product.service';
import {
  CreateCustomerProductInput,
  CustomerProductDto,
  CustomerProductListResult,
  CustomerProductType,
  ServiceScheduleDuePeriod,
  ServiceScheduleResponseDto,
  ServiceScheduleTab,
  UpdateCustomerProductInput,
} from './customer-product.schema';

@Route('api/customer-products')
@Tags('CustomerProducts')
@Security('token')
@Service()
export class CustomerProductController {
  constructor(private readonly customerProductService: CustomerProductService) {}

  /**
   * Register a new or existing customer product / equipment asset.
   */
  @Post('/')
  public async createCustomerProduct(
    @Body() body: CreateCustomerProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CustomerProductDto> {
    return this.customerProductService.create(body, organizationId, userId);
  }

  /**
   * Retrieves a paginated and filtered list of customer products.
   */
  @Get('/')
  public async listCustomerProducts(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() customerId?: string,
    @Query() productType?: CustomerProductType,
    @Query() search?: string,
    @Query() status?: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerProductListResult> {
    return this.customerProductService.list(organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      customerId,
      productType,
      search,
      status,
    });
  }

  /**
   * List all products belonging to a customer.
   */
  @Get('/customer/{customerId}')
  public async listByCustomer(
    @Path() customerId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerProductDto[]> {
    return this.customerProductService.listByCustomer(organizationId, customerId);
  }

  /**
   * Retrieves customer product service schedule with coverage tags, past service tracking, upcoming due dates, and multi-filters.
   */
  @Get('/service-schedule')
  public async getServiceSchedule(
    @Query() tab?: ServiceScheduleTab,
    @Query() search?: string,
    @Query() zoneId?: string,
    @Query() area?: string,
    @Query() productName?: string,
    @Query() categoryId?: string,
    @Query() customerTypeId?: string,
    @Query() duePeriod?: ServiceScheduleDuePeriod,
    @Query() fromDate?: string,
    @Query() toDate?: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Query() exportAll?: boolean,
    @Hidden() @Query() organizationId = '',
    @Query() productCategoryId?: string,
  ): Promise<ServiceScheduleResponseDto> {
    return this.customerProductService.getServiceSchedule(organizationId, {
      tab,
      search,
      zoneId,
      area,
      productName,
      productCategoryId,
      categoryId,
      customerTypeId,
      duePeriod,
      fromDate,
      toDate,
      page,
      limit,
      exportAll,
    });
  }

  /**
   * Retrieves a single customer product by ID.
   */
  @Get('/{id}')
  public async getCustomerProduct(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerProductDto> {
    return this.customerProductService.getById(organizationId, id);
  }

  /**
   * Updates an existing customer product.
   */
  @Put('/{id}')
  public async updateCustomerProduct(
    @Path() id: string,
    @Body() body: UpdateCustomerProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CustomerProductDto> {
    return this.customerProductService.update(id, body, organizationId, userId);
  }

  /**
   * Soft-deletes a customer product.
   */
  @Delete('/{id}')
  public async deleteCustomerProduct(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    return this.customerProductService.softDelete(id, organizationId, userId);
  }
}

