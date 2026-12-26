import { EntityManager, Repository } from 'typeorm';
import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { ApiError } from '../../models/api-error';
import { Expense } from '../../models/entities/expense';
import { ExpenseForPerson } from '../../models/entities/expense-for-person';
import { OrganizationCodeSequence } from '../../models/entities/organization-code-sequence';
import { StaffMember } from '../../models/entities/staff-member';
import { User } from '../../models/entities/user';
import { unixSeconds } from '../../utils/unix-time';
import {
  CreateExpenseInput,
  ExpenseDto,
  ExpenseListResult,
  ListExpensesQuery,
  UpdateExpenseInput,
} from './expense.schema';

const EXPENSE_TABLE = 'expenses';
const EXPENSE_CODE_PREFIX = 'EXP';

@Service()
export class ExpenseRepository {
  private get repo(): Repository<Expense> {
    return dbConfig.getRepository(Expense);
  }

  /**
   * Creates a new Expense voucher
   */
  public async create(
    input: CreateExpenseInput,
    organizationId: string,
    userId?: string,
  ): Promise<ExpenseDto> {
    const now = unixSeconds();

    return dbConfig.transaction(async (manager: EntityManager) => {
      // 1. Allocate next sequence number
      const expenseNumber = await this.allocateNextCode(manager, organizationId, now);

      // 2. Fetch logged-in user if available to resolve payer name
      let payerName = input.paidBy || input.submittedBy || '';
      if (!payerName && userId) {
        const u = await manager.getRepository(User).findOne({ where: { userId, organizationId } });
        if (u) payerName = u.fullName || u.email || 'Admin';
      }
      if (!payerName) payerName = 'Administrator';

      // 3. Resolve technician or Operations "Expenses For" person
      const effectiveExpenseFor = input.expenseFor || 'Office';
      let techId: string | null = input.technicianId || null;
      let techName = input.technicianName || input.technician || null;
      let efpId: string | null = null;
      let efpName: string | null = null;
      let efpPhone: string | null = null;
      let efpPurpose: string | null = null;

      if (effectiveExpenseFor === 'Operations') {
        techId = null;
        techName = null;
        if (input.expenseForPersonId) {
          const person = await manager.getRepository(ExpenseForPerson).findOne({
            where: { expenseForPersonId: input.expenseForPersonId, organizationId },
          });
          if (!person) {
            throw new ApiError(
              'ExpenseForPerson.notFound',
              'Selected Expenses For person was not found',
              404,
            );
          }
          efpId = person.expenseForPersonId;
          efpName = person.name;
          efpPhone = person.phone || null;
          efpPurpose = person.reasonCategory || null;
        } else {
          efpName = input.expenseForPersonName?.trim() || null;
          efpPhone = input.expenseForPersonPhone?.trim() || null;
          efpPurpose = input.expenseForPersonPurpose?.trim() || null;
        }
      } else if (techId && !techName) {
        const staff = await manager.getRepository(StaffMember).findOne({ where: { staffMemberId: techId, organizationId } });
        if (staff) techName = staff.name;
      }

      const entity = manager.getRepository(Expense).create({
        organizationId,
        expenseNumber,
        code: expenseNumber,
        expenseDate: input.date,
        expenseCategory: input.category,
        expenseFor: effectiveExpenseFor,
        technicianId: techId,
        technicianName: techName,
        expenseForPersonId: efpId,
        expenseForPersonName: efpName,
        expenseForPersonPhone: efpPhone,
        expenseForPersonPurpose: efpPurpose,
        paidTo: effectiveExpenseFor === 'Technician' ? null : (input.paidTo || null),
        paymentMode: input.paymentMode || input.paymentMethod || 'Cash',
        amount: Number(input.amount) || 0,
        paidBy: payerName,
        description: input.description || null,
        receiptAttached: input.receiptAttached || null,
        receiptUrl: input.receiptUrl || null,
        notes: input.notes || null,
        createdBy: userId || null,
        createdDate: now,
        updatedDate: now,
      });

      const saved = await manager.getRepository(Expense).save(entity);
      return this.toDto(saved);
    });
  }

