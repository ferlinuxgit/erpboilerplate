"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { AssignAccountDialog, type TransferAccountOption } from "@/components/treasury/assign-account-dialog";
import { InvoicePickerDialog } from "@/components/treasury/invoice-picker-dialog";
import { acceptSafeReconciliations, applyReconciliation } from "@/components/treasury/reconciliation-api";
import { SplitAllocationDialog, type AccountOption, type InvoiceOption } from "@/components/treasury/split-allocation-dialog";
import { undoReconciliationRequest } from "@/components/treasury/undo-reconciliation-button";
import { Button, buttonVariants } from "@/components/ui/button";
import { EmptyState, InlineAlert } from "@/components/ui/page";
import type { AllocationInput } from "@/lib/bank-import/allocations";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export type WorkbenchSuggestion = {
  key: string;
  kind: string;
  title: string;
  detail: string;
  score: number;
  confidence: "alta" | "media" | "baja";
  safe: boolean;
  ruleId?: string;
  allocations: AllocationInput[];
};

export type WorkbenchMovementRow = {
  id: string;
  bankAccountId?: string;
  bankName: string;
  amount: number;
  description: string;
  reference: string | null;
  postedAt: Date | string;
  suggestions: WorkbenchSuggestion[];
};

type Props = {
  movements: WorkbenchMovementRow[];
  customerInvoices: InvoiceOption[];
  supplierInvoices: InvoiceOption[];
  accounts: AccountOption[];
  /** Otras cuentas de tesorería (bancos y pasarelas) para los traspasos. */
  transferAccounts?: TransferAccountOption[];
  /** Subcuenta de comisiones (626), propuesta para la diferencia de un cobro. */
  feeAccountId?: string | null;
  currencyCode: string;
  canWrite: boolean;
  focusId?: string | null;
  truncated: boolean;
  /** Se muestra el banco de cada movimiento (hay varias cuentas y no se filtra por una). */
  showBank?: boolean;
};

function describeResult(created: string[]) {
  return created.length ? `Registrado: ${created.join(", ")}.` : "El banco y las facturas ya cuadran.";
}

/** Primera letra en mayúscula («factura F-1» → «Factura F-1»). */
function capitalize(text: string) {
  return text ? text[0].toLocaleUpperCase("es") + text.slice(1) : text;
}

/**
 * Conciliación en una lista: cada movimiento del banco con la factura (o cuenta) que hemos
 * encontrado y un botón para confirmarla; si no hay nada, «Elegir factura» abre un selector
 * sencillo. Nada se aplica sin confirmar y todo se puede deshacer desde el aviso.
 */
