import { Service } from 'typedi';
import { OrderRequestRepository } from './order-request.repository';
import {
  CreateOrderRequestInput,
  OrderRequestDto,
  OrderRequestListResult,
  ListOrderRequestsQuery,
  UpdateOrderRequestInput,
} from './order-request.schema';

@Service()
export class OrderRequestService {
  constructor(private readonly orderRequestRepository: OrderRequestRepository) {}

  public async create(
    organizationId: string,
    userId: string | undefined,
    input: CreateOrderRequestInput,
  ): Promise<OrderRequestDto> {
    return this.orderRequestRepository.create(input, organizationId, userId);
  }

  public async list(
    organizationId: string,
    query: ListOrderRequestsQuery,
  ): Promise<OrderRequestListResult> {
    return this.orderRequestRepository.list(query, organizationId);
  }

  public async getById(
    organizationId: string,
    id: string,
  ): Promise<OrderRequestDto | null> {
    return this.orderRequestRepository.getById(id, organizationId);
  }

  public async update(
    organizationId: string,
    id: string,
    input: UpdateOrderRequestInput,
  ): Promise<OrderRequestDto | null> {
    return this.orderRequestRepository.update(id, input, organizationId);
  }

  public async convertToPo(
    organizationId: string,
    id: string,
    purchaseOrderId?: string | null,
  ): Promise<OrderRequestDto | null> {
    return this.orderRequestRepository.convertToPo(id, purchaseOrderId, organizationId);
  }

  public async delete(
    organizationId: string,
    id: string,
  ): Promise<boolean> {
    return this.orderRequestRepository.delete(id, organizationId);
  }

  public async stats(
    organizationId: string,
  ): Promise<{ total: number; pending: number; convertedToPo: number }> {
    return this.orderRequestRepository.stats(organizationId);
  }
}

