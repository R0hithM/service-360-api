import { EntityManager } from 'typeorm';

export interface ConsumedAdvanceResult {
  totalConsumed: number;
  creditNoteCodes: string[];
}

/**
 * Consumes eligible customer advance balances FIFO inside the caller's ACID transaction,
 * strictly excluding active product-linked credit notes.
 * Locks rows with `FOR UPDATE` so concurrent checkouts cannot over-spend advance credit.
 */
export async function consumeCustomerAdvanceFifo(
  manager: EntityManager,
  organizationId: string,
  customerId: string,
  amount: number,
  now: number,
): Promise<ConsumedAdvanceResult> {
  const targetPaise = Math.round(Math.max(0, Number(amount || 0)) * 100);
  if (targetPaise <= 0) {
    return { totalConsumed: 0, creditNoteCodes: [] };
  }

  const eligibleRows = (await manager.query(
    `SELECT credit_note_id AS "creditNoteId",
            code,
            note_type AS "noteType",
            remaining_credit AS "remainingCredit",
            retained_advance_amount AS "retainedAdvanceAmount",
            adjusted_amount AS "adjustedAmount",
            status
     FROM credit_notes
     WHERE organization_id = $1
       AND customer_id = $2
       AND is_deleted = FALSE
       AND (
         (note_type = 'direct' AND status IN ('Issued', 'Partially Refunded', 'Partially Settled') AND remaining_credit > 0)
         OR (retained_advance_amount > 0)
       )
     ORDER BY created_date ASC
     FOR UPDATE`,
    [organizationId, customerId],
  )) as Array<{
    creditNoteId: string;
    code: string;
    noteType: string;
    remainingCredit: string | number;
    retainedAdvanceAmount: string | number;
    adjustedAmount: string | number;
    status: string;
  }>;

  let leftToConsume = targetPaise;
  const creditNoteCodes: string[] = [];

  for (const cnRow of eligibleRows) {
    if (leftToConsume <= 0) break;
    const isDirect = cnRow.noteType === 'direct';
    const availDirect = isDirect ? Math.round(Number(cnRow.remainingCredit || 0) * 100) : 0;
    const availRetained = Math.round(Number(cnRow.retainedAdvanceAmount || 0) * 100);

    const takeDirect = Math.min(leftToConsume, availDirect);
    leftToConsume -= takeDirect;
    const takeRetained = Math.min(leftToConsume, availRetained);
    leftToConsume -= takeRetained;

    if (takeDirect > 0 || takeRetained > 0) {
      const nextRemaining = Math.max(0, availDirect - takeDirect) / 100;
      const nextRetained = Math.max(0, availRetained - takeRetained) / 100;
      const nextAdjusted =
        (Math.round(Number(cnRow.adjustedAmount || 0) * 100) + takeDirect + takeRetained) / 100;
      const nextStatus =
        isDirect && nextRemaining <= 0 && nextRetained <= 0 ? 'Adjusted' : cnRow.status;

      await manager.query(
        `UPDATE credit_notes
         SET remaining_credit = CASE WHEN note_type = 'direct' THEN $1 ELSE remaining_credit END,
             retained_advance_amount = $2,
             adjusted_amount = $3,
             status = $4,
             updated_date = $5
         WHERE organization_id = $6 AND credit_note_id = $7`,
        [nextRemaining, nextRetained, nextAdjusted, nextStatus, now, organizationId, cnRow.creditNoteId],
      );

      if (cnRow.code) {
        creditNoteCodes.push(cnRow.code);
      }
    }
  }

  if (leftToConsume > 0) {
    throw new Error(
      `Insufficient available advance balance (short by ₹${(leftToConsume / 100).toFixed(2)})`,
    );
  }

  return {
    totalConsumed: targetPaise / 100,
    creditNoteCodes,
  };
}
