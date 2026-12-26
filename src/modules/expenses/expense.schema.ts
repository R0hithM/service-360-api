import { z } from 'zod';
import { PAGINATION } from '../../config/constants';
import { optionalTenDigitPhoneSchema } from '../../utils/phone.utils';

export interface ExpenseDto {
  id: string;
  code: string;
  date: string;
  category: string;
  amount: number;
  submittedBy: string;
  expenseFor: string;
  technicianId: string | null;
  technicianName: string | null;
  technician: string | null;
  expenseForPersonId: string | null;
  expenseForPersonName: string | null;
  expenseForPersonPhone: string | null;
  expenseForPersonPurpose: string | null;
  paidTo: string | null;
  paymentMethod: string;
  description: string | null;
  receiptAttached: string | null;
  receiptUrl: string | null;
  notes: string | null;
  createdDate: number;
  updatedDate: number;
}

export interface CreateExpenseInput {
  date: string;
  category: string;
  amount: number;
  submittedBy?: string;
  paidBy?: string;
  expenseFor?: string;
  technicianId?: string | null;
  technicianName?: string | null;
  technician?: string | null;
  expenseForPersonId?: string | null;
  expenseForPersonName?: string | null;
  expenseForPersonPhone?: string | null;
  expenseForPersonPurpose?: string | null;
  paidTo?: string | null;
  paymentMethod?: string;
  paymentMode?: string;
  description?: string | null;
  receiptAttached?: string | null;
  receiptUrl?: string | null;
  notes?: string | null;
}

export interface UpdateExpenseInput {
  date?: string;
  category?: string;
  amount?: number;
  submittedBy?: string;
  paidBy?: string;
  expenseFor?: string;
  technicianId?: string | null;
  technicianName?: string | null;
  technician?: string | null;
  expenseForPersonId?: string | null;
  expenseForPersonName?: string | null;
  expenseForPersonPhone?: string | null;
  expenseForPersonPurpose?: string | null;
  paidTo?: string | null;
  paymentMethod?: string;
  paymentMode?: string;
  description?: string | null;
  receiptAttached?: string | null;
  receiptUrl?: string | null;
  notes?: string | null;
}

export interface ExpenseListResult {
  data: ExpenseDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface ListExpensesQuery {
  page: number;
  limit: number;
  search?: string;
  category?: string;
  expenseFor?: string;
  technicianId?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export const createExpenseSchema: z.ZodType<CreateExpenseInput> = z.object({
  date: z.string().min(1, { message: 'Date is required' }),
  category: z.string().min(1, { message: 'Expense Category is required' }),
  amount: z.coerce.number().positive({ message: 'Amount must be greater than zero' }),
  submittedBy: z.string().optional(),
  paidBy: z.string().optional(),
  expenseFor: z.string().default('Office'),
  technicianId: z.string().uuid().nullish(),
  technicianName: z.string().nullish(),
  technician: z.string().nullish(),
  expenseForPersonId: z.string().uuid().nullish(),
  expenseForPersonName: z.string().max(150).nullish(),
  expenseForPersonPhone: optionalTenDigitPhoneSchema('Phone number'),
  expenseForPersonPurpose: z.string().max(150).nullish(),
  paidTo: z.string().nullish(),
  paymentMethod: z.string().optional(),
  paymentMode: z.string().optional(),
  description: z.string().nullish(),
  receiptAttached: z.string().nullish(),
  receiptUrl: z.string().nullish(),
  notes: z.string().nullish(),
}).superRefine((data, ctx) => {
  if (data.expenseFor === 'Operations' && !data.expenseForPersonId) {
    if (!data.expenseForPersonPurpose?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expenseForPersonPurpose'],
        message: 'Purpose is required for manual Operations expense claims',
      });
    }
    if (!data.expenseForPersonName?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expenseForPersonName'],
        message: 'Person name is required for manual Operations expense claims',
      });
    }
    if (!data.expenseForPersonPhone?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['expenseForPersonPhone'],
        message: 'Phone number is required for manual Operations expense claims',
      });
    }
  }
});

export const updateExpenseSchema: z.ZodType<UpdateExpenseInput> = z.object({
  date: z.string().optional(),
  category: z.string().optional(),
  amount: z.coerce.number().positive().optional(),
  submittedBy: z.string().optional(),
  paidBy: z.string().optional(),
  expenseFor: z.string().optional(),
  technicianId: z.string().uuid().nullish(),
  technicianName: z.string().nullish(),
  technician: z.string().nullish(),
  expenseForPersonId: z.string().uuid().nullish(),
  expenseForPersonName: z.string().max(150).nullish(),
  expenseForPersonPhone: optionalTenDigitPhoneSchema('Phone number'),
  expenseForPersonPurpose: z.string().max(150).nullish(),
  paidTo: z.string().nullish(),
  paymentMethod: z.string().optional(),
  paymentMode: z.string().optional(),
  description: z.string().nullish(),
  receiptAttached: z.string().nullish(),
  receiptUrl: z.string().nullish(),
  notes: z.string().nullish(),
});

export const listExpensesQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(PAGINATION.DEFAULT_PAGE),
  limit: z.coerce.number().int().positive().max(PAGINATION.MAX_LIMIT).default(PAGINATION.DEFAULT_LIMIT),
  search: z.string().optional(),
  category: z.string().optional(),
  expenseFor: z.string().optional(),
  technicianId: z.string().uuid().optional(),
  sortBy: z.string().default('createdDate'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const expenseSchemas = {
  create: createExpenseSchema,
  update: updateExpenseSchema,
  list: listExpensesQuerySchema,
};

