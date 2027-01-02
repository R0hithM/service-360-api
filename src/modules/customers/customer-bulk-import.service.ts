import { Service } from 'typedi';
import type { EntityManager } from 'typeorm';
import { z } from 'zod';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { LeadSource } from '../../models/entities/lead-source';
import { Location } from '../../models/entities/location';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { CustomerCategory, CustomerTag, CustomerType } from '../../models/entities/simple-masters';
import { unixSeconds } from '../../utils/unix-time';
import {
  DEFAULT_IMPORT_SOURCE,
  IMPORT_BATCH_SIZE,
  chunkArray,
  cleanCsvText,
  normalizeLookupKey,
  normalizeOptionalPhone,
  parseGstinAndPan,
  parseIstDateToEpochSeconds,
  sanitizePincode,
} from '../imports/csv-import.utils';

const CUSTOMER_CODE_PREFIX = 'CUS';
const CUSTOMER_TABLE = 'customers';

export const customerBulkImportRowSchema = z.object({
  rowNum: z.number().int().positive(),
  externalRef: z.string().max(120).optional().nullable(),
  segment: z.string().max(20).optional().nullable(),
  name: z.string().max(255).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  altPhone: z.string().max(50).optional().nullable(),
  email: z.string().max(255).optional().nullable(),
  gstin: z.string().max(40).optional().nullable(),
  customerType: z.string().max(120).optional().nullable(),
  customerCategory: z.string().max(120).optional().nullable(),
  customerTag: z.string().max(120).optional().nullable(),
  zone: z.string().max(150).optional().nullable(),
  mainArea: z.string().max(200).optional().nullable(),
  leadSource: z.string().max(150).optional().nullable(),
  address: z.string().max(2000).optional().nullable(),
  city: z.string().max(150).optional().nullable(),
  pincode: z.string().max(30).optional().nullable(),
  mapLink: z.string().max(1000).optional().nullable(),
  earliestStartDate: z.string().max(50).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

export const customerBulkImportBodySchema = z.object({
  mode: z.enum(['dry_run', 'commit']),
  importSource: z.string().trim().min(1).max(50).optional(),
  rows: z.array(customerBulkImportRowSchema).min(1).max(5000),
});

export type CustomerBulkImportRow = z.infer<typeof customerBulkImportRowSchema>;
export type CustomerBulkImportBody = z.infer<typeof customerBulkImportBodySchema>;

export interface BulkImportRowError {
  rowNum: number;
  externalRef: string | null;
  name: string | null;
  phone: string | null;
  reason: string;
}

export interface CustomerBulkImportResult {
  mode: 'dry_run' | 'commit';
  total: number;
  toInsert: number;
  toUpdate: number;
  inserted: number;
  updated: number;
  skipped: number;
  errors: BulkImportRowError[];
}

interface ResolvedCustomerRow {
  rowNum: number;
  action: 'insert' | 'update';
  existingId: string | null;
  externalRef: string | null;
  name: string;
  phone: string;
  whatsapp: string | null;
  email: string | null;
  customerSegment: 'B2B' | 'B2C';
  gstin: string | null;
  pan: string | null;
  customerTypeId: string | null;
  customerCategoryId: string | null;
  customerTagId: string | null;
  zoneId: string | null;
  mainArea: string | null;
  customerSourceId: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  mapLink: string | null;
  notes: string | null;
  createdDate: number;
}

@Service()
export class CustomerBulkImportService {
  async run(
    organizationId: string,
    actorUserId: string,
    body: CustomerBulkImportBody,
  ): Promise<CustomerBulkImportResult> {
    const now = unixSeconds();
    const importSource = cleanCsvText(body.importSource) ?? DEFAULT_IMPORT_SOURCE;

    // 1. Load all org-scoped master lookup tables once (zero N+1 queries).
    const [zones, types, categories, tags, sources, existingCustomers] = await Promise.all([
      dbConfig.getRepository(Location).find({
        where: { organizationId, isActive: true },
        select: { locationId: true, name: true, mainAreas: true },
      }),
      dbConfig.getRepository(CustomerType).find({
        where: { organizationId, isActive: true },
        select: { customerTypeId: true, name: true },
      }),
      dbConfig.getRepository(CustomerCategory).find({
        where: { organizationId, isActive: true },
        select: { customerCategoryId: true, name: true },
      }),
      dbConfig.getRepository(CustomerTag).find({
        where: { organizationId, isActive: true },
        select: { customerTagId: true, name: true },
      }),
      dbConfig.getRepository(LeadSource).find({
        where: { organizationId, isActive: true },
        select: { leadSourceId: true, name: true },
      }),
      dbConfig.query(
        `SELECT customer_id AS "customerId", external_ref AS "externalRef", phone, LOWER(TRIM(name)) AS "normName"
         FROM customers
         WHERE organization_id = $1 AND is_deleted = FALSE`,
        [organizationId],
      ) as Promise<
        Array<{ customerId: string; externalRef: string | null; phone: string; normName: string }>
      >,
    ]);

    const zoneMap = new Map<string, { id: string; areas: Map<string, string> }>();
    for (const z of zones) {
      const areaMap = new Map<string, string>();
      if (Array.isArray(z.mainAreas)) {
        for (const a of z.mainAreas) {
          const clean = cleanCsvText(a);
          if (clean) areaMap.set(normalizeLookupKey(clean), clean);
        }
      }
      zoneMap.set(normalizeLookupKey(z.name), { id: z.locationId, areas: areaMap });
    }

    const typeMap = new Map(types.map((t) => [normalizeLookupKey(t.name), t.customerTypeId]));
    const categoryMap = new Map(
      categories.map((c) => [normalizeLookupKey(c.name), c.customerCategoryId]),
    );
    const tagMap = new Map(tags.map((t) => [normalizeLookupKey(t.name), t.customerTagId]));
    const sourceMap = new Map(sources.map((s) => [normalizeLookupKey(s.name), s.leadSourceId]));

    const byExternalRef = new Map<string, string>();
    const byPhoneName = new Map<string, string>();
    for (const c of existingCustomers) {
      if (c.externalRef) byExternalRef.set(c.externalRef.trim(), c.customerId);
      const normPhone = normalizeOptionalPhone(c.phone);
      if (normPhone && c.normName) byPhoneName.set(`${normPhone}::${c.normName}`, c.customerId);
    }

    const seenBatchExternalRefs = new Set<string>();
    const resolved: ResolvedCustomerRow[] = [];
    const errors: BulkImportRowError[] = [];

    for (const row of body.rows) {
      const rowErrors: string[] = [];
      const externalRef = cleanCsvText(row.externalRef);
      const name = cleanCsvText(row.name);
      const phone = normalizeOptionalPhone(row.phone);
      const whatsapp = normalizeOptionalPhone(row.altPhone);
      const email = cleanCsvText(row.email);
      const rawZone = cleanCsvText(row.zone);
      const rawMainArea = cleanCsvText(row.mainArea);
      const rawType = cleanCsvText(row.customerType);
      const rawCategory = cleanCsvText(row.customerCategory);
      const rawTag = cleanCsvText(row.customerTag);
      const rawSource = cleanCsvText(row.leadSource);
      const rawSeg = normalizeLookupKey(row.segment);

      if (!name) rowErrors.push('Customer Name is required');
      if (!phone) rowErrors.push('Valid 10-digit Phone Number is required');

      if (externalRef) {
        if (seenBatchExternalRefs.has(externalRef)) {
          rowErrors.push(`Duplicate External Key "${externalRef}" inside uploaded file`);
        } else {
          seenBatchExternalRefs.add(externalRef);
        }
      }

      const pincodeRes = sanitizePincode(row.pincode);
      if (pincodeRes.invalid) {
        rowErrors.push(`Invalid Pincode "${cleanCsvText(row.pincode)}" (must be 6 digits)`);
      }

      let zoneId: string | null = null;
      let mainArea: string | null = null;
      if (rawZone) {
        const matchedZone = zoneMap.get(normalizeLookupKey(rawZone));
        if (!matchedZone) {
          rowErrors.push(`Zone "${rawZone}" not found in Masters`);
        } else {
          zoneId = matchedZone.id;
          if (rawMainArea) {
            const matchedArea = matchedZone.areas.get(normalizeLookupKey(rawMainArea));
            if (!matchedArea) {
              rowErrors.push(`Main Area "${rawMainArea}" not found under Zone "${rawZone}"`);
            } else {
              mainArea = matchedArea;
            }
          }
        }
      } else if (rawMainArea) {
        rowErrors.push(`Zone is required when Main Area "${rawMainArea}" is provided`);
      }

      let customerTypeId: string | null = null;
      if (rawType) {
        customerTypeId = typeMap.get(normalizeLookupKey(rawType)) ?? null;
        if (!customerTypeId) rowErrors.push(`Customer Type "${rawType}" not found in Masters`);
      }

      let customerCategoryId: string | null = null;
      if (rawCategory) {
        customerCategoryId = categoryMap.get(normalizeLookupKey(rawCategory)) ?? null;
        if (!customerCategoryId) {
          rowErrors.push(`Customer Category "${rawCategory}" not found in Masters`);
        }
      }

      let customerTagId: string | null = null;
      if (rawTag) {
        customerTagId = tagMap.get(normalizeLookupKey(rawTag)) ?? null;
        if (!customerTagId) rowErrors.push(`Customer Tag "${rawTag}" not found in Masters`);
      }

      let customerSourceId: string | null = null;
      if (rawSource) {
        customerSourceId = sourceMap.get(normalizeLookupKey(rawSource)) ?? null;
        if (!customerSourceId) {
          rowErrors.push(`Lead / Reference Source "${rawSource}" not found in Masters`);
        }
      }

      const rawStartDate = cleanCsvText(row.earliestStartDate);
      let createdDate = now;
      if (rawStartDate) {
        const parsedEpoch = parseIstDateToEpochSeconds(rawStartDate);
        if (parsedEpoch === null) {
          rowErrors.push(`Invalid Earliest Start Date "${rawStartDate}" (use YYYY-MM-DD)`);
        } else {
          createdDate = parsedEpoch;
        }
      }

      if (rowErrors.length > 0) {
        errors.push({
          rowNum: row.rowNum,
          externalRef,
          name,
          phone: cleanCsvText(row.phone),
          reason: rowErrors.join('; '),
        });
        continue;
      }

      const { gstin, pan } = parseGstinAndPan(row.gstin);
      const customerSegment: 'B2B' | 'B2C' =
        rawSeg === 'b2b' || (!rawSeg && gstin && pan) ? 'B2B' : 'B2C';

      const normName = name!.trim().toLowerCase();
      const existingId =
        (externalRef ? byExternalRef.get(externalRef) : undefined) ??
        byPhoneName.get(`${phone!}::${normName}`) ??
        null;

      resolved.push({
        rowNum: row.rowNum,
        action: existingId ? 'update' : 'insert',
        existingId,
        externalRef,
        name: name!,
        phone: phone!,
        whatsapp,
        email,
        customerSegment,
        gstin,
        pan,
        customerTypeId,
        customerCategoryId,
        customerTagId,
        zoneId,
        mainArea,
        customerSourceId,
        address: cleanCsvText(row.address),
        city: cleanCsvText(row.city),
        pincode: pincodeRes.pincode,
        mapLink: cleanCsvText(row.mapLink),
        notes: cleanCsvText(row.notes),
        createdDate,
      });
    }

    const toInsert = resolved.filter((r) => r.action === 'insert').length;
    const toUpdate = resolved.filter((r) => r.action === 'update').length;

    if (body.mode === 'dry_run') {
      return {
        mode: 'dry_run',
        total: body.rows.length,
        toInsert,
        toUpdate,
        inserted: 0,
        updated: 0,
        skipped: errors.length,
        errors,
      };
    }

    let inserted = 0;
    let updated = 0;

    for (const chunk of chunkArray(resolved, IMPORT_BATCH_SIZE)) {
      await dbConfig.transaction(async (manager) => {
        const inserts = chunk.filter((r) => r.action === 'insert');
        const updates = chunk.filter((r) => r.action === 'update' && r.existingId);

        let codes: string[] = [];
        if (inserts.length > 0) {
          codes = await this.allocateCustomerCodeBatch(
            manager,
            organizationId,
            inserts.length,
            now,
          );
        }

        const repo = manager.getRepository(Customer);

        if (inserts.length > 0) {
          const entities = inserts.map((r, idx) =>
            repo.create({
              organizationId,
              code: codes[idx],
              name: r.name,
              phone: r.phone,
              whatsapp: r.whatsapp,
              email: r.email,
              customerSegment: r.customerSegment,
              gstin: r.gstin,
              pan: r.pan,
              customerTypeId: r.customerTypeId,
              customerCategoryId: r.customerCategoryId,
              customerTagId: r.customerTagId,
              zoneId: r.zoneId,
              mainArea: r.mainArea,
              customerSourceId: r.customerSourceId,
              customerSourceType: 'lead_source',
              address: r.address,
              city: r.city,
              pincode: r.pincode,
              mapLink: r.mapLink,
              notes: r.notes,
              status: 'Active',
              isGuest: false,
              isDeleted: false,
              importSource,
              externalRef: r.externalRef,
              createdDate: r.createdDate,
              updatedDate: now,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            }),
          );
          await repo.save(entities);
          inserted += entities.length;
        }

        for (const r of updates) {
          await repo.update(
            { customerId: r.existingId!, organizationId },
            {
              name: r.name,
              phone: r.phone,
              ...(r.whatsapp ? { whatsapp: r.whatsapp } : {}),
              ...(r.email ? { email: r.email } : {}),
              customerSegment: r.customerSegment,
              ...(r.gstin ? { gstin: r.gstin } : {}),
              ...(r.pan ? { pan: r.pan } : {}),
              ...(r.customerTypeId ? { customerTypeId: r.customerTypeId } : {}),
              ...(r.customerCategoryId ? { customerCategoryId: r.customerCategoryId } : {}),
              ...(r.customerTagId ? { customerTagId: r.customerTagId } : {}),
              ...(r.zoneId ? { zoneId: r.zoneId } : {}),
              ...(r.mainArea ? { mainArea: r.mainArea } : {}),
              ...(r.customerSourceId ? { customerSourceId: r.customerSourceId } : {}),
              ...(r.address ? { address: r.address } : {}),
              ...(r.city ? { city: r.city } : {}),
              ...(r.pincode ? { pincode: r.pincode } : {}),
              ...(r.mapLink ? { mapLink: r.mapLink } : {}),
              ...(r.notes ? { notes: r.notes } : {}),
              ...(r.externalRef ? { externalRef: r.externalRef } : {}),
              importSource,
              updatedDate: now,
              updatedBy: actorUserId,
            },
          );
          updated += 1;
        }
      });
    }

    return {
      mode: 'commit',
      total: body.rows.length,
      toInsert,
      toUpdate,
      inserted,
      updated,
      skipped: errors.length,
      errors,
    };
  }

  private async allocateCustomerCodeBatch(
    manager: EntityManager,
    organizationId: string,
    count: number,
    now: number,
  ): Promise<string[]> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: CUSTOMER_TABLE,
        codePrefix: CUSTOMER_CODE_PREFIX,
        lastNumber: 0,
        createdDate: now,
        updatedDate: now,
      })
      .orIgnore()
      .execute();

    const seq = await manager
      .getRepository(OrganizationCodeSequence)
      .createQueryBuilder('s')
      .setLock('pessimistic_write')
      .where('s.organizationId = :organizationId', { organizationId })
      .andWhere('s.masterTable = :masterTable', { masterTable: CUSTOMER_TABLE })
      .getOneOrFail();

    const start = seq.lastNumber + 1;
    seq.lastNumber = seq.lastNumber + count;
    seq.codePrefix = CUSTOMER_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    return Array.from({ length: count }, (_, i) => {
      const n = start + i;
      return `${CUSTOMER_CODE_PREFIX}${String(n).padStart(5, '0')}`;
    });
  }
}
