/**
 * Shared helpers for generic CSV bulk imports (customers, contracts/AMC,
 * opening dues, service reminders, history, and historical invoices).
 * Pure functions so they can be unit tested without a database.
 */

export const IMPORT_BATCH_SIZE = 250;
export const DEFAULT_IMPORT_SOURCE = 'csv_bulk_import';

const IST_OFFSET = '+05:30';
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PINCODE_RE = /^[0-9]{6}$/;

/** Trims and collapses empty strings to null. */
export function cleanCsvText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).replace(/^\uFEFF/, '').trim();
  return s.length > 0 ? s : null;
}

/** Case-insensitive lookup key with collapsed internal whitespace. */
export function normalizeLookupKey(value: unknown): string {
  const s = cleanCsvText(value);
  return s ? s.replace(/\s+/g, ' ').toLowerCase() : '';
}

/**
 * Extracts a clean 10-digit Indian mobile number from messy legacy/Excel inputs
 * (e.g. "+91 98765-43210", "09876543210", "9876543210.0"). Returns null if invalid.
 */
export function normalizeOptionalPhone(value: unknown): string | null {
  const raw = cleanCsvText(value);
  if (!raw) return null;
  const stripped = raw.replace(/\.0+$/, '');
  const digits = stripped.replace(/\D/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return null;
}

/** Enforces customers.ck_customers_pincode (exact 6 digits or null). */
export function sanitizePincode(value: unknown): { pincode: string | null; invalid: boolean } {
  const raw = cleanCsvText(value);
  if (!raw) return { pincode: null, invalid: false };
  const stripped = raw.replace(/\.0+$/, '').replace(/\s+/g, '');
  if (PINCODE_RE.test(stripped)) return { pincode: stripped, invalid: false };
  return { pincode: null, invalid: true };
}

/** Normalizes GSTIN to uppercase and derives PAN (chars 3–12) when valid. */
export function parseGstinAndPan(value: unknown): {
  gstin: string | null;
  pan: string | null;
} {
  const raw = cleanCsvText(value);
  if (!raw) return { gstin: null, pan: null };
  const upper = raw.toUpperCase().replace(/\s+/g, '');
  if (upper.length > 15) return { gstin: upper.slice(0, 15), pan: null };
  const pan = GSTIN_RE.test(upper) ? upper.slice(2, 12) : null;
  return { gstin: upper, pan };
}

/**
 * Normalizes a legacy date string into canonical `YYYY-MM-DD`, supporting:
 * - `YYYY-MM-DD` (and ISO datetime strings starting with `YYYY-MM-DD`)
 * - `DD-MM-YYYY` / `DD/MM/YYYY`
 */
export function normalizeIsoDate(value: unknown): string | null {
  const raw = cleanCsvText(value);
  if (!raw) return null;

  const isoMatch = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  const dmyMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (isValidCalendarDate(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return null;
  }

  return null;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Converts a date-only string into Unix epoch seconds anchored at 12:00 IST
 * (+05:30) so it never shifts 1 day backward under UTC/IST conversion.
 */
export function parseIstDateToEpochSeconds(value: unknown): number | null {
  const iso = normalizeIsoDate(value);
  if (!iso) return null;
  const ms = Date.parse(`${iso}T12:00:00${IST_OFFSET}`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

/** Splits an array into fixed-size chunks for batched DB transactions. */
export function chunkArray<T>(items: T[], size: number = IMPORT_BATCH_SIZE): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}