  /**
   * Lists expenses for an organization
   */
  public async list(
    query: ListExpensesQuery,
    organizationId: string,
  ): Promise<ExpenseListResult> {
    const qb = this.repo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.technician', 'tech')
      .leftJoinAndSelect('e.creator', 'u')
      .where('e.organizationId = :organizationId', { organizationId });

    if (query.search) {
      qb.andWhere(
        '(e.expenseNumber ILIKE :search OR e.paidBy ILIKE :search OR e.technicianName ILIKE :search OR e.expenseForPersonName ILIKE :search OR e.expenseForPersonPhone ILIKE :search OR e.expenseForPersonPurpose ILIKE :search OR e.paidTo ILIKE :search OR e.description ILIKE :search)',
        { search: `%${query.search}%` },
      );
    }

    if (query.category && query.category !== 'All') {
      qb.andWhere('e.expenseCategory = :category', { category: query.category });
    }

    if (query.expenseFor && query.expenseFor !== 'All') {
      qb.andWhere('e.expenseFor = :expenseFor', { expenseFor: query.expenseFor });
    }

    if (query.technicianId) {
      qb.andWhere('e.technicianId = :technicianId', { technicianId: query.technicianId });
    }

    const sortOrder = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
    qb.orderBy('e.createdDate', sortOrder);

    const page = Math.max(1, query.page || 1);
    const limit = Math.max(1, Math.min(100, query.limit || 10));
    const skip = (page - 1) * limit;

    const [items, total] = await qb.skip(skip).take(limit).getManyAndCount();

    return {
      data: items.map((item) => this.toDto(item)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit) || 1,
    };
  }

  /**
   * Retrieves single expense by ID or Number
   */
  public async getById(id: string, organizationId: string): Promise<ExpenseDto | null> {
    const isUuidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const qb = this.repo
      .createQueryBuilder('e')
      .leftJoinAndSelect('e.technician', 'tech')
      .leftJoinAndSelect('e.creator', 'u')
      .where('e.organizationId = :organizationId', { organizationId });
    if (isUuidId) {
      qb.andWhere('e.expenseId = :id', { id });
    } else {
      qb.andWhere('e.expenseNumber = :id', { id });
    }
    const entity = await qb.getOne();

    return entity ? this.toDto(entity) : null;
  }

  /**
   * Updates an existing expense
   */
  public async update(
    id: string,
    input: UpdateExpenseInput,
    organizationId: string,
  ): Promise<ExpenseDto | null> {
    const isUuidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const entity = await this.repo.findOne({
      where: isUuidId ? { expenseId: id, organizationId } : { expenseNumber: id, organizationId },
    });

    if (!entity) return null;

    if (input.date) entity.expenseDate = input.date;
    if (input.category) entity.expenseCategory = input.category;
    if (input.amount !== undefined) entity.amount = Number(input.amount);
    if (input.paidBy || input.submittedBy) entity.paidBy = (input.paidBy || input.submittedBy)!;
    if (input.expenseFor) entity.expenseFor = input.expenseFor;
    const nextExpenseFor = input.expenseFor || entity.expenseFor;
    if (nextExpenseFor === 'Operations') {
      entity.technicianId = null;
      entity.technicianName = null;
      if (input.expenseForPersonId !== undefined) {
        if (input.expenseForPersonId) {
          const person = await this.repo.manager.getRepository(ExpenseForPerson).findOne({
            where: { expenseForPersonId: input.expenseForPersonId, organizationId },
          });
          if (!person) {
            throw new ApiError(
              'ExpenseForPerson.notFound',
              'Selected Expenses For person was not found',
              404,
            );
          }
          entity.expenseForPersonId = person.expenseForPersonId;
          entity.expenseForPersonName = person.name;
          entity.expenseForPersonPhone = person.phone || null;
          entity.expenseForPersonPurpose = person.reasonCategory || null;
        } else {
          entity.expenseForPersonId = null;
          if (input.expenseForPersonName !== undefined) entity.expenseForPersonName = input.expenseForPersonName?.trim() || null;
          if (input.expenseForPersonPhone !== undefined) entity.expenseForPersonPhone = input.expenseForPersonPhone?.trim() || null;
          if (input.expenseForPersonPurpose !== undefined) entity.expenseForPersonPurpose = input.expenseForPersonPurpose?.trim() || null;
        }
      } else {
        if (input.expenseForPersonName !== undefined) entity.expenseForPersonName = input.expenseForPersonName?.trim() || null;
        if (input.expenseForPersonPhone !== undefined) entity.expenseForPersonPhone = input.expenseForPersonPhone?.trim() || null;
        if (input.expenseForPersonPurpose !== undefined) entity.expenseForPersonPurpose = input.expenseForPersonPurpose?.trim() || null;
      }
    } else {
      entity.expenseForPersonId = null;
      entity.expenseForPersonName = null;
      entity.expenseForPersonPhone = null;
      entity.expenseForPersonPurpose = null;
      if (input.technicianId !== undefined) entity.technicianId = input.technicianId;
      if (input.technicianName !== undefined || input.technician !== undefined) {
        entity.technicianName = input.technicianName || input.technician || null;
      }
    }
    if (nextExpenseFor === 'Technician') {
      entity.paidTo = null;
    } else if (input.paidTo !== undefined) {
      entity.paidTo = input.paidTo;
    }
    if (input.paymentMode || input.paymentMethod) {
      entity.paymentMode = (input.paymentMode || input.paymentMethod)!;
    }
    if (input.description !== undefined) entity.description = input.description;
    if (input.receiptAttached !== undefined) entity.receiptAttached = input.receiptAttached;
    if (input.receiptUrl !== undefined) entity.receiptUrl = input.receiptUrl;
    if (input.notes !== undefined) entity.notes = input.notes;

    entity.updatedDate = unixSeconds();

    const saved = await this.repo.save(entity);
    return this.toDto(saved);
  }

