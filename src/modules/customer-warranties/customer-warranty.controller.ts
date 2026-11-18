import { Body, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import {
  AssignTechnicianInput,
  CancelServiceInput,
  CompleteServiceInput,
  CustomerWarrantyServiceDto,
  OrganizationWarrantiesResponseDto,
  ProductWarrantyDto,
  RescheduleServiceInput,
  StartServiceInput,
  WarrantyHistoryItemDto,
} from './customer-warranty.schema';
import { CustomerWarrantyServiceClass } from './customer-warranty.service';

@Route('api/customer-warranties')
@Tags('CustomerWarranties')
@Security('token')
@Service()
export class CustomerWarrantyController {
  constructor(private readonly warrantyService: CustomerWarrantyServiceClass) {}

  /**
   * Retrieves organization-wide customer warranty records with summary stats,
   * live service ratios, and linked customer details for the Warranty Management dashboard.
   */
  @Get('/')
  public async getOrganizationWarranties(
    @Query() status?: string,
    @Query() period?: string,
    @Query() startDate?: string,
    @Query() endDate?: string,
    @Query() search?: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = ''
  ): Promise<OrganizationWarrantiesResponseDto> {
    return this.warrantyService.getOrganizationWarranties(organizationId, {
      status,
      period,
      startDate,
      endDate,
      search,
      page,
      limit,
    });
  }

  /**
   * Retrieves all purchased products with unified warranty summaries,
   * live Completed/Total service counters (e.g. 1/4), and their scheduled service cards.
   */
  @Get('/customer/{customerId}')
  public async getWarrantiesByCustomer(
    @Path() customerId: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<ProductWarrantyDto[]> {
    return this.warrantyService.getWarrantiesByCustomer(organizationId, customerId, userId);
  }

  /**
   * Retrieves all service cards for a specific customer product.
   */
  @Get('/product/{customerProductId}/services')
  public async getServicesByProduct(
    @Path() customerProductId: string,
    @Hidden() @Query() organizationId = ''
  ): Promise<CustomerWarrantyServiceDto[]> {
    return this.warrantyService.getServicesByProduct(organizationId, customerProductId);
  }

  /**
   * Retrieves consolidated warranty service history across all customer products.
   */
  @Get('/customer/{customerId}/history')
  public async getHistoryByCustomer(
    @Path() customerId: string,
    @Query() customerProductId?: string,
    @Query() status?: string,
    @Query() search?: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = ''
  ): Promise<WarrantyHistoryItemDto[]> {
    return this.warrantyService.getHistoryByCustomer(organizationId, customerId, {
      customerProductId,
      status,
      search,
      page,
      limit,
    });
  }

  /**
   * Assigns a technician to a scheduled service.
   */
  @Put('/services/{serviceId}/assign')
  public async assignTechnician(
    @Path() serviceId: string,
    @Body() body: AssignTechnicianInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerWarrantyServiceDto> {
    return this.warrantyService.assignTechnician(organizationId, serviceId, body, userId);
  }

  /**
   * Reschedules a service date.
   */
  @Put('/services/{serviceId}/reschedule')
  public async rescheduleService(
    @Path() serviceId: string,
    @Body() body: RescheduleServiceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerWarrantyServiceDto> {
    return this.warrantyService.rescheduleService(organizationId, serviceId, body, userId);
  }

  /**
   * Starts a service (transitions to In Progress).
   */
  @Post('/services/{serviceId}/start')
  public async startService(
    @Path() serviceId: string,
    @Body() body: StartServiceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerWarrantyServiceDto> {
    return this.warrantyService.startService(organizationId, serviceId, body, userId);
  }

  /**
   * Finalizes a service visit.
   */
  @Post('/services/{serviceId}/complete')
  public async completeService(
    @Path() serviceId: string,
    @Body() body: CompleteServiceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerWarrantyServiceDto> {
    return this.warrantyService.completeService(organizationId, serviceId, body, userId);
  }

  /**
   * Cancels a scheduled service.
   */
  @Post('/services/{serviceId}/cancel')
  public async cancelService(
    @Path() serviceId: string,
    @Body() body: CancelServiceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerWarrantyServiceDto> {
    return this.warrantyService.cancelService(organizationId, serviceId, body, userId);
  }
}

