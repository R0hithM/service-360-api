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

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(8000),
  UI_URL: z.string().url().default('https://vyavast.in'),

  DATABASE_HOST: z.string().default('localhost'),
  DATABASE_PORT: z.coerce.number().int().positive().default(5432),
  DATABASE_USER: z.string().default('postgres'),
  DATABASE_PASSWORD: z.string().default('postgres'),
  DATABASE_NAME: z.string().default('service_360'),

  JWT_SECRET: z.string().min(16),
  SUPERADMIN_JWT_SECRET: optionalString,

  // Web Push (VAPID) keys for background push notifications
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: z.preprocess(blankToUndefined, z.string().trim().default('mailto:support@vyavast.in')),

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
      .transform((v) => v.replace(/\/+$/, ''))
      .optional(),
  ),
  /** Global upper bound for a single uploaded file, in MB. */
  MEDIA_MAX_FILE_SIZE_MB: z.preprocess(
    blankToUndefined,
    z.coerce.number().positive().max(100).default(10),
  ),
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
