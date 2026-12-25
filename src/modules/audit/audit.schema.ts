export type AuditSeverity = 'info' | 'success' | 'warning' | 'destructive';
export type AuditStatus = 'Success' | 'Failed';

export interface AuditLogDto {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorName: string;
  actorRole: string | null;
  staffId: string | null;
  module: string;
  action: string;
  entityType: string;
  entityId: string | null;
  entityLabel: string | null;
  description: string;
  severity: AuditSeverity;
  status: AuditStatus;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdDate: number;
}

export interface AuditOverviewDto {
  total: number;
  todayCount: number;
  failedOrAlertCount: number;
  uniqueActors: number;
}

export interface AuditFilterOptionsDto {
  modules: string[];
  actions: string[];
  actors: Array<{
    actorUserId: string | null;
    staffId: string | null;
    name: string;
    role: string | null;
  }>;
}

export interface AuditListFilter {
  page?: number;
  limit?: number;
  search?: string;
  module?: string;
  action?: string;
  actorUserId?: string;
  staffId?: string;
  severity?: AuditSeverity | string;
  status?: AuditStatus | string;
  entityType?: string;
  entityId?: string;
  fromDate?: number;
  toDate?: number;
}

export interface AuditListResult {
  items: AuditLogDto[];
  page: number;
  limit: number;
  totalElements: number;
  totalPages: number;
}

export interface RecordAuditLogInput {
  organizationId: string;
  actorUserId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  staffId?: string | null;
  module: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  entityLabel?: string | null;
  description: string;
  severity?: AuditSeverity;
  status?: AuditStatus;
  oldValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  createdDate?: number;
}
