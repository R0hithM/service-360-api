import { Router, Request, Response, NextFunction } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { CustomerProductController } from './customer-product.controller';
import { customerProductSchemas, ListCustomerProductsQuery } from './customer-product.schema';

const customerProductController = Container.get(CustomerProductController);
const customerProductsRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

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
           cp.product_type AS "productType",
           cp.product_name AS "productName",
           cp.brand,
           cp.model_name AS "modelName",
           cp.sku,
           cp.serial_number AS "serialNumber",
           COALESCE(cp.quantity, 1)::int AS quantity,
           COALESCE(cp.price, 0)::numeric AS price,
           cp.invoice_number AS "invoiceNumber",
           cp.purchase_date AS "purchaseDate",
           cp.purchase_year AS "purchaseYear",
           cp.image_url AS "imageUrl",
           COALESCE(cp.installation_required, FALSE) AS "installationRequired",
           cp.installation_status AS "installationStatus",
           cp.registration_status AS "registrationStatus",
           cp.warranty_code AS "warrantyCode",
           cp.warranty_timeline AS "warrantyTimeline",
           cp.warranty_start_date AS "warrantyStartDate",
           cp.warranty_end_date AS "warrantyEndDate",
           amc.status AS "amcStatus",
           amc.plan_name AS "amcPlanName",
           amc.plan_coverage AS "amcPlanCoverage",
           amc.contract_number AS "amcContractNumber"
         FROM customer_products cp
         LEFT JOIN LATERAL (
           SELECT
             c.status,
             p.name AS plan_name,
             p.coverage AS plan_coverage,
             c.contract_number
           FROM customer_amc_contracts c
           LEFT JOIN amc_plans p ON p.amc_plan_id = c.amc_plan_id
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
        customerId: string;
        productId: string | null;
        productType: string;
        productName: string;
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
        amcStatus: string | null;
        amcPlanName: string | null;
        amcPlanCoverage: string | null;
        amcContractNumber: string | null;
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
             WHEN cp.warranty_end_date IS NOT NULL AND cp.warranty_end_date >= TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
                  AND (cp.warranty_start_date IS NULL OR cp.warranty_start_date <= TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD'))
             THEN 'Active'
             WHEN cp.warranty_end_date IS NOT NULL AND cp.warranty_end_date < TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
             THEN 'Expired'
             ELSE NULL
           END AS "warrantyStatus",
           amc.contract_number AS "amcContractNumber",
           amc.plan_name AS "amcPlanName",
           amc.status AS "amcStatus",
           amc.start_date AS "amcStartDate",
           amc.end_date AS "amcEndDate"
         FROM customer_products cp
         LEFT JOIN LATERAL (
           SELECT
             c.contract_number,
             p.name AS plan_name,
             c.status,
             c.start_date,
             c.end_date
           FROM customer_amc_contracts c
           LEFT JOIN amc_plans p ON p.amc_plan_id = c.amc_plan_id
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