export function ReconciliationWorkbench({ accounts, canWrite, currencyCode, customerInvoices, feeAccountId = null, focusId, movements, showBank = false, supplierInvoices, transferAccounts = [], truncated }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pickFor, setPickFor] = useState<WorkbenchMovementRow | null>(null);
  const [splitFor, setSplitFor] = useState<WorkbenchMovementRow | null>(null);
  const [assignFor, setAssignFor] = useState<WorkbenchMovementRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const safeIds = movements.filter((movement) => movement.suggestions[0]?.safe).map((movement) => movement.id);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`movement-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [focusId]);

  async function undo(ids: string[]) {
    try {
      const result = await undoReconciliationRequest(ids);
      toast.success(result.undone.length === 1 ? "Conciliación deshecha." : `${result.undone.length} conciliaciones deshechas.`, {
        description: result.failed.length ? `${result.failed.length} no se pudieron deshacer: ${result.failed[0].reason}` : "Los movimientos vuelven a estar pendientes.",
      });
      router.refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudo deshacer.");
    }
  }

  function notifyApplied(transactionId: string, title: string, description: string) {
    toast.success(title, { description, action: { label: "Deshacer", onClick: () => void undo([transactionId]) }, duration: 10_000 });
  }

  async function accept(movement: WorkbenchMovementRow, suggestion: WorkbenchSuggestion) {
    setBusy(movement.id);
    setError(null);
    try {
      const result = await applyReconciliation({ transactionId: movement.id, allocations: suggestion.allocations, ruleId: suggestion.ruleId ?? null });
      notifyApplied(movement.id, `Conciliado: ${capitalize(suggestion.title)}`, describeResult(result.createdPayments));
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo conciliar el movimiento.");
    } finally {
      setBusy(null);
    }
  }

  async function acceptAllSafe() {
    setBusy("bulk");
    setError(null);
    try {
      const result = await acceptSafeReconciliations(safeIds);
      const applied = result.applied.map((entry) => entry.transactionId);
      toast.success(`${applied.length} ${applied.length === 1 ? "movimiento conciliado" : "movimientos conciliados"}.`, {
        description: result.skipped.length ? `${result.skipped.length} no se pudieron aplicar: ${result.skipped[0].reason}` : undefined,
        action: applied.length ? { label: "Deshacer todo", onClick: () => void undo(applied) } : undefined,
        duration: 15_000,
      });
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudieron confirmar los movimientos.");
    } finally {
      setBusy(null);
    }
  }

  if (movements.length === 0) {
    return (
      <EmptyState
        title="Todo conciliado"
        description="No quedan movimientos del banco por revisar."
        action={<Link className={buttonVariants({ size: "sm" })} href="/treasury/import">Importar extracto</Link>}
      />
    );
  }

  return (
    <div className="space-y-3" data-testid="reconciliation-workbench">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm">
          <strong>{movements.length}{truncated ? "+" : ""}</strong> {movements.length === 1 ? "movimiento por revisar" : "movimientos por revisar"}
          {safeIds.length ? <> · <strong>{safeIds.length}</strong> con factura encontrada</> : null}
        </p>
        {canWrite && safeIds.length > 1 ? (
          <Button data-testid="accept-safe-suggestions" disabled={busy !== null} onClick={() => void acceptAllSafe()} type="button">
            {busy === "bulk" ? "Confirmando…" : `Confirmar las ${safeIds.length} encontradas`}
          </Button>
        ) : null}
      </div>

      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}

      <ol className="space-y-2">
        {movements.map((movement) => {
          const isDeposit = movement.amount >= 0;
          const [best, ...others] = movement.suggestions;
          const working = busy === movement.id;
          return (
            <li
              className={cn("border border-window-dark-shadow bg-card p-3 shadow-raised", focusId === movement.id && "ring-2 ring-focus")}
              data-testid="workbench-movement"
              id={`movement-${movement.id}`}
              key={movement.id}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{formatDate(movement.postedAt)}{showBank ? ` · ${movement.bankName}` : ""}</p>
                  <p className="font-medium break-words">{movement.description}</p>
                </div>
                <p className={cn("shrink-0 font-mono text-lg font-bold tabular-nums", isDeposit ? "text-success" : "text-foreground")}>
                  {isDeposit ? "+" : ""}{formatMoney(movement.amount, currencyCode)}
                </p>
              </div>

              {best ? (
                <div className="mt-2 border-l-4 border-success bg-window-panel p-2" data-testid="workbench-suggestion">
                  <p className="text-xs font-bold uppercase tracking-wide text-success">{best.confidence === "baja" ? "Posible coincidencia" : "Encontrado"}</p>
                  <p className="font-medium">{capitalize(best.title)}</p>
                  <p className="text-xs text-muted-foreground">{best.detail}</p>
                  {canWrite ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Button disabled={busy !== null} onClick={() => void accept(movement, best)} size="sm" type="button">
                        {working ? "Confirmando…" : "Confirmar"}
                      </Button>
                      <Button disabled={busy !== null} onClick={() => setPickFor(movement)} size="sm" type="button" variant="outline">Elegir otra factura</Button>
                      <Button disabled={busy !== null} onClick={() => setAssignFor(movement)} size="sm" type="button" variant="ghost">No es una factura…</Button>
                    </div>
                  ) : null}
                  {others.length && canWrite ? (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-xs text-muted-foreground">Otras posibilidades ({others.length})</summary>
                      <ul className="mt-1 space-y-1">
                        {others.map((suggestion) => (
                          <li className="flex flex-wrap items-center justify-between gap-2" key={suggestion.key}>
                            <span className="min-w-0">
                              <span className="block">{capitalize(suggestion.title)}</span>
                              <span className="block text-xs text-muted-foreground">{suggestion.detail}</span>
                            </span>
                            <Button disabled={busy !== null} onClick={() => void accept(movement, suggestion)} size="sm" type="button" variant="outline">Usar esta</Button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <p className="mr-auto text-sm text-muted-foreground">No hemos encontrado la factura.</p>
                  {canWrite ? (
                    <>
                      <Button disabled={busy !== null} onClick={() => setPickFor(movement)} size="sm" type="button">Elegir factura</Button>
                      <Button disabled={busy !== null} onClick={() => setAssignFor(movement)} size="sm" type="button" variant="outline">No es una factura…</Button>
                    </>
                  ) : null}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {truncated ? <p className="text-xs text-muted-foreground">Se muestran los 100 movimientos más antiguos. Concílialos para ver los siguientes.</p> : null}

      {pickFor ? (
        <InvoicePickerDialog
          currencyCode={currencyCode}
          feeAccountId={feeAccountId}
          invoices={pickFor.amount >= 0 ? customerInvoices : supplierInvoices}
          movement={pickFor}
          onAdvanced={() => { setSplitFor(pickFor); setPickFor(null); }}
          onClose={() => setPickFor(null)}
          onSubmit={async (allocations, invoice) => {
            const result = await applyReconciliation({ transactionId: pickFor.id, allocations });
            notifyApplied(pickFor.id, `Conciliado con ${invoice.number}.`, describeResult(result.createdPayments));
            setPickFor(null);
            router.refresh();
          }}
          open
        />
      ) : null}
      {splitFor ? (
        <SplitAllocationDialog
          accounts={accounts}
          currencyCode={currencyCode}
          defaultDifferenceAccountId={splitFor.amount >= 0 ? feeAccountId : null}
          invoices={splitFor.amount >= 0 ? customerInvoices : supplierInvoices}
          movement={splitFor}
          onClose={() => setSplitFor(null)}
          onSubmit={async (allocations) => {
            const result = await applyReconciliation({ transactionId: splitFor.id, allocations });
            notifyApplied(splitFor.id, "Movimiento conciliado.", describeResult(result.createdPayments));
            setSplitFor(null);
            router.refresh();
          }}
          open
        />
      ) : null}
      {assignFor ? (
        <AssignAccountDialog
          accounts={accounts}
          currencyCode={currencyCode}
          movement={assignFor}
          transferAccounts={transferAccounts.filter((account) => account.bankAccountId !== assignFor.bankAccountId)}
          onClose={() => setAssignFor(null)}
          onSubmit={async ({ accountId, remember }) => {
            await applyReconciliation({
              transactionId: assignFor.id,
              allocations: [{ type: "ACCOUNT", targetId: accountId, amount: Math.abs(assignFor.amount) }],
              remember,
            });
            notifyApplied(assignFor.id, "Asignado a cuenta.", remember ? "Regla guardada: la próxima vez te lo propondremos." : "Ya no está pendiente.");
            setAssignFor(null);
            router.refresh();
          }}
          open
        />
      ) : null}
    </div>
  );
}
