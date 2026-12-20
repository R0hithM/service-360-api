import { Service } from 'typedi';
import { In } from 'typeorm';
import { dbConfig } from '../../config/db';
import { Location } from '../../models/entities/location';
import { MasterAuditLog } from '../../models/entities/master-audit-log';
import { Brand, Color, ProductCategory, Unit } from '../../models/entities/simple-masters';
import { Tax } from '../../models/entities/tax';

/** master_audit_log row enriched with the performing user's name (null when unknown/deleted). */
export interface MasterAuditLogWithUser extends MasterAuditLog {
  performedByFullName: string | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FIELD_LABEL_MAP: Record<string, string> = {
  unit_id: 'Unit',
  unitId: 'Unit',
  tax_id: 'Tax',
  taxId: 'Tax',
  brand_id: 'Brand',
  brandId: 'Brand',
  category_id: 'Category',
  categoryId: 'Category',
  product_category_id: 'Category',
  productCategoryId: 'Category',
  color_id: 'Color',
  colorId: 'Color',
  location_id: 'Location',
  locationId: 'Location',
  sell_price: 'Sell Price',
  sellPrice: 'Sell Price',
  min_stock: 'Min Stock',
  minStock: 'Min Stock',
  is_active: 'Status',
  isActive: 'Status',
  hsn: 'HSN',
  mrp: 'MRP',
  sku: 'SKU',
  code: 'Code',
  name: 'Name',
  cost: 'Cost',
  stock: 'Stock',
  specs: 'Specifications',
  spares: 'Spare Parts',
  barcode: 'Barcode',
  description: 'Description',
};

type LookupKind = 'unit' | 'tax' | 'brand' | 'category' | 'color' | 'location';

const FIELD_LOOKUP_KIND: Record<string, LookupKind> = {
  unit_id: 'unit',
  unitId: 'unit',
  tax_id: 'tax',
  taxId: 'tax',
  brand_id: 'brand',
  brandId: 'brand',
  category_id: 'category',
  categoryId: 'category',
  product_category_id: 'category',
  productCategoryId: 'category',
  color_id: 'color',
  colorId: 'color',
  location_id: 'location',
  locationId: 'location',
};

function formatAuditFieldValue(
  field: string,
  val: unknown,
  lookups: Record<LookupKind, Map<string, string>>,
): unknown {
  if (val === null || val === undefined || val === '') return val;

  const lookupKind = FIELD_LOOKUP_KIND[field];
  if (lookupKind && typeof val === 'string' && UUID_RE.test(val)) {
    return lookups[lookupKind].get(val) ?? val;
  }

  if (field === 'is_active' || field === 'isActive') {
    if (val === true) return 'Active';
    if (val === false) return 'Inactive';
  }

  if (Array.isArray(val)) {
    if (val.length === 0) return 'None';
    return val
      .map((entry) => {
        if (entry && typeof entry === 'object') {
          const obj = entry as Record<string, unknown>;
          return String(obj.name ?? obj.label ?? obj.title ?? obj.code ?? JSON.stringify(obj));
        }
        return String(entry);
      })
      .join(', ');
  }

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('code' in obj || 'gst' in obj || 'chapter' in obj) {
      const parts: string[] = [];
      if (obj.code) parts.push(`HSN ${String(obj.code)}`);
      if (obj.gst !== undefined && obj.gst !== null) parts.push(`GST ${String(obj.gst)}%`);
      if (obj.chapter) parts.push(`Ch. ${String(obj.chapter)}`);
      if (parts.length > 0) return parts.join(' · ');
    }
    if ('name' in obj && obj.name) return String(obj.name);
    if ('label' in obj && obj.label) return String(obj.label);
    const entries = Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== '');
    if (entries.length === 0) return null;
    return entries.map(([k, v]) => `${k}: ${String(v)}`).join(', ');
  }

  return val;
}

@Service()
export class MasterAuditRepository {
  private async loadLookupMaps(
    organizationId: string,
    rawChangesList: unknown[],
  ): Promise<Record<LookupKind, Map<string, string>>> {
    const idsByKind: Record<LookupKind, Set<string>> = {
      unit: new Set(),
      tax: new Set(),
      brand: new Set(),
      category: new Set(),
      color: new Set(),
      location: new Set(),
    };

    for (const changes of rawChangesList) {
      if (!changes || typeof changes !== 'object' || Array.isArray(changes)) continue;
      for (const [field, diff] of Object.entries(changes as Record<string, unknown>)) {
        const kind = FIELD_LOOKUP_KIND[field];
        if (!kind) continue;
        if (diff && typeof diff === 'object' && !Array.isArray(diff)) {
          const d = diff as Record<string, unknown>;
          if (typeof d.old === 'string' && UUID_RE.test(d.old)) idsByKind[kind].add(d.old);
          if (typeof d.new === 'string' && UUID_RE.test(d.new)) idsByKind[kind].add(d.new);
        } else if (typeof diff === 'string' && UUID_RE.test(diff)) {
          idsByKind[kind].add(diff);
        }
      }
    }

    const lookups: Record<LookupKind, Map<string, string>> = {
      unit: new Map(),
      tax: new Map(),
      brand: new Map(),
      category: new Map(),
      color: new Map(),
      location: new Map(),
    };

    const tasks: Promise<void>[] = [];

    if (idsByKind.unit.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(Unit)
          .find({ where: { organizationId, unitId: In(Array.from(idsByKind.unit)) } })
          .then((items) => {
            for (const item of items) lookups.unit.set(item.unitId, item.name);
          }),
      );
    }

