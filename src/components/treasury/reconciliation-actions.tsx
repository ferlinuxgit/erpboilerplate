"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";

import { AssignAccountDialog, type TransferAccountOption } from "@/components/treasury/assign-account-dialog";
import { InvoicePickerDialog } from "@/components/treasury/invoice-picker-dialog";
import { acceptSafeReconciliations, applyReconciliation } from "@/components/treasury/reconciliation-api";
import { SplitAllocationDialog, type AccountOption, type InvoiceOption } from "@/components/treasury/split-allocation-dialog";
import { undoReconciliationRequest } from "@/components/treasury/undo-reconciliation-button";
import type { AllocationInput } from "@/lib/bank-import/allocations";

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
  /** Facturas a las que apunta la propuesta, para verlas antes de confirmar. */
  invoices?: InvoiceRef[];
};

/** Factura que se puede abrir en la vista rápida. */
export type InvoiceRef = { kind: "customer" | "supplier"; id: string; number: string };

/** Movimiento pendiente sobre el que se puede actuar (confirmar, elegir factura o asignar a cuenta). */
export type ReconcilableMovement = {
  id: string;
  bankAccountId: string;
  amount: number;
  description: string;
  postedAt: Date | string;
};

/** Datos que necesitan los diálogos de conciliación (facturas abiertas y cuentas). */
export type ReconciliationOptions = {
  customerInvoices: InvoiceOption[];
  supplierInvoices: InvoiceOption[];
  accounts: AccountOption[];
  transferAccounts: TransferAccountOption[];
  /** Subcuenta de comisiones (626), propuesta para la diferencia de un cobro. */
  feeAccountId: string | null;
};

function describeResult(created: string[]) {
  return created.length ? `Registrado: ${created.join(", ")}.` : "El banco y las facturas ya cuadran.";
}

/** Primera letra en mayúscula («factura F-1» → «Factura F-1»). */
export function capitalize(text: string) {
  return text ? text[0].toLocaleUpperCase("es") + text.slice(1) : text;
}

/**
 * Acciones de conciliación de la tabla de movimientos: confirmar la propuesta, elegir la factura a
 * mano, repartir entre varias o asignar a una cuenta. Todo avisa con un toast que permite deshacer.
 */
export function useReconciliationActions(currencyCode: string, options: ReconciliationOptions | null) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [pickFor, setPickFor] = useState<ReconcilableMovement | null>(null);
  const [splitFor, setSplitFor] = useState<ReconcilableMovement | null>(null);
  const [assignFor, setAssignFor] = useState<ReconcilableMovement | null>(null);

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

  async function accept(movement: ReconcilableMovement, suggestion: WorkbenchSuggestion) {
    setBusy(movement.id);
    try {
      const result = await applyReconciliation({ transactionId: movement.id, allocations: suggestion.allocations, ruleId: suggestion.ruleId ?? null });
      notifyApplied(movement.id, `Conciliado: ${capitalize(suggestion.title)}`, describeResult(result.createdPayments));
      router.refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudo conciliar el movimiento.");
    } finally {
      setBusy(null);
    }
  }

  async function acceptMany(ids: string[]) {
    setBusy("bulk");
    try {
      const result = await acceptSafeReconciliations(ids);
      const applied = result.applied.map((entry) => entry.transactionId);
      toast.success(`${applied.length} ${applied.length === 1 ? "movimiento conciliado" : "movimientos conciliados"}.`, {
        description: result.skipped.length ? `${result.skipped.length} no se pudieron aplicar: ${result.skipped[0].reason}` : undefined,
        action: applied.length ? { label: "Deshacer todo", onClick: () => void undo(applied) } : undefined,
        duration: 15_000,
      });
      router.refresh();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudieron confirmar los movimientos.");
    } finally {
      setBusy(null);
    }
  }

  const dialogs: ReactNode = options ? (
    <>
      {pickFor ? (
        <InvoicePickerDialog
          currencyCode={currencyCode}
          feeAccountId={options.feeAccountId}
          invoices={pickFor.amount >= 0 ? options.customerInvoices : options.supplierInvoices}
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
          accounts={options.accounts}
          currencyCode={currencyCode}
          defaultDifferenceAccountId={splitFor.amount >= 0 ? options.feeAccountId : null}
          invoices={splitFor.amount >= 0 ? options.customerInvoices : options.supplierInvoices}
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
          accounts={options.accounts}
          currencyCode={currencyCode}
          movement={assignFor}
          transferAccounts={options.transferAccounts.filter((account) => account.bankAccountId !== assignFor.bankAccountId)}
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
    </>
  ) : null;

  return { busy, accept, acceptMany, pickInvoice: setPickFor, assignAccount: setAssignFor, dialogs };
}
