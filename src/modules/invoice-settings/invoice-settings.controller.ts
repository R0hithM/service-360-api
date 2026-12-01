import { Body, Get, Hidden, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { InvoiceBrandingResponse, InvoiceBrandingUpdateInput } from './invoice-settings.schema';
import { InvoiceSettingsService } from './invoice-settings.service';

@Route('api/settings')
@Tags('Settings')
@Security('token')
@Service()
export class InvoiceSettingsController {
  constructor(private readonly invoiceSettingsService: InvoiceSettingsService) {}

  @Get('/invoice-branding')
  public async getInvoiceBranding(
    @Hidden() @Query() organizationId = '',
  ): Promise<InvoiceBrandingResponse> {
    const data = await this.invoiceSettingsService.getBranding(organizationId);
    return { success: true, data };
  }

  @Put('/invoice-branding')
  public async updateInvoiceBranding(
    @Body() body: InvoiceBrandingUpdateInput,
    @Hidden() @Query() organizationId = '',
  ): Promise<InvoiceBrandingResponse> {
    const data = await this.invoiceSettingsService.updateBranding(organizationId, body);
    return { success: true, data };
  }
}
