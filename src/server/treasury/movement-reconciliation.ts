import type { ReconciliationOptions, WorkbenchSuggestion } from "@/components/treasury/reconciliation-actions";
import { invoicesOfPayments, supplierInvoiceHref, type InvoiceRef } from "@/server/treasury/invoice-preview";
import { getReconciliationWorkbench, listAllocationsOf, listAssignableAccounts } from "@/server/treasury/workbench";

/** A qué está vinculado un movimiento conciliado (factura o cuenta), para la tabla. */
export type MovementLink = { label: string; href: string | null; invoice?: InvoiceRef };

export type MovementReconciliation = {
  /** Propuestas de los pendientes visibles (la mejor primero). */
  suggestions: Record<string, WorkbenchSuggestion[]>;
  /** Vínculos de los conciliados visibles. */
  links: Record<string, MovementLink[]>;
  /** Datos de los diálogos; null si el usuario no puede conciliar o no hay pendientes. */
  options: ReconciliationOptions | null;
};

const SUGGESTIONS_PER_ROW = 3;

/**
 * Conciliación de las filas visibles de la tabla de movimientos: solo se calculan propuestas para
 * los pendientes de la página (no para todo el histórico) y los vínculos de los ya conciliados.
 */
export async function reconciliationForRows(
  companyId: string,
  rows: Array<{ id: string; reconciliationStatus: string }>,
  { canWrite }: { canWrite: boolean },
): Promise<MovementReconciliation> {
  const pendingIds = rows.filter((row) => row.reconciliationStatus !== "RECONCILED").map((row) => row.id);
  const reconciledIds = rows.filter((row) => row.reconciliationStatus === "RECONCILED").map((row) => row.id);
  const [workbench, accounts, allocations] = await Promise.all([
    pendingIds.length ? getReconciliationWorkbench(companyId, { transactionIds: pendingIds, limit: pendingIds.length }) : null,
    canWrite && pendingIds.length ? listAssignableAccounts(companyId) : Promise.resolve([]),
    listAllocationsOf(companyId, reconciledIds),
  ]);

  const suggestions: Record<string, WorkbenchSuggestion[]> = {};
  for (const movement of workbench?.movements ?? []) {
    suggestions[movement.id] = movement.suggestions.slice(0, SUGGESTIONS_PER_ROW);
  }

  // Facturas de cada propuesta, para poder verlas antes de confirmar.
  const numbers = new Map<string, string>();
  for (const option of [...(workbench?.customerInvoices ?? []), ...(workbench?.supplierInvoices ?? [])]) numbers.set(option.id, option.number);
  const allocationsOfSuggestions = Object.values(suggestions).flat().flatMap((suggestion) => suggestion.allocations);
  const byPayment = await invoicesOfPayments(
    companyId,
    allocationsOfSuggestions.filter((allocation) => allocation.type === "CUSTOMER_PAYMENT").map((allocation) => allocation.targetId),
    allocationsOfSuggestions.filter((allocation) => allocation.type === "SUPPLIER_PAYMENT").map((allocation) => allocation.targetId),
  );
  for (const list of Object.values(suggestions)) {
    for (const suggestion of list) {
      const refs = new Map<string, InvoiceRef>();
      for (const allocation of suggestion.allocations) {
        const ref: InvoiceRef | undefined =
          allocation.type === "CUSTOMER_INVOICE" || allocation.type === "SUPPLIER_INVOICE"
            ? { kind: allocation.type === "CUSTOMER_INVOICE" ? "customer" : "supplier", id: allocation.targetId, number: numbers.get(allocation.targetId) ?? allocation.label ?? "Factura" }
            : byPayment.get(allocation.targetId);
        if (ref) refs.set(ref.id, ref);
      }
      suggestion.invoices = [...refs.values()];
    }
  }

  const links: Record<string, MovementLink[]> = {};
  for (const allocation of allocations) {
    const link: MovementLink =
      allocation.kind === "ACCOUNT"
        ? { label: `${allocation.accountCode ?? ""} · ${allocation.accountName ?? ""}`, href: null }
        : allocation.kind === "CUSTOMER_PAYMENT"
          ? {
              label: `Factura ${allocation.invoiceNumber ?? "—"}`,
              href: allocation.invoiceId ? `/invoices/${allocation.invoiceId}` : null,
              invoice: allocation.invoiceId ? { kind: "customer", id: allocation.invoiceId, number: allocation.invoiceNumber ?? "" } : undefined,
            }
          : {
              label: `Factura ${allocation.supplierInvoiceNumber ?? "—"}`,
              href: allocation.supplierInvoiceId
                ? supplierInvoiceHref(allocation.supplierInvoiceId, allocation.supplierInvoiceOrigin ?? "", allocation.supplierInvoiceNumber ?? "")
                : null,
              invoice: allocation.supplierInvoiceId ? { kind: "supplier", id: allocation.supplierInvoiceId, number: allocation.supplierInvoiceNumber ?? "" } : undefined,
            };
    (links[allocation.bankTransactionId] ??= []).push(link);
  }

  return {
    suggestions,
    links,
    options:
      canWrite && workbench
        ? {
            customerInvoices: workbench.customerInvoices,
            supplierInvoices: workbench.supplierInvoices,
            accounts,
            transferAccounts: workbench.transferAccounts,
            feeAccountId: workbench.feeAccount?.id ?? null,
          }
        : null,
  };
}
