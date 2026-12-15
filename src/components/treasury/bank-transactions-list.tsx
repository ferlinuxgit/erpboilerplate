"use client";

import { Eye } from "@phosphor-icons/react";
import Link from "next/link";
import { useState } from "react";

import { BankTransactionRowActions } from "@/components/treasury/bank-transaction-row-actions";
import { InvoicePreviewDialog } from "@/components/treasury/invoice-preview-dialog";
import {
  capitalize,
  useReconciliationActions,
  type InvoiceRef,
  type ReconcilableMovement,
  type ReconciliationOptions,
  type WorkbenchSuggestion,
} from "@/components/treasury/reconciliation-actions";
import { Button } from "@/components/ui/button";
import {
  ResourceList,
  type ResourceListColumn,
  type ServerListState,
} from "@/components/ui/resource-list";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { movementStatusDescriptions, movementStatusKey, movementStatusLabels, movementStatusTone } from "@/components/treasury/movement-status";

type BankTransactionRow = {
  id: string;
  bankAccountId: string;
  bankName: string;
  iban: string | null;
  amount: string;
  description: string;
  postedAt: Date | string;
  reconciliationStatus: string;
  resolution?: string | null;
  reference?: string | null;
};

type MovementLink = { label: string; href: string | null; invoice?: InvoiceRef };

type PreviewTarget = { invoice: InvoiceRef; movementAmount: number };

/** Botón «ver» de una factura: abre la vista rápida sin salir de la tabla. */
function ViewInvoiceButton({ invoice, label, onView }: { invoice: InvoiceRef; label: string; onView: (invoice: InvoiceRef) => void }) {
  return (
    <button
      className="inline-flex items-center gap-1 text-left text-link hover:underline"
      data-testid="view-invoice"
      onClick={() => onView(invoice)}
      title={`Ver la factura ${invoice.number} sin salir de aquí`}
      type="button"
    >
      <Eye aria-hidden="true" className="size-3.5 shrink-0" />
      {label}
    </button>
  );
}

/** Conciliación de las filas visibles (propuestas de los pendientes y vínculos de los conciliados). */
export type BankTransactionsReconciliation = {
  suggestions: Record<string, WorkbenchSuggestion[]>;
  links: Record<string, MovementLink[]>;
  options: ReconciliationOptions | null;
};

function statusOf(row: BankTransactionRow) {
  return movementStatusKey(row.reconciliationStatus, row.resolution);
}

function toMovement(row: BankTransactionRow): ReconcilableMovement {
  return { id: row.id, bankAccountId: row.bankAccountId, amount: Number(row.amount), description: row.description, postedAt: row.postedAt };
}

function MovementStatusBadge({ row, className }: { row: BankTransactionRow; className?: string }) {
  const key = statusOf(row);
  return (
    <span title={movementStatusDescriptions[key]}>
      <StatusBadge className={className} tone={movementStatusTone(key)}>{movementStatusLabels[key]}</StatusBadge>
    </span>
  );
}

type BankTransactionsListProps = {
  accounts: { id: string; bankName: string; iban: string | null }[];
  canManage?: boolean;
  currencyCode: string;
  rows: BankTransactionRow[];
  /** Server pagination state; `rows` is then only the current page. */
  server?: ServerListState;
  /** Filters fixed by the page (e.g. the account page already shows one account): not shown. */
  hiddenFilters?: Array<"account" | "reconciliation">;
  reconciliation?: BankTransactionsReconciliation;
};

type Actions = ReturnType<typeof useReconciliationActions>;

