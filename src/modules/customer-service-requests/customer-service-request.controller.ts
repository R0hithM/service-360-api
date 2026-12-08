import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import {
  AssignServiceRequestTechnicianInput,
  CompleteAndCloseServiceRequestInput,
  CreateServiceRequestInput,
  CustomerServiceRequestDto,
  CustomerServiceRequestStats,
  ListCustomerServiceRequestsResponseDto,
  UpdateServiceRequestInput,
  UpdateServiceRequestStatusInput,
} from './customer-service-request.schema';
import { CustomerServiceRequestService } from './customer-service-request.service';

@Route('api/customer-service-requests')
@Tags('CustomerServiceRequests')
@Security('token')
@Service()
export class CustomerServiceRequestController {
  constructor(private readonly service: CustomerServiceRequestService) {}

  /**
   * Creates a new customer on-demand service request / booking.
   */
  @Post('/')
  public async create(
    @Body() input: CreateServiceRequestInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.create(organizationId, input, userId);
  }

  /**
   * Retrieves a paginated list of service requests with status, type, and keyword search filters.
   */
  @Get('/')
  public async list(
    @Query() status?: string,
    @Query() serviceType?: string,
    @Query() priority?: string,
    @Query() customerId?: string,
    @Query() search?: string,
    @Query() tab?: string,
    @Query() scheduledDate?: string,
    @Query() schedulePeriod?: string,
    @Query() page?: number,
    @Query() limit?: number,
    @Hidden() @Query() organizationId = '',
    @Query() technicianId?: string
  ): Promise<ListCustomerServiceRequestsResponseDto> {
    return this.service.list(organizationId, {
      status,
      serviceType,
      priority,
      customerId,
      technicianId,
      search,
      tab,
      scheduledDate,
      schedulePeriod,
      page: page || 1,
      limit: limit || 50,
    });
  }

  /**
   * Retrieves organization-wide aggregate service request KPIs.
   */
  @Get('/stats')
  public async stats(
    @Hidden() @Query() organizationId = ''
  ): Promise<CustomerServiceRequestStats> {
    return this.service.stats(organizationId);
  }

  /**
   * Retrieves all service requests for a specific customer profile (Service History tab).
   */
  @Get('/customer/{customerId}')
  public async listByCustomer(
    @Path() customerId: string,
    @Hidden() @Query() organizationId = ''
  ): Promise<CustomerServiceRequestDto[]> {
    return this.service.listByCustomer(organizationId, customerId);
  }

  /**
   * Retrieves details of a single service request by ID.
   */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.getById(organizationId, id);
  }

  /**
   * Updates service request schedule, category, location, or notes.
   */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() input: UpdateServiceRequestInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.update(organizationId, id, input, userId);
  }

  /**
   * Assigns or reassigns a field technician to the service request.
   */
  @Put('/{id}/assign')
  public async assignTechnician(
    @Path() id: string,
    @Body() input: AssignServiceRequestTechnicianInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.assignTechnician(organizationId, id, input, userId);
  }

  /**
   * Updates lifecycle status ('Scheduled' | 'Assigned' | 'In Progress' | 'Completed' | 'Cancelled').
   */
  @Put('/{id}/status')
  public async updateStatus(
    @Path() id: string,
    @Body() input: UpdateServiceRequestStatusInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.updateStatus(organizationId, id, input, userId);
  }

  /**
   * Completes and closes a service call with spare parts consumption, billing invoice creation, due payment tracking, and technician cash reconciliation.
   */
  @Post('/{id}/closure')
  public async completeAndClose(
    @Path() id: string,
    @Body() input: CompleteAndCloseServiceRequestInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.completeAndClose(organizationId, id, input, userId);
  }

  /**
   * Updates an already-completed service call closure, reconciling spare parts, invoice, payment, due balance, and cash handover.
   */
  @Put('/{id}/closure')
  public async updateClosure(
    @Path() id: string,
    @Body() input: CompleteAndCloseServiceRequestInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<CustomerServiceRequestDto> {
    return this.service.updateClosure(organizationId, id, input, userId);
  }

  /**
   * Soft-deletes a service request.
   */
  @Delete('/{id}')
  public async delete(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = ''
  ): Promise<{ success: boolean }> {
    return this.service.softDelete(organizationId, id, userId);
  }
}
