import dotenv from 'dotenv';
import { z } from 'zod';

const envFound = dotenv.config();
if (!envFound) {
  throw new Error("⚠️  Couldn't find .env file  ⚠️");
}

// ---------------------------------------------------------------------------
// Zod schema – single source of truth for all environment variables
// ---------------------------------------------------------------------------
/** Treats blank values (e.g. `R2_BUCKET=`) as unset so optional keys stay optional. */
const blankToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalString = z.preprocess(blankToUndefined, z.string().trim().min(1).optional());

/** True for the R2 S3 API host (incl. jurisdiction hosts like `<acct>.eu.r2.cloudflarestorage.com`). */
export const isR2ApiEndpoint = (url: string): boolean => {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'r2.cloudflarestorage.com' || host.endsWith('.r2.cloudflarestorage.com');
  } catch {
    return false;
  }
};

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(8000),
  /**
   * Allowed UI origin(s) for CORS, comma-separated,
   * e.g. `https://vyavast.in,https://www.vyavast.in`.
   * Each entry is normalised to its origin (no path / trailing slash).
   */
  UI_URL: z
    .string()
    .default('https://vyavast.in,https://www.vyavast.in')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().url()).min(1))
    .transform((urls) => [...new Set(urls.map((u) => new URL(u).origin))]),

  DATABASE_HOST: z.string().default('localhost'),
  DATABASE_PORT: z.coerce.number().int().positive().default(5432),
  DATABASE_USER: z.string().default('postgres'),
  DATABASE_PASSWORD: z.string().default('postgres'),
  DATABASE_NAME: z.string().default('service_360'),

  JWT_SECRET: z.string().min(16),
  SUPERADMIN_JWT_SECRET: optionalString,

  // Cloudflare R2 (S3-compatible) object storage for media uploads.
  // Optional so local dev / CI boot without it; media endpoints return a
  // clear "not configured" error until all R2_* keys are set.
  R2_ACCOUNT_ID: optionalString,
  R2_ACCESS_KEY_ID: optionalString,
  R2_SECRET_ACCESS_KEY: optionalString,
  R2_BUCKET: optionalString,
  /** Public base URL of the bucket (custom domain or r2.dev), no trailing slash. */
  R2_PUBLIC_BASE_URL: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .url()
      // The S3 API endpoint (<account>.r2.cloudflarestorage.com) needs signed
      // requests, so URLs built from it are private and break in the browser.
      .refine((v) => !isR2ApiEndpoint(v), {
        message:
          'R2_PUBLIC_BASE_URL must be the bucket public URL (https://pub-xxxx.r2.dev or a custom domain), not the S3 API endpoint (*.r2.cloudflarestorage.com).',
      })
      .transform((v) => v.replace(/\/+$/, ''))
      .optional(),
  ),
  /** Global upper bound for a single uploaded file, in MB. */
  MEDIA_MAX_FILE_SIZE_MB: z.preprocess(
    blankToUndefined,
    z.coerce.number().positive().max(100).default(10),
  ),

  // Web Push (VAPID). Optional: push notifications are disabled until all
  // three are set. Generate keys with `npx web-push generate-vapid-keys`.
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  /** Contact for push services: `mailto:ops@example.com` or an https URL. */
  VAPID_SUBJECT: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .refine((v) => v.startsWith('mailto:') || v.startsWith('https://'), {
        message: 'VAPID_SUBJECT must start with mailto: or https://',
      })
      .optional(),
  ),

  // Outgoing email (Zoho SMTP). Off by default so local/dev never emails real people.
  /** Only `true` sends; when off, emails are logged (subject + masked recipient) and skipped. */
  EMAIL_ENABLED: z
    .preprocess(
      (v) => (typeof v === 'string' ? blankToUndefined(v.trim().toLowerCase()) : v),
      z.enum(['true', 'false']).default('false'),
    )
    .transform((v) => v === 'true'),
  SMTP_HOST: z.preprocess(blankToUndefined, z.string().trim().default('smtppro.zoho.in')),
  /** 465 = TLS from the start; any other port (587) requires STARTTLS. */
  SMTP_PORT: z.preprocess(blankToUndefined, z.coerce.number().int().positive().default(465)),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  /** Sender address; defaults to SMTP_USER. Zoho rejects anything but the mailbox or its aliases. */
  SMTP_FROM_EMAIL: z.preprocess(blankToUndefined, z.string().trim().email().optional()),
  SMTP_FROM_NAME: z.preprocess(blankToUndefined, z.string().trim().default('VYAVAST')),
  /** Internal operations / support email for registration, user creation & daily 10 PM IST digest. */
  SUPPORT_NOTIFY_EMAIL: z.preprocess(
    blankToUndefined,
    z.string().trim().email().default('support@vyavast.in'),
  ),
  /** Public folder holding the logo images used in emails, no trailing slash. */
  EMAIL_ASSETS_BASE_URL: z.preprocess(
    blankToUndefined,
    z
      .string()
      .trim()
      .url()
      .default('https://www.vyavast.in/brand')
      .transform((v) => v.replace(/\/+$/, '')),
  ),
}).superRefine((v, ctx) => {
  if (v.EMAIL_ENABLED) {
    for (const key of ['SMTP_USER', 'SMTP_PASS'] as const) {
      if (!v[key]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} is required when EMAIL_ENABLED=true.`,
        });
      }
    }
    if (v.SMTP_USER && !v.SMTP_FROM_EMAIL && !z.string().email().safeParse(v.SMTP_USER).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SMTP_FROM_EMAIL'],
        message: 'Set SMTP_FROM_EMAIL when SMTP_USER is not an email address.',
      });
    }
  }
  const vapid = [v.VAPID_PUBLIC_KEY, v.VAPID_PRIVATE_KEY, v.VAPID_SUBJECT];
  const set = vapid.filter(Boolean).length;
  if (set > 0 && set < vapid.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['VAPID_PUBLIC_KEY'],
      message: 'Set all of VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, or none of them.',
    });
  }
});

// ---------------------------------------------------------------------------
// Parse & export
// ---------------------------------------------------------------------------
const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('❌ Invalid environment variables:');
  console.error(parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;

// ---------------------------------------------------------------------------
// Convenience helpers
// ---------------------------------------------------------------------------
export const isDevelopment = (): boolean => env.NODE_ENV === 'development';
export const isProduction = (): boolean => env.NODE_ENV === 'production';
export const isTest = (): boolean => env.NODE_ENV === 'test';