/** «Corresponde a»: la factura encontrada con «Confirmar», o elegirla a mano; en los conciliados, a qué se vinculó. */
function ReconciliationCell({ actions, canAct, links, onView, row, suggestions }: {
  actions: Actions;
  canAct: boolean;
  links: MovementLink[];
  onView: (invoice: InvoiceRef) => void;
  row: BankTransactionRow;
  suggestions: WorkbenchSuggestion[];
}) {
  if (row.reconciliationStatus === "RECONCILED") {
    if (!links.length) return <span className="text-sm text-muted-foreground">—</span>;
    return (
      <ul className="text-sm" data-testid="movement-links">
        {links.map((link, index) => (
          <li key={`${link.label}-${index}`}>
            {link.invoice ? (
              <ViewInvoiceButton invoice={link.invoice} label={link.label} onView={onView} />
            ) : link.href ? (
              <Link className="text-link hover:underline" href={link.href}>{link.label}</Link>
            ) : (
              link.label
            )}
          </li>
        ))}
      </ul>
    );
  }
  const [best, ...others] = suggestions;
  const busy = actions.busy !== null;
  const movement = toMovement(row);
  return (
    <div className="min-w-56 space-y-1" data-testid="movement-reconciliation">
      {best ? (
        <div data-testid="movement-suggestion" title={best.detail}>
          <span className={cn("text-xs font-bold uppercase tracking-wide", best.confidence === "baja" ? "text-muted-foreground" : "text-success")}>
            {best.confidence === "baja" ? "¿Es esta?" : "Encontrada"}
          </span>
          <p className="font-medium leading-tight">{capitalize(best.title)}</p>
          {best.invoices?.length ? (
            <div className="flex flex-wrap gap-x-3 text-sm">
              {best.invoices.map((invoice) => (
                <ViewInvoiceButton
                  invoice={invoice}
                  key={invoice.id}
                  label={best.invoices && best.invoices.length > 1 ? `Ver ${invoice.number}` : "Ver factura"}
                  onView={onView}
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Sin identificar</p>
      )}
      {canAct ? (
        <div className="flex flex-wrap gap-1">
          {best ? (
            <Button data-testid="movement-confirm" disabled={busy} onClick={() => void actions.accept(movement, best)} size="sm" type="button">
              {actions.busy === row.id ? "Confirmando…" : "Confirmar"}
            </Button>
          ) : null}
          <Button disabled={busy} onClick={() => actions.pickInvoice(movement)} size="sm" type="button" variant={best ? "ghost" : "default"}>
            {best ? "Otra factura" : "Elegir factura"}
          </Button>
          <Button disabled={busy} onClick={() => actions.assignAccount(movement)} size="sm" type="button" variant="ghost">No es una factura…</Button>
        </div>
      ) : null}
      {canAct && others.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-xs text-muted-foreground">Otras posibilidades ({others.length})</summary>
          <ul className="mt-1 space-y-1">
            {others.map((suggestion) => (
              <li className="flex flex-wrap items-center justify-between gap-2" key={suggestion.key}>
                <span className="min-w-0" title={suggestion.detail}>
                  {capitalize(suggestion.title)}
                  {suggestion.invoices?.map((invoice) => (
                    <span className="ml-2 inline-block text-xs" key={invoice.id}>
                      <ViewInvoiceButton invoice={invoice} label={suggestion.invoices && suggestion.invoices.length > 1 ? invoice.number : "Ver"} onView={onView} />
                    </span>
                  ))}
                </span>
                <Button disabled={busy} onClick={() => void actions.accept(movement, suggestion)} size="sm" type="button" variant="outline">Usar esta</Button>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export function BankTransactionsList({
  accounts,
  canManage = true,
  currencyCode,
  hiddenFilters,
  reconciliation,
  rows,
  server,
}: BankTransactionsListProps) {
  const actions = useReconciliationActions(currencyCode, reconciliation?.options ?? null);
  const [previewing, setPreviewing] = useState<PreviewTarget | null>(null);
  const canAct = canManage && Boolean(reconciliation?.options);
  const suggestionsOf = (row: BankTransactionRow) => reconciliation?.suggestions[row.id] ?? [];
  const linksOf = (row: BankTransactionRow) => reconciliation?.links[row.id] ?? [];
  const safeIds = rows
    .filter((row) => row.reconciliationStatus !== "RECONCILED" && suggestionsOf(row)[0]?.safe)
    .map((row) => row.id);

  const reconciliationCell = (row: BankTransactionRow) => (
    <ReconciliationCell
      actions={actions}
      canAct={canAct}
      links={linksOf(row)}
      onView={(invoice) => setPreviewing({ invoice, movementAmount: Number(row.amount) })}
      row={row}
      suggestions={suggestionsOf(row)}
    />
  );

  const columns: ResourceListColumn<BankTransactionRow>[] = [
    {
      header: "Fecha",
      cell: (row) => <span className="whitespace-nowrap">{formatDate(row.postedAt)}</span>,
      exportValue: (row) => formatDate(row.postedAt),
      sortValue: (row) => new Date(row.postedAt),
      sortKey: "postedAt",
    },
    {
      header: "Concepto",
      cell: (row) => (
        <div>
          <Link className="font-medium text-link hover:underline" href={`/treasury/bank-transactions/${row.id}`}>
            {row.description}
          </Link>
          <p className="text-sm text-muted-foreground">{row.bankName}</p>
        </div>
      ),
      exportValue: (row) => row.description,
      sortValue: (row) => row.description,
      sortKey: "description",
    },
    {
      header: "Importe",
      className: "text-right tabular-nums whitespace-nowrap",
      cell: (row) => (
        <span className={cn("font-mono", Number(row.amount) >= 0 && "text-success")}>{formatMoney(row.amount, currencyCode)}</span>
      ),
      exportValue: (row) => Number(row.amount),
      sortValue: (row) => Number(row.amount),
      sortKey: "amount",
    },
    {
      header: "Estado",
      cell: (row) => <MovementStatusBadge row={row} />,
      exportValue: (row) => movementStatusLabels[statusOf(row)],
      sortValue: (row) => row.reconciliationStatus,
      sortKey: "status",
    },
    ...(reconciliation
      ? [
          {
            header: "Corresponde a",
            cell: reconciliationCell,
            exportValue: (row: BankTransactionRow) =>
              row.reconciliationStatus === "RECONCILED"
                ? linksOf(row).map((link) => link.label).join(", ")
                : suggestionsOf(row)[0] ? `¿${capitalize(suggestionsOf(row)[0].title)}?` : "",
          },
        ]
      : []),
    ...(canManage
      ? [
          {
            header: "Acciones",
            cell: (row: BankTransactionRow) => <BankTransactionRowActions transaction={row} />,
            className: "text-right",
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-2">
      {canAct && safeIds.length > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-window-dark-shadow bg-window-panel p-2">
          <p className="text-sm"><strong>{safeIds.length}</strong> movimientos de esta página tienen su factura encontrada.</p>
          <Button data-testid="accept-safe-suggestions" disabled={actions.busy !== null} onClick={() => void actions.acceptMany(safeIds)} size="sm" type="button">
            {actions.busy === "bulk" ? "Confirmando…" : `Confirmar las ${safeIds.length}`}
          </Button>
        </div>
      ) : null}
      <ResourceList
        columns={columns}
        emptyDescription="Importa el extracto o conecta el banco para ver aquí sus movimientos."
        emptyTitle="Sin movimientos bancarios."
        exportFileName="movimientos-bancarios.csv"
        getRowId={(row) => row.id}
        getRowTestId={() => "bank-transaction-row"}
        getSearchText={(row) =>
          [
            row.bankName,
            row.iban ?? "",
            row.description,
            row.amount,
            row.reconciliationStatus,
            movementStatusLabels[statusOf(row)],
            formatDate(row.postedAt),
          ].join(" ")
        }
        items={rows}
        server={server}
        dateRange={{ label: "Fecha", getValue: (row) => row.postedAt }}
        renderMobileCard={(row) => (
          <div className="space-y-3">
            <div>
              <Link className="font-medium text-link hover:underline" href={`/treasury/bank-transactions/${row.id}`}>
                {row.description}
              </Link>
              <p className="text-sm text-muted-foreground">{row.bankName}</p>
              <p className="text-sm text-muted-foreground">
                {formatDate(row.postedAt)} · {formatMoney(row.amount, currencyCode)}
              </p>
              <MovementStatusBadge className="mt-2" row={row} />
            </div>
            {reconciliation ? reconciliationCell(row) : null}
            {canManage ? <BankTransactionRowActions transaction={row} /> : null}
          </div>
        )}
        searchPlaceholder="Buscar por banco, concepto, importe o estado"
        testId="bank-transactions-list"
        title="Movimientos"
        filters={[
          {
            key: "account" as const,
            label: "Cuenta bancaria",
            allLabel: "Todas las cuentas",
            options: accounts.map((account) => ({ value: account.id, label: account.bankName })),
            getValue: (row: BankTransactionRow) => row.bankAccountId,
          },
          {
            key: "reconciliation" as const,
            label: "Estado",
            allLabel: "Todos los estados",
            options: Object.entries(movementStatusLabels).map(([value, label]) => ({ value, label })),
            getValue: (row: BankTransactionRow) => statusOf(row),
          },
        ].filter((filter) => !hiddenFilters?.includes(filter.key))}
      />
      {actions.dialogs}
      {previewing ? (
        <InvoicePreviewDialog
          currencyCode={currencyCode}
          invoice={previewing.invoice}
          movementAmount={previewing.movementAmount}
          onClose={() => setPreviewing(null)}
        />
      ) : null}
    </div>
  );
}
