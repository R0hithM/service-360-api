import { Service } from 'typedi';
import { dbConfig } from '../../config/db';
import { Customer } from '../../models/entities/customer';
import { CustomerProduct } from '../../models/entities/customer-product';
import { unixSeconds } from '../../utils/unix-time';
import { ListCustomerProductsQuery } from './customer-product.schema';

@Service()
export class CustomerProductRepository {
  private repo = dbConfig.getRepository(CustomerProduct);
  private customerRepo = dbConfig.getRepository(Customer);

  async findCustomer(organizationId: string, customerId: string): Promise<Customer | null> {
    return this.customerRepo.findOne({
      where: { organizationId, customerId, isDeleted: false },
    });
  }

  async countByCustomer(organizationId: string, customerId: string): Promise<number> {
    return this.repo.count({
      where: { organizationId, customerId, isDeleted: false },
    });
  }

  async updateCustomerProductsCount(organizationId: string, customerId: string, count: number): Promise<void> {
    await this.customerRepo.update(
      { organizationId, customerId },
      { productsCount: count, updatedDate: unixSeconds() }
    );
  }

  async create(data: Partial<CustomerProduct>): Promise<CustomerProduct> {
    const entity = this.repo.create(data);
    return this.repo.save(entity);
  }

  async findById(organizationId: string, customerProductId: string): Promise<CustomerProduct | null> {
    return this.repo.findOne({
      where: { organizationId, customerProductId, isDeleted: false },
      relations: ['customer', 'product'],
    });
  }

  async findByInvoiceAndProduct(
    organizationId: string,
    customerId: string,
    invoiceNumber: string,
    productId?: string | null,
    serialNumber?: string | null
  ): Promise<CustomerProduct | null> {
    const qb = this.repo
      .createQueryBuilder('cp')
      .where('cp.organizationId = :organizationId', { organizationId })
      .andWhere('cp.customerId = :customerId', { customerId })
      .andWhere('cp.invoiceNumber = :invoiceNumber', { invoiceNumber })
      .andWhere('cp.isDeleted = false');

    if (productId) {
      qb.andWhere('cp.productId = :productId', { productId });
    }
    if (serialNumber) {
      qb.andWhere('cp.serialNumber = :serialNumber', { serialNumber });
    }

    return qb.getOne();
  }

  async listByCustomer(organizationId: string, customerId: string): Promise<CustomerProduct[]> {
    return this.repo.find({
      where: { organizationId, customerId, isDeleted: false },
      relations: ['customer', 'product'],
      order: { createdDate: 'DESC' },
    });
  }

  async list(
    organizationId: string,
    filter: ListCustomerProductsQuery
  ): Promise<{ rows: CustomerProduct[]; total: number }> {
    const qb = this.repo
      .createQueryBuilder('cp')
      .leftJoinAndSelect('cp.customer', 'customer')
      .leftJoinAndSelect('cp.product', 'product')
      .where('cp.organization_id = :organizationId', { organizationId })
      .andWhere('cp.is_deleted = :isDeleted', { isDeleted: false });

    if (filter.customerId) {
      qb.andWhere('cp.customer_id = :customerId', { customerId: filter.customerId });
    }

    if (filter.productType) {
      qb.andWhere('cp.product_type = :productType', { productType: filter.productType });
    }

    if (filter.status) {
      qb.andWhere('cp.status = :status', { status: filter.status });
    }

    if (filter.search && filter.search.trim().length > 0) {
      const search = `%${filter.search.trim()}%`;
      qb.andWhere(
        '(cp.product_name ILIKE :search OR cp.brand ILIKE :search OR cp.model_name ILIKE :search OR cp.serial_number ILIKE :search OR customer.name ILIKE :search)',
        { search }
      );
    }

    qb.orderBy('cp.createdDate', 'DESC');

    const page = filter.page && filter.page > 0 ? filter.page : 1;
    const limit = filter.limit && filter.limit > 0 ? filter.limit : 20;
    qb.skip((page - 1) * limit).take(limit);

    const [rows, total] = await qb.getManyAndCount();
    return { rows, total };
  }

  async update(
    organizationId: string,
    customerProductId: string,
    patch: Partial<CustomerProduct>
  ): Promise<CustomerProduct | null> {
    await this.repo.update({ organizationId, customerProductId, isDeleted: false }, patch as any);
    return this.findById(organizationId, customerProductId);
  }

  async softDelete(
    organizationId: string,
    customerProductId: string,
    userId?: string
  ): Promise<boolean> {
    const existing = await this.findById(organizationId, customerProductId);
    if (!existing) return false;

    await this.repo.update(
      { organizationId, customerProductId },
      {
        isDeleted: true,
        updatedBy: userId ?? null,
        updatedDate: unixSeconds(),
      }
    );

    // Refresh customer products count
    const remainingCount = await this.countByCustomer(organizationId, existing.customerId);
    await this.updateCustomerProductsCount(organizationId, existing.customerId, remainingCount);

    return true;
  }
}

