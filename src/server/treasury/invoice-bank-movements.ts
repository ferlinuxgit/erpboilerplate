import { and, desc, eq, exists, inArray, or } from "drizzle-orm";

import { bankAccount, bankTransaction, bankTransactionAllocation, invoicePayment } from "@/db/schema";
import { db } from "@/lib/db";

export type InvoiceBankMovement = {
  id: string;
  postedAt: Date;
  amount: string;
  description: string;
  reference: string | null;
  bankName: string;
  reconciliationStatus: "PENDING" | "RECONCILED";
  resolution: string | null;
};

/**
 * Movimientos bancarios conciliados con los cobros de una factura emitida. El enlace va siempre
 * por el cobro: la asignación apunta a la aplicación del cobro a la factura (invoicePaymentId), al
 * cobro entero (paymentId, p. ej. una remesa que salda varias facturas) o, en registros antiguos,
 * el movimiento guarda directamente la aplicación (matchedInvoicePaymentId).
 */
export async function listInvoiceBankMovements(companyId: string, invoiceId: string): Promise<InvoiceBankMovement[]> {
  const applicationIds = db
    .select({ id: invoicePayment.id })
    .from(invoicePayment)
    .where(and(eq(invoicePayment.companyId, companyId), eq(invoicePayment.invoiceId, invoiceId)));
  const paymentIds = db
    .select({ id: invoicePayment.paymentId })
    .from(invoicePayment)
    .where(and(eq(invoicePayment.companyId, companyId), eq(invoicePayment.invoiceId, invoiceId)));

  const rows = await db
    .select({
      id: bankTransaction.id,
      postedAt: bankTransaction.postedAt,
      amount: bankTransaction.amount,
      description: bankTransaction.description,
      reference: bankTransaction.reference,
      bankName: bankAccount.bankName,
      reconciliationStatus: bankTransaction.reconciliationStatus,
      resolution: bankTransaction.resolution,
    })
    .from(bankTransaction)
    .innerJoin(bankAccount, eq(bankAccount.id, bankTransaction.bankAccountId))
    .where(and(
      eq(bankAccount.companyId, companyId),
      or(
        inArray(bankTransaction.matchedInvoicePaymentId, applicationIds),
        exists(
          db.select({ id: bankTransactionAllocation.id })
            .from(bankTransactionAllocation)
            .where(and(
              eq(bankTransactionAllocation.bankTransactionId, bankTransaction.id),
              eq(bankTransactionAllocation.companyId, companyId),
              or(inArray(bankTransactionAllocation.invoicePaymentId, applicationIds), inArray(bankTransactionAllocation.paymentId, paymentIds)),
            )),
        ),
      ),
    ))
    .orderBy(desc(bankTransaction.postedAt));

  return rows;
}
