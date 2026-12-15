import Link from "next/link";

import { DeleteButton } from "@/components/delete-button";
import { buttonVariants } from "@/components/ui/button";
import { UndoReconciliationButton } from "@/components/treasury/undo-reconciliation-button";

type Transaction = { id: string; reconciliationStatus: string };

/** Acciones secundarias de la fila: deshacer la conciliación, o editar/borrar un movimiento pendiente. */
export function BankTransactionRowActions({ transaction }: { transaction: Transaction }) {
  if (transaction.reconciliationStatus === "RECONCILED") {
    return (
      <div className="flex flex-wrap justify-end gap-2">
        <UndoReconciliationButton transactionId={transaction.id} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={`/treasury/bank-transactions/${transaction.id}/edit`}>Editar</Link>
      <DeleteButton url={`/api/bank-transactions/${transaction.id}`} />
    </div>
  );
}
