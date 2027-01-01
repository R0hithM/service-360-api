import { Container } from 'typedi';
import { dbConfig } from '../../config/db';
import { isTest } from '../../config/env';
import { logger } from '../../utils/logger';
import {
  DailyLoginOrgRow,
  DailyLoginUserRow,
  EmailService,
} from './email.service';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DIGEST_JOB_KEY = 'daily_login_digest';

export function getIstDateString(date: Date = new Date()): string {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Exact milliseconds until the next 22:00:00 IST (10:00 PM Asia/Kolkata). */
export function getMsUntilNext10PmIst(now: Date = new Date()): number {
  const istNowMs = now.getTime() + IST_OFFSET_MS;
  const istDate = new Date(istNowMs);
  const targetIstMs = Date.UTC(
    istDate.getUTCFullYear(),
    istDate.getUTCMonth(),
    istDate.getUTCDate(),
    22,
    0,
    0,
    0,
  );
  let diff = targetIstMs - istNowMs;
  if (diff <= 0) {
    diff += 24 * 60 * 60 * 1000;
  }
  return diff;
}

function formatEpochToIstTime(epochSec: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(epochSec * 1000));
}

export async function collectTodayLoginDigest(reportDate: string = getIstDateString()) {
  const [y, m, d] = reportDate.split('-').map(Number);
  const startUtcSec = Math.floor((Date.UTC(y, m - 1, d, 0, 0, 0) - IST_OFFSET_MS) / 1000);
  const endUtcSec = startUtcSec + 24 * 60 * 60;

  const orgRows = (await dbConfig.query(
    `
    SELECT
      o.name AS "organizationName",
      COUNT(DISTINCT us.user_id)::int AS "uniqueUsers",
      COUNT(*)::int AS "loginCount",
      MAX(us.login_at)::bigint AS "lastLoginAt"
    FROM user_sessions us
    JOIN organizations o ON o.organization_id = us.organization_id
    WHERE us.login_at >= $1
      AND us.login_at < $2
    GROUP BY o.organization_id, o.name
    ORDER BY MAX(us.login_at) DESC
    `,
    [startUtcSec, endUtcSec],
  )) as Array<{
    organizationName: string;
    uniqueUsers: number;
    loginCount: number;
    lastLoginAt: string | number;
  }>;

  const userRows = (await dbConfig.query(
    `
    SELECT
      u.full_name AS "fullName",
      u.email AS "email",
      o.name AS "organizationName",
      COALESCE(sr.name, r.name, 'Unassigned') AS "roleLabel",
      (u.security_role_id IS NOT NULL) AS "hasErp",
      (u.staff_member_id IS NOT NULL) AS "hasStaff",
      COUNT(*)::int AS "loginCount",
      MAX(us.login_at)::bigint AS "lastLoginAt"
    FROM user_sessions us
    JOIN users u ON u.user_id = us.user_id
    JOIN organizations o ON o.organization_id = us.organization_id
    LEFT JOIN security_roles sr ON sr.security_role_id = u.security_role_id
    LEFT JOIN roles r ON r.role_id = u.role_id
    WHERE us.login_at >= $1
      AND us.login_at < $2
    GROUP BY u.user_id, u.full_name, u.email, o.name, sr.name, r.name, u.security_role_id, u.staff_member_id
    ORDER BY o.name ASC, MAX(us.login_at) DESC
    `,
    [startUtcSec, endUtcSec],
  )) as Array<{
    fullName: string;
    email: string;
    organizationName: string;
    roleLabel: string;
    hasErp: boolean;
    hasStaff: boolean;
    loginCount: number;
    lastLoginAt: string | number;
  }>;

  const organizations: DailyLoginOrgRow[] = orgRows.map((o) => ({
    organizationName: o.organizationName,
    uniqueUsers: Number(o.uniqueUsers || 0),
    loginCount: Number(o.loginCount || 0),
    lastLoginIst: formatEpochToIstTime(Number(o.lastLoginAt || 0)),
  }));

  const users: DailyLoginUserRow[] = userRows.map((u) => ({
    fullName: u.fullName,
    email: u.email,
    organizationName: u.organizationName,
    roleLabel: u.roleLabel,
    portalType: u.hasErp && u.hasStaff ? 'ERP + Staff' : u.hasStaff ? 'Staff Portal' : 'ERP / Admin',
    loginCount: Number(u.loginCount || 0),
    lastLoginIst: formatEpochToIstTime(Number(u.lastLoginAt || 0)),
  }));

  const totalSessions = organizations.reduce((s, o) => s + o.loginCount, 0);

  return {
    reportDate,
    totalOrganizations: organizations.length,
    totalUniqueUsers: users.length,
    totalSessions,
    organizations,
    users,
  };
}

export async function sendDigestIfNotSentToday(): Promise<boolean> {
  const reportDate = getIstDateString();
  const claimed = (await dbConfig.query(
    `
    INSERT INTO scheduled_email_logs (job_key, run_date)
    VALUES ($1, $2::date)
    ON CONFLICT (job_key, run_date) DO NOTHING
    RETURNING run_date
    `,
    [DIGEST_JOB_KEY, reportDate],
  )) as Array<{ run_date: string }>;

  if (!claimed.length) {
    logger.info('DailyLoginDigest: already sent today, skipping', { reportDate });
    return false;
  }

  try {
    const digest = await collectTodayLoginDigest(reportDate);
    await Container.get(EmailService).sendDailyLoginDigest(digest);
    logger.info('DailyLoginDigest: sent 10 PM IST report', {
      reportDate,
      orgs: digest.totalOrganizations,
      users: digest.totalUniqueUsers,
      sessions: digest.totalSessions,
    });
    return true;
  } catch (error) {
    // Release claim so a retry can succeed later if SMTP was temporarily down.
    await dbConfig
      .query(`DELETE FROM scheduled_email_logs WHERE job_key = $1 AND run_date = $2::date`, [
        DIGEST_JOB_KEY,
        reportDate,
      ])
      .catch(() => {});
    logger.error('DailyLoginDigest: failed to send', error instanceof Error ? error.message : error);
    return false;
  }
}

export function startDailyLoginDigestScheduler(): void {
  if (isTest() || process.env.NODE_TEST_CONTEXT) return;

  const scheduleNext = () => {
    const delayMs = getMsUntilNext10PmIst();
    const minutes = Math.round(delayMs / 60_000);
    logger.info(`DailyLoginDigest: next 10:00 PM IST run scheduled in ${minutes} min`);
    const timer = setTimeout(() => {
      void sendDigestIfNotSentToday().finally(() => {
        scheduleNext();
      });
    }, delayMs);
    timer.unref();
  };

  scheduleNext();
}
