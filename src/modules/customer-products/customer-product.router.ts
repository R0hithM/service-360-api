import { Router, Request, Response, NextFunction } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { unixSeconds } from '../../utils/unix-time';
import { CustomerProductController } from './customer-product.controller';
import { CustomerProductService } from './customer-product.service';
import { z } from 'zod';
import {
  customerProductSchemas,
  ListCustomerProductsQuery,
  ServiceScheduleQuery,
} from './customer-product.schema';

const customerProductController = Container.get(CustomerProductController);
const customerProductsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

const LATEST_AMC_LATERAL_JOIN = `
  LEFT JOIN LATERAL (
    SELECT
      c.contract_number,
      p.name AS plan_name,
      p.coverage AS plan_coverage,
      COALESCE(p.validity_months, 12)::int AS validity_months,
      COALESCE(c.total_visits, p.visits, 0)::int AS total_visits,
      (
        SELECT COUNT(*)::int
        FROM amc_service_visits v
        WHERE v.amc_contract_id = c.amc_contract_id
          AND v.status = 'Completed'
          AND v.is_deleted = FALSE
      ) AS completed_visits,
      c.status,
      c.start_date,
      c.end_date
    FROM customer_amc_contracts c
    LEFT JOIN amc_plans p ON p.amc_plan_id = c.amc_plan_id
    WHERE c.organization_id = cp.organization_id
      AND c.customer_product_id = cp.customer_product_id
      AND c.is_deleted = FALSE
    ORDER BY
      CASE WHEN c.status IN ('Active', 'Expiring', 'Scheduled') THEN 0 ELSE 1 END,
      c.end_date DESC NULLS LAST
    LIMIT 1
  ) amc ON TRUE
`;

// POST /api/customer-products — register/add a product
customerProductsRouter.post(
  '/',
  validate({ body: customerProductSchemas.create }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.createCustomerProduct(
        req.body,
        organizationId,
        userId
      );
      res.status(201).json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.create', error));
    }
  }
);

// GET /api/customer-products — paginated list
customerProductsRouter.get(
  '/',
  validate({ query: customerProductSchemas.list }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListCustomerProductsQuery;
      const result = await customerProductController.listCustomerProducts(
        query.page,
        query.limit,
        query.customerId,
        query.productType,
        query.search,
        query.status,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.list', error));
    }
  }
);

// GET /api/customer-products/generate-serial — atomically generate a unique serial code for this organization
customerProductsRouter.get(
  '/generate-serial',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const rawPrefix = typeof req.query.prefix === 'string' ? req.query.prefix.trim() : '';
      const cleanPrefix =
        rawPrefix
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 6) || 'SN';
      const dateTag = new Date().toISOString().slice(2, 10).replace(/-/g, '');

      const generated = await dbConfig.transaction(async (manager) => {
        const now = unixSeconds();
        const masterTable = 'customer_product_serials';

        await manager
          .createQueryBuilder()
          .insert()
          .into(OrganizationCodeSequence)
          .values({
            organizationId,
            masterTable,
            codePrefix: 'SN-',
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
          .andWhere('s.masterTable = :masterTable', { masterTable })
          .getOneOrFail();

        let nextNumber = seq.lastNumber;
        let candidate = '';
        for (let attempt = 0; attempt < 25; attempt++) {
          nextNumber += 1;
          candidate = `${cleanPrefix}-${dateTag}-${String(nextNumber).padStart(4, '0')}`;
          const existing = await manager.query(
            `SELECT 1 FROM customer_products WHERE organization_id = $1 AND LOWER(serial_number) = LOWER($2) AND is_deleted = FALSE LIMIT 1`,
            [organizationId, candidate],
          );
          if (!Array.isArray(existing) || existing.length === 0) {
            break;
          }
        }

        seq.lastNumber = nextNumber;
        seq.updatedDate = now;
        await manager.save(seq);
        return candidate;
      });

      res.json({ serialNumber: generated });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.generateSerial', error));
    }
  },
);