    if (idsByKind.tax.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(Tax)
          .find({ where: { organizationId, taxId: In(Array.from(idsByKind.tax)) } })
          .then((items) => {
            for (const item of items) {
              lookups.tax.set(item.taxId, `${item.name} (${item.rate}%)`);
            }
          }),
      );
    }

    if (idsByKind.brand.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(Brand)
          .find({ where: { organizationId, brandId: In(Array.from(idsByKind.brand)) } })
          .then((items) => {
            for (const item of items) lookups.brand.set(item.brandId, item.name);
          }),
      );
    }

    if (idsByKind.category.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(ProductCategory)
          .find({
            where: { organizationId, productCategoryId: In(Array.from(idsByKind.category)) },
          })
          .then((items) => {
            for (const item of items) lookups.category.set(item.productCategoryId, item.name);
          }),
      );
    }

    if (idsByKind.color.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(Color)
          .find({ where: { organizationId, colorId: In(Array.from(idsByKind.color)) } })
          .then((items) => {
            for (const item of items) lookups.color.set(item.colorId, item.name);
          }),
      );
    }

    if (idsByKind.location.size > 0) {
      tasks.push(
        dbConfig
          .getRepository(Location)
          .find({ where: { organizationId, locationId: In(Array.from(idsByKind.location)) } })
          .then((items) => {
            for (const item of items) lookups.location.set(item.locationId, item.name);
          }),
      );
    }

    await Promise.all(tasks);
    return lookups;
  }

  private humanizeFieldChanges(
    rawChanges: unknown,
    lookups: Record<LookupKind, Map<string, string>>,
  ): MasterAuditLog['fieldChanges'] {
    if (!rawChanges || typeof rawChanges !== 'object' || Array.isArray(rawChanges)) {
      return (rawChanges ?? null) as MasterAuditLog['fieldChanges'];
    }

    const result: Record<string, { old?: unknown; new?: unknown } | unknown> = {};
    for (const [field, diff] of Object.entries(rawChanges as Record<string, unknown>)) {
      const label = FIELD_LABEL_MAP[field] ?? field;
      if (diff && typeof diff === 'object' && !Array.isArray(diff) && ('old' in diff || 'new' in diff)) {
        const d = diff as { old?: unknown; new?: unknown };
        result[label] = {
          ...(d.old !== undefined ? { old: formatAuditFieldValue(field, d.old, lookups) } : {}),
          ...(d.new !== undefined ? { new: formatAuditFieldValue(field, d.new, lookups) } : {}),
        };
      } else {
        result[label] = formatAuditFieldValue(field, diff, lookups);
      }
    }
    return result as MasterAuditLog['fieldChanges'];
  }

  async listByRecord(
    organizationId: string,
    masterTable: string,
    recordId: string,
  ): Promise<MasterAuditLogWithUser[]> {
    const rows = await dbConfig
      .getRepository(MasterAuditLog)
      .createQueryBuilder('a')
      .select([
        'a.audit_id AS audit_id',
        'a.organization_id AS organization_id',
        'a.master_table AS master_table',
        'a.record_id AS record_id',
        'a.action AS action',
        'a.field_changes AS field_changes',
        'a.performed_by AS performed_by',
        'a.performed_date AS performed_date',
      ])
      .leftJoin('users', 'u', 'u.user_id = a.performed_by')
      .addSelect('u.full_name AS performed_by_full_name')
      .where('a.organization_id = :organizationId', { organizationId })
      .andWhere('a.master_table = :masterTable', { masterTable })
      .andWhere('a.record_id = :recordId', { recordId })
      .orderBy('a.performed_date', 'DESC')
      .getRawMany<{
        audit_id: string;
        organization_id: string;
        master_table: string;
        record_id: string;
        action: 'INSERT' | 'UPDATE' | 'DELETE';
        field_changes: unknown;
        performed_by: string | null;
        performed_date: string | number;
        performed_by_full_name: string | null;
      }>();

    const lookups = await this.loadLookupMaps(
      organizationId,
      rows.map((r) => r.field_changes),
    );

    return rows.map((r) => ({
      auditId: r.audit_id,
      organizationId: r.organization_id,
      masterTable: r.master_table,
      recordId: r.record_id,
      action: r.action,
      fieldChanges: this.humanizeFieldChanges(r.field_changes, lookups),
      performedBy: r.performed_by ?? null,
      performedDate: Number(r.performed_date),
      performedByFullName: r.performed_by_full_name ?? null,
    }));
  }
}
