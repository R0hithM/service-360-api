import {
  AmcCoverage,
  BarcodeOption,
  CreateSimpleMasterInput,
  PaymentType,
  ReferralRewardType,
  RenewalType,
  SupplierType,
  UpdateSimpleMasterInput,
} from './masters.schema';

/** Shared 13 lookup columns, without a resource-specific primary key. */
export interface LookupMasterRecord {
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  displayOrder: number;
  color: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface LocationRecord extends LookupMasterRecord {
  locationId: string;
  mainAreas: string[] | null;
}

export interface CreateLocationInput extends CreateSimpleMasterInput {
  mainAreas?: string[] | null;
}

export interface UpdateLocationInput extends UpdateSimpleMasterInput {
  mainAreas?: string[] | null;
}

export interface LeadSourceRecord extends LookupMasterRecord {
  leadSourceId: string;
  referencePerson: string | null;
  referencePhone: string | null;
}

export interface CreateLeadSourceInput extends CreateSimpleMasterInput {
  referencePerson?: string | null;
  referencePhone?: string | null;
}

export interface UpdateLeadSourceInput extends UpdateSimpleMasterInput {
  referencePerson?: string | null;
  referencePhone?: string | null;
}

export interface ProductCategoryRecord extends LookupMasterRecord {
  productCategoryId: string;
  hsn: string | null;
}

export interface CreateProductCategoryInput extends CreateSimpleMasterInput {
  hsn?: string | null;
}

export interface UpdateProductCategoryInput extends UpdateSimpleMasterInput {
  hsn?: string | null;
}

export interface ServiceTypeRecord extends LookupMasterRecord {
  serviceTypeId: string;
  price: number;
}

export interface CreateServiceTypeInput extends CreateSimpleMasterInput {
  price?: number;
}

export interface UpdateServiceTypeInput extends UpdateSimpleMasterInput {
  price?: number;
}

export interface TaxRecord extends LookupMasterRecord {
  taxId: string;
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface CreateTaxInput extends CreateSimpleMasterInput {
  rate?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
}

export interface UpdateTaxInput extends UpdateSimpleMasterInput {
  rate?: number;
  cgst?: number;
  sgst?: number;
  igst?: number;
}

export interface ProductRecord {
  productId: string;
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  sku: string;
  brandId: string | null;
  categoryId: string | null;
  colorId: string | null;
  mrp: number;
  sellPrice: number;
  cost: number;
  taxId: string | null;
  hsn: string | null;
  unitId: string;
  stock: number;
  reorderLevel: number;
  negativeStockAllowed: boolean;
  specs: unknown[] | null;
  warrantyMonths: number | null;
  warrantyTypeId: string | null;
  barcodeOption: BarcodeOption;
  barcode: string | null;
  referralRewardType: ReferralRewardType | null;
  referralRewardValue: number | null;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface CreateProductInput {
  code: string;
  name: string;
  description?: string | null;
  isActive?: boolean;
  sku: string;
  brandId?: string | null;
  categoryId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  taxId?: string | null;
  hsn?: string | null;
  unitId: string;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  specs?: unknown[] | null;
  warrantyMonths?: number | null;
  warrantyTypeId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
}

export interface UpdateProductInput {
  code?: string;
  name?: string;
  description?: string | null;
  isActive?: boolean;
  sku?: string;
  brandId?: string | null;
  categoryId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  taxId?: string | null;
  hsn?: string | null;
  unitId?: string;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  specs?: unknown[] | null;
  warrantyMonths?: number | null;
  warrantyTypeId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
}

export interface SparePartRecord {
  sparePartId: string;
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  sku: string;
  brandId: string | null;
  colorId: string | null;
  mrp: number;
  sellPrice: number;
  cost: number;
  stock: number;
  reorderLevel: number;
  negativeStockAllowed: boolean;
  unitId: string;
  taxId: string | null;
  hsn: string | null;
  barcodeOption: BarcodeOption;
  barcode: string | null;
  specs: unknown[] | null;
  renewalMonths: number | null;
  renewalType: RenewalType | null;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface CreateSparePartInput {
  code: string;
  name: string;
  description?: string | null;
  isActive?: boolean;
  sku: string;
  brandId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  unitId: string;
  taxId?: string | null;
  hsn?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  specs?: unknown[] | null;
  renewalMonths?: number | null;
  renewalType?: RenewalType | null;
}

export interface UpdateSparePartInput {
  code?: string;
  name?: string;
  description?: string | null;
  isActive?: boolean;
  sku?: string;
  brandId?: string | null;
  colorId?: string | null;
  mrp?: number;
  sellPrice?: number;
  cost?: number;
  stock?: number;
  reorderLevel?: number;
  negativeStockAllowed?: boolean;
  unitId?: string;
  taxId?: string | null;
  hsn?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  specs?: unknown[] | null;
  renewalMonths?: number | null;
  renewalType?: RenewalType | null;
}

export interface AmcPlanRecord extends LookupMasterRecord {
  amcPlanId: string;
  visits: number;
  price: number;
  coverage: AmcCoverage | null;
  validityMonths: number;
  includeUnderWarranty: boolean;
}

export interface CreateAmcPlanInput extends CreateSimpleMasterInput {
  visits?: number;
  price?: number;
  coverage?: AmcCoverage | null;
  validityMonths?: number;
  includeUnderWarranty?: boolean;
}

export interface UpdateAmcPlanInput extends UpdateSimpleMasterInput {
  visits?: number;
  price?: number;
  coverage?: AmcCoverage | null;
  validityMonths?: number;
  includeUnderWarranty?: boolean;
}

export interface WarrantyRecord extends LookupMasterRecord {
  warrantyId: string;
  duration: string | null;
  coverage: string | null;
  visits: number | null;
}

export interface CreateWarrantyInput extends CreateSimpleMasterInput {
  duration?: string | null;
  coverage?: string | null;
  visits?: number | null;
}

export interface UpdateWarrantyInput extends UpdateSimpleMasterInput {
  duration?: string | null;
  coverage?: string | null;
  visits?: number | null;
}

export interface SupplierRecord extends LookupMasterRecord {
  supplierId: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  gstin: string | null;
  supplierType: SupplierType | null;
}

export interface CreateSupplierInput extends CreateSimpleMasterInput {
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  supplierType?: SupplierType | null;
}

export interface UpdateSupplierInput extends UpdateSimpleMasterInput {
  contactPerson?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  gstin?: string | null;
  supplierType?: SupplierType | null;
}

export interface PaymentModeRecord extends LookupMasterRecord {
  paymentModeId: string;
  paymentType: PaymentType;
  currency: string;
  upiId: string | null;
  bankName: string | null;
  accountNo: string | null;
  ifsc: string | null;
  gateway: string | null;
  charge: number;
  ledgerAccount: string | null;
  instantSettlement: boolean;
}

export interface CreatePaymentModeInput extends CreateSimpleMasterInput {
  paymentType: PaymentType;
  currency?: string;
  upiId?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  gateway?: string | null;
  charge?: number;
  ledgerAccount?: string | null;
  instantSettlement?: boolean;
}

export interface UpdatePaymentModeInput extends UpdateSimpleMasterInput {
  paymentType?: PaymentType;
  currency?: string;
  upiId?: string | null;
  bankName?: string | null;
  accountNo?: string | null;
  ifsc?: string | null;
  gateway?: string | null;
  charge?: number;
  ledgerAccount?: string | null;
  instantSettlement?: boolean;
}

export interface LocationListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: LocationRecord[];
}

export interface LeadSourceListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: LeadSourceRecord[];
}

export interface ProductCategoryListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: ProductCategoryRecord[];
}

export interface ServiceTypeListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: ServiceTypeRecord[];
}

export interface TaxListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: TaxRecord[];
}

export interface ProductListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: ProductRecord[];
}

export interface SparePartListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: SparePartRecord[];
}

export interface AmcPlanListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: AmcPlanRecord[];
}

export interface WarrantyListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: WarrantyRecord[];
}

export interface SupplierListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: SupplierRecord[];
}

export interface PaymentModeListResult {
  totalPages: number;
  totalElements: number;
  pageOffset: number;
  pageSize: number;
  data: PaymentModeRecord[];
}

export interface MasterSoftDeleteResult {
  success: boolean;
}
