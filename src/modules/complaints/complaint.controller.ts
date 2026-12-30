import { Service } from 'typedi';
import { ComplaintService } from './complaint.service';
import {
  CloseRemarkInput,
  CreateComplaintInput,
  ComplaintDto,
  ListComplaintsQuery,
  ListComplaintsResponseDto,
  ListRemarksQuery,
  ListRemarksResponseDto,
  RemarkSettingsDto,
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

  async listRemarks(
    organizationId: string,
    query: ListRemarksQuery
  ): Promise<ListRemarksResponseDto> {
    return this.service.listRemarks(organizationId, query);
  }

  async getStaffRemarks(
    organizationId: string,
    staffId: string,
    period?: 'day' | 'week' | 'month' | 'all'
  ): Promise<ListRemarksResponseDto> {
    return this.service.getStaffRemarks(organizationId, staffId, period);
  }

  async getRemarkSettings(organizationId: string): Promise<RemarkSettingsDto> {
    return this.service.getRemarkSettings(organizationId);
  }

  async updateRemarkSettings(
    organizationId: string,
    remarkRecycleDays: number
  ): Promise<RemarkSettingsDto> {
    return this.service.updateRemarkSettings(organizationId, remarkRecycleDays);
  }

  async closeRemark(
    organizationId: string,
    complaintId: string,
    body: CloseRemarkInput,
    userId?: string | null,
    actorName?: string | null
  ): Promise<ComplaintDto> {
    return this.service.closeRemark(organizationId, complaintId, body, userId, actorName);
  }
}
