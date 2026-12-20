import { Response } from 'express';
import { dbConfig } from '../config/db';
import { ApiError } from '../models/api-error';
import { Customer } from '../models/entities/customer';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolves the authenticated organization ID strictly from the verified JWT/session context.
 * Never trusts client-supplied headers, query params, body fields, or hardcoded fallback UUIDs.
 */
export function requireOrgId(res: Response): string {
  const orgId = res.locals.user?.organizationId;
  if (!orgId || typeof orgId !== 'string' || !orgId.trim() || orgId === 'undefined' || orgId === 'null') {
    throw new ApiError('Auth.Unauthorized', 'Authenticated organization context is required', 401);
  }
  return orgId.trim();
}

export interface ResolveTenantCustomerOptions {
  allowBlank?: boolean;
  allowWalkin?: boolean;
  findCustomer?: (where: { customerId?: string; code?: string; organizationId: string }) => Promise<{ customerId: string } | null>;
}

/**
 * Resolves a customer UUID or customer code strictly within `organizationId`.
 * Rejects any foreign-organization or unknown customer UUID/code with 404 ApiError
 * rather than returning an unverified raw UUID.
 */
export async function resolveTenantCustomer(
  idOrCode: string | null | undefined,
  organizationId: string,
  options?: ResolveTenantCustomerOptions,
): Promise<string | null> {
  const raw = typeof idOrCode === 'string' ? idOrCode.trim() : '';
  if (!raw || raw === 'All' || raw === 'undefined' || raw === 'null') {
    if (options?.allowBlank) {
      return null;
    }
    throw new ApiError('Customer.Invalid', 'Customer identifier is required', 400);
  }

  if (options?.allowWalkin && raw.startsWith('walkin:')) {
    return raw;
  }

  const lookup =
    options?.findCustomer ??
    (async (where: { customerId?: string; code?: string; organizationId: string }) => {
      return dbConfig.getRepository(Customer).findOne({
        where,
        select: ['customerId'],
      });
    });

  const where = UUID_RE.test(raw)
    ? { customerId: raw, organizationId }
    : { code: raw, organizationId };

  const found = await lookup(where);
  if (!found) {
    throw new ApiError('Customer.NotFound', 'Customer not found in the authenticated organization', 404);
  }

  return found.customerId;
}
