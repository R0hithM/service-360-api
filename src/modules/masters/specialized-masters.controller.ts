import { Body, Delete, Get, Hidden, Path, Post, Put, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { MasterService } from './master.service';
import { SpecializedMasterResourceKey } from './masters.config';
import { CreateMasterInput, MasterAuditRecord, UpdateMasterInput } from './masters.schema';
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
@Security('token')
@Service()
export class SpecializedMastersController {
  constructor(private readonly masterService: MasterService) {}

  @Get('locations')
  @Tags('Masters / locations')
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
  @Tags('Masters / locations')
  public async getLocationsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('locations', organizationId, id);
  }

  @Get('locations/{id}')
  @Tags('Masters / locations')
  public async getLocationsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LocationRecord> {
    return this.masterService.getById('locations', organizationId, id) as Promise<LocationRecord>;
  }

  @Post('locations')
  @Tags('Masters / locations')
  public async createLocations(
    @Body() body: CreateLocationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LocationRecord> {
    return this.masterService.create('locations', organizationId, userId, body) as Promise<LocationRecord>;
  }

  @Put('locations/{id}')
  @Tags('Masters / locations')
  public async updateLocations(
    @Path() id: string,
    @Body() body: UpdateLocationInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LocationRecord> {
    return this.masterService.update('locations', organizationId, userId, id, body) as Promise<LocationRecord>;
  }

  @Delete('locations/{id}')
  @Tags('Masters / locations')
  public async deleteLocations(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('locations', organizationId, userId, id);
    return { success };
  }

  @Get('lead-sources')
  @Tags('Masters / lead-sources')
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
  @Tags('Masters / lead-sources')
  public async getLeadSourcesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('lead-sources', organizationId, id);
  }

  @Get('lead-sources/{id}')
  @Tags('Masters / lead-sources')
  public async getLeadSourcesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.getById('lead-sources', organizationId, id) as Promise<LeadSourceRecord>;
  }

  @Post('lead-sources')
  @Tags('Masters / lead-sources')
  public async createLeadSources(
    @Body() body: CreateLeadSourceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.create('lead-sources', organizationId, userId, body) as Promise<LeadSourceRecord>;
  }

  @Put('lead-sources/{id}')
  @Tags('Masters / lead-sources')
  public async updateLeadSources(
    @Path() id: string,
    @Body() body: UpdateLeadSourceInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<LeadSourceRecord> {
    return this.masterService.update('lead-sources', organizationId, userId, id, body) as Promise<LeadSourceRecord>;
  }

  @Delete('lead-sources/{id}')
  @Tags('Masters / lead-sources')
  public async deleteLeadSources(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('lead-sources', organizationId, userId, id);
    return { success };
  }

  @Get('product-categories')
  @Tags('Masters / product-categories')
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
  @Tags('Masters / product-categories')
  public async getProductCategoriesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('product-categories', organizationId, id);
  }

  @Get('product-categories/{id}')
  @Tags('Masters / product-categories')
  public async getProductCategoriesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.getById('product-categories', organizationId, id) as Promise<ProductCategoryRecord>;
  }

  @Post('product-categories')
  @Tags('Masters / product-categories')
  public async createProductCategories(
    @Body() body: CreateProductCategoryInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.create('product-categories', organizationId, userId, body) as Promise<ProductCategoryRecord>;
  }

  @Put('product-categories/{id}')
  @Tags('Masters / product-categories')
  public async updateProductCategories(
    @Path() id: string,
    @Body() body: UpdateProductCategoryInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductCategoryRecord> {
    return this.masterService.update('product-categories', organizationId, userId, id, body) as Promise<ProductCategoryRecord>;
  }

  @Delete('product-categories/{id}')
  @Tags('Masters / product-categories')
  public async deleteProductCategories(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('product-categories', organizationId, userId, id);
    return { success };
  }

  @Get('service-types')
  @Tags('Masters / service-types')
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
  @Tags('Masters / service-types')
  public async getServiceTypesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('service-types', organizationId, id);
  }

  @Get('service-types/{id}')
  @Tags('Masters / service-types')
  public async getServiceTypesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.getById('service-types', organizationId, id) as Promise<ServiceTypeRecord>;
  }

  @Post('service-types')
  @Tags('Masters / service-types')
  public async createServiceTypes(
    @Body() body: CreateServiceTypeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.create('service-types', organizationId, userId, body) as Promise<ServiceTypeRecord>;
  }

  @Put('service-types/{id}')
  @Tags('Masters / service-types')
  public async updateServiceTypes(
    @Path() id: string,
    @Body() body: UpdateServiceTypeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ServiceTypeRecord> {
    return this.masterService.update('service-types', organizationId, userId, id, body) as Promise<ServiceTypeRecord>;
  }

  @Delete('service-types/{id}')
  @Tags('Masters / service-types')
  public async deleteServiceTypes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('service-types', organizationId, userId, id);
    return { success };
  }

  @Get('taxes')
  @Tags('Masters / taxes')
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
  @Tags('Masters / taxes')
  public async getTaxesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('taxes', organizationId, id);
  }

  @Get('taxes/{id}')
  @Tags('Masters / taxes')
  public async getTaxesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<TaxRecord> {
    return this.masterService.getById('taxes', organizationId, id) as Promise<TaxRecord>;
  }

  @Post('taxes')
  @Tags('Masters / taxes')
  public async createTaxes(
    @Body() body: CreateTaxInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<TaxRecord> {
    return this.masterService.create('taxes', organizationId, userId, body) as Promise<TaxRecord>;
  }

  @Put('taxes/{id}')
  @Tags('Masters / taxes')
  public async updateTaxes(
    @Path() id: string,
    @Body() body: UpdateTaxInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<TaxRecord> {
    return this.masterService.update('taxes', organizationId, userId, id, body) as Promise<TaxRecord>;
  }

  @Delete('taxes/{id}')
  @Tags('Masters / taxes')
  public async deleteTaxes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('taxes', organizationId, userId, id);
    return { success };
  }

  @Get('products')
  @Tags('Masters / products')
  public async listProducts(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductListResult> {
    return this.masterService.list('products', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<ProductListResult>;
  }

  @Get('products/{id}/audit')
  @Tags('Masters / products')
  public async getProductsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('products', organizationId, id);
  }

  @Get('products/{id}')
  @Tags('Masters / products')
  public async getProductsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ProductRecord> {
    return this.masterService.getById('products', organizationId, id) as Promise<ProductRecord>;
  }

  @Post('products')
  @Tags('Masters / products')
  public async createProducts(
    @Body() body: CreateProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductRecord> {
    return this.masterService.create('products', organizationId, userId, body) as Promise<ProductRecord>;
  }

  @Put('products/{id}')
  @Tags('Masters / products')
  public async updateProducts(
    @Path() id: string,
    @Body() body: UpdateProductInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ProductRecord> {
    return this.masterService.update('products', organizationId, userId, id, body) as Promise<ProductRecord>;
  }

  @Delete('products/{id}')
  @Tags('Masters / products')
  public async deleteProducts(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('products', organizationId, userId, id);
    return { success };
  }

  @Get('spare-parts')
  @Tags('Masters / spare-parts')
  public async listSpareParts(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() isActive?: boolean,
    @Hidden() @Query() organizationId = '',
  ): Promise<SparePartListResult> {
    return this.masterService.list('spare-parts', organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      isActive,
    }) as Promise<SparePartListResult>;
  }

  @Get('spare-parts/{id}/audit')
  @Tags('Masters / spare-parts')
  public async getSparePartsAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('spare-parts', organizationId, id);
  }

  @Get('spare-parts/{id}')
  @Tags('Masters / spare-parts')
  public async getSparePartsById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.getById('spare-parts', organizationId, id) as Promise<SparePartRecord>;
  }

  @Post('spare-parts')
  @Tags('Masters / spare-parts')
  public async createSpareParts(
    @Body() body: CreateSparePartInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.create('spare-parts', organizationId, userId, body) as Promise<SparePartRecord>;
  }

  @Put('spare-parts/{id}')
  @Tags('Masters / spare-parts')
  public async updateSpareParts(
    @Path() id: string,
    @Body() body: UpdateSparePartInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SparePartRecord> {
    return this.masterService.update('spare-parts', organizationId, userId, id, body) as Promise<SparePartRecord>;
  }

  @Delete('spare-parts/{id}')
  @Tags('Masters / spare-parts')
  public async deleteSpareParts(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('spare-parts', organizationId, userId, id);
    return { success };
  }

  @Get('amc-plans')
  @Tags('Masters / amc-plans')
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
  @Tags('Masters / amc-plans')
  public async getAmcPlansAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('amc-plans', organizationId, id);
  }

  @Get('amc-plans/{id}')
  @Tags('Masters / amc-plans')
  public async getAmcPlansById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.getById('amc-plans', organizationId, id) as Promise<AmcPlanRecord>;
  }

  @Post('amc-plans')
  @Tags('Masters / amc-plans')
  public async createAmcPlans(
    @Body() body: CreateAmcPlanInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.create('amc-plans', organizationId, userId, body) as Promise<AmcPlanRecord>;
  }

  @Put('amc-plans/{id}')
  @Tags('Masters / amc-plans')
  public async updateAmcPlans(
    @Path() id: string,
    @Body() body: UpdateAmcPlanInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<AmcPlanRecord> {
    return this.masterService.update('amc-plans', organizationId, userId, id, body) as Promise<AmcPlanRecord>;
  }

  @Delete('amc-plans/{id}')
  @Tags('Masters / amc-plans')
  public async deleteAmcPlans(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('amc-plans', organizationId, userId, id);
    return { success };
  }

  @Get('warranties')
  @Tags('Masters / warranties')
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
  @Tags('Masters / warranties')
  public async getWarrantiesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('warranties', organizationId, id);
  }

  @Get('warranties/{id}')
  @Tags('Masters / warranties')
  public async getWarrantiesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.getById('warranties', organizationId, id) as Promise<WarrantyRecord>;
  }

  @Post('warranties')
  @Tags('Masters / warranties')
  public async createWarranties(
    @Body() body: CreateWarrantyInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.create('warranties', organizationId, userId, body) as Promise<WarrantyRecord>;
  }

  @Put('warranties/{id}')
  @Tags('Masters / warranties')
  public async updateWarranties(
    @Path() id: string,
    @Body() body: UpdateWarrantyInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<WarrantyRecord> {
    return this.masterService.update('warranties', organizationId, userId, id, body) as Promise<WarrantyRecord>;
  }

  @Delete('warranties/{id}')
  @Tags('Masters / warranties')
  public async deleteWarranties(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('warranties', organizationId, userId, id);
    return { success };
  }

  @Get('suppliers')
  @Tags('Masters / suppliers')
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
  @Tags('Masters / suppliers')
  public async getSuppliersAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('suppliers', organizationId, id);
  }

  @Get('suppliers/{id}')
  @Tags('Masters / suppliers')
  public async getSuppliersById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.getById('suppliers', organizationId, id) as Promise<SupplierRecord>;
  }

  @Post('suppliers')
  @Tags('Masters / suppliers')
  public async createSuppliers(
    @Body() body: CreateSupplierInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.create('suppliers', organizationId, userId, body) as Promise<SupplierRecord>;
  }

  @Put('suppliers/{id}')
  @Tags('Masters / suppliers')
  public async updateSuppliers(
    @Path() id: string,
    @Body() body: UpdateSupplierInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<SupplierRecord> {
    return this.masterService.update('suppliers', organizationId, userId, id, body) as Promise<SupplierRecord>;
  }

  @Delete('suppliers/{id}')
  @Tags('Masters / suppliers')
  public async deleteSuppliers(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('suppliers', organizationId, userId, id);
    return { success };
  }

  @Get('payment-modes')
  @Tags('Masters / payment-modes')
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
  @Tags('Masters / payment-modes')
  public async getPaymentModesAudit(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<MasterAuditRecord[]> {
    return this.masterService.getAudit('payment-modes', organizationId, id);
  }

  @Get('payment-modes/{id}')
  @Tags('Masters / payment-modes')
  public async getPaymentModesById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.getById('payment-modes', organizationId, id) as Promise<PaymentModeRecord>;
  }

  @Post('payment-modes')
  @Tags('Masters / payment-modes')
  public async createPaymentModes(
    @Body() body: CreatePaymentModeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.create('payment-modes', organizationId, userId, body) as Promise<PaymentModeRecord>;
  }

  @Put('payment-modes/{id}')
  @Tags('Masters / payment-modes')
  public async updatePaymentModes(
    @Path() id: string,
    @Body() body: UpdatePaymentModeInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<PaymentModeRecord> {
    return this.masterService.update('payment-modes', organizationId, userId, id, body) as Promise<PaymentModeRecord>;
  }

  @Delete('payment-modes/{id}')
  @Tags('Masters / payment-modes')
  public async deletePaymentModes(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<MasterSoftDeleteResult> {
    const success = await this.masterService.softDelete('payment-modes', organizationId, userId, id);
    return { success };
  }

  /** Express router entry — dispatches to the typed resource methods above. */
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
    }
  }
}