  /**
   * Deletes an expense
   */
  public async delete(id: string, organizationId: string): Promise<boolean> {
    const isUuidId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    const qb = this.repo
      .createQueryBuilder()
      .delete()
      .from(Expense)
      .where('organizationId = :organizationId', { organizationId });
    if (isUuidId) {
      qb.andWhere('expenseId = :id', { id });
    } else {
      qb.andWhere('expenseNumber = :id', { id });
    }
    const res = await qb.execute();

    return (res.affected ?? 0) > 0;
  }

  private toDto(e: Expense): ExpenseDto {
    return {
      id: e.expenseId,
      code: e.expenseNumber,
      date: e.expenseDate,
      category: e.expenseCategory,
      amount: Number(e.amount) || 0,
      submittedBy: e.paidBy,
      expenseFor: e.expenseFor,
      technicianId: e.technicianId,
      technicianName: e.technicianName || e.technician?.name || null,
      technician: e.technicianName || e.technician?.name || null,
      expenseForPersonId: e.expenseForPersonId ?? null,
      expenseForPersonName: e.expenseForPersonName ?? null,
      expenseForPersonPhone: e.expenseForPersonPhone ?? null,
      expenseForPersonPurpose: e.expenseForPersonPurpose ?? null,
      paidTo: e.paidTo,
      paymentMethod: e.paymentMode,
      description: e.description,
      receiptAttached: e.receiptAttached,
      receiptUrl: e.receiptUrl,
      notes: e.notes,
      createdDate: e.createdDate,
      updatedDate: e.updatedDate,
    };
  }

  private async allocateNextCode(
    manager: EntityManager,
    organizationId: string,
    now: number,
  ): Promise<string> {
    await manager
      .createQueryBuilder()
      .insert()
      .into(OrganizationCodeSequence)
      .values({
        organizationId,
        masterTable: EXPENSE_TABLE,
        codePrefix: EXPENSE_CODE_PREFIX,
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
      .andWhere('s.masterTable = :masterTable', { masterTable: EXPENSE_TABLE })
      .getOneOrFail();

    const nextNumber = seq.lastNumber + 1;
    seq.lastNumber = nextNumber;
    seq.codePrefix = EXPENSE_CODE_PREFIX;
    seq.updatedDate = now;
    await manager.save(seq);

    const year = new Date().getFullYear();
    return `${EXPENSE_CODE_PREFIX}-${year}-${String(nextNumber).padStart(3, '0')}`;
  }
}