// GET /api/customer-products/service-schedule — product-level service tracking & due schedule
customerProductsRouter.get(
  '/service-schedule',
  validate({ query: customerProductSchemas.serviceSchedule }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ServiceScheduleQuery;
      const result = await customerProductController.getServiceSchedule(
        query.tab,
        query.search,
        query.zoneId,
        query.area,
        query.productName,
        query.categoryId,
        query.customerTypeId,
        query.duePeriod,
        query.fromDate,
        query.toDate,
        query.page,
        query.limit,
        query.exportAll,
        organizationId,
        query.productCategoryId,
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.serviceSchedule', error));
    }
  },
);

// GET /api/customer-products/customer/:customerId/summary — lightweight product cards + AMC badge for Customer Profile Products tab
customerProductsRouter.get(
  '/customer/:customerId/summary',
  validate({ params: customerProductSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { customerId } = req.params;
      const rows = (await dbConfig.query(
        `SELECT
           cp.customer_product_id AS id,
           cp.customer_id AS "customerId",
           cp.product_id AS "productId",
           COALESCE(cp.category_id, p.category_id) AS "categoryId",
           cp.product_type AS "productType",
           cp.product_name AS "productName",
           pc.name AS "productCategoryName",
           COALESCE(NULLIF(TRIM(cp.brand), ''), b.name) AS brand,
           cp.model_name AS "modelName",
           cp.sku,
           cp.serial_number AS "serialNumber",
           COALESCE(cp.quantity, 1)::int AS quantity,
           COALESCE(cp.price, 0)::numeric AS price,
           cp.invoice_number AS "invoiceNumber",
           cp.purchase_date AS "purchaseDate",
           cp.purchase_year AS "purchaseYear",
           COALESCE(prod_media.url, NULLIF(cp.image_url, '')) AS "imageUrl",
           cp.installed_image_url AS "installedImageUrl",
           COALESCE(cp.installation_required, FALSE) AS "installationRequired",
           cp.installation_status AS "installationStatus",
           cp.installation_date AS "installationDate",
           cp.installation_time_slot AS "installationTimeSlot",
           cp.installation_technician_id AS "installationTechnicianId",
           cp.installation_technician_name AS "installationTechnicianName",
           cp.installation_note AS "installationNote",
           cp.notes,
           inst_srv.closure_timestamp AS "installationCompletedAt",
           inst_srv.approval_status AS "installationApprovalStatus",
           cp.registration_status AS "registrationStatus",
           cp.warranty_code AS "warrantyCode",
           cp.warranty_timeline AS "warrantyTimeline",
           cp.warranty_start_date AS "warrantyStartDate",
           cp.warranty_end_date AS "warrantyEndDate",
           cp.first_service_date AS "firstServiceDate",
           cp.next_service_date AS "nextServiceDate",
           cp.last_completed_service_date AS "lastCompletedServiceDate",
           cp.service_interval_months AS "serviceIntervalMonths",
           last_srv.last_service_date AS "lastServiceDate",
           open_srv.open_service_date AS "openServiceDate",
           amc.status AS "amcStatus",
           amc.plan_name AS "amcPlanName",
           amc.plan_coverage AS "amcPlanCoverage",
           amc.contract_number AS "amcContractNumber",
           amc.start_date AS "amcStartDate",
           amc.end_date AS "amcEndDate",
           COALESCE(amc.total_visits, 0)::int AS "amcTotalVisits",
           COALESCE(amc.completed_visits, 0)::int AS "amcCompletedVisits",
           amc.validity_months AS "amcValidityMonths"
         FROM customer_products cp
         LEFT JOIN products p ON p.product_id = cp.product_id
         LEFT JOIN brands b ON b.brand_id = p.brand_id
         LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
         ${LATEST_AMC_LATERAL_JOIN}
         LEFT JOIN LATERAL (
           SELECT ma.url
           FROM media_assets ma
           WHERE ma.organization_id = cp.organization_id
             AND ma.entity_type = 'product'
             AND ma.entity_id = cp.product_id
             AND ma.is_deleted = FALSE
           ORDER BY ma.is_primary DESC, ma.sort_order ASC, ma.created_date ASC
           LIMIT 1
         ) prod_media ON cp.product_id IS NOT NULL
         LEFT JOIN LATERAL (
           SELECT LEFT(COALESCE(csr.completed_date, csr.scheduled_date), 10) AS last_service_date
           FROM customer_service_requests csr
           WHERE csr.organization_id = cp.organization_id
             AND csr.customer_product_id = cp.customer_product_id
             AND csr.is_deleted = FALSE
             AND csr.status = 'Completed'
             AND COALESCE(csr.completed_date, csr.scheduled_date) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
           ORDER BY LEFT(COALESCE(csr.completed_date, csr.scheduled_date), 10) DESC
           LIMIT 1
         ) last_srv ON TRUE
         LEFT JOIN LATERAL (
           SELECT LEFT(csr.scheduled_date, 10) AS open_service_date
           FROM customer_service_requests csr
           WHERE csr.organization_id = cp.organization_id
             AND csr.customer_product_id = cp.customer_product_id
             AND csr.is_deleted = FALSE
             AND csr.status IN ('Scheduled', 'Assigned', 'In Progress')
             AND csr.scheduled_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
           ORDER BY LEFT(csr.scheduled_date, 10) ASC
           LIMIT 1
         ) open_srv ON TRUE
         LEFT JOIN LATERAL (
           SELECT csr.closure_timestamp, csr.approval_status
           FROM customer_service_requests csr
           WHERE csr.organization_id = cp.organization_id
             AND csr.customer_product_id = cp.customer_product_id
             AND LOWER(TRIM(csr.service_category)) = 'installation'
             AND csr.is_deleted = FALSE
           ORDER BY csr.created_date DESC
           LIMIT 1
         ) inst_srv ON TRUE
         WHERE cp.organization_id = $1
           AND cp.customer_id = $2
           AND cp.is_deleted = FALSE
         ORDER BY cp.created_date DESC`,
        [organizationId, customerId],
      )) as Array<{
        id: string;
        customerId: string;
        productId: string | null;
        categoryId?: string | null;
        productType: string;
        productName: string;
        productCategoryName?: string | null;
        brand: string | null;
        modelName: string | null;
        sku: string | null;
        serialNumber: string | null;
        quantity: number;
        price: string | number;
        invoiceNumber: string | null;
        purchaseDate: string | null;
        purchaseYear: string | null;
        imageUrl: string | null;
        installationRequired: boolean;
        installationStatus: string | null;
        registrationStatus: string | null;
        warrantyCode: string | null;
        warrantyTimeline: string | null;
        warrantyStartDate: string | null;
        warrantyEndDate: string | null;
        firstServiceDate: string | null;
        nextServiceDate: string | null;
        lastCompletedServiceDate: string | null;
        serviceIntervalMonths: number | null;
        lastServiceDate: string | null;
        openServiceDate: string | null;
        amcStatus: string | null;
        amcPlanName: string | null;
        amcPlanCoverage: string | null;
        amcContractNumber: string | null;
        amcStartDate: string | null;
        amcEndDate: string | null;
        amcTotalVisits: number;
        amcCompletedVisits: number;
        amcValidityMonths: number | null;
      }>;

      res.json({
        success: true,
        data: rows.map((r) => ({ ...r, price: Number(r.price || 0) })),
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.summaryByCustomer', error));
    }
  }
);

// GET /api/customer-products/customer/:customerId/options — lightweight product + coverage options for service dropdowns
customerProductsRouter.get(
  '/customer/:customerId/options',
  validate({ params: customerProductSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const { customerId } = req.params;
      const rows = (await dbConfig.query(
        `SELECT
           cp.customer_product_id AS id,
           cp.product_id AS "productId",
           cp.product_name AS "productName",
           cp.serial_number AS "serialNumber",
           cp.warranty_start_date AS "warrantyStartDate",
           cp.warranty_end_date AS "warrantyEndDate",
           CASE
             WHEN COALESCE(TRIM(cp.warranty_end_date), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
             THEN
               CASE
                 WHEN SUBSTRING(TRIM(cp.warranty_end_date) FROM 1 FOR 10)::date >= CURRENT_DATE
                      AND (
                        COALESCE(TRIM(cp.warranty_start_date), '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                        OR SUBSTRING(TRIM(cp.warranty_start_date) FROM 1 FOR 10)::date <= CURRENT_DATE
                      )
                 THEN 'Active'
                 WHEN SUBSTRING(TRIM(cp.warranty_end_date) FROM 1 FOR 10)::date < CURRENT_DATE
                 THEN 'Expired'
                 ELSE NULL
               END
             ELSE NULL
           END AS "warrantyStatus",
           amc.contract_number AS "amcContractNumber",
           amc.plan_name AS "amcPlanName",
           CASE
             WHEN amc.contract_number IS NOT NULL
                  AND COALESCE(TRIM(amc.end_date), '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
             THEN
               CASE
                 WHEN SUBSTRING(TRIM(amc.end_date) FROM 1 FOR 10)::date < CURRENT_DATE
                 THEN 'Expired'
                 ELSE amc.status
               END
             ELSE amc.status
           END AS "amcStatus",
           amc.start_date AS "amcStartDate",
           amc.end_date AS "amcEndDate",
           COALESCE(amc.total_visits, 0)::int AS "amcTotalVisits",
           COALESCE(amc.completed_visits, 0)::int AS "amcCompletedVisits",
           COALESCE(w.visits, wvc.total_count, 0)::int AS "warrantyTotalVisits",
           COALESCE(wvc.completed_count, 0)::int AS "warrantyCompletedVisits",
           pc.name AS "categoryName"
         FROM customer_products cp
         LEFT JOIN products p ON p.product_id = cp.product_id
         LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
         LEFT JOIN warranties w ON w.warranty_id = p.warranty_id
         LEFT JOIN LATERAL (
           SELECT
             COUNT(*) FILTER (WHERE cws.status = 'Completed')::int AS completed_count,
             COUNT(*)::int AS total_count
           FROM customer_warranty_services cws
           WHERE cws.organization_id = cp.organization_id
             AND cws.customer_product_id = cp.customer_product_id
             AND cws.is_deleted = FALSE
         ) wvc ON TRUE
         LEFT JOIN LATERAL (
           SELECT
             c.contract_number,
             ap.name AS plan_name,
             ap.coverage AS plan_coverage,
             c.status,
             c.start_date,
             c.end_date,
             COALESCE(c.total_visits, ap.visits, 0)::int AS total_visits,
             (
               SELECT COUNT(*)::int
               FROM amc_service_visits v
               WHERE v.amc_contract_id = c.amc_contract_id
                 AND v.status = 'Completed'
                 AND v.is_deleted = FALSE
             ) AS completed_visits
           FROM customer_amc_contracts c
           LEFT JOIN amc_plans ap ON ap.amc_plan_id = c.amc_plan_id
           WHERE c.organization_id = cp.organization_id
             AND c.customer_product_id = cp.customer_product_id
             AND c.is_deleted = FALSE
           ORDER BY
             CASE WHEN c.status = 'Active' THEN 0 ELSE 1 END,
             c.end_date DESC NULLS LAST
           LIMIT 1
         ) amc ON TRUE
         WHERE cp.organization_id = $1
           AND cp.customer_id = $2
           AND cp.is_deleted = FALSE
         ORDER BY cp.created_date DESC`,
        [organizationId, customerId],
      )) as Array<{
        id: string;
        productId: string | null;
        productName: string;
        serialNumber: string | null;
        warrantyStartDate: string | null;
        warrantyEndDate: string | null;
        warrantyStatus: string | null;
        amcContractNumber: string | null;
        amcPlanName: string | null;
        amcStatus: string | null;
        amcStartDate: string | null;
        amcEndDate: string | null;
        amcTotalVisits: number;
        amcCompletedVisits: number;
        warrantyTotalVisits: number;
        warrantyCompletedVisits: number;
        categoryName: string | null;
      }>;

      res.json({ success: true, data: rows });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.optionsByCustomer', error));
    }
  }
);

// GET /api/customer-products/customer/:customerId — list by customer
customerProductsRouter.get(
  '/customer/:customerId',
  validate({ params: customerProductSchemas.customerParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerProductController.listByCustomer(
        req.params.customerId,
        organizationId
      );
      if (Array.isArray(result) && result.length > 0 && dbConfig.isInitialized) {
        const ids = result.map((r) => r.id).filter(Boolean);
        if (ids.length > 0) {
          const catRows = (await dbConfig.query(
            `SELECT
               cp.customer_product_id AS id,
               COALESCE(cp.category_id, p.category_id) AS "categoryId",
               pc.name AS "categoryName"
             FROM customer_products cp
             LEFT JOIN products p ON p.product_id = cp.product_id
             LEFT JOIN product_categories pc ON pc.product_category_id = COALESCE(cp.category_id, p.category_id)
             WHERE cp.organization_id = $1
               AND cp.customer_product_id = ANY($2::uuid[])`,
            [organizationId, ids],
          )) as Array<{ id: string; categoryId: string | null; categoryName: string | null }>;
          const catMap = new Map(catRows.map((c) => [c.id, c]));
          for (const item of result) {
            const meta = catMap.get(item.id);
            if (meta) {
              (item as unknown as Record<string, unknown>).categoryId = meta.categoryId;
              (item as unknown as Record<string, unknown>).categoryName = meta.categoryName;
              (item as unknown as Record<string, unknown>).productCategoryName = meta.categoryName;
            }
          }
        }
      }
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.listByCustomer', error));
    }
  }
);

// PATCH /api/customer-products/:id/next-service-date — manual reschedule without creating service record
customerProductsRouter.patch(
  '/:id/next-service-date',
  validate({
    params: customerProductSchemas.idParams,
    body: z.object({
      nextServiceDate: z
        .string()
        .trim()
        .regex(/^\d{4}-\d{2}-\d{2}$/, 'Next service date must be in YYYY-MM-DD format'),
      reason: z.string().trim().max(500).optional().nullable(),
    }),
  }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId, email } = currentUser(res);
      const service = Container.get(CustomerProductService);
      const result = await service.updateNextServiceDate(
        organizationId,
        req.params.id,
        req.body,
        userId,
        email ?? null,
      );
      res.json({ success: true, data: result });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.updateNextServiceDate', error));
    }
  },
);

