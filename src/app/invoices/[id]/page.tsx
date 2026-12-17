import type { Metadata } from "next";
import { getCompanyFiscalContext } from "@/server/company/fiscal-context";
import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { notFound } from "next/navigation";

import { DeleteButton } from "@/components/delete-button";
import { InvoiceVerifactuCard } from "@/components/fiscal/invoice-verifactu-card";
import { EInvoiceCard } from "@/components/invoices/einvoice-card";
import { DuplicateInvoiceButton, IssueInvoiceButton } from "@/components/invoices/invoice-lifecycle-actions";
import { RegisterInvoicePaymentDialog } from "@/components/invoices/register-invoice-payment-dialog";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuLinkItem } from "@/components/ui/dropdown-menu";
import { InlineAlert, PageHeader, PageSection, PageShell } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { MobileRecord, MobileRecordField, MobileRecordFields, MobileRecordList, Table, TableBody, TableCell, TableContainer, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { customer, invoice, invoicePayment, invoicePaymentMethod, partner, payment, type InvoicePartySnapshot } from "@/db/schema";
import { requireContext } from "@/lib/current-context";
import { requireUserSession } from "@/lib/current-user";
import { db } from "@/lib/db";
import { formatDate, formatDateTime, formatMoney } from "@/lib/format";
import { calculateInvoiceTotals } from "@/lib/invoice-totals";
import { paymentMethodTypeLabels, type PaymentMethodType } from "@/lib/payment-methods";
import { can, canManageInvoices } from "@/lib/rbac";
import { invoicePaymentStatusLabels, invoicePaymentStatusTone, statusLabel } from "@/lib/status-labels";
import {
  defaultSalesVatTreatment,
  invoiceLifecycle,
  invoiceLifecycleLabels,
  isSalesVatTreatment,
  rectificationReasonLabels,
  rectificationTypeLabels,
  salesVatTreatmentOptions,
  vatTreatmentLegalNote,
  type RectificationReason,
  type RectificationType,
} from "@/server/invoices/lifecycle";
import { describeDueDate } from "@/server/invoices/due-dates";
import { documentClassLabels, effectiveDocumentClass, isInvoiceDocumentClass } from "@/server/invoices/document-class";
import { getDraftIssueWarnings } from "@/server/invoices/issue-warnings";
import { legalMentionLines } from "@/server/invoices/legal-mentions";
import { commercialReasonAccountingHelp, commercialReasonLabels, isCommercialReason } from "@/server/invoices/lifecycle";
import { findSubstitutiveCancellationOf, findSubstitutiveOf, getInvoiceBalance, loadStoredLines } from "@/server/invoices/service";
import { SendInvoiceEmailDialog } from "@/components/invoice-email/send-invoice-email-dialog";
import { InvoiceEmailTimeline } from "@/components/invoice-email/invoice-email-timeline";
import { nextReminderLevel } from "@/server/dunning/schedule";
import { listInvoiceEmailLog, reminderStatsByInvoice } from "@/server/invoice-email/service";
import { listPaymentMethodsForCollection } from "@/server/treasury/payment-methods";
import { listInvoiceBankMovements } from "@/server/treasury/invoice-bank-movements";
import { movementStatusKey, movementStatusLabels, movementStatusTone } from "@/components/treasury/movement-status";
import { pendingMovementsHref } from "@/components/treasury/manual-reconcile-button";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  try {
    const tenantContext = await requireContext("invoice.read");
    const { id } = await params;
    const [row] = await db
      .select({ number: invoice.number, invoiceType: invoice.invoiceType })
      .from(invoice)
      .where(and(eq(invoice.id, id), eq(invoice.companyId, tenantContext.company.id)))
      .limit(1);
    return { title: row ? `${row.invoiceType === "CREDIT_NOTE" ? "Rectificativa" : "Factura"} ${row.number}` : "Factura" };
  } catch {
    return { title: "Factura" };
  }
}

function formatParty(party: Pick<InvoicePartySnapshot, "address" | "addressLine2" | "postalCode" | "city" | "province" | "countryCode">) {
  return [party.address, party.addressLine2, [party.postalCode, party.city].filter(Boolean).join(" "), party.province, party.countryCode].filter(Boolean) as string[];
}

type StoredLine = Awaited<ReturnType<typeof loadStoredLines>>[number];

function discountLabel(discountPct: StoredLine["discountPct"]) {
  return Number(discountPct ?? 0) > 0 ? `${Number(discountPct).toLocaleString("es-ES")} %` : "—";
}

