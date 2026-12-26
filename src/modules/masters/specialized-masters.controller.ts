import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { MasterService } from './master.service';
import { SpecializedMasterResourceKey } from './masters.config';
import { CreateMasterInput, MasterAuditRecord, MasterCounts, MasterOption, MasterOptionOrderBy, UpdateMasterInput } from './masters.schema';
import {
  AmcPlanListResult,
  AmcPlanRecord,
  CreateAmcPlanInput,
  CreateLeadSourceInput,
  CreateLocationInput,
  CreatePaymentModeInput,
  CreateProductCategoryInput,
  CreateProductInput,
  CreateServiceTypeInput,
  CreateSparePartInput,
  CreateSupplierInput,
  CreateTaxInput,
  CreateWarrantyInput,
  LeadSourceListResult,
  LeadSourceRecord,
  LocationListResult,
  LocationRecord,
  MasterSoftDeleteResult,
  PaymentModeListResult,
  PaymentModeRecord,
  ProductCategoryListResult,
  ProductCategoryRecord,
  ProductListResult,
  ProductRecord,
  ServiceTypeListResult,
  ServiceTypeRecord,
  SparePartListResult,
  SparePartRecord,
  SupplierListResult,
  SupplierRecord,
  TaxListResult,
  TaxRecord,
  UpdateAmcPlanInput,
  UpdateLeadSourceInput,
  UpdateLocationInput,
  UpdatePaymentModeInput,
  UpdateProductCategoryInput,
  UpdateProductInput,
  UpdateServiceTypeInput,
  UpdateSparePartInput,
  UpdateSupplierInput,
  UpdateTaxInput,
  UpdateWarrantyInput,
  WarrantyListResult,
  WarrantyRecord,
} from './specialized-masters.dto';

/**
 * Dedicated master APIs for tables that have extra columns beyond the shared
 * 13-column lookup schema. Request/response types in Swagger match each table.
 */
@Route('api/masters')
@Tags('Masters (individual)')
@Security('token')
@Service()
export class SpecializedMastersController {
  constructor(private readonly masterService: MasterService) {}

