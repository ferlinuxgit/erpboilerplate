import { isLikelyFee, normalizeText, toCents, type AllocationInput } from "@/lib/bank-import/allocations";

/*
 * Lógica (sin React) del selector simple de factura para un movimiento del banco: orden de las
 * facturas por parecido y qué se registra al elegir una.
 */

export type PickableInvoice = { id: string; number: string; altNumber?: string | null; partnerName: string; outstanding: number };
type Movement = { amount: number; description: string };

function partnerWords(name: string) {
  return normalizeText(name).split(" ").filter((word) => word.length >= 4 && !["sociedad", "limitada", "slu", "sl", "sa"].includes(word));
}

/** Cuánto se parece una factura al movimiento: número citado, mismo importe, nombre citado y diferencia de importe. */
export function invoiceMatchHints(movement: Movement, invoice: PickableInvoice) {
  const text = ` ${normalizeText(movement.description)} `;
  const numbers = [invoice.number, invoice.altNumber].map((value) => normalizeText(value)).filter((value) => value.length >= 3);
  const numberInText = numbers.some((value) => text.includes(` ${value} `) || text.includes(value.replace(/ /g, "")));
  const sameAmount = toCents(invoice.outstanding) === Math.abs(toCents(movement.amount));
  const nameInText = partnerWords(invoice.partnerName).some((word) => text.includes(` ${word} `));
  return { numberInText, sameAmount, nameInText, difference: Math.abs(Math.abs(movement.amount) - invoice.outstanding) };
}

/** Facturas ordenadas: primero las que el concepto cita o con el mismo importe, después por cercanía de importe. */
export function rankInvoices<T extends PickableInvoice>(movement: Movement, invoices: readonly T[]) {
  return invoices
    .map((invoice) => ({ invoice, hints: invoiceMatchHints(movement, invoice) }))
    .sort((left, right) =>
      Number(right.hints.numberInText) - Number(left.hints.numberInText)
      || Number(right.hints.sameAmount) - Number(left.hints.sameAmount)
      || Number(right.hints.nameInText) - Number(left.hints.nameInText)
      || left.hints.difference - right.hints.difference);
}

export type SingleInvoicePlan =
  | { kind: "exact"; allocations: AllocationInput[] }
  /** El movimiento es menor que lo pendiente: cobro/pago parcial o (en un ingreso) comisión descontada. */
  | { kind: "less"; partial: AllocationInput[]; fee: AllocationInput[] | null; feeAmount: number; leftAfterPartial: number; likelyFee: boolean }
  /** El movimiento es mayor que lo pendiente: hace falta repartirlo entre varias facturas. */
  | { kind: "more"; excess: number };

/** Qué se registra al conciliar el movimiento con una sola factura. */
export function planSingleInvoice(movement: { amount: number }, invoice: PickableInvoice, feeAccountId: string | null): SingleInvoicePlan {
  const isDeposit = movement.amount >= 0;
  const type: AllocationInput["type"] = isDeposit ? "CUSTOMER_INVOICE" : "SUPPLIER_INVOICE";
  const movementCents = Math.abs(toCents(movement.amount));
  const outstandingCents = toCents(invoice.outstanding);
  if (movementCents === outstandingCents) return { kind: "exact", allocations: [{ type, targetId: invoice.id, amount: movementCents / 100 }] };
  if (movementCents > outstandingCents) return { kind: "more", excess: (movementCents - outstandingCents) / 100 };
  const feeCents = outstandingCents - movementCents;
  const fee = isDeposit && feeAccountId
    ? [{ type, targetId: invoice.id, amount: outstandingCents / 100 }, { type: "ACCOUNT" as const, targetId: feeAccountId, amount: -feeCents / 100 }]
    : null;
  return {
    kind: "less",
    partial: [{ type, targetId: invoice.id, amount: movementCents / 100 }],
    fee,
    feeAmount: feeCents / 100,
    leftAfterPartial: feeCents / 100,
    likelyFee: Boolean(fee) && isLikelyFee(outstandingCents, movementCents),
  };
}
