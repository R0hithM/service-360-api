import { MediaRef } from '../media/media.schema';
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
  taxId?: string | null;
}

export interface CreateProductCategoryInput extends CreateSimpleMasterInput {
  hsn?: string | null;
  taxId?: string | null;
}

export interface UpdateProductCategoryInput extends UpdateSimpleMasterInput {
  hsn?: string | null;
  taxId?: string | null;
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
  installationRequired: boolean;
  serviceRequired: boolean;
  warrantyTypeId: string | null;
  warrantyId: string | null;
  barcodeOption: BarcodeOption;
  barcode: string | null;
  referralCommissionEnabled: boolean;
  referralRewardType: ReferralRewardType | null;
  referralRewardValue: number | null;
  /** Resolved brand details (null when `brandId` is null or brand was deleted). */
  brand: BrandRef | null;
  /** Resolved product-category details (null when `categoryId` is null or category was deleted). */
  category: ProductCategoryRef | null;
  /** Resolved color details (null when `colorId` is null or color was deleted). */
  color: ColorRef | null;
  /** Resolved unit details (always present; `unitId` is NOT NULL). */
  unit: UnitRef;
  /** Resolved tax details (null when `taxId` is null or tax was deleted). */
  tax: TaxRef | null;
  /** Resolved warranty-type details (null when `warrantyTypeId` is null or warranty type was deleted). */
  warrantyType: WarrantyTypeRef | null;
  /** Resolved warranty details (null when `warrantyId` is null or warranty was deleted). */
  warranty: WarrantyRef | null;
  /** Product images in display order (primary first). Managed via /api/media. */
  images: MediaRef[];
  /** URL of the primary image, or null when the product has no images. */
  imageUrl: string | null;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface CreateProductInput {
  name: string;
  description?: string | null;
  isActive?: boolean;
  sku: string;
  brandId: string;
  categoryId: string;
  colorId?: string | null;
  mrp: number;
  sellPrice: number;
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
  warrantyId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralCommissionEnabled?: boolean;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
}

export interface UpdateProductInput {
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
  warrantyId?: string | null;
  barcodeOption?: BarcodeOption;
  barcode?: string | null;
  referralCommissionEnabled?: boolean;
  referralRewardType?: ReferralRewardType | null;
  referralRewardValue?: number | null;
}

/**
 * Minimal brand reference embedded on product/spare-part records so the UI can
 * render the brand without an extra `/brands/options` round-trip. Only the
 * display fields are included — not the full brand master row. Shared across
 * `products` and `spare_parts`.
 */
export interface BrandRef {
  id: string;
  code: string;
  name: string;
}

/**
 * Minimal color reference embedded on product/spare-part records. `color` is
 * the hex value (e.g. `#FFFFFF`) so the UI can render a swatch. Shared across
 * `products` and `spare_parts`.
 */
export interface ColorRef {
  id: string;
  code: string;
  name: string;
  color: string | null;
}

/**
 * Minimal unit reference embedded on product/spare-part records. `unit_id` is
 * NOT NULL on both `products` and `spare_parts`, so this is always populated
 * for a valid row. Shared across `products` and `spare_parts`.
 */
export interface UnitRef {
  id: string;
  code: string;
  name: string;
}

/**
 * Minimal tax reference embedded on product/spare-part records. The GST split
 * (`cgst`/`sgst`/`igst`) is included so the UI can show the tax breakdown.
 * Shared across `products` and `spare_parts`.
 */
export interface TaxRef {
  id: string;
  code: string;
  name: string;
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
}

/**
 * Minimal product-category reference embedded on a product record. `hsn` is
 * included so the UI can show the HSN/SAC code without an extra call.
 */
export interface ProductCategoryRef {
  id: string;
  code: string;
  name: string;
  hsn: string | null;
  taxId?: string | null;
}

/**
 * Minimal warranty-type reference embedded on a product record.
 */
export interface WarrantyTypeRef {
  id: string;
  code: string;
  name: string;
}

/**
 * Minimal warranty reference embedded on a product record. `duration`,
 * `coverage` and `visits` are included so the UI can show the warranty
 * terms without an extra `/warranties/{id}` call.
 */
export interface WarrantyRef {
  id: string;
  code: string;
  name: string;
  duration: string | null;
  coverage: string | null;
  visits: number | null;
}

export interface SparePartRecord {
  sparePartId: string;
  organizationId: string;
  code: string;
  name: string;
  description: string | null;
  sku: string;
  brandId: string | null;
  categoryId?: string | null;
  category?: ProductCategoryRef | null;
  colorId: string | null;
  mrp: number;
  sellPrice: number;
  cost: number;
  stock: number;
  storeStock?: number;
  fieldStock?: number;
  totalStock?: number;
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
  /** Resolved brand details (null when `brandId` is null or brand was deleted). */
  brand: BrandRef | null;
  /** Resolved color details (null when `colorId` is null or color was deleted). */
  color: ColorRef | null;
  /** Resolved unit details (always present; `unitId` is NOT NULL). */
  unit: UnitRef;
  /** Resolved tax details (null when `taxId` is null or tax was deleted). */
  tax: TaxRef | null;
  isActive: boolean;
  createdDate: number;
  updatedDate: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface CreateSparePartInput {
  name: string;
  description?: string | null;
  isActive?: boolean;
  sku: string;
  brandId?: string | null;
  categoryId: string;
  colorId?: string | null;
  mrp: number;
  sellPrice: number;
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
