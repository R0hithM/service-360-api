import { Body, Delete, Get, Hidden, Patch, Path, Post, Query, Route, Security, Tags } from 'tsoa';
import { Service } from 'typedi';
import { PAGINATION } from '../../config/constants';
import { ExpenseService } from './expense.service';
import {
  CreateExpenseInput,
  ExpenseDto,
  ExpenseListResult,
  UpdateExpenseInput,
} from './expense.schema';

@Route('api/expenses')
@Tags('Expenses')
@Security('token')
@Service()
export class ExpenseController {
  constructor(private readonly expenseService: ExpenseService) {}

  /**
   * Records a new expense voucher.
   */
  @Post('/')
  public async createExpense(
    @Body() body: CreateExpenseInput,
    @Hidden() @Query() organizationId = '',
    @Hidden() @Query() userId = '',
  ): Promise<ExpenseDto> {
    return this.expenseService.create(organizationId, userId, body);
  }

  /**
   * Retrieves a paginated and filtered list of expenses.
   */
  @Get('/')
  public async listExpenses(
    @Query() page?: number,
    @Query() limit?: number,
    @Query() search?: string,
    @Query() category?: string,
    @Query() expenseFor?: string,
    @Query() sortBy?: string,
    @Query() sortOrder?: 'asc' | 'desc',
    @Hidden() @Query() organizationId = '',
    @Query() technicianId?: string,
  ): Promise<ExpenseListResult> {
    return this.expenseService.list(organizationId, {
      page: page ?? PAGINATION.DEFAULT_PAGE,
      limit: limit ?? PAGINATION.DEFAULT_LIMIT,
      search,
      category,
      expenseFor,
      technicianId,
      sortBy: sortBy ?? 'createdDate',
      sortOrder: sortOrder ?? 'desc',
    });
  }

  /**
   * Retrieves single expense by ID or expenseNumber.
   */
  @Get('/{id}')
  public async getExpenseById(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<ExpenseDto> {
    const item = await this.expenseService.getById(organizationId, id);
    if (!item) {
      throw new Error(`Expense not found: ${id}`);
    }
    return item;
  }

  /**
   * Updates an expense voucher.
   */
  @Patch('/{id}')
  public async updateExpense(
    @Path() id: string,
    @Body() body: UpdateExpenseInput,
    @Hidden() @Query() organizationId = '',
  ): Promise<ExpenseDto> {
    const item = await this.expenseService.update(organizationId, id, body);
    if (!item) {
      throw new Error(`Expense not found for update: ${id}`);
    }
    return item;
  }

  /**
   * Deletes an expense voucher.
   */
  @Delete('/{id}')
  public async deleteExpense(
    @Path() id: string,
    @Hidden() @Query() organizationId = '',
  ): Promise<{ success: boolean }> {
    const ok = await this.expenseService.delete(organizationId, id);
    return { success: ok };
  }
}