// GET /api/customer-products/:id/next-service-date-history — date change audit history
customerProductsRouter.get(
  '/:id/next-service-date-history',
  validate({ params: customerProductSchemas.idParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const service = Container.get(CustomerProductService);
      const data = await service.getNextServiceDateHistory(organizationId, req.params.id);
      res.json({ success: true, data });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.nextServiceDateHistory', error));
    }
  },
);

// GET /api/customer-products/:id — get single
customerProductsRouter.get(
  '/:id',
  validate({ params: customerProductSchemas.idParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId } = currentUser(res);
      const result = await customerProductController.getCustomerProduct(
        req.params.id,
        organizationId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.getById', error));
    }
  }
);

// PUT /api/customer-products/:id — update
customerProductsRouter.put(
  '/:id',
  validate({ params: customerProductSchemas.idParams, body: customerProductSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.updateCustomerProduct(
        req.params.id,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.update', error));
    }
  }
);

// PATCH /api/customer-products/:id — partial update
customerProductsRouter.patch(
  '/:id',
  validate({ params: customerProductSchemas.idParams, body: customerProductSchemas.update }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.updateCustomerProduct(
        req.params.id,
        req.body,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.patch', error));
    }
  }
);

// DELETE /api/customer-products/:id — soft delete
customerProductsRouter.delete(
  '/:id',
  validate({ params: customerProductSchemas.idParams }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const result = await customerProductController.deleteCustomerProduct(
        req.params.id,
        organizationId,
        userId
      );
      res.json(result);
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('CustomerProducts.delete', error));
    }
  }
);

export default customerProductsRouter;

