import Link from "next/link";

import { BankTransactionsList } from "@/components/treasury/bank-transactions-list";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, PageSection, PageShell } from "@/components/ui/page";
import { requireContext } from "@/lib/current-context";
import { parseListParams, type RawSearchParams } from "@/lib/list-params";
import { can } from "@/lib/rbac";
import { toServerListState } from "@/server/lists/paginate";
import { bankTransactionListConfig, bankTransactionStats, listBankTransactionsPage } from "@/server/treasury/bank-transaction-list";
import { reconciliationForRows } from "@/server/treasury/movement-reconciliation";
import { listBankAccounts } from "@/server/treasury/service";

export default async function BankTransactionsPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const ctx = await requireContext("treasury.read");
  const [accounts, rawParams] = await Promise.all([listBankAccounts(ctx.company.id), searchParams]);
  // The account filter only accepts the company's own accounts.
  const params = parseListParams(rawParams, bankTransactionListConfig(accounts.map((account) => account.id)));
  const canManage = can(ctx.membership.role, "treasury.write");
  const [result, stats] = await Promise.all([listBankTransactionsPage(ctx.company.id, params), bankTransactionStats(ctx.company.id)]);
  const reconciliation = await reconciliationForRows(ctx.company.id, result.rows, { canWrite: canManage });
  const showingPending = params.filters.reconciliation === "PENDING";
  return (
    <PageShell>
      <PageHeader
        eyebrow="Tesorería"
        title="Movimientos bancarios"
        description="Todo lo que pasa por el banco y su conciliación: en cada movimiento pendiente verás la factura que hemos encontrado para confirmarla, o podrás elegirla tú. Todo se puede deshacer."
        backHref="/treasury"
        backLabel="Volver al resumen"
        actions={
          canManage ? (
            <>
              <Link className={buttonVariants({ variant: "ghost" })} href="/treasury/rules">
                Reglas automáticas
              </Link>
              <Link className={buttonVariants({ variant: "outline" })} href="/treasury/bank-transactions/new">
                Nuevo movimiento
              </Link>
              <Link className={buttonVariants()} href="/treasury/import">
                Importar extracto
              </Link>
            </>
          ) : null
        }
      />
      <PageSection
        title="Movimientos"
        description="Ordena por cualquier columna, filtra por cuenta, estado o fechas y exporta el extracto."
        actions={
          stats.pending > 0 && !showingPending ? (
            <Link className={buttonVariants({ size: "sm", variant: "outline" })} data-testid="show-pending-movements" href="/treasury/bank-transactions?reconciliation=PENDING">
              Ver solo los {stats.pending} pendientes
            </Link>
          ) : null
        }
      >
        <BankTransactionsList
          accounts={accounts}
          canManage={canManage}
          currencyCode={ctx.company.baseCurrencyCode}
          reconciliation={reconciliation}
          rows={result.rows}
          server={toServerListState(params, result, result.unfilteredTotal)}
        />
      </PageSection>
    </PageShell>
  );
}
