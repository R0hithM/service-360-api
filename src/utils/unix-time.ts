/** Unix time in seconds (schema `*_date` BIGINT columns). */
export function unixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

const IST_OFFSET_SECONDS = 19_800; // +05:30

/** Unix seconds at which the IST calendar day containing `ts` began. */
export function startOfIstDay(ts: number): number {
  return Math.floor((ts + IST_OFFSET_SECONDS) / 86_400) * 86_400 - IST_OFFSET_SECONDS;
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
