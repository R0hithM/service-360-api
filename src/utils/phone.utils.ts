import { z } from 'zod';

/**
 * Strips all non-digit characters from a phone input.
 */
export function normalizeTenDigitPhone(rawPhone: string): string {
  if (!rawPhone || typeof rawPhone !== 'string') return '';
  return rawPhone.replace(/\D/g, '');
}

/**
 * Returns true if the input contains strictly 10 numeric digits.
 */
export function isTenDigitPhone(rawPhone: string): boolean {
  return /^\d{10}$/.test(normalizeTenDigitPhone(rawPhone));
}

/**
 * Required phone Zod schema: strips non-digits and enforces strictly 10 digits.
 */
export function requiredTenDigitPhoneSchema(fieldLabel = 'Phone number') {
  return z
    .string()
    .trim()
    .transform((val) => normalizeTenDigitPhone(val))
    .refine((val) => /^\d{10}$/.test(val), {
      message: `${fieldLabel} must be exactly 10 digits`,
    });
}

/**
 * Optional/nullable phone Zod schema: allows empty/null/undefined, otherwise enforces strictly 10 digits.
 */
export function optionalTenDigitPhoneSchema(fieldLabel = 'Phone number') {
  return z
    .string()
    .trim()
    .nullish()
    .transform((val) => {
      if (val === undefined) return undefined;
      if (val === null || val === '') return null;
      return normalizeTenDigitPhone(val);
    })
    .refine((val) => val === undefined || val === null || /^\d{10}$/.test(val), {
      message: `${fieldLabel} must be exactly 10 digits`,
    });
}
