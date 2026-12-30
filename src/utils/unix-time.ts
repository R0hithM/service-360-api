/** Unix time in seconds (schema `*_date` BIGINT columns). */
export function unixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** Normalize unix epoch values that may have been stored in milliseconds to seconds. */
export function normalizeUnixSeconds(ts: number): number {
  return ts > 99_999_999_999 ? Math.floor(ts / 1000) : Math.floor(ts);
}

/** TypeORM bigint <-> number (pg returns BIGINT as string). */
export const unixTimestampTransformer = {
  to: (value: number | null | undefined): number | null | undefined => value,
  from: (value: string | number | null): number | null => {
    if (value === null || value === undefined) {
      return null;
    }
    return Number(value);
  },
};
