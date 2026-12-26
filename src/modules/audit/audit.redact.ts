export const REDACTED = '[REDACTED]';

const SENSITIVE_PATH_RE =
  /\/(?:auth|password|portal-password|reset-password|change-password)(?:\/|$|\?)/i;

const SENSITIVE_KEY_RE =
  /(password|passwd|secret|apikey|api_key|refreshtoken|refresh_token|accesstoken|access_token|authtoken|auth_token|^token$|^otp$)/i;

export function isSensitiveAuditPath(fullPath: string): boolean {
  return SENSITIVE_PATH_RE.test(fullPath);
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_RE.test(key);
}

export function redactSensitiveFields<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value;

  const obj = value as object;
  if (seen.has(obj)) return value;
  seen.add(obj);

  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveFields(item, seen)) as unknown as T;
  }

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(k)) {
      out[k] = REDACTED;
    } else {
      out[k] = redactSensitiveFields(v, seen);
    }
  }
  return out as T;
}
