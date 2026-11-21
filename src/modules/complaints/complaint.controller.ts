import { Service } from 'typedi';
import { ComplaintService } from './complaint.service';
import {
  CreateComplaintInput,
  ComplaintDto,
  ListComplaintsQuery,
  ListComplaintsResponseDto,
  UpdateComplaintInput,
} from './complaint.schema';

@Service()
export class ComplaintController {
  constructor(private readonly service: ComplaintService) {}

  async create(
    body: CreateComplaintInput,
    organizationId: string,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return this.service.create(organizationId, body, userId);
  }

  async update(
    complaintId: string,
    body: UpdateComplaintInput,
    organizationId: string,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return this.service.update(organizationId, complaintId, body, userId);
  }

  async list(
    organizationId: string,
    query: ListComplaintsQuery
  ): Promise<ListComplaintsResponseDto> {
    return this.service.list(organizationId, query);
  }

  async listByCustomer(
    organizationId: string,
    customerId: string
  ): Promise<ComplaintDto[]> {
    return this.service.listByCustomer(organizationId, customerId);
  }

  async getById(
    organizationId: string,
    complaintId: string
  ): Promise<ComplaintDto> {
    return this.service.getById(organizationId, complaintId);
  }

  async delete(
    organizationId: string,
    complaintId: string,
    userId?: string | null
  ): Promise<void> {
    return this.service.delete(organizationId, complaintId, userId);
  }

  async restore(
    organizationId: string,
    complaintId: string,
    userId?: string | null
  ): Promise<ComplaintDto> {
    return this.service.restore(organizationId, complaintId, userId);
  }
}
