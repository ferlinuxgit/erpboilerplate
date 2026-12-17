import { and, asc, desc, eq, exists, gt, gte, inArray, isNull, or } from "drizzle-orm";

import { bankAccount, bankTransaction, bankTransactionAllocation, customer, invoice, invoicePayment } from "@/db/schema";
import { db } from "@/lib/db";
import { nameSimilarity, referenceStrength } from "@/server/treasury/matching";
import { getReconciliationWorkbench } from "@/server/treasury/workbench";

const PROPOSAL_DAYS_BEFORE = 7;
const MAX_PENDING_CANDIDATES = 300;

export type InvoiceBankMovement = {
  id: string;
  postedAt: Date;
  amount: string;
  description: string;
  reference: string | null;
  bankAccountId: string;
  bankName: string;
  iban: string | null;
  reconciliationStatus: "PENDING" | "RECONCILED";
  resolution: string | null;
  /** Movimiento aún pendiente que la conciliación propone para esta factura (sin aplicar). */
  proposal: { title: string; confidence: "alta" | "media" | "baja" } | null;
};

/**
 * Movimientos bancarios de una factura emitida: los pendientes que se le proponen y los conciliados con sus cobros. El enlace va siempre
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
      bankAccountId: bankTransaction.bankAccountId,
      bankName: bankAccount.bankName,
      iban: bankAccount.iban,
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
              or(
                inArray(bankTransactionAllocation.invoicePaymentId, applicationIds),
                // El cobro entero solo cuenta si la asignación no dice a qué factura va.
                and(isNull(bankTransactionAllocation.invoicePaymentId), inArray(bankTransactionAllocation.paymentId, paymentIds)),
              ),
            )),
        ),
      ),
    ))
    .orderBy(desc(bankTransaction.postedAt));

  const pending = await listPendingProposals(companyId, invoiceId);
  const linked = new Set(rows.map((row) => row.id));
  return [...pending.filter((row) => !linked.has(row.id)), ...rows.map((row) => ({ ...row, proposal: null }))];
}

/**
 * Movimientos pendientes cuya propuesta principal de conciliación (la «Encontrada» que se ve en
 * Movimientos bancarios) apunta a esta factura o a uno de sus cobros: así se pueden revisar desde la factura.
 * Solo se enseñan las que tienen algo más que el importe: confianza alta, un cobro ya registrado de
 * esta factura, o el concepto cita su número o el nombre del cliente. Si no, cualquier ingreso del
 * mismo importe de otro cliente aparecería aquí (en Tesorería sí se propone, pero junto al movimiento).
 */
async function listPendingProposals(companyId: string, invoiceId: string): Promise<InvoiceBankMovement[]> {
  const applications = await db
    .select({ id: invoicePayment.id })
    .from(invoicePayment)
    .where(and(eq(invoicePayment.companyId, companyId), eq(invoicePayment.invoiceId, invoiceId)));
  const applicationIds = new Set(applications.map((row) => row.id));
  const [target] = await db
    .select({ issueDate: invoice.issueDate, number: invoice.number, customerName: customer.name })
    .from(invoice)
    .leftJoin(customer, eq(customer.id, invoice.customerId))
    .where(and(eq(invoice.companyId, companyId), eq(invoice.id, invoiceId)))
    .limit(1);
  if (!target) return [];
  // Solo ingresos pendientes desde poco antes de la factura (un cobro no llega antes de emitirla):
  // la mesa de conciliación revisa como mucho unos cientos y no deben quedar fuera los recientes.
  const candidates = await db
    .select({ id: bankTransaction.id, iban: bankAccount.iban })
    .from(bankTransaction)
    .innerJoin(bankAccount, eq(bankAccount.id, bankTransaction.bankAccountId))
    .where(and(
      eq(bankAccount.companyId, companyId),
      eq(bankTransaction.reconciliationStatus, "PENDING"),
      gt(bankTransaction.amount, "0"),
      gte(bankTransaction.postedAt, new Date(target.issueDate.getTime() - PROPOSAL_DAYS_BEFORE * 86_400_000)),
    ))
    .orderBy(asc(bankTransaction.postedAt))
    .limit(MAX_PENDING_CANDIDATES);
  if (candidates.length === 0) return [];
  const ibanOf = new Map(candidates.map((row) => [row.id, row.iban]));
  const { movements } = await getReconciliationWorkbench(companyId, { transactionIds: candidates.map((row) => row.id), limit: candidates.length });

  const result: InvoiceBankMovement[] = [];
  for (const movement of movements) {
    const text = `${movement.description} ${movement.reference ?? ""}`;
    const citesInvoice = referenceStrength(target.number, text) > 0 || nameSimilarity(target.customerName, text) >= 0.5;
    // Solo la propuesta principal (la «Encontrada» de la tabla): si el movimiento apunta a otra
    // factura, no es de esta aunque esta aparezca entre las otras posibilidades.
    const [proposal] = movement.suggestions;
    if (!proposal || proposal.confidence === "baja") continue;
    const pointsHere = proposal.allocations.some((allocation) =>
      (allocation.type === "CUSTOMER_INVOICE" && allocation.targetId === invoiceId && (citesInvoice || proposal.confidence === "alta"))
      || (allocation.type === "CUSTOMER_PAYMENT" && applicationIds.has(allocation.targetId)));
    if (!pointsHere) continue;
    result.push({
      id: movement.id,
      postedAt: movement.postedAt,
      amount: movement.amount.toFixed(2),
      description: movement.description,
      reference: movement.reference,
      bankAccountId: movement.bankAccountId,
      bankName: movement.bankName,
      iban: ibanOf.get(movement.id) ?? null,
      reconciliationStatus: "PENDING",
      resolution: null,
      proposal: { title: proposal.title, confidence: proposal.confidence },
    });
  }
  return result.sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());
}
