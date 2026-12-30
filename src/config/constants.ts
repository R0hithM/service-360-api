export const PAGINATION = {
  DEFAULT_PAGE: 1,
  DEFAULT_LIMIT: 10,
  MAX_LIMIT: 100,
};

export const AUTH = {
  BCRYPT_ROUNDS: 12,
  DEFAULT_ADMIN_ROLE_NAME: 'Admin',
} as const;

/**
 * A session is a short-lived access JWT plus an opaque refresh token. Each
 * refresh moves the session `SESSION_IDLE_DAYS` ahead, so only users who stay
 * away longer than that have to log in again.
 */
export const SESSION = {
  ACCESS_TOKEN_TTL: '1h',
  SESSION_IDLE_DAYS: 7,
  /** How long the previous refresh token still works (two tabs refreshing at once). */
  REFRESH_GRACE_SECONDS: 60,
} as const;

export const ROLES = {
  /**
   * Additional system roles seeded for every new organization (alongside the
   * Admin role, which keeps all catalog permissions). These roles are created
   * with is_system = true and no role_permissions rows — permission
   * assignment for them is expected to land with a future roles-permissions
   * API. is_system is never accepted via the roles API payloads.
   */
  SYSTEM_ROLE_SEED_NAMES: ['Manager', 'Technician', 'Sales Executive'],
} as const;
