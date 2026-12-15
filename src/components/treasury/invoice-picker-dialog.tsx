"use client";

import { useMemo, useState } from "react";

import { planSingleInvoice, rankInvoices } from "@/components/treasury/invoice-picker-model";
import type { InvoiceOption } from "@/components/treasury/split-allocation-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { AccessibleField } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { InlineAlert } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/status-badge";
import type { AllocationInput } from "@/lib/bank-import/allocations";
import { normalizeText } from "@/lib/bank-import/allocations";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

type Props = {
  open: boolean;
  onClose: () => void;
  movement: { id: string; amount: number; description: string; postedAt: Date | string };
  invoices: InvoiceOption[];
  currencyCode: string;
  /** Subcuenta de comisiones (626): permite cobrar la factura entera si el ingreso llega con la comisión descontada. */
  feeAccountId: string | null;
  onSubmit: (allocations: AllocationInput[], invoice: InvoiceOption) => Promise<void>;
  /** Abre el reparto avanzado (varias facturas, diferencias a una cuenta). */
  onAdvanced: () => void;
};

/**
 * Elegir a mano la factura de un movimiento: una lista con buscador, ordenada por parecido
 * (número citado en el concepto, mismo importe, nombre del cliente o proveedor), y un botón.
 */
export function InvoicePickerDialog({ currencyCode, feeAccountId, invoices, movement, onAdvanced, onClose, onSubmit, open }: Props) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lessMode, setLessMode] = useState<"fee" | "partial" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDeposit = movement.amount >= 0;

  const ranked = useMemo(() => {
    const needle = normalizeText(query);
    const rows = rankInvoices(movement, invoices);
    return (needle
      ? rows.filter(({ invoice }) => normalizeText(`${invoice.number} ${invoice.altNumber ?? ""} ${invoice.partnerName} ${invoice.outstanding.toFixed(2)}`).includes(needle))
      : rows).slice(0, 50);
  }, [invoices, movement, query]);

  const selected = invoices.find((invoice) => invoice.id === selectedId) ?? null;
  const plan = selected ? planSingleInvoice(movement, selected, feeAccountId) : null;
  const mode = plan?.kind === "less" ? lessMode ?? (plan.likelyFee ? "fee" : "partial") : null;
  const allocations = !plan ? null
    : plan.kind === "exact" ? plan.allocations
      : plan.kind === "less" ? (mode === "fee" && plan.fee ? plan.fee : plan.partial)
        : null;

  async function submit() {
    if (!allocations || !selected) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(allocations, selected);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo conciliar el movimiento.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      initialFocusId={`picker-search-${movement.id}`}
      description={`${formatDate(movement.postedAt)} · ${movement.description} · ${formatMoney(movement.amount, currencyCode)}`}
      onClose={() => { if (!saving) onClose(); }}
      open={open}
      size="lg"
      title={isDeposit ? "¿Qué factura te han pagado?" : "¿Qué factura has pagado?"}
    >
      <div className="space-y-3">
        <AccessibleField id={`picker-search-${movement.id}`} label="Buscar factura" hideLabel>
          <Input autoComplete="off" onChange={(event) => setQuery(event.target.value)} placeholder={`Número, ${isDeposit ? "cliente" : "proveedor"} o importe`} value={query} />
        </AccessibleField>

        <div className="max-h-80 overflow-y-auto border border-window-dark-shadow" role="radiogroup" aria-label="Facturas pendientes">
          {ranked.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">
              No hay {isDeposit ? "facturas de clientes" : "facturas de proveedores"} pendientes{query ? " que coincidan con la búsqueda" : ""}.
            </p>
          ) : (
            <ul className="divide-y divide-window-shadow">
              {ranked.map(({ invoice, hints }) => {
                const checked = invoice.id === selectedId;
                return (
                  <li key={invoice.id}>
                    <button
                      aria-checked={checked}
                      className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-1 p-2.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-focus", checked && "bg-accent ring-2 ring-inset ring-focus")}
                      data-testid="invoice-option"
                      onClick={() => { setSelectedId(invoice.id); setLessMode(null); }}
                      role="radio"
                      type="button"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{invoice.number}{invoice.altNumber ? ` (${invoice.altNumber})` : ""} · {invoice.partnerName}</span>
                        <span className="block text-xs text-muted-foreground">{invoice.dueDate ? `Vence ${formatDate(invoice.dueDate)}` : "Sin vencimiento"}</span>
                      </span>
                      {hints.numberInText ? <StatusBadge tone="success">Citada en el concepto</StatusBadge> : hints.sameAmount ? <StatusBadge tone="success">Mismo importe</StatusBadge> : null}
                      <span className="font-mono text-sm font-bold tabular-nums">{formatMoney(invoice.outstanding, currencyCode)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {plan?.kind === "less" ? (
          <fieldset className="space-y-1 border border-window-dark-shadow p-2 text-sm">
            <legend className="px-1 text-xs font-bold">
              El movimiento es {formatMoney(plan.feeAmount, currencyCode)} menor que lo pendiente de la factura
            </legend>
            {plan.fee ? (
              <label className="flex items-start gap-2">
                <input checked={mode === "fee"} name={`less-${movement.id}`} onChange={() => setLessMode("fee")} type="radio" />
                <span>La factura está cobrada entera; la diferencia es una comisión del banco o la pasarela</span>
              </label>
            ) : null}
            <label className="flex items-start gap-2">
              <input checked={mode === "partial"} name={`less-${movement.id}`} onChange={() => setLessMode("partial")} type="radio" />
              <span>Es un {isDeposit ? "cobro" : "pago"} parcial: la factura quedará con {formatMoney(plan.leftAfterPartial, currencyCode)} pendiente</span>
            </label>
          </fieldset>
        ) : null}
        {plan?.kind === "more" ? (
          <InlineAlert tone="warning">
            El movimiento es {formatMoney(plan.excess, currencyCode)} mayor que lo pendiente de esta factura. Si paga varias facturas, usa «Varias facturas o diferencias».
          </InlineAlert>
        ) : null}
        {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      </div>
      <DialogFooter>
        <Button className="mr-auto" disabled={saving} onClick={onAdvanced} type="button" variant="ghost">Varias facturas o diferencias…</Button>
        <Button disabled={saving} onClick={onClose} type="button" variant="outline">Cancelar</Button>
        <Button data-testid="invoice-picker-submit" disabled={saving || !allocations} onClick={() => void submit()} type="button">
          {saving ? "Conciliando…" : selected ? `Conciliar con ${selected.number}` : "Elige una factura"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
