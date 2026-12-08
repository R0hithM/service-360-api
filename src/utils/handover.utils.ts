import { fromPaise, toPaise } from './currency';

export interface HandoverAmountsPaise {
  collectedPaise: number;
  submittedPaise: number;
  pendingPaise: number;
}

export interface HandoverSplitPart {
  channel: 'Cash' | 'UPI';
  amount: number;
}

export interface HandoverCapableRequest {
  customerPaidAmount?: number | string | null;
  officeVerifiedCash?: number | string | null;
  cashHandedOver?: number | string | null;
  cashShortfall?: number | string | null;
  paymentMode?: string | null;
}

const HANDOVER_SPLIT_REGEX = /Handover Split:\s*Cash=([0-9]+(?:\.[0-9]+)?)\|UPI=([0-9]+(?:\.[0-9]+)?)/i;
const HANDOVER_SPLIT_PREFIX_REGEX = /Handover Split:\s*Cash=[^|•\r\n]*\|UPI=[^•\r\n]*\s*•?\s*/gi;

/**
 * Single paise-safe source of truth for technician cash handover totals.
 */
export function computeHandoverAmounts(sr: HandoverCapableRequest): HandoverAmountsPaise {
  const collectedPaise = Math.max(0, toPaise(Number(sr.customerPaidAmount || 0)));
  const submittedPaise = Math.max(
    0,
    toPaise(Number(sr.officeVerifiedCash ?? sr.cashHandedOver ?? 0)),
  );
  const rawShortfallPaise = Math.max(0, toPaise(Number(sr.cashShortfall ?? 0)));
  const isCash = (sr.paymentMode || '').trim().toLowerCase() === 'cash';
  const pendingPaise = isCash
    ? Math.max(0, rawShortfallPaise > 0 ? rawShortfallPaise : collectedPaise - submittedPaise)
    : Math.max(0, rawShortfallPaise);

  return { collectedPaise, submittedPaise, pendingPaise };
}

/**
 * Removes any embedded `Handover Split: Cash=...|UPI=...` prefix from free-form notes.
 */
export function stripHandoverSplitPrefix(notes?: string | null): string {
  if (!notes) return '';
  return notes.replace(HANDOVER_SPLIT_PREFIX_REGEX, '').trim();
}

/**
 * Safely parses `Handover Split: Cash=...|UPI=...` from payment notes.
 * Rejects NaN, negative, or malformed numbers and clamps against `totalAmount` when provided.
 */
export function parseHandoverSplitFromNotes(
  notes?: string | null,
  totalAmount?: number | null,
): HandoverSplitPart[] | null {
  if (!notes) return null;
  const match = notes.match(HANDOVER_SPLIT_REGEX);
  if (!match) return null;

  const rawCash = Number(match[1]);
  const rawUpi = Number(match[2]);
  if (!Number.isFinite(rawCash) || !Number.isFinite(rawUpi) || rawCash < 0 || rawUpi < 0) {
    return null;
  }

  let cashPaise = toPaise(rawCash);
  let upiPaise = toPaise(rawUpi);
  if (cashPaise <= 0 && upiPaise <= 0) return null;

  if (totalAmount !== undefined && totalAmount !== null && Number.isFinite(totalAmount)) {
    const totalPaise = Math.max(0, toPaise(totalAmount));
    if (cashPaise + upiPaise > totalPaise) {
      upiPaise = Math.min(upiPaise, totalPaise);
      cashPaise = Math.max(0, totalPaise - upiPaise);
    }
  }

  const parts: HandoverSplitPart[] = [];
  if (cashPaise > 0) parts.push({ channel: 'Cash', amount: fromPaise(cashPaise) });
  if (upiPaise > 0) parts.push({ channel: 'UPI', amount: fromPaise(upiPaise) });
  return parts.length > 0 ? parts : null;
}

/**
 * Idempotently encodes a Cash + UPI split prefix onto payment notes when both channels are positive.
 */
export function formatHandoverSplitNote(
  cashAmount: number,
  upiAmount: number,
  baseNotes?: string | null,
): string {
  const cleanBase = stripHandoverSplitPrefix(baseNotes);
  const cashPaise = Math.max(0, toPaise(cashAmount));
  const upiPaise = Math.max(0, toPaise(upiAmount));
  if (cashPaise > 0 && upiPaise > 0) {
    const prefix = `Handover Split: Cash=${fromPaise(cashPaise)}|UPI=${fromPaise(upiPaise)}`;
    return cleanBase ? `${prefix} • ${cleanBase}` : prefix;
  }
  return cleanBase;
}

export interface ClosureHandoverSplitInput {
  customerPaymentMode?: string | null;
  customerPaid: number;
  cashHandedOver: number;
  handoverUpiAmount?: number | null;
  requestNumber: string;
}

export interface ClosureHandoverSplitResult {
  paymentMode: string;
  notes: string;
  handoverCashPart: number;
  handoverUpi: number;
}

/**
 * Centrally resolves the payment mode and Cash + UPI handover split note
 * for service closure create/edit flows, clamping UPI handover to `cashHandedOver`.
 */
export function resolveClosureHandoverSplit(
  input: ClosureHandoverSplitInput,
): ClosureHandoverSplitResult {
  const baseMode = input.customerPaymentMode || 'Cash';
  const isCashCollection = baseMode.trim().toLowerCase() === 'cash';
  const maxUpiPaise = isCashCollection
    ? Math.min(Math.max(0, toPaise(input.customerPaid)), Math.max(0, toPaise(input.cashHandedOver)))
    : 0;
  const handoverUpiPaise = Math.min(maxUpiPaise, Math.max(0, toPaise(Number(input.handoverUpiAmount || 0))));
  const handoverCashPaise = Math.max(0, toPaise(input.customerPaid) - handoverUpiPaise);

  const handoverUpi = fromPaise(handoverUpiPaise);
  const handoverCashPart = fromPaise(handoverCashPaise);

  const paymentMode =
    handoverUpiPaise > 0 ? (handoverCashPaise > 0 ? 'Cash + UPI' : 'UPI') : baseMode;

  const notes = formatHandoverSplitNote(
    handoverCashPart,
    handoverUpi,
    `Initial on-site payment for Service ${input.requestNumber}`,
  );

  return { paymentMode, notes, handoverCashPart, handoverUpi };
}
