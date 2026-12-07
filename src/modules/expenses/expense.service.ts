import { Service } from 'typedi';
import { assertWithinEditWindow } from '../../utils/edit-window';
import { ExpenseRepository } from './expense.repository';
import {
  CreateExpenseInput,
  ExpenseDto,
  ExpenseListResult,
  ListExpensesQuery,
  UpdateExpenseInput,
} from './expense.schema';

@Service()
export class ExpenseService {
  constructor(private readonly expenseRepository: ExpenseRepository) {}

  public async create(
    organizationId: string,
    userId: string | undefined,
    input: CreateExpenseInput,
  ): Promise<ExpenseDto> {
    return this.expenseRepository.create(input, organizationId, userId);
  }

  public async list(
    organizationId: string,
    query: ListExpensesQuery,
  ): Promise<ExpenseListResult> {
    return this.expenseRepository.list(query, organizationId);
  }

  public async getById(
    organizationId: string,
    id: string,
  ): Promise<ExpenseDto | null> {
    return this.expenseRepository.getById(id, organizationId);
  }

  public async update(
    organizationId: string,
    id: string,
    input: UpdateExpenseInput,
  ): Promise<ExpenseDto | null> {
    const existing = await this.expenseRepository.getById(id, organizationId);
    if (existing) {
      assertWithinEditWindow(
        'Expenses.update',
        existing.createdDate,
        'Expenses',
      );
    }
    return this.expenseRepository.update(id, input, organizationId);
  }

  public async delete(
    organizationId: string,
    id: string,
  ): Promise<boolean> {
    return this.expenseRepository.delete(id, organizationId);
  }
}

