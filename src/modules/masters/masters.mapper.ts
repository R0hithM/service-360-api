import crypto from 'node:crypto';
import { MasterEntity, MasterExtraKind, MasterResourceConfig } from './masters.config';
import { CreateMasterInput, UpdateMasterInput } from './masters.schema';

export function generateAutoBarcode(): string {
  return `BC${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

export function resolveBarcodeValue(
  barcodeOption: 'auto' | 'manual' | undefined,
  barcode: string | null | undefined,
): string | null {
  const trimmed = typeof barcode === 'string' ? barcode.trim() : '';
  if (trimmed) return trimmed;
  if (barcodeOption === 'auto') return generateAutoBarcode();
  return null;
}

export const AUDIT_FIELDS: { prop: keyof MasterEntity | string; col: string }[] = [
  { prop: 'code', col: 'code' },
  { prop: 'name', col: 'name' },
  { prop: 'description', col: 'description' },
  { prop: 'displayOrder', col: 'display_order' },
  { prop: 'color', col: 'color' },
  { prop: 'isDefault', col: 'is_default' },
  { prop: 'isActive', col: 'is_active' },
  { prop: 'mainAreas', col: 'main_areas' },
  { prop: 'referencePerson', col: 'reference_person' },
  { prop: 'referencePhone', col: 'reference_phone' },
  { prop: 'hsn', col: 'hsn' },
  { prop: 'price', col: 'price' },
  { prop: 'rate', col: 'rate' },
  { prop: 'cgst', col: 'cgst' },
  { prop: 'sgst', col: 'sgst' },
  { prop: 'igst', col: 'igst' },
  { prop: 'sku', col: 'sku' },
  { prop: 'brandId', col: 'brand_id' },
  { prop: 'categoryId', col: 'category_id' },
  { prop: 'colorId', col: 'color_id' },
  { prop: 'mrp', col: 'mrp' },
  { prop: 'sellPrice', col: 'sell_price' },
  { prop: 'cost', col: 'cost' },
  { prop: 'taxId', col: 'tax_id' },
  { prop: 'unitId', col: 'unit_id' },
  { prop: 'stock', col: 'stock' },
  { prop: 'reorderLevel', col: 'reorder_level' },
  { prop: 'negativeStockAllowed', col: 'negative_stock_allowed' },
  { prop: 'specs', col: 'specs' },
  { prop: 'spares', col: 'spares' },
  { prop: 'warrantyMonths', col: 'warranty_months' },
  { prop: 'installationRequired', col: 'installation_required' },
  { prop: 'serviceRequired', col: 'service_required' },
  { prop: 'warrantyTypeId', col: 'warranty_type_id' },
  { prop: 'warrantyId', col: 'warranty_id' },
  { prop: 'barcodeOption', col: 'barcode_option' },
  { prop: 'barcode', col: 'barcode' },
  { prop: 'referralCommissionEnabled', col: 'referral_commission_enabled' },
  { prop: 'referralRewardType', col: 'referral_reward_type' },
  { prop: 'referralRewardValue', col: 'referral_reward_value' },
  { prop: 'renewalMonths', col: 'renewal_months' },
  { prop: 'renewalType', col: 'renewal_type' },
  { prop: 'visits', col: 'visits' },
  { prop: 'coverage', col: 'coverage' },
  { prop: 'validityMonths', col: 'validity_months' },
  { prop: 'includeUnderWarranty', col: 'include_under_warranty' },
  { prop: 'duration', col: 'duration' },
  { prop: 'contactPerson', col: 'contact_person' },
  { prop: 'phone', col: 'phone' },
  { prop: 'reasonCategory', col: 'reason_category' },
  { prop: 'email', col: 'email' },
  { prop: 'address', col: 'address' },
  { prop: 'gstin', col: 'gstin' },
  { prop: 'supplierType', col: 'supplier_type' },
  { prop: 'paymentType', col: 'payment_type' },
  { prop: 'currency', col: 'currency' },
  { prop: 'upiId', col: 'upi_id' },
  { prop: 'bankName', col: 'bank_name' },
  { prop: 'accountNo', col: 'account_no' },
  { prop: 'ifsc', col: 'ifsc' },
  { prop: 'gateway', col: 'gateway' },
  { prop: 'charge', col: 'charge' },
  { prop: 'ledgerAccount', col: 'ledger_account' },
  { prop: 'instantSettlement', col: 'instant_settlement' },
];

function applyCreateExtras(
  kind: MasterExtraKind,
  row: Partial<MasterEntity>,
  input: CreateMasterInput,
): void {
  switch (kind) {
    case 'location':
      row.mainAreas = input.mainAreas ?? null;
      break;
    case 'lead-source':
      row.referencePerson = input.referencePerson ?? null;
      row.referencePhone = input.referencePhone ?? null;
      break;
    case 'product-category':
      row.hsn = input.hsn ?? null;
      row.taxId = input.taxId ?? null;
      break;
    case 'service-type':
      row.price = input.price ?? 0;
      break;
    case 'tax':
      row.rate = input.rate ?? 0;
      row.cgst = input.cgst ?? 0;
      row.sgst = input.sgst ?? 0;
      row.igst = input.igst ?? 0;
      break;
    case 'product':
      row.sku = (typeof input.sku === 'string' && input.sku.trim()) || String(row.code);
      row.brandId = input.brandId ?? null;
      row.categoryId = input.categoryId ?? null;
      row.colorId = input.colorId ?? null;
      row.mrp = input.mrp ?? 0;
      row.sellPrice = input.sellPrice ?? 0;
      row.cost = input.cost ?? 0;
      row.taxId = input.taxId ?? null;
      row.hsn = input.hsn ?? null;
      row.unitId = input.unitId;
      row.stock = input.stock ?? 0;
      row.reorderLevel = input.reorderLevel ?? 0;
      row.negativeStockAllowed = input.negativeStockAllowed ?? false;
      row.specs = input.specs ?? null;
      row.spares = input.spares ?? null;
      row.warrantyMonths = input.warrantyMonths ?? null;
      row.installationRequired = input.installationRequired ?? true;
      row.serviceRequired = input.serviceRequired ?? true;
      row.warrantyTypeId = input.warrantyTypeId ?? null;
      row.warrantyId = input.warrantyId ?? null;
      row.barcodeOption = input.barcodeOption ?? 'auto';
      row.barcode = resolveBarcodeValue(row.barcodeOption, input.barcode);
      row.referralCommissionEnabled = input.referralCommissionEnabled ?? true;
      row.referralRewardType = input.referralRewardType ?? null;
      row.referralRewardValue = input.referralRewardValue ?? null;
      break;
    case 'spare-part':
      row.sku = (typeof input.sku === 'string' && input.sku.trim()) || String(row.code);
      row.brandId = input.brandId ?? null;
      row.categoryId = input.categoryId ?? null;
      row.colorId = input.colorId ?? null;
      row.mrp = input.mrp ?? 0;
      row.sellPrice = input.sellPrice ?? 0;
      row.cost = input.cost ?? 0;
      row.stock = input.stock ?? 0;
      row.reorderLevel = input.reorderLevel ?? 0;
      row.negativeStockAllowed = input.negativeStockAllowed ?? false;
      row.unitId = input.unitId;
      row.taxId = input.taxId ?? null;
      row.hsn = input.hsn ?? null;
      row.barcodeOption = input.barcodeOption ?? 'auto';
      row.barcode = resolveBarcodeValue(row.barcodeOption, input.barcode);
      row.specs = input.specs ?? null;
      row.renewalMonths = input.renewalMonths ?? null;
      row.renewalType = input.renewalType ?? null;
      break;
    case 'product-category':
      row.hsn = input.hsn ?? null;
      row.taxId = input.taxId ?? null;
      break;
    case 'amc-plan':
      row.visits = input.visits ?? 0;
      row.price = input.price ?? 0;
      row.coverage = input.coverage ?? null;
      row.validityMonths = input.validityMonths ?? 12;
      row.includeUnderWarranty = input.includeUnderWarranty ?? true;
      break;
    case 'warranty':
      row.duration = input.duration ?? null;
      row.coverage = input.coverage ?? null;
      row.visits = input.visits ?? null;
      break;
    case 'supplier':
      row.contactPerson = input.contactPerson ?? null;
      row.phone = input.phone ?? null;
      row.email = input.email ?? null;
      row.address = input.address ?? null;
      row.gstin = input.gstin ?? null;
      row.supplierType = input.supplierType ?? null;
      break;
    case 'payment-mode':
      row.paymentType = input.paymentType;
      row.currency = input.currency ?? 'INR';
      row.upiId = input.upiId ?? null;
      row.bankName = input.bankName ?? null;
      row.accountNo = input.accountNo ?? null;
      row.ifsc = input.ifsc ?? null;
      row.gateway = input.gateway ?? null;
      row.charge = input.charge ?? 0;
      row.ledgerAccount = input.ledgerAccount ?? null;
      row.instantSettlement = input.instantSettlement ?? false;
      break;
    case 'expense-for-person':
      row.phone = input.phone ?? null;
      row.reasonCategory = input.reasonCategory ?? null;
      break;
    default:
      break;
  }
}

function setIfDefined(row: Partial<MasterEntity>, key: string, value: unknown): void {
  if (value !== undefined) {
    row[key] = value;
  }
}

function applyUpdateExtras(
  kind: MasterExtraKind,
  patch: Partial<MasterEntity>,
  input: UpdateMasterInput,
): void {
  switch (kind) {
    case 'location':
      setIfDefined(patch, 'mainAreas', input.mainAreas);
      break;
    case 'lead-source':
      setIfDefined(patch, 'referencePerson', input.referencePerson);
      setIfDefined(patch, 'referencePhone', input.referencePhone);
      break;
    case 'product-category':
      setIfDefined(patch, 'hsn', input.hsn);
      setIfDefined(patch, 'taxId', input.taxId);
      break;
    case 'service-type':
      setIfDefined(patch, 'price', input.price);
      break;
    case 'tax':
      setIfDefined(patch, 'rate', input.rate);
      setIfDefined(patch, 'cgst', input.cgst);
      setIfDefined(patch, 'sgst', input.sgst);
      setIfDefined(patch, 'igst', input.igst);
      break;
    case 'product':
      setIfDefined(patch, 'sku', input.sku);
      setIfDefined(patch, 'brandId', input.brandId);
      setIfDefined(patch, 'categoryId', input.categoryId);
      setIfDefined(patch, 'colorId', input.colorId);
      setIfDefined(patch, 'mrp', input.mrp);
      setIfDefined(patch, 'sellPrice', input.sellPrice);
      setIfDefined(patch, 'cost', input.cost);
      setIfDefined(patch, 'taxId', input.taxId);
      setIfDefined(patch, 'hsn', input.hsn);
      setIfDefined(patch, 'unitId', input.unitId);
      setIfDefined(patch, 'stock', input.stock);
      setIfDefined(patch, 'reorderLevel', input.reorderLevel);
      setIfDefined(patch, 'negativeStockAllowed', input.negativeStockAllowed);
      setIfDefined(patch, 'specs', input.specs);
      setIfDefined(patch, 'spares', input.spares);
      setIfDefined(patch, 'warrantyMonths', input.warrantyMonths);
      setIfDefined(patch, 'installationRequired', input.installationRequired);
      setIfDefined(patch, 'serviceRequired', input.serviceRequired);
      setIfDefined(patch, 'warrantyTypeId', input.warrantyTypeId);
      setIfDefined(patch, 'warrantyId', input.warrantyId);
      setIfDefined(patch, 'barcodeOption', input.barcodeOption);
      if (input.barcode !== undefined || input.barcodeOption === 'auto') {
        const resolved = resolveBarcodeValue(input.barcodeOption, input.barcode);
        if (resolved !== null || input.barcode !== undefined) {
          patch.barcode = resolved;
        }
      }
      setIfDefined(patch, 'referralCommissionEnabled', input.referralCommissionEnabled);
      setIfDefined(patch, 'referralRewardType', input.referralRewardType);
      setIfDefined(patch, 'referralRewardValue', input.referralRewardValue);
      break;
    case 'spare-part':
      setIfDefined(patch, 'sku', input.sku);
      setIfDefined(patch, 'brandId', input.brandId);
      setIfDefined(patch, 'categoryId', input.categoryId);
      setIfDefined(patch, 'colorId', input.colorId);
      setIfDefined(patch, 'mrp', input.mrp);
      setIfDefined(patch, 'sellPrice', input.sellPrice);
      setIfDefined(patch, 'cost', input.cost);
      setIfDefined(patch, 'stock', input.stock);
      setIfDefined(patch, 'reorderLevel', input.reorderLevel);
      setIfDefined(patch, 'negativeStockAllowed', input.negativeStockAllowed);
      setIfDefined(patch, 'unitId', input.unitId);
      setIfDefined(patch, 'taxId', input.taxId);
      setIfDefined(patch, 'hsn', input.hsn);
      setIfDefined(patch, 'barcodeOption', input.barcodeOption);
      if (input.barcode !== undefined || input.barcodeOption === 'auto') {
        const resolved = resolveBarcodeValue(input.barcodeOption, input.barcode);
        if (resolved !== null || input.barcode !== undefined) {
          patch.barcode = resolved;
        }
      }
      setIfDefined(patch, 'specs', input.specs);
      setIfDefined(patch, 'renewalMonths', input.renewalMonths);
      setIfDefined(patch, 'renewalType', input.renewalType);
      break;
    case 'product-category':
      setIfDefined(patch, 'hsn', input.hsn);
      break;
    case 'amc-plan':
      setIfDefined(patch, 'visits', input.visits);
      setIfDefined(patch, 'price', input.price);
      setIfDefined(patch, 'coverage', input.coverage);
      setIfDefined(patch, 'validityMonths', input.validityMonths);
      setIfDefined(patch, 'includeUnderWarranty', input.includeUnderWarranty);
      break;
    case 'warranty':
      setIfDefined(patch, 'duration', input.duration);
      setIfDefined(patch, 'coverage', input.coverage);
      setIfDefined(patch, 'visits', input.visits);
      break;
    case 'supplier':
      setIfDefined(patch, 'contactPerson', input.contactPerson);
      setIfDefined(patch, 'phone', input.phone);
      setIfDefined(patch, 'email', input.email);
      setIfDefined(patch, 'address', input.address);
      setIfDefined(patch, 'gstin', input.gstin);
      setIfDefined(patch, 'supplierType', input.supplierType);
      break;
    case 'payment-mode':
      setIfDefined(patch, 'paymentType', input.paymentType);
      setIfDefined(patch, 'currency', input.currency);
      setIfDefined(patch, 'upiId', input.upiId);
      setIfDefined(patch, 'bankName', input.bankName);
      setIfDefined(patch, 'accountNo', input.accountNo);
      setIfDefined(patch, 'ifsc', input.ifsc);
      setIfDefined(patch, 'gateway', input.gateway);
      setIfDefined(patch, 'charge', input.charge);
      setIfDefined(patch, 'ledgerAccount', input.ledgerAccount);
      setIfDefined(patch, 'instantSettlement', input.instantSettlement);
      break;
    case 'expense-for-person':
      setIfDefined(patch, 'phone', input.phone);
      setIfDefined(patch, 'reasonCategory', input.reasonCategory);
      break;
    default:
      break;
  }
}

export function buildCreateRow(
  config: MasterResourceConfig,
  organizationId: string,
  userId: string,
  now: number,
  input: CreateMasterInput,
  code: string,
): Partial<MasterEntity> {
  const row: Partial<MasterEntity> = {
    organizationId,
    code,
    name: input.name,
    description: input.description ?? null,
    isActive: input.isActive ?? true,
    createdDate: now,
    updatedDate: now,
    createdBy: userId,
    updatedBy: userId,
  };
  if (config.hasDisplayOrder) {
    row.displayOrder = input.displayOrder ?? 0;
  }
  if (config.hasColor) {
    row.color = input.color ?? null;
  }
  if (config.hasIsDefault) {
    row.isDefault = input.isDefault ?? false;
  }
  applyCreateExtras(config.extraKind, row, input);
  return row;
}

export function buildUpdatePatch(
  config: MasterResourceConfig,
  userId: string,
  input: UpdateMasterInput,
): Partial<MasterEntity> {
  const patch: Partial<MasterEntity> = { updatedBy: userId };
  if (input.name !== undefined) patch.name = input.name;
  if (input.description !== undefined) patch.description = input.description;
  if (config.hasDisplayOrder && input.displayOrder !== undefined) {
    patch.displayOrder = input.displayOrder;
  }
  if (config.hasColor && input.color !== undefined) {
    patch.color = input.color;
  }
  if (config.hasIsDefault && input.isDefault !== undefined) {
    patch.isDefault = input.isDefault;
  }
  if (input.isActive !== undefined) patch.isActive = input.isActive;
  applyUpdateExtras(config.extraKind, patch, input);
  return patch;
}
