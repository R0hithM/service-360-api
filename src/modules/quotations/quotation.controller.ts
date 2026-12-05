import { Body, Get, Hidden, Patch, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { QuotationService } from './quotation.service';
import {
  ChangeQuotationStatusInput,
  CreateQuotationInput,
  QuotationDetailDto,
  QuotationListResult,
  QuotationSortBy,
  QuotationSortOrder,
  QuotationStats,
  UpdateQuotationInput,
} from './quotations.schema';

@Route('api/quotations')
@Tags('Quotations')
@Security('token')
@Service()
export class QuotationController {
  constructor(private readonly quotationService: QuotationService) {}

  /**
   * Paginated, filterable quotation list for the caller's organization. Hides
   * soft-deleted quotations; items are summarised as a count per row.
   */
  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() statusId?: string,
    @Query() customerId?: string,
    @Query() leadId?: string,
    @Query() sourceId?: string,
    @Query() productId?: string,
    @Query() quoteDateFrom?: number,
    @Query() quoteDateTo?: number,
    @Query() sortBy?: QuotationSortBy,
    @Query() sortOrder?: QuotationSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<QuotationListResult> {
    return this.quotationService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      statusId,
      customerId,
      leadId,
      sourceId,
      productId,
      quoteDateFrom,
      quoteDateTo,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /** Aggregate quotation KPIs: total, per-status counts and quoted values. */
  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<QuotationStats> {
    return this.quotationService.stats(organizationId);
  }

  /** Fetch a single quotation by ID including all line items. */
  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<QuotationDetailDto> {
    return this.quotationService.getById(id, organizationId);
  }


  /** Creates a quotation (header + item lines) after validating all refs. */
  @Post('/')
  public async create(
    @Body() body: CreateQuotationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<QuotationDetailDto> {
    return this.quotationService.create(body, organizationId, userId);
  }

  /**
   * Corrects a quotation (wrong items, wrong discount, ...). Partial header
   * edit; when `items` is present the whole set is replaced. Blocked once the
   * quotation is Accepted or Rejected.
   */
  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateQuotationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<QuotationDetailDto> {
    return this.quotationService.update(id, body, organizationId, userId);
  }

  /** Moves the quotation to any other active status (free transitions). */
  @Patch('/{id}/status')
  public async changeStatus(
    @Path() id: string,
    @Body() body: ChangeQuotationStatusInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<QuotationDetailDto> {
    return this.quotationService.changeStatus(id, body, organizationId, userId);
  }
}
