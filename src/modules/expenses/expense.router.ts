import { Router, Response } from 'express';
import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { JwtPayload } from '../../middlewares/auth';
import { validate } from '../../middlewares/validation';
import { ApiError } from '../../models/api-error';
import { ExpenseController } from './expense.controller';
import {
  CreateExpenseInput,
  ListExpensesQuery,
  UpdateExpenseInput,
  expenseSchemas,
} from './expense.schema';

const expenseController = Container.get(ExpenseController);
const expenseRouter = Router();

function currentUser(res: Response): JwtPayload {
  return res.locals.user as JwtPayload;
}

function wrapError(scope: string, error: unknown): ApiError {
  return new ApiError(scope, error instanceof Error ? error.message : String(error));
}

// GET /api/expenses/overview
expenseRouter.get('/overview', async (_req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const rows = (await dbConfig.query(
      `SELECT
         COALESCE(SUM(amount), 0)::numeric AS "totalAmount",
         COUNT(*)::int AS "totalCount",
         COALESCE(SUM(CASE WHEN LOWER(COALESCE(expense_for, '')) = 'technician' THEN amount ELSE 0 END), 0)::numeric AS "technicianAmount",
         COALESCE(SUM(CASE WHEN LOWER(COALESCE(expense_for, '')) = 'office' THEN amount ELSE 0 END), 0)::numeric AS "officeAmount"
       FROM expenses
       WHERE organization_id = $1`,
      [organizationId],
    )) as Array<{
      totalAmount: string | number;
      totalCount: number;
      technicianAmount: string | number;
      officeAmount: string | number;
    }>;
    const row = rows[0] ?? { totalAmount: 0, totalCount: 0, technicianAmount: 0, officeAmount: 0 };
    res.json({
      success: true,
      data: {
        totalAmount: Number(row.totalAmount || 0),
        totalCount: Number(row.totalCount || 0),
        technicianAmount: Number(row.technicianAmount || 0),
        officeAmount: Number(row.officeAmount || 0),
      },
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Expense.overview', error));
  }
});

// POST /api/expenses
expenseRouter.post(
  '/',
  validate({ body: expenseSchemas.create }),
  async (req, res, next) => {
    try {
      const { organizationId, userId } = currentUser(res);
      const body = req.body as CreateExpenseInput;
      const result = await expenseController.createExpense(body, organizationId, userId);
      res.status(201).json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Expense.create', error));
    }
  },
);

// GET /api/expenses
expenseRouter.get(
  '/',
  validate({ query: expenseSchemas.list }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const query = req.query as unknown as ListExpensesQuery;
      const result = await expenseController.listExpenses(
        query.page,
        query.limit,
        query.search,
        query.category,
        query.expenseFor,
        query.sortBy,
        query.sortOrder,
        organizationId,
        query.technicianId,
      );
      res.json({
        success: true,
        ...result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Expense.list', error));
    }
  },
);

// GET /api/expenses/:id
expenseRouter.get('/:id', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await expenseController.getExpenseById(req.params.id, organizationId);
    res.json({
      success: true,
      data: result,
    });
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Expense.getById', error));
  }
});

// PATCH /api/expenses/:id
expenseRouter.patch(
  '/:id',
  validate({ body: expenseSchemas.update }),
  async (req, res, next) => {
    try {
      const { organizationId } = currentUser(res);
      const body = req.body as UpdateExpenseInput;
      const result = await expenseController.updateExpense(req.params.id, body, organizationId);
      res.json({
        success: true,
        data: result,
      });
    } catch (error: unknown) {
      if (error instanceof ApiError) {
        next(error);
        return;
      }
      next(wrapError('Expense.update', error));
    }
  },
);

// DELETE /api/expenses/:id
expenseRouter.delete('/:id', async (req, res, next) => {
  try {
    const { organizationId } = currentUser(res);
    const result = await expenseController.deleteExpense(req.params.id, organizationId);
    res.json(result);
  } catch (error: unknown) {
    if (error instanceof ApiError) {
      next(error);
      return;
    }
    next(wrapError('Expense.delete', error));
  }
});

export default expenseRouter;

