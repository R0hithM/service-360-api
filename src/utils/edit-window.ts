import { ApiError } from '../models/api-error';
import { unixSeconds } from './unix-time';

export const EDIT_WINDOW_DAYS = 30;
export const EDIT_WINDOW_SECONDS = EDIT_WINDOW_DAYS * 24 * 60 * 60;

/**
 * Enforces the 30-day direct edit window on finalized financial records.
 * Records older than 30 days are protected so historical Daily Cashbook
 * closing balances and GST filings remain immutable; adjustments should be
 * recorded via Credit Notes, Returns, or Stock Adjustments.
 */
export function assertWithinEditWindow(
  scope: string,
  recordTimestamp: number | null | undefined,
  label: string,
  nowSeconds: number = unixSeconds(),
): void {
  if (!recordTimestamp || recordTimestamp <= 0) {
    return;
  }
  const tsSeconds =
    recordTimestamp > 99_999_999_999 ? Math.floor(recordTimestamp / 1000) : recordTimestamp;
  if (nowSeconds - tsSeconds > EDIT_WINDOW_SECONDS) {
    throw new ApiError(
      scope,
      `${label} older than ${EDIT_WINDOW_DAYS} days are locked. Please issue a Credit Note, Return, or Adjustment instead.`,
    );
  }
}
