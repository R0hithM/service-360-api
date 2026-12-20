import { Response } from 'express';
import { ApiError } from '../models/api-error';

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