/** Impuestos de una línea (uno por renglón), en la tabla y en la tarjeta móvil. */
function LineTaxes({ line }: { line: StoredLine }) {
  if (!line.taxes) return <>{Number(line.taxRate ?? 0).toLocaleString("es-ES")}%</>;
  return (
    <>
      {line.taxes.map((selectedTax) => (
        <span className="block" key={`${selectedTax.name}-${selectedTax.rate}-${selectedTax.operation}`}>
          {selectedTax.operation === "SUBTRACT" ? "−" : "+"}{selectedTax.name} {Number(selectedTax.rate).toLocaleString("es-ES")}%
        </span>
      ))}
    </>
  );
}

export default async function InvoiceDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUserSession();
  const tenantContext = await requireContext("invoice.read");
  const { id } = await params;
  const currencyCode = tenantContext.company.baseCurrencyCode;

  const rows = await db
    .select({
      invoice,
      customerName: customer.name,
      customerEmail: customer.email,
      customerPhone: customer.phone,
      customerTaxId: partner.taxId,
      customerAddress: partner.address,
      customerAddressLine2: partner.addressLine2,
      customerPostalCode: partner.postalCode,
      customerCity: partner.city,
      customerProvince: partner.province,
      customerCountryCode: partner.countryCode,
    })
    .from(invoice)
    .innerJoin(customer, eq(invoice.customerId, customer.id))
    .leftJoin(partner, eq(partner.id, customer.partnerId))
    .where(and(eq(invoice.id, id), eq(invoice.companyId, tenantContext.company.id)))
    .limit(1);

  const row = rows[0];
  if (!row) notFound();
  const data = row.invoice;
  const lifecycle = invoiceLifecycle(data);
  const isCreditNote = data.invoiceType === "CREDIT_NOTE";
  const isDraft = lifecycle === "DRAFT";
  // Sustitutiva de simplificadas (canje): no es una venta nueva, no se cobra ni se rectifica.
  const isSubstitutive = data.isSubstitutive;
  const isIssuedInvoice = lifecycle === "ISSUED" && !isCreditNote && !isSubstitutive;

  const [lines, paymentMethods, payments, selectedPaymentMethods, creditNotes, originalRows, balance] = await Promise.all([
    loadStoredLines(db, data.id),
    listPaymentMethodsForCollection(db, tenantContext.company.id),
    db
      .select({ id: payment.id, number: payment.number, amountApplied: invoicePayment.amountApplied, postedAt: payment.postedAt })
      .from(invoicePayment)
      .innerJoin(payment, eq(payment.id, invoicePayment.paymentId))
      .where(and(eq(invoicePayment.companyId, tenantContext.company.id), eq(invoicePayment.invoiceId, data.id)))
      .orderBy(payment.postedAt),
    db.select({
      name: invoicePaymentMethod.name,
      type: invoicePaymentMethod.type,
      bankAccountNumber: invoicePaymentMethod.bankAccountNumber,
      position: invoicePaymentMethod.position,
    }).from(invoicePaymentMethod)
      .where(eq(invoicePaymentMethod.invoiceId, data.id))
      .orderBy(invoicePaymentMethod.position),
    isCreditNote
      ? Promise.resolve([])
      : db
          .select({ id: invoice.id, number: invoice.number, issueDate: invoice.issueDate, totalAmount: invoice.totalAmount, status: invoice.status, issuedAt: invoice.issuedAt, rectificationReason: invoice.rectificationReason })
          .from(invoice)
          .where(and(eq(invoice.companyId, tenantContext.company.id), eq(invoice.rectifiedInvoiceId, data.id)))
          .orderBy(asc(invoice.createdAt)),
    data.rectifiedInvoiceId
      ? db
          .select({ id: invoice.id, number: invoice.number, issueDate: invoice.issueDate })
          .from(invoice)
          .where(and(eq(invoice.id, data.rectifiedInvoiceId), eq(invoice.companyId, tenantContext.company.id)))
          .limit(1)
      : Promise.resolve([]),
    getInvoiceBalance(db, tenantContext.company.id, data.id, data.totalAmount),
  ]);
  const original = originalRows[0] ?? null;
  // Clase de documento: la congelada al emitir; en borradores, la elegida (o «automática»).
  const documentClass = lifecycle === "ISSUED"
    ? effectiveDocumentClass({ documentClass: data.documentClass, customerTaxId: data.customerSnapshot ? data.customerSnapshot.taxId : row.customerTaxId })
    : isInvoiceDocumentClass(data.documentClass) ? data.documentClass : null;
  const [substitutedInvoices, substitutedBy, issueWarningList, substitutiveCancellation] = await Promise.all([
    isSubstitutive && (data.substitutesInvoiceIds ?? []).length > 0
      ? db
          .select({ id: invoice.id, number: invoice.number, issueDate: invoice.issueDate, totalAmount: invoice.totalAmount })
          .from(invoice)
          .where(and(eq(invoice.companyId, tenantContext.company.id), inArray(invoice.id, data.substitutesInvoiceIds ?? [])))
          .orderBy(asc(invoice.issueDate))
      : Promise.resolve([]),
    lifecycle === "ISSUED" && !isCreditNote && !isSubstitutive && documentClass === "SIMPLIFIED"
      ? findSubstitutiveOf(db, tenantContext.company.id, [data.id])
      : Promise.resolve(null),
    lifecycle === "DRAFT" ? getDraftIssueWarnings(tenantContext.company.id, data.id) : Promise.resolve([]),
    // Canje ya corregido: su F3 de signo contrario.
    isSubstitutive && !isCreditNote && lifecycle === "ISSUED" ? findSubstitutiveCancellationOf(db, tenantContext.company.id, data.id) : Promise.resolve(null),
  ]);
  const canSubstitute = lifecycle === "ISSUED" && !isCreditNote && !isSubstitutive && documentClass === "SIMPLIFIED" && !substitutedBy && balance.creditedCents === 0;
  const legalMentions = legalMentionLines(data.legalMentions);
  // Movimientos del banco conciliados con los cobros de esta factura (solo quien ve tesorería).
  const bankMovements = isIssuedInvoice && can(tenantContext.membership.role, "treasury.read")
    ? await listInvoiceBankMovements(tenantContext.company.id, data.id)
    : [];
  const [emailLog, reminderStats] = lifecycle === "ISSUED"
    ? await Promise.all([listInvoiceEmailLog(tenantContext.company.id, data.id), reminderStatsByInvoice(tenantContext.company.id, [data.id])])
    : [[], new Map<string, { count: number; lastSentAt: Date | null }>()];

  const totals = calculateInvoiceTotals(lines, { allowNegative: isCreditNote });
  const hasDiscount = lines.some((line) => Number(line.discountPct ?? 0) > 0);
  const canEditInvoice = canManageInvoices(tenantContext.membership.role);
  const outstanding = isIssuedInvoice ? balance.outstandingCents / 100 : 0;

  // Emitidas: datos fiscales congelados al emitir. Borradores / antiguas: datos actuales.
  const party: InvoicePartySnapshot = data.customerSnapshot ?? {
    name: row.customerName,
    taxId: row.customerTaxId,
    address: row.customerAddress,
    addressLine2: row.customerAddressLine2,
    postalCode: row.customerPostalCode,
    city: row.customerCity,
    province: row.customerProvince,
    countryCode: row.customerCountryCode,
    email: row.customerEmail,
    phone: row.customerPhone,
  };
  const vatTreatment = isSalesVatTreatment(data.vatTreatment) ? data.vatTreatment : defaultSalesVatTreatment(party.countryCode, tenantContext.company.countryCode);
  const vatTreatmentLabel = salesVatTreatmentOptions.find((option) => option.value === vatTreatment)?.label ?? vatTreatment;
  const issuerFiscal = await getCompanyFiscalContext(tenantContext.company.id);
  const legalNote = vatTreatmentLegalNote(vatTreatment, issuerFiscal.homeCountry, issuerFiscal.fiscalRegime);
  const displayedPaymentMethods = selectedPaymentMethods.length > 0
    ? selectedPaymentMethods
    : data.paymentMethodName
      ? [{ name: data.paymentMethodName, type: data.paymentMethodType, bankAccountNumber: data.paymentBankAccountNumber, position: 0 }]
      : [];
  const documentNoun = isCreditNote ? "Rectificativa" : "Factura";
  // "Vence en N días" / "Vencida hace N días" solo mientras quede algo por cobrar.
  const dueStatus = isIssuedInvoice && data.dueDate && outstanding > 0
    ? describeDueDate(data.dueDate, { timeZone: tenantContext.company.timezone || undefined })
    : null;

  return (
    <PageShell>
      <PageHeader
        breadcrumbs={[
          { label: "Comercial" },
          { label: "Facturas", href: "/invoices" },
          { label: data.number },
        ]}
        title={data.number}
        description={
          isDraft
            ? `Borrador de ${isCreditNote ? "rectificativa" : "factura"} para ${party.name}. Aún no tiene número definitivo ni validez fiscal.`
            : isCreditNote
              ? `Factura rectificativa emitida a ${party.name}${original ? ` · rectifica ${original.number}` : ""}.`
              : isSubstitutive
                ? `Factura emitida a ${party.name} en sustitución de ${substitutedInvoices.length === 1 ? "una factura simplificada" : "facturas simplificadas"}.`
                : `Factura emitida a ${party.name}.`
        }
        meta={
          <>
            <StatusBadge tone={lifecycle === "ISSUED" ? "info" : lifecycle === "VOID" ? "danger" : "neutral"}>
              {invoiceLifecycleLabels[lifecycle]}
            </StatusBadge>
            {isCreditNote ? <StatusBadge tone="warning">Rectificativa</StatusBadge> : null}
            {documentClass ? <StatusBadge data-testid="invoice-document-class" tone="neutral">{documentClassLabels[documentClass]}</StatusBadge> : null}
            {isSubstitutive ? <StatusBadge tone="info">{isCreditNote ? "Anula un canje" : "Sustituye a simplificada"}</StatusBadge> : null}
            {data.isAdvance ? <StatusBadge tone="info">Factura de anticipo</StatusBadge> : null}
            {isIssuedInvoice ? (
              <StatusBadge tone={invoicePaymentStatusTone(data.paymentStatus)}>Cobro: {statusLabel(invoicePaymentStatusLabels, data.paymentStatus)}</StatusBadge>
            ) : null}
          </>
        }
        actions={
          <>
            {canEditInvoice && isDraft ? (
              <>
                <Link className={buttonVariants({ variant: "outline" })} data-testid="invoice-edit-link" href={`/invoices/${data.id}/edit`}>
                  Editar
                </Link>
                <IssueInvoiceButton
                  invoiceId={data.id}
                  isCreditNote={isCreditNote}
                  warnings={issueWarningList}
                  summary={
                    <p>
                      {party.name} · Total <strong className="font-mono">{formatMoney(data.totalAmount.toString(), currencyCode)}</strong>
                      {!isCreditNote ? ` · ${data.dueDate ? `vence el ${formatDate(data.dueDate)}` : "el vencimiento se calculará con los días de pago del cliente"}` : ""}
                    </p>
                  }
                />
              </>
            ) : null}
            {canEditInvoice && lifecycle === "ISSUED" ? (
              <Link className={buttonVariants({ variant: "outline", className: "max-sm:hidden" })} data-testid="invoice-edit-issued-link" href={`/invoices/${data.id}/edit`}>
                Editar notas y formas de pago
              </Link>
            ) : null}
            {canEditInvoice && isIssuedInvoice ? (
              <>
                <RegisterInvoicePaymentDialog
                  invoice={{
                    id: data.id,
                    number: data.number,
                    paymentStatus: data.paymentStatus,
                    totalAmount: Number(data.totalAmount),
                    totalAmountLabel: formatMoney(data.totalAmount.toString(), currencyCode),
                    outstandingAmount: outstanding,
                  }}
                  paymentMethods={paymentMethods}
                />
                {balance.totalCents + balance.creditedCents > 0 ? (
                  <Link className={buttonVariants({ variant: "outline", className: "max-sm:hidden" })} data-testid="invoice-create-credit-note" href={`/invoices/${data.id}/rectify`}>
                    Crear rectificativa
                  </Link>
                ) : null}
              </>
            ) : null}
            {canEditInvoice && canSubstitute ? (
              <Link className={buttonVariants({ variant: "outline", className: "max-sm:hidden" })} data-testid="invoice-substitute-link" href={`/invoices/${data.id}/substitute`}>
                Convertir en factura completa
              </Link>
            ) : null}
            {canEditInvoice && lifecycle === "ISSUED" ? <SendInvoiceEmailDialog invoiceId={data.id} number={data.number} /> : null}
            {canEditInvoice && dueStatus?.kind === "overdue" ? (
              <SendInvoiceEmailDialog invoiceId={data.id} kind="REMINDER" number={data.number} reminderLevel={nextReminderLevel(reminderStats.get(data.id)?.count ?? 0)} />
            ) : null}
            {canEditInvoice && !isCreditNote && !isSubstitutive ? <span className="contents max-sm:hidden"><DuplicateInvoiceButton invoiceId={data.id} /></span> : null}
            {canEditInvoice && !isCreditNote && !isSubstitutive && lifecycle !== "VOID" ? (
              <Link className={buttonVariants({ variant: "outline", className: "max-sm:hidden" })} data-testid="invoice-make-recurring" href={`/invoices/recurring/new?invoiceId=${data.id}`}>
                Hacer recurrente
              </Link>
            ) : null}
            <Link className={buttonVariants()} href={`/api/invoices/${data.id}/pdf`} prefetch={false} target="_blank">
              PDF
            </Link>
            {/* Móvil: las acciones secundarias van en «Más» para que los datos de la factura se vean enseguida. */}
            {canEditInvoice && (lifecycle === "ISSUED" || !isCreditNote) ? (
              <div className="sm:hidden">
                <DropdownMenu label="Más acciones de la factura" trigger="Más…" triggerSize="default" triggerTestId="invoice-more-actions">
                  {lifecycle === "ISSUED" ? (
                    <DropdownMenuLinkItem href={`/invoices/${data.id}/edit`}>Editar notas y formas de pago</DropdownMenuLinkItem>
                  ) : null}
                  {isIssuedInvoice && balance.totalCents + balance.creditedCents > 0 ? (
                    <DropdownMenuLinkItem href={`/invoices/${data.id}/rectify`}>Crear rectificativa</DropdownMenuLinkItem>
                  ) : null}
                  {canSubstitute ? <DropdownMenuLinkItem href={`/invoices/${data.id}/substitute`}>Convertir en factura completa</DropdownMenuLinkItem> : null}
                  {!isCreditNote && !isSubstitutive ? <DuplicateInvoiceButton asMenuItem invoiceId={data.id} /> : null}
                  {!isCreditNote && !isSubstitutive && lifecycle !== "VOID" ? (
                    <DropdownMenuLinkItem href={`/invoices/recurring/new?invoiceId=${data.id}`}>Hacer recurrente</DropdownMenuLinkItem>
                  ) : null}
                </DropdownMenu>
              </div>
            ) : null}
          </>
        }
      />

      {isDraft ? (
        <InlineAlert data-testid="invoice-draft-notice" title="Borrador" tone="info">
          Puedes editarlo libremente. Al pulsar «Emitir {isCreditNote ? "rectificativa" : "factura"}» (te pediremos confirmación) se le asigna el número definitivo de la serie, se contabiliza y queda bloqueado.
          {canEditInvoice ? (
            <span className="mt-2 block">
              <DeleteButton
                description={`Se anulará el borrador ${data.number}. No consume número de factura ni tiene efectos contables.`}
                label="Anular borrador"
                successMessage="Borrador anulado."
                testId={`invoice-void-${data.id}`}
                title={`Anular borrador ${data.number}`}
                url={`/api/invoices/${data.id}`}
              />
            </span>
          ) : null}
        </InlineAlert>
      ) : null}
      {isDraft && issueWarningList.length > 0 ? (
        <InlineAlert data-testid="invoice-issue-warnings-panel" title="Antes de emitir, revisa esto" tone="warning">
          <ul className="list-disc space-y-1 pl-4">
            {issueWarningList.map((warning) => <li key={warning.code}>{warning.message}</li>)}
          </ul>
        </InlineAlert>
      ) : null}
      {isSubstitutive && lifecycle === "ISSUED" ? (
        <PageSection title="Facturas simplificadas que sustituye" description="Esta factura no es una venta nueva: la venta, el IVA y el cobro constan en las simplificadas, que siguen siendo válidas.">
          <div className="divide-y border-y" data-testid="invoice-substituted-list">
            {substitutedInvoices.map((entry) => (
              <div className="flex items-center justify-between gap-3 py-3 text-sm" key={entry.id}>
                <span>
                  <Link className="block font-mono font-semibold text-primary hover:underline" href={`/invoices/${entry.id}`}>{entry.number}</Link>
                  <span className="text-xs text-muted-foreground">{formatDate(entry.issueDate)}</span>
                </span>
                <span className="font-mono font-semibold">{formatMoney(entry.totalAmount, currencyCode)}</span>
              </div>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted-foreground">Si hay una devolución o un error en el ticket, rectifica la factura simplificada original.</p>
          {!isCreditNote && substitutiveCancellation ? (
            <InlineAlert className="mt-2" data-testid="invoice-substitutive-cancelled" tone="warning">
              Esta factura de canje se anuló con la{" "}
              <Link className="font-mono text-primary underline" href={`/invoices/${substitutiveCancellation.id}`}>{substitutiveCancellation.number}</Link>.
            </InlineAlert>
          ) : null}
          {!isCreditNote && !substitutiveCancellation && canEditInvoice ? (
            <p className="mt-2 text-xs text-muted-foreground">
              ¿Cliente o datos equivocados en esta factura?{" "}
              <Link className="text-primary underline" data-testid="invoice-correct-substitutive" href={`/invoices/${data.id}/substitute/correct`}>Corregir canje</Link>
              {" "}(se anula con otra de signo contrario y se emite la correcta).
            </p>
          ) : null}
        </PageSection>
      ) : null}
      {substitutedBy ? (
        <InlineAlert data-testid="invoice-substituted-by" title="Convertida en factura completa" tone="info">
          Esta factura simplificada se sustituyó por la factura{" "}
          <Link className="font-mono text-primary underline" href={`/invoices/${substitutedBy.id}`}>{substitutedBy.number}</Link>. Sigue siendo válida: la venta y el cobro constan aquí.
        </InlineAlert>
      ) : null}
      {lifecycle === "ISSUED" && canEditInvoice ? (
        <p className="text-xs text-muted-foreground" data-testid="invoice-locked-hint">
          {documentNoun} emitida: cliente, fechas, líneas e importes no se pueden cambiar.{" "}
          {isIssuedInvoice ? "Para corregirla crea una rectificativa. " : ""}
          Las notas y las formas de pago sí se pueden cambiar con «Editar notas y formas de pago».
          {data.pdfGeneratedAt ? (
            <span className="mt-1 block" data-testid="invoice-stored-pdf">
              PDF conservado con el número {data.number}, generado el {formatDateTime(data.pdfGeneratedAt)}: es el que se descarga y se envía por email.
            </span>
          ) : null}
        </p>
      ) : null}

      {isCreditNote ? (
        <PageSection title="Factura rectificada" description="Referencia obligatoria de la factura original y causa de la rectificación.">
          <dl className="grid gap-4 text-sm sm:grid-cols-2" data-testid="credit-note-reference">
            <div>
              <dt className="text-muted-foreground">Factura original</dt>
              <dd className="font-medium">
                {original ? <Link className="font-mono text-primary underline" href={`/invoices/${original.id}`}>{original.number}</Link> : "—"}
                {original ? ` · ${formatDate(original.issueDate)}` : ""}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Causa y tipo</dt>
              <dd className="font-medium">
                {data.rectificationReason && data.rectificationReason in rectificationReasonLabels ? rectificationReasonLabels[data.rectificationReason as RectificationReason] : "—"}
                {data.rectificationType && data.rectificationType in rectificationTypeLabels ? ` · ${rectificationTypeLabels[data.rectificationType as RectificationType]}` : ""}
              </dd>
            </div>
            {data.rectificationDescription ? (
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Motivo</dt>
                <dd className="font-medium">{data.rectificationDescription}</dd>
              </div>
            ) : null}
            {isCommercialReason(data.commercialReason) ? (
              <div className="sm:col-span-2" data-testid="credit-note-commercial-reason">
                <dt className="text-muted-foreground">Motivo comercial</dt>
                <dd className="font-medium">{commercialReasonLabels[data.commercialReason]}</dd>
                <dd className="text-xs text-muted-foreground">{commercialReasonAccountingHelp[data.commercialReason]}</dd>
              </div>
            ) : null}
          </dl>
        </PageSection>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-3">
        <PageSection className="lg:col-span-2" title="Datos generales">
          <dl className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Fecha de emisión</dt>
              <dd className="font-medium">{formatDate(data.issueDate)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Fecha de vencimiento</dt>
              <dd className="font-medium">{data.dueDate ? formatDate(data.dueDate) : isDraft && !isCreditNote ? "Se calculará al emitir" : "Sin vencimiento"}</dd>
              {dueStatus ? (
                <dd className="mt-1" data-testid="invoice-due-status"><StatusBadge tone={dueStatus.tone}>{dueStatus.label}</StatusBadge></dd>
              ) : null}
            </div>
            <div>
              <dt className="text-muted-foreground">Total</dt>
              <dd className="font-medium">{formatMoney(data.totalAmount.toString(), currencyCode)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Tratamiento de IVA</dt>
              <dd className="font-medium">{vatTreatmentLabel}</dd>
              {legalNote ? <dd className="text-xs text-muted-foreground">{legalNote}</dd> : null}
            </div>
            {isIssuedInvoice ? (
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Saldo</dt>
                <dd className="font-mono text-sm" data-testid="invoice-balance">
                  Total {formatMoney(balance.totalCents / 100, currencyCode)}
                  {balance.creditedCents !== 0 ? ` · Rectificado ${formatMoney(balance.creditedCents / 100, currencyCode)}` : ""}
                  {` · Cobrado ${formatMoney(balance.paidCents / 100, currencyCode)}`}
                  {` · Pendiente ${formatMoney(outstanding, currencyCode)}`}
                </dd>
              </div>
            ) : null}
            {legalMentions.length > 0 ? (
              <div className="sm:col-span-2" data-testid="invoice-legal-mentions">
                <dt className="text-muted-foreground">Menciones legales (se imprimen en la factura)</dt>
                {legalMentions.map((mention) => <dd className="font-medium" key={mention}>{mention}</dd>)}
              </div>
            ) : null}
            <div className="sm:col-span-2">
              <dt className="text-muted-foreground">Notas</dt>
              <dd className="font-medium">{data.notes || "Sin notas"}</dd>
            </div>
          </dl>
        </PageSection>

        <PageSection title="Cliente" description={data.customerSnapshot ? "Datos fiscales en el momento de la emisión." : undefined}>
          <div className="space-y-3 text-sm">
            <div>
              <p className="font-medium">{party.name}</p>
              <p className="text-muted-foreground">{party.taxId || "Sin CIF/NIF/VAT"}</p>
            </div>
            {formatParty(party).length > 0 ? (
              <address className="not-italic text-muted-foreground">
                {formatParty(party).map((line) => <p key={line}>{line}</p>)}
              </address>
            ) : null}
            <div className="text-muted-foreground">
              {party.email ? <p>{party.email}</p> : null}
              {party.phone ? <p>{party.phone}</p> : null}
            </div>
          </div>
        </PageSection>
      </div>

      {(displayedPaymentMethods.length > 0 || (isIssuedInvoice && canEditInvoice)) && !isCreditNote ? (
        <PageSection
          actions={canEditInvoice && isIssuedInvoice ? (
            <Link className={buttonVariants({ size: "sm", variant: "outline" })} data-testid="invoice-edit-payment-methods-link" href={`/invoices/${data.id}/edit`}>
              {displayedPaymentMethods.length > 0 ? "Cambiar formas de pago" : "Añadir formas de pago"}
            </Link>
          ) : undefined}
          description="Alternativas indicadas para el pago de esta factura."
          title="Formas de pago"
        >
          {displayedPaymentMethods.length === 0 ? <p className="text-sm text-muted-foreground">Sin formas de pago indicadas.</p> : null}
          <div className="grid gap-3 md:grid-cols-2">
            {displayedPaymentMethods.map((method, index) => {
              const typeLabel = method.type && method.type in paymentMethodTypeLabels
                ? paymentMethodTypeLabels[method.type as PaymentMethodType]
                : null;
              return (
                <div className="rounded-surface border border-window-dark-shadow bg-window-panel p-3 text-sm" key={`${method.name}-${method.position}-${index}`}>
                  <p className="font-medium">{method.name}</p>
                  {typeLabel ? <p className="text-muted-foreground">{typeLabel}</p> : null}
                  {method.bankAccountNumber ? <p className="mt-2 font-mono">Cuenta: {method.bankAccountNumber}</p> : null}
                </div>
              );
            })}
          </div>
        </PageSection>
      ) : null}

      <PageSection title="Líneas" description="Detalle de conceptos, cantidades, impuestos e importes.">
        <TableContainer className="hidden md:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Concepto</TableHead>
                <TableHead className="text-right">Cantidad</TableHead>
                <TableHead className="text-right">Precio</TableHead>
                {hasDiscount ? <TableHead className="text-right">Dto.</TableHead> : null}
                <TableHead className="text-right">Impuestos</TableHead>
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((line, index) => (
                <TableRow key={`${line.description}-${index}`}>
                  <TableCell className="font-bold">{line.description}{line.isDisbursement ? <span className="ml-1 text-xs font-normal text-muted-foreground">(suplido, fuera de la base)</span> : null}</TableCell>
                  <TableCell className="text-right">{Number(line.quantity).toLocaleString("es-ES")}</TableCell>
                  <TableCell className="text-right">{formatMoney(line.unitPrice, currencyCode)}</TableCell>
                  {hasDiscount ? <TableCell className="text-right">{discountLabel(line.discountPct)}</TableCell> : null}
                  <TableCell className="text-right"><LineTaxes line={line} /></TableCell>
                  <TableCell className="text-right">{formatMoney(totals.lines[index]?.lineTotal ?? 0, currencyCode)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <MobileRecordList aria-label="Líneas de la factura">
          {lines.map((line, index) => (
            <MobileRecord aside={formatMoney(totals.lines[index]?.lineTotal ?? 0, currencyCode)} key={`${line.description}-${index}`} title={line.description}>
              <MobileRecordFields>
                <MobileRecordField label="Cantidad × precio" numeric>{Number(line.quantity).toLocaleString("es-ES")} × {formatMoney(line.unitPrice, currencyCode)}</MobileRecordField>
                {hasDiscount && Number(line.discountPct ?? 0) > 0 ? <MobileRecordField label="Descuento" numeric>{discountLabel(line.discountPct)}</MobileRecordField> : null}
                <MobileRecordField label="Impuestos" numeric><LineTaxes line={line} /></MobileRecordField>
              </MobileRecordFields>
            </MobileRecord>
          ))}
        </MobileRecordList>
        <dl className="ml-auto mt-4 w-full max-w-sm space-y-2 rounded-surface border border-window-dark-shadow bg-window-panel p-3 font-mono text-sm">
          <div className="flex justify-between gap-3">
            <dt>Base imponible</dt>
            <dd>{formatMoney(totals.subtotal, currencyCode)}</dd>
          </div>
          {totals.taxBuckets.map((bucket) => (
            <div className="flex justify-between gap-3" key={`${bucket.name}-${bucket.rate}-${bucket.operation}`}>
              <dt>{bucket.operation === "SUBTRACT" ? "−" : "+"} {bucket.name} ({bucket.rate.toLocaleString("es-ES")}% s/ {formatMoney(bucket.baseAmount, currencyCode)})</dt>
              <dd>{bucket.operation === "SUBTRACT" ? "−" : ""}{formatMoney(bucket.amount, currencyCode)}</dd>
            </div>
          ))}
          {totals.disbursementAmount !== 0 ? (
            <div className="flex justify-between gap-3" data-testid="invoice-detail-disbursements">
              <dt>+ Suplidos (fuera de la base)</dt>
              <dd>{formatMoney(totals.disbursementAmount, currencyCode)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-3 font-medium">
            <dt>{totals.disbursementAmount !== 0 ? "Total a pagar" : "Total"}</dt>
            <dd>{formatMoney(data.totalAmount.toString(), currencyCode)}</dd>
          </div>
        </dl>
      </PageSection>

      {!isCreditNote && creditNotes.length > 0 ? (
        <PageSection title="Rectificativas" description="Facturas rectificativas que corrigen esta factura.">
          <div className="divide-y border-y" data-testid="invoice-credit-notes">
            {creditNotes.map((note) => (
              <div className="flex items-center justify-between gap-3 py-3 text-sm" key={note.id}>
                <span>
                  <Link className="block font-mono font-semibold text-primary hover:underline" href={`/invoices/${note.id}`}>{note.number}</Link>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(note.issueDate)} · {invoiceLifecycleLabels[invoiceLifecycle(note)]}{note.rectificationReason ? ` · ${note.rectificationReason}` : ""}
                  </span>
                </span>
                <span className="font-mono font-semibold">{formatMoney(note.totalAmount, currencyCode)}</span>
              </div>
            ))}
          </div>
        </PageSection>
      ) : null}

      {lifecycle === "ISSUED" ? <InvoiceVerifactuCard companyId={tenantContext.company.id} invoiceId={id} /> : null}

      {lifecycle === "ISSUED" ? (
        <PageSection title="Envíos por email" description="Cada envío de la factura y cada recordatorio de cobro, con su resultado.">
          <InvoiceEmailTimeline entries={emailLog} />
        </PageSection>
      ) : null}

      {isIssuedInvoice ? (
        <PageSection title="Cobros" description="Cobros registrados y aplicados a esta factura.">
          {payments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Todavía no hay cobros registrados.</p>
          ) : (
            <div className="divide-y border-y">
              {payments.map((entry) => (
                <div className="flex items-center justify-between gap-3 py-3 text-sm" key={entry.id}>
                  <span><span className="block font-mono font-semibold">{entry.number}</span><span className="text-xs text-muted-foreground">{formatDate(entry.postedAt)}</span></span>
                  <span className="font-mono font-semibold">{formatMoney(entry.amountApplied, currencyCode)}</span>
                </div>
              ))}
            </div>
          )}
        </PageSection>
      ) : null}

      {bankMovements.length > 0 ? (
        <PageSection title="Movimientos bancarios" description="Movimientos del banco conciliados con los cobros de esta factura y, sin aplicar todavía, los pendientes que la conciliación propone para ella." data-testid="invoice-bank-movements">
          <div className="divide-y border-y">
            {bankMovements.map((movement) => {
              const statusKey = movementStatusKey(movement.reconciliationStatus, movement.resolution);
              return (
                <div className="flex items-center justify-between gap-3 py-3 text-sm" key={movement.id}>
                  <span className="min-w-0">
                    <Link className="block truncate font-semibold text-primary hover:underline" href={`/treasury/bank-transactions/${movement.id}`}>{movement.description}</Link>
                    <span className="text-xs text-muted-foreground">
                      {formatDate(movement.postedAt)} · {movement.bankName}{movement.reference ? ` · Ref. ${movement.reference}` : ""}
                    </span>
                    {movement.proposal ? (
                      <span className="block text-xs text-muted-foreground">
                        Propuesta ({movement.proposal.confidence === "alta" ? "confianza alta" : "confianza media"}): {movement.proposal.title}.{" "}
                        <Link className="font-semibold text-primary hover:underline" href={pendingMovementsHref({ q: movement.description })}>Revisar y conciliar</Link>
                      </span>
                    ) : null}
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <StatusBadge tone={movementStatusTone(statusKey)}>{movement.proposal ? "Pendiente · propuesto" : movementStatusLabels[statusKey]}</StatusBadge>
                    <span className="font-mono font-semibold">{formatMoney(movement.amount, currencyCode)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        </PageSection>
      ) : null}

      {lifecycle === "ISSUED" ? <EInvoiceCard canManage={canEditInvoice} companyId={tenantContext.company.id} invoiceId={id} /> : null}
    </PageShell>
  );
}
