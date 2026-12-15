"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { DocumentPreview } from "@/components/expenses/document-preview";
import type { InvoiceRef } from "@/components/treasury/reconciliation-actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { readApiError } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/page";
import { formatDate, formatMoney } from "@/lib/format";

type Preview = {
  kind: "customer" | "supplier";
  id: string;
  number: string;
  documentNumber: string | null;
  partnerName: string;
  partnerTaxId: string | null;
  issueDate: string;
  dueDate: string | null;
  total: number;
  outstanding: number;
  lines: Array<{ description: string; quantity: number; unitPrice: number; lineTotal: number }>;
  href: string;
  document: { url: string; contentType: string; fileName: string } | null;
};

type State = { key: string; preview: Preview | null; error: string | null };

/**
 * Vista rápida de una factura desde la tabla de movimientos: datos clave, líneas y el PDF, para
 * comprobar que es la buena antes (o después) de conciliar, sin salir de la tabla.
 */
export function InvoicePreviewDialog({ currencyCode, invoice, movementAmount, onClose }: {
  currencyCode: string;
  invoice: InvoiceRef;
  /** Importe del movimiento (con signo), para compararlo con la factura. */
  movementAmount?: number;
  onClose: () => void;
}) {
  const key = `${invoice.kind}:${invoice.id}`;
  const [state, setState] = useState<State>({ key: "", preview: null, error: null });
  const current = state.key === key ? state : null;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/treasury/invoice-preview?kind=${invoice.kind}&id=${encodeURIComponent(invoice.id)}`, { signal: controller.signal });
        if (!response.ok) throw new Error(await readApiError(response, "No se pudo cargar la factura."));
        setState({ key, preview: (await response.json()) as Preview, error: null });
      } catch (caught) {
        if (controller.signal.aborted) return;
        setState({ key, preview: null, error: caught instanceof Error ? caught.message : "No se pudo cargar la factura." });
      }
    })();
    return () => controller.abort();
  }, [invoice.id, invoice.kind, key]);

  const preview = current?.preview ?? null;
  const amount = movementAmount === undefined ? null : Math.abs(movementAmount);

  return (
    <Dialog onClose={onClose} open size="xl" title={`Factura ${preview?.number ?? invoice.number}`}>
      <div className="space-y-3" data-testid="invoice-preview">
        {current?.error ? <InlineAlert tone="danger">{current.error}</InlineAlert> : null}
        {!current ? <p className="text-sm text-muted-foreground">Cargando factura…</p> : null}
        {preview ? (
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="space-y-3">
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-muted-foreground">{preview.kind === "customer" ? "Cliente" : "Proveedor"}</dt>
                <dd className="font-medium">{preview.partnerName}{preview.partnerTaxId ? <span className="text-muted-foreground"> · {preview.partnerTaxId}</span> : null}</dd>
                {preview.documentNumber && preview.documentNumber !== preview.number ? (
                  <>
                    <dt className="text-muted-foreground">Nº del proveedor</dt>
                    <dd>{preview.documentNumber}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Fecha</dt>
                <dd>{formatDate(preview.issueDate)}</dd>
                {preview.dueDate ? (
                  <>
                    <dt className="text-muted-foreground">Vencimiento</dt>
                    <dd>{formatDate(preview.dueDate)}</dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Total</dt>
                <dd className="font-mono font-bold">{formatMoney(preview.total, currencyCode)}</dd>
                <dt className="text-muted-foreground">Pendiente</dt>
                <dd className="font-mono">{formatMoney(preview.outstanding, currencyCode)}</dd>
                {amount !== null ? (
                  <>
                    <dt className="text-muted-foreground">Movimiento</dt>
                    <dd className="font-mono">
                      {formatMoney(amount, currencyCode)}
                      {Math.round(amount * 100) === Math.round(preview.outstanding * 100) || Math.round(amount * 100) === Math.round(preview.total * 100) ? (
                        <span className="ml-2 font-sans text-xs font-bold text-success">✓ Cuadra</span>
                      ) : (
                        <span className="ml-2 font-sans text-xs text-warning">Diferencia de {formatMoney(Math.abs(amount - preview.outstanding), currencyCode)} con lo pendiente</span>
                      )}
                    </dd>
                  </>
                ) : null}
              </dl>
              {preview.lines.length ? (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-window-shadow text-left text-xs text-muted-foreground">
                      <th className="py-1 font-normal">Concepto</th>
                      <th className="py-1 text-right font-normal">Cant.</th>
                      <th className="py-1 text-right font-normal">Importe</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.lines.map((line, index) => (
                      <tr className="border-b border-window-shadow/60 align-top" key={index}>
                        <td className="py-1 pr-2">{line.description}</td>
                        <td className="py-1 text-right tabular-nums">{line.quantity.toLocaleString("es-ES")}</td>
                        <td className="py-1 text-right font-mono tabular-nums">{formatMoney(line.lineTotal, currencyCode)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
            {preview.document ? (
              <DocumentPreview className="max-h-[65vh]" source={{ kind: "url", ...preview.document }} />
            ) : (
              <p className="border border-window-shadow p-4 text-center text-sm text-muted-foreground">Esta factura no tiene documento adjunto.</p>
            )}
          </div>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          {preview ? (
            <Link className="inline-flex items-center px-2 text-sm text-link hover:underline" href={preview.href} target="_blank">
              Abrir la ficha en otra pestaña
            </Link>
          ) : null}
          <Button onClick={onClose} type="button">Cerrar</Button>
        </div>
      </div>
    </Dialog>
  );
}
