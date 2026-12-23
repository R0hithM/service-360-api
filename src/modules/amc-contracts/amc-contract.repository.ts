import { Service } from 'typedi';
import { In, Repository } from 'typeorm';
import { dbConfig } from '../../config/db';
import { CustomerAmcContract } from '../../models/entities/customer-amc-contract';
import { AmcServiceVisit } from '../../models/entities/amc-service-visit';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { AmcPlan } from '../../models/entities/amc-plan';
import { Invoice } from '../../models/entities/invoice';
import { StaffMember } from '../../models/entities/staff-member';

@Service()
export class AmcContractRepository {
  public get contractRepo(): Repository<CustomerAmcContract> {
    return dbConfig.getRepository(CustomerAmcContract);
  }

  public get visitRepo(): Repository<AmcServiceVisit> {
    return dbConfig.getRepository(AmcServiceVisit);
  }

  public get customerRepo(): Repository<Customer> {
    return dbConfig.getRepository(Customer);
  }

  public get productRepo(): Repository<CustomerProduct> {
    return dbConfig.getRepository(CustomerProduct);
  }

  public get planRepo(): Repository<AmcPlan> {
    return dbConfig.getRepository(AmcPlan);
  }

  public get invoiceRepo(): Repository<Invoice> {
    return dbConfig.getRepository(Invoice);
  }

  public get staffRepo(): Repository<StaffMember> {
    return dbConfig.getRepository(StaffMember);
  }

  async findContractById(
    organizationId: string,
    amcContractId: string
  ): Promise<CustomerAmcContract | null> {
    return this.contractRepo.findOne({
      where: { organizationId, amcContractId, isDeleted: false },
    });
  }

  async findVisitsByContract(
    organizationId: string,
    amcContractId: string
  ): Promise<AmcServiceVisit[]> {
    return this.visitRepo.find({
      where: { organizationId, amcContractId, isDeleted: false },
      order: { sequenceNumber: 'ASC' },
    });
  }

  async findContractsByCustomer(
    organizationId: string,
    customerId: string
  ): Promise<CustomerAmcContract[]> {
    return this.contractRepo.find({
      where: { organizationId, customerId, isDeleted: false },
      order: { createdDate: 'DESC' },
    });
  }

  async findActiveContractsForProduct(
    organizationId: string,
    customerProductId: string
  ): Promise<CustomerAmcContract[]> {
    return this.contractRepo.find({
      where: {
        organizationId,
        customerProductId,
        status: In(['Active', 'Scheduled', 'Expiring']),
        isDeleted: false,
      },
      order: { endDate: 'DESC' },
    });
  }

  async listContracts(
    organizationId: string,
    opts: {
      status?: string;
      search?: string;
      page: number;
      limit: number;
    }
  ): Promise<{
    contracts: CustomerAmcContract[];
    totalCount: number;
    customersMap: Map<string, Customer>;
    productsMap: Map<string, CustomerProduct>;
    plansMap: Map<string, AmcPlan>;
    invoicesMap: Map<string, Invoice>;
    visitsMap: Map<string, AmcServiceVisit[]>;
  }> {
    const qb = this.contractRepo
      .createQueryBuilder('c')
      .where('c.organization_id = :organizationId', { organizationId })
      .andWhere('c.is_deleted = false');

    if (opts.status && opts.status !== 'all') {
      const todayIso = new Date().toISOString().slice(0, 10);
      const expiringCutoff = new Date(`${todayIso}T00:00:00.000Z`);
      expiringCutoff.setUTCDate(expiringCutoff.getUTCDate() + 30);
      const expiringCutoffIso = expiringCutoff.toISOString().slice(0, 10);

      if (opts.status === 'Cancelled') {
        qb.andWhere("c.status = 'Cancelled'");
      } else if (opts.status === 'Scheduled') {
        qb.andWhere("c.status <> 'Cancelled'").andWhere('c.start_date > :todayIso', { todayIso });
      } else if (opts.status === 'Expired') {
        qb.andWhere("c.status <> 'Cancelled'")
          .andWhere('c.start_date <= :todayIso', { todayIso })
          .andWhere('c.end_date < :todayIso', { todayIso });
      } else if (opts.status === 'Expiring') {
        qb.andWhere("c.status <> 'Cancelled'")
          .andWhere('c.start_date <= :todayIso', { todayIso })
          .andWhere('c.end_date >= :todayIso', { todayIso })
          .andWhere('c.end_date <= :expiringCutoffIso', { expiringCutoffIso });
      } else if (opts.status === 'Active') {
        qb.andWhere("c.status <> 'Cancelled'")
          .andWhere('c.start_date <= :todayIso', { todayIso })
          .andWhere('c.end_date > :expiringCutoffIso', { expiringCutoffIso });
      } else {
        qb.andWhere('c.status = :status', { status: opts.status });
      }
    }

    if (opts.search && opts.search.trim()) {
      const term = `%${opts.search.trim()}%`;
      qb.andWhere('(c.contract_number ILIKE :term OR c.notes ILIKE :term)', { term });
    }

    const totalCount = await qb.getCount();

    const contracts = await qb
      .orderBy('c.created_date', 'DESC')
      .skip((opts.page - 1) * opts.limit)
      .take(opts.limit)
      .getMany();

    const customerIds = Array.from(new Set(contracts.map((c) => c.customerId))).filter(Boolean);
    const productIds = Array.from(new Set(contracts.map((c) => c.customerProductId))).filter(Boolean);
    const planIds = Array.from(new Set(contracts.map((c) => c.amcPlanId))).filter(Boolean);
    const invoiceIds = Array.from(new Set(contracts.map((c) => c.invoiceId).filter((id): id is string => Boolean(id))));
    const contractIds = contracts.map((c) => c.amcContractId);

    const [customers, products, plans, invoices, visits] = await Promise.all([
      customerIds.length > 0 ? this.customerRepo.find({ where: { customerId: In(customerIds) } }) : [],
      productIds.length > 0 ? this.productRepo.find({ where: { customerProductId: In(productIds) } }) : [],
      planIds.length > 0 ? this.planRepo.find({ where: { amcPlanId: In(planIds) } }) : [],
      invoiceIds.length > 0 ? this.invoiceRepo.find({ where: { invoiceId: In(invoiceIds) } }) : [],
      contractIds.length > 0 ? this.visitRepo.find({ where: { amcContractId: In(contractIds), isDeleted: false } }) : [],
    ]);

    const customersMap = new Map(customers.map((cu) => [cu.customerId, cu]));
    const productsMap = new Map(products.map((p) => [p.customerProductId, p]));
    const plansMap = new Map(plans.map((pl) => [pl.amcPlanId, pl]));
    const invoicesMap = new Map(invoices.map((inv) => [inv.invoiceId, inv]));

    const visitsMap = new Map<string, AmcServiceVisit[]>();
    for (const v of visits) {
      const list = visitsMap.get(v.amcContractId) || [];
      list.push(v);
      visitsMap.set(v.amcContractId, list);
    }

    return {
      contracts,
      totalCount,
      customersMap,
      productsMap,
      plansMap,
      invoicesMap,
      visitsMap,
    };
  }
}
