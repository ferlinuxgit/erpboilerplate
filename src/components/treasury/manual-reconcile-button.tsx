import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { UndoReconciliationButton } from "@/components/treasury/undo-reconciliation-button";

/** Enlace a la tabla de movimientos pendientes de conciliar, opcionalmente de una cuenta y buscando un concepto. */
export function pendingMovementsHref(options: { account?: string; q?: string } = {}) {
  const params = new URLSearchParams({ reconciliation: "PENDING" });
  if (options.account) params.set("account", options.account);
  if (options.q) params.set("q", options.q);
  return `/treasury/bank-transactions?${params.toString()}`;
}

/**
 * Acción de conciliación en la ficha de un movimiento: los pendientes se concilian en la tabla de
 * movimientos (con su factura propuesta); los conciliados se pueden deshacer.
 */
export function ManualReconcileButton({ description, reconciled, transactionId }: { description: string; reconciled: boolean; transactionId: string }) {
  if (reconciled) return <UndoReconciliationButton transactionId={transactionId} />;
  return (
    <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={pendingMovementsHref({ q: description })}>
      Conciliar
    </Link>
  );
}
