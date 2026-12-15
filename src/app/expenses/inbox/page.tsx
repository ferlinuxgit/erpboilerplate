import type { Metadata } from "next";
import Link from "next/link";

import { ExpenseBatchUpload } from "@/components/expenses/expense-batch-upload";
import type { InboxJob } from "@/components/expenses/expense-batch-model";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, PageSection, PageShell } from "@/components/ui/page";
import { requireContext } from "@/lib/current-context";
import { can } from "@/lib/rbac";
import { getCompanyTaxTerritory } from "@/server/company/fiscal-context";
import { listPostingAccounts } from "@/server/accounting/service";
import { isLocalOcrEnabled, listExpenseInbox } from "@/server/ocr/expense-ocr";
import { withDuplicateAssessment } from "@/server/ocr/inbox";
import { getInboundAddress } from "@/server/inbound-mail/service";
import { getMailInboxSettings } from "@/server/ocr/mail-inbox";
import { getExpenseOcrSettings } from "@/server/ocr/settings";
import { listSupplierInvoiceRelations, listSupplierPartners } from "@/server/supplier-invoices/service";

export const metadata: Metadata = { title: "Bandeja de facturas pendientes" };

export default async function ExpenseInboxPage() {
  const ctx = await requireContext("expense.write");
  const [accounts, suppliers, relations, inbox, aiSettings, mailInbox, inboundAddress] = await Promise.all([
    listPostingAccounts(ctx.company.id),
    listSupplierPartners(ctx.company.id),
    listSupplierInvoiceRelations(ctx.company.id),
    listExpenseInbox(ctx.company.id),
    getExpenseOcrSettings(ctx.company.id, Boolean(process.env.OPENAI_API_KEY)),
    getMailInboxSettings(ctx.company.id),
    getInboundAddress(ctx.company.id, "EXPENSES"),
  ]);
  const receivingAt = [inboundAddress.address && inboundAddress.enabled ? inboundAddress.address : null, mailInbox.enabled ? mailInbox.username : null].filter(Boolean).join(" o ");
  const jobs = await withDuplicateAssessment(ctx.company.id, inbox);
  const expenseAccounts = accounts
    .filter((account) => account.type === "EXPENSE")
    .map((account) => ({ id: account.id, code: account.code, name: account.name }));
  const initialJobs: InboxJob[] = jobs.map((job) => ({
    id: job.id,
    batchId: job.batchId,
    status: job.status,
    fileName: job.fileName,
    fileUrl: job.fileUrl,
    contentType: job.contentType,
    sizeBytes: job.sizeBytes,
    extractionProvider: job.extractionProvider,
    errorMessage: job.errorMessage,
    extracted: job.extracted,
    duplicateAssessment: job.duplicateAssessment,
    emailFrom: job.source === "email" ? job.sourceFrom : null,
    emailSubject: job.source === "email" ? job.sourceSubject : null,
  }));

  return (
    <PageShell>
      <PageHeader
        title="Bandeja de facturas"
        description={receivingAt
          ? `Facturas y tickets subidos o reenviados a ${receivingAt} que aún no has registrado.`
          : "Facturas y tickets subidos que aún no has registrado. Se guardan aquí aunque cierres la página."}
        breadcrumbs={[
          { label: "Aprovisionamiento" },
          { label: "Facturas de proveedor", href: "/expenses" },
          { label: "Bandeja pendiente" },
        ]}
        actions={
          <Link className={buttonVariants({ variant: "outline" })} href="/expenses/new">
            Registrar a mano
          </Link>
        }
      />
      <PageSection title="Documentos" description="Sube, revisa junto al original y registra. «Registrar preparados» solo incluye los que no necesitan revisión.">
        {expenseAccounts.length === 0 ? (
          <EmptyState
            title="Sin cuentas de gasto"
            description="Configura el plan contable antes de registrar facturas de proveedor."
            action={<Link className={buttonVariants({ variant: "secondary" })} href="/accounting">Ir a contabilidad</Link>}
          />
        ) : (
          <ExpenseBatchUpload
            aiSettings={aiSettings}
            backHref="/expenses/new"
            baseCurrencyCode={ctx.company.baseCurrencyCode}
            homeCountryCode={await getCompanyTaxTerritory(ctx.company.id)}
            canManageAiSettings={can(ctx.membership.role, "settings.manage")}
            localOcrEnabled={isLocalOcrEnabled()}
            expenseAccounts={expenseAccounts}
            goodsReceipts={relations.receipts}
            initialJobs={initialJobs}
            purchaseOrders={relations.orders}
            suppliers={suppliers}
          />
        )}
      </PageSection>
    </PageShell>
  );
}
