import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { CreditNotesService } from './credit-notes.service';
import {
  AddCreditNotePaymentInput,
  ApplyCreditNoteInput,
  ApplyCreditNoteResult,
  ConvertToInvoiceInput,
  ConvertToInvoiceResult,
  CreateCreditNoteInput,
  CreditNoteDetailDto,
  CreditNoteListResult,
  CreditNotePaymentDto,
  CreditNoteSortBy,
  CreditNoteSortOrder,
  CreditNoteStatsDto,
  CreditNoteStatus,
  CreditNoteTabFilter,
  CustomerCreditNotesResponse,
  CustomerRefundDto,
  RefundCreditNoteInput,
  RefundCreditNoteResult,
  UpdateCreditNoteInput,
} from './credit-notes.schema';

@Route('api/credit-notes')
@Tags('Credit Notes')
@Security('token')
@Service()
export class CreditNotesController {
  constructor(private readonly creditNotesService: CreditNotesService) {}

  @Get('/')
  public async list(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() status?: CreditNoteStatus,
    @Query() tab?: CreditNoteTabFilter,
    @Query() customerId?: string,
    @Query() issueDateFrom?: number,
    @Query() issueDateTo?: number,
    @Query() sortBy?: CreditNoteSortBy,
    @Query() sortOrder?: CreditNoteSortOrder,
    @Hidden() @Query() organizationId = '',
  ): Promise<CreditNoteListResult> {
    return this.creditNotesService.list({
      organizationId,
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      status,
      tab: tab ?? 'all',
      customerId,
      issueDateFrom,
      issueDateTo,
      sortBy: sortBy ?? 'createdAt',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  @Get('/stats')
  public async stats(@Hidden() @Query() organizationId = ''): Promise<CreditNoteStatsDto> {
    return this.creditNotesService.stats(organizationId);
  }

  @Get('/customer/{customerId}')
  public async getByCustomer(
    @Path() customerId: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerCreditNotesResponse> {
    return this.creditNotesService.getByCustomer(customerId, organizationId);
  }

  @Get('/{id}')
  public async getById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CreditNoteDetailDto> {
    return this.creditNotesService.getById(id, organizationId);
  }

  @Post('/')
  public async create(
    @Body() body: CreateCreditNoteInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CreditNoteDetailDto> {
    return this.creditNotesService.create(body, organizationId, userId || null);
  }

  @Put('/{id}')
  public async update(
    @Path() id: string,
    @Body() body: UpdateCreditNoteInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CreditNoteDetailDto> {
    return this.creditNotesService.update(id, body, organizationId, userId || null);
  }

  @Post('/{id}/issue')
  public async issue(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CreditNoteDetailDto> {
    return this.creditNotesService.issue(id, organizationId, userId || null);
  }

  @Post('/{id}/cancel')
  public async cancel(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<CreditNoteDetailDto> {
    return this.creditNotesService.cancel(id, organizationId, userId || null);
  }

  @Get('/{id}/payments')
  public async getPayments(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CreditNotePaymentDto[]> {
    return this.creditNotesService.getPayments(id, organizationId);
  }

  @Post('/{id}/payments')
  public async addPayment(
    @Path() id: string,
    @Body() body: AddCreditNotePaymentInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ creditNote: CreditNoteDetailDto; payment: CreditNotePaymentDto }> {
    return this.creditNotesService.addPayment(id, body, organizationId, userId || null);
  }

  @Get('/{id}/refunds')
  public async getRefundHistory(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<CustomerRefundDto[]> {
    return this.creditNotesService.getRefundHistory(id, organizationId);
  }

  @Post('/{id}/refund')
  public async refund(
    @Path() id: string,
    @Body() body: RefundCreditNoteInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<RefundCreditNoteResult> {
    return this.creditNotesService.refundCreditNote(id, body, organizationId, userId || null);
  }

  @Post('/{id}/convert-to-invoice')
  public async convertToInvoice(
    @Path() id: string,
    @Body() body: ConvertToInvoiceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ConvertToInvoiceResult> {
    return this.creditNotesService.convertToInvoice(id, body, organizationId, userId || null);
  }

  @Post('/{id}/apply')
  public async applyToInvoice(
    @Path() id: string,
    @Body() body: ApplyCreditNoteInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ApplyCreditNoteResult> {
    return this.creditNotesService.applyToInvoice(id, body, organizationId, userId || null);
  }

  @Delete('/{id}')
  public async remove(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<{ success: boolean }> {
    const deleted = await this.creditNotesService.softDelete(id, organizationId, userId || null);
    return { success: deleted };
  }
}