  @Get('locations')
  public async listLocations(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<LocationListResult> {
    return this.masterService.list('locations', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<LocationListResult>;
  }

  @Get('locations/{id}/audit')
  public async getLocationsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('locations', organizationId, id);
  }

  @Get('locations/{id}')
  public async getLocationsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LocationRecord> {
    return this.masterService.getById('locations', organizationId, id) as Promise<LocationRecord>;
  }

  @Post('locations')
  public async createLocations(
    @Body() body: CreateLocationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LocationRecord> {
    return this.masterService.create('locations', organizationId, userId, body) as Promise<LocationRecord>;
  }

  @Put('locations/{id}')
  public async updateLocations(
    @Path() id: string,
    @Body() body: UpdateLocationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LocationRecord> {
    return this.masterService.update('locations', organizationId, userId, id, body) as Promise<LocationRecord>;
  }

  @Delete('locations/{id}')
  public async deleteLocations(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('locations', organizationId, userId, id);
    return { success };
  }

  @Get('lead-sources')
  public async listLeadSources(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadSourceListResult> {
    return this.masterService.list('lead-sources', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<LeadSourceListResult>;
  }

  @Get('lead-sources/{id}/audit')
  public async getLeadSourcesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('lead-sources', organizationId, id);
  }

  @Get('lead-sources/{id}')
  public async getLeadSourcesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.getById('lead-sources', organizationId, id) as Promise<LeadSourceRecord>;
  }

  @Post('lead-sources')
  public async createLeadSources(
    @Body() body: CreateLeadSourceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.create('lead-sources', organizationId, userId, body) as Promise<LeadSourceRecord>;
  }

  @Put('lead-sources/{id}')
  public async updateLeadSources(
    @Path() id: string,
    @Body() body: UpdateLeadSourceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.update('lead-sources', organizationId, userId, id, body) as Promise<LeadSourceRecord>;
  }

  @Delete('lead-sources/{id}')
  public async deleteLeadSources(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('lead-sources', organizationId, userId, id);
    return { success };
  }

  @Get('product-categories')
  public async listProductCategories(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductCategoryListResult> {
    return this.masterService.list('product-categories', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<ProductCategoryListResult>;
  }

  @Get('product-categories/{id}/audit')
  public async getProductCategoriesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('product-categories', organizationId, id);
  }

  @Get('product-categories/{id}')
  public async getProductCategoriesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.getById('product-categories', organizationId, id) as Promise<ProductCategoryRecord>;
  }

  @Post('product-categories')
  public async createProductCategories(
    @Body() body: CreateProductCategoryInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.create('product-categories', organizationId, userId, body) as Promise<ProductCategoryRecord>;
  }

  @Put('product-categories/{id}')
  public async updateProductCategories(
    @Path() id: string,
    @Body() body: UpdateProductCategoryInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.update('product-categories', organizationId, userId, id, body) as Promise<ProductCategoryRecord>;
  }

  @Delete('product-categories/{id}')
  public async deleteProductCategories(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('product-categories', organizationId, userId, id);
    return { success };
  }

  @Get('service-types')
  public async listServiceTypes(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<ServiceTypeListResult> {
    return this.masterService.list('service-types', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<ServiceTypeListResult>;
  }

  @Get('service-types/{id}/audit')
  public async getServiceTypesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('service-types', organizationId, id);
  }

  @Get('service-types/{id}')
  public async getServiceTypesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.getById('service-types', organizationId, id) as Promise<ServiceTypeRecord>;
  }

  @Post('service-types')
  public async createServiceTypes(
    @Body() body: CreateServiceTypeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.create('service-types', organizationId, userId, body) as Promise<ServiceTypeRecord>;
  }

  @Put('service-types/{id}')
  public async updateServiceTypes(
    @Path() id: string,
    @Body() body: UpdateServiceTypeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.update('service-types', organizationId, userId, id, body) as Promise<ServiceTypeRecord>;
  }

  @Delete('service-types/{id}')
  public async deleteServiceTypes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('service-types', organizationId, userId, id);
    return { success };
  }

  @Get('taxes')
  public async listTaxes(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<TaxListResult> {
    return this.masterService.list('taxes', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<TaxListResult>;
  }

  @Get('taxes/{id}/audit')
  public async getTaxesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('taxes', organizationId, id);
  }

  @Get('taxes/{id}')
  public async getTaxesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<TaxRecord> {
    return this.masterService.getById('taxes', organizationId, id) as Promise<TaxRecord>;
  }

  @Post('taxes')
  public async createTaxes(
    @Body() body: CreateTaxInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<TaxRecord> {
    return this.masterService.create('taxes', organizationId, userId, body) as Promise<TaxRecord>;
  }

  @Put('taxes/{id}')
  public async updateTaxes(
    @Path() id: string,
    @Body() body: UpdateTaxInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<TaxRecord> {
    return this.masterService.update('taxes', organizationId, userId, id, body) as Promise<TaxRecord>;
  }

  @Delete('taxes/{id}')
  public async deleteTaxes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('taxes', organizationId, userId, id);
    return { success };
  }

  @Get('products')
  public async listProducts(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductListResult> {
    return this.masterService.listProducts(organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<ProductListResult>;
  }

  @Get('products/{id}/audit')
  public async getProductsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('products', organizationId, id);
  }

  @Get('products/{id}')
  public async getProductsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductRecord> {
    return this.masterService.getProductById(organizationId, id) as Promise<ProductRecord>;
  }

  @Post('products')
  public async createProducts(
    @Body() body: CreateProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductRecord> {
    return this.masterService.create('products', organizationId, userId, body) as Promise<ProductRecord>;
  }

  @Put('products/{id}')
  public async updateProducts(
    @Path() id: string,
    @Body() body: UpdateProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductRecord> {
    return this.masterService.update('products', organizationId, userId, id, body) as Promise<ProductRecord>;
  }

  @Delete('products/{id}')
  public async deleteProducts(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('products', organizationId, userId, id);
    return { success };
  }

  @Get('spare-parts')
  public async listSpareParts(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<SparePartListResult> {
    return this.masterService.listSpareParts(organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<SparePartListResult>;
  }

  @Get('spare-parts/{id}/audit')
  public async getSparePartsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('spare-parts', organizationId, id);
  }

  @Get('spare-parts/{id}')
  public async getSparePartsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.getSparePartById(organizationId, id) as Promise<SparePartRecord>;
  }

  @Post('spare-parts')
  public async createSpareParts(
    @Body() body: CreateSparePartInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.create('spare-parts', organizationId, userId, body) as Promise<SparePartRecord>;
  }

  @Put('spare-parts/{id}')
  public async updateSpareParts(
    @Path() id: string,
    @Body() body: UpdateSparePartInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.update('spare-parts', organizationId, userId, id, body) as Promise<SparePartRecord>;
  }

  @Delete('spare-parts/{id}')
  public async deleteSpareParts(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('spare-parts', organizationId, userId, id);
    return { success };
  }

  @Get('amc-plans')
  public async listAmcPlans(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<AmcPlanListResult> {
    return this.masterService.list('amc-plans', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<AmcPlanListResult>;
  }

  @Get('amc-plans/{id}/audit')
  public async getAmcPlansAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('amc-plans', organizationId, id);
  }

  @Get('amc-plans/{id}')
  public async getAmcPlansById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.getById('amc-plans', organizationId, id) as Promise<AmcPlanRecord>;
  }

  @Post('amc-plans')
  public async createAmcPlans(
    @Body() body: CreateAmcPlanInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.create('amc-plans', organizationId, userId, body) as Promise<AmcPlanRecord>;
  }

  @Put('amc-plans/{id}')
  public async updateAmcPlans(
    @Path() id: string,
    @Body() body: UpdateAmcPlanInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.update('amc-plans', organizationId, userId, id, body) as Promise<AmcPlanRecord>;
  }

  @Delete('amc-plans/{id}')
  public async deleteAmcPlans(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('amc-plans', organizationId, userId, id);
    return { success };
  }

  @Get('warranties')
  public async listWarranties(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<WarrantyListResult> {
    return this.masterService.list('warranties', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<WarrantyListResult>;
  }

  @Get('warranties/{id}/audit')
  public async getWarrantiesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('warranties', organizationId, id);
  }

  @Get('warranties/{id}')
  public async getWarrantiesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.getById('warranties', organizationId, id) as Promise<WarrantyRecord>;
  }

  @Post('warranties')
  public async createWarranties(
    @Body() body: CreateWarrantyInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.create('warranties', organizationId, userId, body) as Promise<WarrantyRecord>;
  }

  @Put('warranties/{id}')
  public async updateWarranties(
    @Path() id: string,
    @Body() body: UpdateWarrantyInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.update('warranties', organizationId, userId, id, body) as Promise<WarrantyRecord>;
  }

  @Delete('warranties/{id}')
  public async deleteWarranties(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('warranties', organizationId, userId, id);
    return { success };
  }

  @Get('suppliers')
  public async listSuppliers(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<SupplierListResult> {
    return this.masterService.list('suppliers', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<SupplierListResult>;
  }

  @Get('suppliers/{id}/audit')
  public async getSuppliersAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('suppliers', organizationId, id);
  }

  @Get('suppliers/{id}')
  public async getSuppliersById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.getById('suppliers', organizationId, id) as Promise<SupplierRecord>;
  }

  @Post('suppliers')
  public async createSuppliers(
    @Body() body: CreateSupplierInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.create('suppliers', organizationId, userId, body) as Promise<SupplierRecord>;
  }

  @Put('suppliers/{id}')
  public async updateSuppliers(
    @Path() id: string,
    @Body() body: UpdateSupplierInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.update('suppliers', organizationId, userId, id, body) as Promise<SupplierRecord>;
  }

  @Delete('suppliers/{id}')
  public async deleteSuppliers(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('suppliers', organizationId, userId, id);
    return { success };
  }

  @Get('payment-modes')
  public async listPaymentModes(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<PaymentModeListResult> {
    return this.masterService.list('payment-modes', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<PaymentModeListResult>;
  }

  @Get('payment-modes/{id}/audit')
  public async getPaymentModesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('payment-modes', organizationId, id);
  }

  @Get('payment-modes/{id}')
  public async getPaymentModesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.getById('payment-modes', organizationId, id) as Promise<PaymentModeRecord>;
  }

  @Post('payment-modes')
  public async createPaymentModes(
    @Body() body: CreatePaymentModeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.create('payment-modes', organizationId, userId, body) as Promise<PaymentModeRecord>;
  }

  @Put('payment-modes/{id}')
  public async updatePaymentModes(
    @Path() id: string,
    @Body() body: UpdatePaymentModeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.update('payment-modes', organizationId, userId, id, body) as Promise<PaymentModeRecord>;
  }

  @Delete('payment-modes/{id}')
  public async deletePaymentModes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('payment-modes', organizationId, userId, id);
    return { success };
  }

  @Get('locations/counts')
  public async countsLocations(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('locations', organizationId);
  }

  @Get('lead-sources/counts')
  public async countsLeadSources(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('lead-sources', organizationId);
  }

  @Get('product-categories/counts')
  public async countsProductCategories(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('product-categories', organizationId);
  }

  @Get('service-types/counts')
  public async countsServiceTypes(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('service-types', organizationId);
  }

  @Get('taxes/counts')
  public async countsTaxes(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('taxes', organizationId);
  }

  @Get('products/counts')
  public async countsProducts(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('products', organizationId);
  }

  @Get('spare-parts/counts')
  public async countsSpareParts(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('spare-parts', organizationId);
  }

  @Get('amc-plans/counts')
  public async countsAmcPlans(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('amc-plans', organizationId);
  }

  @Get('warranties/counts')
  public async countsWarranties(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('warranties', organizationId);
  }

  @Get('suppliers/counts')
  public async countsSuppliers(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('suppliers', organizationId);
  }

  @Get('payment-modes/counts')
  public async countsPaymentModes(
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterCounts> {
    return this.masterService.counts('payment-modes', organizationId);
  }

  // -------------------------------------------------------------------------
  // Lightweight dropdown `/options` endpoints (active rows only, minimal data)
  // -------------------------------------------------------------------------

  @Get('locations/options')
  public async optionsLocations(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('locations', organizationId, search, orderBy);
  }

  @Get('lead-sources/options')
  public async optionsLeadSources(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('lead-sources', organizationId, search, orderBy);
  }

  @Get('product-categories/options')
  public async optionsProductCategories(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('product-categories', organizationId, search, orderBy);
  }

  @Get('service-types/options')
  public async optionsServiceTypes(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('service-types', organizationId, search, orderBy);
  }

  @Get('taxes/options')
  public async optionsTaxes(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('taxes', organizationId, search, orderBy);
  }

  @Get('products/options')
  public async optionsProducts(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('products', organizationId, search, orderBy);
  }

  @Get('spare-parts/options')
  public async optionsSpareParts(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('spare-parts', organizationId, search, orderBy);
  }

  @Get('amc-plans/options')
  public async optionsAmcPlans(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('amc-plans', organizationId, search, orderBy);
  }

  @Get('warranties/options')
  public async optionsWarranties(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('warranties', organizationId, search, orderBy);
  }

  @Get('suppliers/options')
  public async optionsSuppliers(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('suppliers', organizationId, search, orderBy);
  }

  @Get('payment-modes/options')
  public async optionsPaymentModes(
    @Query() search?: string,
    @Query() orderBy?: MasterOptionOrderBy,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterOption[]> {
    return this.masterService.listOptions('payment-modes', organizationId, search, orderBy);
  }

  /** Express router entry — dispatches to the typed resource methods above. */
  public countsByResource(
    resource: SpecializedMasterResourceKey,
    organizationId = '',
  ): Promise<MasterCounts> {
    switch (resource) {
      case 'locations':
        return this.countsLocations(organizationId);
      case 'lead-sources':
        return this.countsLeadSources(organizationId);
      case 'product-categories':
        return this.countsProductCategories(organizationId);
      case 'service-types':
        return this.countsServiceTypes(organizationId);
      case 'taxes':
        return this.countsTaxes(organizationId);
      case 'products':
        return this.countsProducts(organizationId);
      case 'spare-parts':
        return this.countsSpareParts(organizationId);
      case 'amc-plans':
        return this.countsAmcPlans(organizationId);
      case 'warranties':
        return this.countsWarranties(organizationId);
      case 'suppliers':
        return this.countsSuppliers(organizationId);
      case 'payment-modes':
        return this.countsPaymentModes(organizationId);
      case 'expense-for-persons':
        return this.masterService.counts('expense-for-persons', organizationId);
    }
  }

  public listByResource(
    resource: SpecializedMasterResourceKey,
    page?: number,
    limit?: number,
    search?: string,
    isActive?: boolean,
    organizationId = '',
  ) {
    switch (resource) {
      case 'locations':
        return this.listLocations(page, limit, search, isActive, organizationId);
      case 'lead-sources':
        return this.listLeadSources(page, limit, search, isActive, organizationId);
      case 'product-categories':
        return this.listProductCategories(page, limit, search, isActive, organizationId);
      case 'service-types':
        return this.listServiceTypes(page, limit, search, isActive, organizationId);
      case 'taxes':
        return this.listTaxes(page, limit, search, isActive, organizationId);
      case 'products':
        return this.listProducts(page, limit, search, isActive, organizationId);
      case 'spare-parts':
        return this.listSpareParts(page, limit, search, isActive, organizationId);
      case 'amc-plans':
        return this.listAmcPlans(page, limit, search, isActive, organizationId);
      case 'warranties':
        return this.listWarranties(page, limit, search, isActive, organizationId);
      case 'suppliers':
        return this.listSuppliers(page, limit, search, isActive, organizationId);
      case 'payment-modes':
        return this.listPaymentModes(page, limit, search, isActive, organizationId);
      case 'expense-for-persons':
        return this.masterService.list('expense-for-persons', organizationId, {
          page: page ?? PAGINATION.DEFAULT_PAGE,
          limit: limit ?? PAGINATION.DEFAULT_LIMIT,
          search,
          isActive,
        });
    }
  }

  /** Express router entry — dispatches `/options` to the typed methods above. */
  public optionsByResource(
    resource: SpecializedMasterResourceKey,
    search?: string,
    orderBy?: MasterOptionOrderBy,
    organizationId = '',
  ): Promise<MasterOption[]> {
    switch (resource) {
      case 'locations':
        return this.optionsLocations(search, orderBy, organizationId);
      case 'lead-sources':
        return this.optionsLeadSources(search, orderBy, organizationId);
      case 'product-categories':
        return this.optionsProductCategories(search, orderBy, organizationId);
      case 'service-types':
        return this.optionsServiceTypes(search, orderBy, organizationId);
      case 'taxes':
        return this.optionsTaxes(search, orderBy, organizationId);
      case 'products':
        return this.optionsProducts(search, orderBy, organizationId);
      case 'spare-parts':
        return this.optionsSpareParts(search, orderBy, organizationId);
      case 'amc-plans':
        return this.optionsAmcPlans(search, orderBy, organizationId);
      case 'warranties':
        return this.optionsWarranties(search, orderBy, organizationId);
      case 'suppliers':
        return this.optionsSuppliers(search, orderBy, organizationId);
      case 'payment-modes':
        return this.optionsPaymentModes(search, orderBy, organizationId);
      case 'expense-for-persons':
        return this.masterService.listOptions('expense-for-persons', organizationId, search, orderBy);
    }
  }

  public getByIdByResource(
    resource: SpecializedMasterResourceKey,
    id: string,
    organizationId = '',
  ) {
    switch (resource) {
      case 'locations':
        return this.getLocationsById(id, organizationId);
      case 'lead-sources':
        return this.getLeadSourcesById(id, organizationId);
      case 'product-categories':
        return this.getProductCategoriesById(id, organizationId);
      case 'service-types':
        return this.getServiceTypesById(id, organizationId);
      case 'taxes':
        return this.getTaxesById(id, organizationId);
      case 'products':
        return this.getProductsById(id, organizationId);
      case 'spare-parts':
        return this.getSparePartsById(id, organizationId);
      case 'amc-plans':
        return this.getAmcPlansById(id, organizationId);
      case 'warranties':
        return this.getWarrantiesById(id, organizationId);
      case 'suppliers':
        return this.getSuppliersById(id, organizationId);
      case 'payment-modes':
        return this.getPaymentModesById(id, organizationId);
      case 'expense-for-persons':
        return this.masterService.getById('expense-for-persons', organizationId, id);
    }
  }

  public getAuditByResource(
    resource: SpecializedMasterResourceKey,
    id: string,
    organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    switch (resource) {
      case 'locations':
        return this.getLocationsAudit(id, organizationId);
      case 'lead-sources':
        return this.getLeadSourcesAudit(id, organizationId);
      case 'product-categories':
        return this.getProductCategoriesAudit(id, organizationId);
      case 'service-types':
        return this.getServiceTypesAudit(id, organizationId);
      case 'taxes':
        return this.getTaxesAudit(id, organizationId);
      case 'products':
        return this.getProductsAudit(id, organizationId);
      case 'spare-parts':
        return this.getSparePartsAudit(id, organizationId);
      case 'amc-plans':
        return this.getAmcPlansAudit(id, organizationId);
      case 'warranties':
        return this.getWarrantiesAudit(id, organizationId);
      case 'suppliers':
        return this.getSuppliersAudit(id, organizationId);
      case 'payment-modes':
        return this.getPaymentModesAudit(id, organizationId);
      case 'expense-for-persons':
        return this.masterService.getAudit('expense-for-persons', organizationId, id);
    }
  }

  public createByResource(
    resource: SpecializedMasterResourceKey,
    body: CreateMasterInput,
    organizationId = '',
    userId = '',
  ) {
    switch (resource) {
      case 'locations':
        return this.createLocations(body as CreateLocationInput, organizationId, userId);
      case 'lead-sources':
        return this.createLeadSources(body as CreateLeadSourceInput, organizationId, userId);
      case 'product-categories':
        return this.createProductCategories(body as CreateProductCategoryInput, organizationId, userId);
      case 'service-types':
        return this.createServiceTypes(body as CreateServiceTypeInput, organizationId, userId);
      case 'taxes':
        return this.createTaxes(body as CreateTaxInput, organizationId, userId);
      case 'products':
        return this.createProducts(body as CreateProductInput, organizationId, userId);
      case 'spare-parts':
        return this.createSpareParts(body as CreateSparePartInput, organizationId, userId);
      case 'amc-plans':
        return this.createAmcPlans(body as CreateAmcPlanInput, organizationId, userId);
      case 'warranties':
        return this.createWarranties(body as CreateWarrantyInput, organizationId, userId);
      case 'suppliers':
        return this.createSuppliers(body as CreateSupplierInput, organizationId, userId);
      case 'payment-modes':
        return this.createPaymentModes(body as CreatePaymentModeInput, organizationId, userId);
      case 'expense-for-persons':
        return this.masterService.create('expense-for-persons', organizationId, userId, body);
    }
  }

  public updateByResource(
    resource: SpecializedMasterResourceKey,
    id: string,
    body: UpdateMasterInput,
    organizationId = '',
    userId = '',
  ) {
    switch (resource) {
      case 'locations':
        return this.updateLocations(id, body as UpdateLocationInput, organizationId, userId);
      case 'lead-sources':
        return this.updateLeadSources(id, body as UpdateLeadSourceInput, organizationId, userId);
      case 'product-categories':
        return this.updateProductCategories(id, body as UpdateProductCategoryInput, organizationId, userId);
      case 'service-types':
        return this.updateServiceTypes(id, body as UpdateServiceTypeInput, organizationId, userId);
      case 'taxes':
        return this.updateTaxes(id, body as UpdateTaxInput, organizationId, userId);
      case 'products':
        return this.updateProducts(id, body as UpdateProductInput, organizationId, userId);
      case 'spare-parts':
        return this.updateSpareParts(id, body as UpdateSparePartInput, organizationId, userId);
      case 'amc-plans':
        return this.updateAmcPlans(id, body as UpdateAmcPlanInput, organizationId, userId);
      case 'warranties':
        return this.updateWarranties(id, body as UpdateWarrantyInput, organizationId, userId);
      case 'suppliers':
        return this.updateSuppliers(id, body as UpdateSupplierInput, organizationId, userId);
      case 'payment-modes':
        return this.updatePaymentModes(id, body as UpdatePaymentModeInput, organizationId, userId);
      case 'expense-for-persons':
        return this.masterService.update('expense-for-persons', organizationId, userId, id, body);
    }
  }

  public async deleteByResource(
    resource: SpecializedMasterResourceKey,
    id: string,
    organizationId = '',
    userId = '',
  ): Promise<MasterSoftDeleteResult> {
    switch (resource) {
      case 'locations':
        return this.deleteLocations(id, organizationId, userId);
      case 'lead-sources':
        return this.deleteLeadSources(id, organizationId, userId);
      case 'product-categories':
        return this.deleteProductCategories(id, organizationId, userId);
      case 'service-types':
        return this.deleteServiceTypes(id, organizationId, userId);
      case 'taxes':
        return this.deleteTaxes(id, organizationId, userId);
      case 'products':
        return this.deleteProducts(id, organizationId, userId);
      case 'spare-parts':
        return this.deleteSpareParts(id, organizationId, userId);
      case 'amc-plans':
        return this.deleteAmcPlans(id, organizationId, userId);
      case 'warranties':
        return this.deleteWarranties(id, organizationId, userId);
      case 'suppliers':
        return this.deleteSuppliers(id, organizationId, userId);
      case 'payment-modes':
        return this.deletePaymentModes(id, organizationId, userId);
      case 'expense-for-persons':
        return {
          success: await this.masterService.softDelete('expense-for-persons', organizationId, userId, id),
        };
    }
  }
}
