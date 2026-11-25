/**
 * Integer minor-unit (paise) monetary arithmetic helpers.
 * Avoids IEEE-754 floating-point drift in payment allocations, invoice balances, and ledgers.
 */

export function toPaise(amount: number): number {
  if (!Number.isFinite(amount)) {
    throw new Error('Invalid monetary amount');
  }
  return Math.round(amount * 100);
}

export function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

export function sumPaise(amounts: number[]): number {
  return amounts.reduce((sum, val) => sum + toPaise(val), 0);
}
