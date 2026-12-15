import Link from "next/link";

import { ReconciliationWorkbench } from "@/components/treasury/reconciliation-workbench";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, PageShell } from "@/components/ui/page";
import { requireContext } from "@/lib/current-context";
import type { RawSearchParams } from "@/lib/list-params";
import { can } from "@/lib/rbac";
import { listBankAccounts } from "@/server/treasury/service";
import { getReconciliationWorkbench, listAssignableAccounts } from "@/server/treasury/workbench";

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const ctx = await requireContext("treasury.read");
  const rawParams = await searchParams;
  const accounts = await listBankAccounts(ctx.company.id);
  const requestedAccount = firstParam(rawParams.account);
  const bankAccountId = accounts.some((account) => account.id === requestedAccount) ? requestedAccount : undefined;
  const focusId = firstParam(rawParams.focus) ?? null;
  const [workbench, assignable] = await Promise.all([
    getReconciliationWorkbench(ctx.company.id, { bankAccountId }),
    listAssignableAccounts(ctx.company.id),
  ]);
  const canWrite = can(ctx.membership.role, "treasury.write");
  const currency = ctx.company.baseCurrencyCode;

  return (
    <PageShell>
      <PageHeader
        eyebrow="Tesorería"
        title="Conciliación bancaria"
        description="Confirma la factura de cada movimiento del banco o elígela tú. Todo se puede deshacer."
        backHref="/treasury"
        backLabel="Volver al resumen"
      />
      {accounts.length > 1 ? (
        <nav aria-label="Filtrar por cuenta" className="flex flex-wrap gap-1">
          <Link aria-current={!bankAccountId ? "page" : undefined} className={buttonVariants({ size: "sm", variant: !bankAccountId ? "default" : "outline" })} href="/treasury/reconciliation">Todas las cuentas</Link>
          {accounts.map((account) => (
            <Link
              aria-current={bankAccountId === account.id ? "page" : undefined}
              className={buttonVariants({ size: "sm", variant: bankAccountId === account.id ? "default" : "outline" })}
              href={`/treasury/reconciliation?account=${encodeURIComponent(account.id)}`}
              key={account.id}
            >
              {account.bankName}
            </Link>
          ))}
        </nav>
      ) : null}

      {accounts.length === 0 ? (
        <EmptyState
          title="Sin cuentas bancarias"
          description="Crea tu cuenta bancaria y después importa el extracto para empezar a conciliar."
          action={<Link className={buttonVariants({ size: "sm" })} href="/treasury/bank-accounts/new">Crear cuenta bancaria</Link>}
        />
      ) : (
        <ReconciliationWorkbench
          accounts={assignable}
          canWrite={canWrite}
          currencyCode={currency}
          customerInvoices={workbench.customerInvoices}
          feeAccountId={workbench.feeAccount?.id ?? null}
          focusId={focusId}
          movements={workbench.movements}
          supplierInvoices={workbench.supplierInvoices}
          transferAccounts={workbench.transferAccounts}
          showBank={accounts.length > 1 && !bankAccountId}
          truncated={workbench.movements.length >= 100}
        />
      )}
      <p className="text-xs text-muted-foreground">
        <Link className="text-link hover:underline" href="/treasury/import">Importar extracto</Link>
        {" · "}
        <Link className="text-link hover:underline" href="/treasury/rules">Reglas automáticas</Link>
      </p>
    </PageShell>
  );
}
