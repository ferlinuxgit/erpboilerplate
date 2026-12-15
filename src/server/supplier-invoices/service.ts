import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";

import { usesPgcChart } from "@/lib/country-packs/profile";
import { standardVatRate } from "@/lib/country-packs/vat-rates";
import { getCompanyFiscalContext } from "@/server/company/fiscal-context";
import {
  accountChart,
  company,
  companySettings,
  expenseOcrJob,
  goodsReceipt,
  goodsReceiptLine,
  item,
  journalEntry,
  partner,
  purchaseOrder,
  purchaseOrderLine,
  supplierInvoice,
  supplierInvoiceAttachment,
  supplierInvoiceGoodsReceipt,
  supplierInvoiceLine,
  supplierInvoicePayment,
  supplierPayment,
} from "@/db/schema";
import { db, type AppDbTransaction, type DbClient } from "@/lib/db";
import { buildSupplierIdentityKey, normalizeSupplierDocumentNumber, normalizeTaxIdentity } from "@/lib/expense-dedup";
import {
  isSelfAssessedTreatment,
  resolveSupplierVatTreatment,
  type SupplierVatTreatment,
} from "@/lib/fiscal-spain";
import { invoiceQuantityProblem, isOrderFullyInvoiced, quantitiesByOrderLine } from "@/lib/purchase-invoice";
import { normalizeSpanishTaxId } from "@/lib/spanish-tax-id";
import { computeDueDate, supplierDefaultsFromRow } from "@/lib/supplier-defaults";
import { postSupplierInvoice, reverseAutomaticEntries } from "@/server/accounting/auto-post";
import { AccountingRuleError } from "@/server/accounting/errors";
import { ensureSubaccount, syncPartnerSubaccounts } from "@/server/accounting/subaccounts";
import { recordAudit } from "@/server/audit";
import { reserveSeriesNumber } from "@/server/documents/series";
import { assertFiscalPeriodOpen, resolveOpenPostingDate } from "@/server/fiscal/locks";
import { assertItemsBelongToCompany } from "@/server/inventory/ownership";
import { reservePartnerNumber } from "@/server/partners/numbers";
import {
  defaultInvestmentGood,
  parseSupplierDocumentKind,
  rectificationReferenceProblem,
  supplierLinesProblem,
  supplierCreditRemainingCents,
  supplierOutstandingCents,
  supplierPaymentStatus,
  supplierTaxIdProblem,
  surchargeTreatmentProblem,
  type SupplierDocumentKind,
} from "@/server/supplier-invoices/document-rules";
import { applySupplierCreditInTransaction, listSupplierCreditApplications, releaseSupplierCreditApplications } from "@/server/supplier-invoices/credits";
import { loadSupplierInvoiceSettlement, loadSupplierInvoiceSettlements } from "@/server/supplier-invoices/outstanding";
import { amountToCents, centsToNumber, computeEngineDocument, legacyLineTaxes, type EngineTax } from "@/server/taxation/engine";

export type SupplierInvoiceOrigin = "PURCHASE" | "EXPENSE";

export type SupplierInvoiceLineInput = {
  itemId?: string;
  /** Línea del pedido que se factura (la trazabilidad es por línea, no por artículo). */
  purchaseOrderLineId?: string;
  /** Línea de la recepción que se factura. */
  goodsReceiptLineId?: string;
  expenseAccountId?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate?: number;
  taxDeductiblePct?: number;
  retentionRate?: number;
  /** Recargo de equivalencia soportado, en % (0,5 · 1,4 · 5,2 · 1,75). */
  surchargeRate?: number;
  /** Bien de inversión. Sin indicar se deduce de la cuenta (grupo 2 del PGC). */
  isInvestmentGood?: boolean;
};

/** Datos del libro registro y de la rectificación comunes a las dos altas de facturas recibidas. */
export type SupplierInvoiceRegisterInput = {
  /** Clase de documento: factura (por defecto) o rectificativa / abono. Solo esta admite importes negativos. */
  documentKind?: SupplierDocumentKind;
  /** Factura rectificada registrada en el sistema. */
  rectifiedInvoiceId?: string;
  /** Número y fecha de la factura rectificada según el documento del proveedor. */
  rectifiedDocumentNumber?: string;
  rectifiedIssueDate?: Date;
  rectificationReason?: string;
  /** Fecha de la operación si es distinta de la de expedición. */
  operationDate?: Date;
  /** Factura simplificada o ticket sin NIF. */
  isSimplified?: boolean;
  /** Importaciones: número y fecha del DUA. */
  importDuaNumber?: string;
  importDuaDate?: Date;
  /** Exige el NIF del proveedor (art. 64 RIVA) salvo factura simplificada. */
  requireSupplierTaxId?: boolean;
  /** Proveedor en régimen especial del criterio de caja: el IVA se deduce al pagar. */
  supplierCashAccounting?: boolean;
};

export type SupplierInvoiceAttachmentInput = {
  fileName: string;
  fileUrl: string;
  storageKey?: string;
  contentType?: string;
  sizeBytes?: number;
};

export type CreatePurchaseSupplierInvoiceInput = {
  tenantId: string;
  companyId: string;
  fiscalYearId: string;
  actorUserId: string;
  supplierPartnerId: string;
  purchaseOrderId: string;
  /** Recepciones (del mismo pedido) que cubre la factura. */
  goodsReceiptIds: string[];
  number?: string;
  supplierDocumentNumber?: string;
  issueDate?: Date;
  /** Fecha de registro (periodo de IVA y asiento); por defecto la de la factura. */
  accountingDate?: Date;
  dueDate?: Date;
  notes?: string;
  lines: SupplierInvoiceLineInput[];
  attachments?: SupplierInvoiceAttachmentInput[];
  currencyCode?: string;
  idempotencyKey?: string;
  /** Tratamiento de IVA; si no se indica se deduce del país del proveedor. */
  vatTreatment?: SupplierVatTreatment;
} & Pick<SupplierInvoiceRegisterInput, "operationDate" | "isSimplified" | "importDuaNumber" | "importDuaDate" | "requireSupplierTaxId" | "supplierCashAccounting">;

export type CreateExpenseInvoiceInput = {
  tenantId: string;
  companyId: string;
  fiscalYearId: string;
  actorUserId: string;
  supplierPartnerId?: string;
  supplierName?: string;
  supplierTaxId?: string;
  supplierEmail?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  supplierAddressLine2?: string;
  supplierPostalCode?: string;
  supplierCity?: string;
  supplierProvince?: string;
  supplierCountryCode?: string;
  purchaseOrderId?: string;
  goodsReceiptId?: string;
  number?: string;
  /** Serie de numeración elegida para el número de registro. Sin ella, la serie por defecto. */
  seriesId?: string;
  supplierDocumentNumber?: string;
  issueDate: Date;
  /** Fecha de registro (periodo de IVA y asiento); por defecto la de la factura. */
  accountingDate?: Date;
  dueDate?: Date;
  notes?: string;
  lines: SupplierInvoiceLineInput[];
  attachments?: SupplierInvoiceAttachmentInput[];
  ocrJobId?: string;
  currencyCode?: string;
  idempotencyKey?: string;
  /** Tratamiento de IVA; si no se indica se deduce del país del proveedor. */
  vatTreatment?: SupplierVatTreatment;
} & SupplierInvoiceRegisterInput;

const ACCOUNTING_DATE_MAX_DELAY_MS = 4 * 366 * 86_400_000;

/**
 * Fecha de registro: la de la factura salvo que se indique otra posterior (factura recibida tarde).
 * Nunca anterior a la factura ni más allá del plazo de 4 años para deducir el IVA.
 */
export function resolveAccountingDate(issueDate: Date, accountingDate: Date | undefined) {
  if (!accountingDate) return issueDate;
  if (Number.isNaN(accountingDate.getTime())) throw new Error("La fecha de registro no es válida.");
  const day = (value: Date) => value.toISOString().slice(0, 10);
  if (day(accountingDate) < day(issueDate)) throw new Error("La fecha de registro no puede ser anterior a la fecha de la factura.");
  if (accountingDate.getTime() - issueDate.getTime() > ACCOUNTING_DATE_MAX_DELAY_MS) {
    throw new Error("La fecha de registro supera el plazo de 4 años desde la factura para deducir el IVA.");
  }
  return accountingDate;
}

function clampPct(value: number | undefined, fallback: number) {
  const pct = value ?? fallback;
  if (!Number.isFinite(pct)) return fallback;
  return Math.min(Math.max(pct, 0), 100);
}

function assertValidLines(lines: SupplierInvoiceLineInput[], kind: SupplierDocumentKind) {
  const problem = supplierLinesProblem(lines, kind);
  if (problem) throw new Error(problem);
}

function sanitizeAttachments(attachments: SupplierInvoiceAttachmentInput[] | undefined) {
  return (attachments ?? [])
    .map((attachment) => ({
      fileName: attachment.fileName.trim(),
      fileUrl: attachment.fileUrl.trim(),
      storageKey: attachment.storageKey?.trim() || null,
      contentType: attachment.contentType?.trim() || null,
      sizeBytes: attachment.sizeBytes && Number.isFinite(attachment.sizeBytes) ? Math.max(Math.trunc(attachment.sizeBytes), 0) : null,
    }))
    .filter((attachment) => attachment.fileName && attachment.fileUrl)
    .slice(0, 10);
}

export type SupplierInvoiceLineAmounts = {
  taxRate: number;
  taxDeductiblePct: number;
  retentionRate: number;
  surchargeRate: number;
  subtotalAmount: number;
  /** Cuota de IVA de la línea al tipo indicado (en autorepercusión, la que figura en la línea). */
  taxAmount: number;
  retentionAmount: number;
  /** Recargo de equivalencia soportado de la línea. */
  surchargeAmount: number;
  /** Importe de la línea a pagar al proveedor. */
  lineTotal: number;
};

export type SupplierInvoiceAmounts = {
  vatTreatment: SupplierVatTreatment;
  lines: SupplierInvoiceLineAmounts[];
  subtotalAmount: number;
  /** IVA soportado; en autorepercusión (intracomunitaria / ISP) es la cuota autorrepercutida. */
  taxAmount: number;
  retentionAmount: number;
  /** Recargo de equivalencia soportado (0 si la empresa no está en recargo). */
  surchargeAmount: number;
  /** Total a pagar al proveedor (en autorepercusión excluye el IVA: base − retención). Negativo en un abono. */
  totalAmount: number;
};

/** Cuota autorrepercutida de una línea con su signo: la de la línea o, sin tipo, la del tipo general. */
function selfAssessedLineTaxCents(subtotalAmount: number, taxAmount: number, standardRate: number) {
  return taxAmount !== 0 ? amountToCents(taxAmount) : amountToCents((subtotalAmount * standardRate) / 100);
}

/**
 * Importes de una factura recibida con el motor fiscal único (céntimos enteros).
 * - Base por línea redondeada a céntimos; IVA y retención por tipo sobre la suma de bases.
 * - Autorepercusión (INTRA_EU / REVERSE_CHARGE): el proveedor no cobra el IVA. El total a pagar es
 *   base − retención y la cuota (por línea, con la semántica de `reverseChargeTaxAmount`) coincide
 *   con la del asiento automático (477/472) y con el modelo 303.
 */
/**
 * `standardRate`: tipo general del IVA del país de la empresa (líneas sin tipo y autorepercusión).
 * `allowNegative`: rectificativas / abonos (cantidades o precios negativos); todos los importes
 * salen con su signo y el total puede ser negativo.
 * El recargo de equivalencia soportado se suma al total a pagar y va aparte de la cuota de IVA.
 */
export function computeSupplierInvoiceAmounts(
  lines: SupplierInvoiceLineInput[],
  vatTreatment: SupplierVatTreatment,
  standardRate = 21,
  options: { allowNegative?: boolean } = {},
): SupplierInvoiceAmounts {
  const selfAssessed = isSelfAssessedTreatment(vatTreatment);
  // Operación no sujeta: no hay IVA que soportar ni deducir, aunque la línea traiga un tipo.
  const notSubject = vatTreatment === "NOT_SUBJECT";
  const chargesVat = !selfAssessed && !notSubject;
  const rates = lines.map((line) => ({
    taxRate: notSubject ? 0 : clampPct(line.taxRate, standardRate),
    taxDeductiblePct: clampPct(line.taxDeductiblePct, 100),
    retentionRate: clampPct(line.retentionRate, 0),
    surchargeRate: chargesVat ? clampPct(line.surchargeRate, 0) : 0,
  }));
  const surchargeTax = (rate: number): EngineTax[] => (rate > 0 ? [{ name: "Recargo de equivalencia", rate, kind: "SURCHARGE", operation: "ADD" }] : []);
  const document = computeEngineDocument(lines.map((line, index) => ({
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    taxes: [...legacyLineTaxes(rates[index]), ...surchargeTax(rates[index].surchargeRate)],
  })), { allowNegative: options.allowNegative });
  const isSurcharge = (tax: { kind?: string | null }) => tax.kind === "SURCHARGE";
  const surchargeCents = document.buckets.filter(isSurcharge).reduce((sum, bucket) => sum + bucket.amountCents, 0);
  const vatCents = document.taxCents - surchargeCents;

  const lineAmounts = document.lines.map((result, index) => {
    const lineSurchargeCents = result.taxes.filter(isSurcharge).reduce((sum, tax) => sum + tax.amountCents, 0);
    return {
      ...rates[index],
      subtotalAmount: centsToNumber(result.baseCents),
      taxAmount: centsToNumber(result.taxCents - lineSurchargeCents),
      retentionAmount: centsToNumber(result.retentionCents),
      surchargeAmount: centsToNumber(lineSurchargeCents),
      lineTotal: centsToNumber(selfAssessed ? result.baseCents - result.retentionCents : result.totalCents),
    };
  });

  if (!selfAssessed) {
    return {
      vatTreatment,
      lines: lineAmounts,
      subtotalAmount: centsToNumber(document.subtotalCents),
      taxAmount: centsToNumber(vatCents),
      retentionAmount: centsToNumber(document.retentionCents),
      surchargeAmount: centsToNumber(surchargeCents),
      totalAmount: centsToNumber(document.totalCents),
    };
  }

  const selfAssessedTaxCents = lineAmounts.reduce(
    (total, line) => total + selfAssessedLineTaxCents(line.subtotalAmount, line.taxAmount, standardRate),
    0,
  );
  return {
    vatTreatment,
    lines: lineAmounts,
    subtotalAmount: centsToNumber(document.subtotalCents),
    taxAmount: centsToNumber(selfAssessedTaxCents),
    retentionAmount: centsToNumber(document.retentionCents),
    surchargeAmount: 0,
    totalAmount: centsToNumber(document.subtotalCents - document.retentionCents),
  };
}

/**
 * Líneas de gasto que se pasan al asiento automático (función pura).
 *
 * - El recargo de equivalencia soportado no es deducible: se suma a la base de la línea (mayor
 *   importe de la compra).
 * - `absorbRounding` (rectificativas): el IVA del documento se calcula por tipo sobre la suma de
 *   bases y puede diferir unos céntimos de la suma de cuotas por línea. Esa diferencia se lleva a
 *   la línea de mayor importe para que el asiento cuadre con el total del documento también cuando
 *   los importes son negativos (el ajuste del asiento automático solo contempla importes positivos).
 */
export function buildPostingExpenseLines(
  totals: SupplierInvoiceAmounts,
  accountIds: ReadonlyArray<string | null | undefined>,
  options: { absorbRounding?: boolean } = {},
) {
  const lines = totals.lines.map((line, index) => ({
    accountId: accountIds[index] ?? undefined,
    subtotalCents: amountToCents(line.subtotalAmount) + amountToCents(line.surchargeAmount),
    taxAmount: line.taxAmount,
    taxDeductiblePct: line.taxDeductiblePct,
    retentionAmount: line.retentionAmount,
  }));
  if (options.absorbRounding && !isSelfAssessedTreatment(totals.vatTreatment) && lines.length > 0) {
    const debitCents = lines.reduce((sum, line) => sum + line.subtotalCents + amountToCents(line.taxAmount), 0);
    const creditCents = amountToCents(totals.totalAmount) + lines.reduce((sum, line) => sum + amountToCents(line.retentionAmount), 0);
    const difference = creditCents - debitCents;
    if (difference !== 0) {
      let target = 0;
      lines.forEach((line, index) => {
        if (Math.abs(line.subtotalCents) > Math.abs(lines[target].subtotalCents)) target = index;
      });
      lines[target].subtotalCents += difference;
    }
  }
  return lines.map(({ subtotalCents, ...line }) => ({ ...line, subtotal: centsToNumber(subtotalCents) }));
}

function buildLineValues(
  invoiceId: string,
  lines: SupplierInvoiceLineInput[],
  amounts: SupplierInvoiceLineAmounts[],
  fallbackExpenseAccountId?: string,
  accountCodeById: ReadonlyMap<string, string> = new Map(),
) {
  return lines.map((line, index) => {
    const lineAmounts = amounts[index];
    const expenseAccountId = line.expenseAccountId || fallbackExpenseAccountId || null;
    return {
      supplierInvoiceId: invoiceId,
      itemId: line.itemId || null,
      purchaseOrderLineId: line.purchaseOrderLineId || null,
      goodsReceiptLineId: line.goodsReceiptLineId || null,
      expenseAccountId,
      description: line.description.trim(),
      quantity: line.quantity.toFixed(3),
      unitPrice: line.unitPrice.toFixed(2),
      taxRate: lineAmounts.taxRate.toFixed(3),
      taxDeductiblePct: lineAmounts.taxDeductiblePct.toFixed(3),
      retentionRate: lineAmounts.retentionRate.toFixed(3),
      subtotalAmount: lineAmounts.subtotalAmount.toFixed(2),
      taxAmount: lineAmounts.taxAmount.toFixed(2),
      retentionAmount: lineAmounts.retentionAmount.toFixed(2),
      surchargeRate: lineAmounts.surchargeRate.toFixed(3),
      surchargeAmount: lineAmounts.surchargeAmount.toFixed(2),
      // Marca explícita; sin indicar, las cuentas de inmovilizado (grupo 2) son bien de inversión.
      isInvestmentGood: line.isInvestmentGood ?? defaultInvestmentGood(expenseAccountId ? accountCodeById.get(expenseAccountId) : null),
      lineTotal: lineAmounts.lineTotal.toFixed(2),
    };
  });
}

async function assertNoDuplicateExpenseInvoice(input: {
  companyId: string;
  supplierDocumentNumber?: string;
  documentSha256?: string | null;
  supplierIdentityKey: string;
  client: DbClient;
}) {
  if (input.documentSha256) {
    const [duplicateByFile] = await input.client
      .select({ id: supplierInvoice.id, number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(
        eq(supplierInvoice.companyId, input.companyId),
        eq(supplierInvoice.documentSha256, input.documentSha256),
        ne(supplierInvoice.status, "VOID"),
      ))
      .limit(1);
    if (duplicateByFile) throw new Error(`Factura duplicada: este archivo ya está asociado a ${duplicateByFile.number}.`);
  }

  const supplierDocumentNumber = input.supplierDocumentNumber?.trim();
  const normalizedNumber = normalizeSupplierDocumentNumber(supplierDocumentNumber);
  if (normalizedNumber) {
    const [duplicateByNumber] = await input.client
      .select({ id: supplierInvoice.id, number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(
        eq(supplierInvoice.companyId, input.companyId),
        eq(supplierInvoice.supplierIdentityKey, input.supplierIdentityKey),
        eq(supplierInvoice.supplierDocumentNumberNormalized, normalizedNumber),
        ne(supplierInvoice.status, "VOID"),
      ))
      .limit(1);
    if (duplicateByNumber) {
      throw new Error(`Factura duplicada: ya existe una factura de este proveedor con número ${supplierDocumentNumber}.`);
    }
  }
}

async function getDefaultExpenseAccountId(companyId: string, client: DbClient) {
  const [settings] = await client
    .select({ defaultPurchaseAccountCode: companySettings.defaultPurchaseAccountCode })
    .from(companySettings)
    .where(eq(companySettings.companyId, companyId))
    .limit(1);
  const defaultCode = settings?.defaultPurchaseAccountCode ?? "600";
  // Subcuenta de la cuenta de compras por defecto (600 → 60000000), creada desde el PGC si falta.
  try {
    return (await ensureSubaccount(companyId, defaultCode, client)).id;
  } catch (error) {
    if (!(error instanceof AccountingRuleError)) throw error;
  }

  const [firstExpenseAccount] = await client
    .select({ id: accountChart.id })
    .from(accountChart)
    .where(and(eq(accountChart.companyId, companyId), eq(accountChart.type, "EXPENSE"), eq(accountChart.isPostable, true)))
    .orderBy(accountChart.code)
    .limit(1);
  return firstExpenseAccount?.id;
}

async function getPostableAccountId(companyId: string, accountId: string, client: DbClient) {
  const [row] = await client
    .select({ id: accountChart.id })
    .from(accountChart)
    .where(and(eq(accountChart.companyId, companyId), eq(accountChart.id, accountId), eq(accountChart.isPostable, true)))
    .limit(1);
  return row?.id;
}

/**
 * Cuenta válida para una línea de compra: de gasto o de inmovilizado. En España se decide por el
 * grupo del PGC (6 gastos, 2 inmovilizado), porque el tipo genérico ASSET también incluye bancos (57)
 * o clientes (43); en otros planes, cualquier cuenta que no sea de pasivo, patrimonio o ingresos.
 */
export function isPurchaseLineAccount(account: { code: string; type: string }, countryCode: string | null | undefined) {
  if (account.type === "EXPENSE") return true;
  if (usesPgcChart(countryCode ?? "ES")) return account.code.startsWith("6") || account.code.startsWith("2");
  return account.type === "ASSET" || account.type === "MIXED";
}

async function assertExpenseAccountsBelongToCompany(companyId: string, accountIds: string[], client: DbClient) {
  const uniqueIds = [...new Set(accountIds.filter(Boolean))];
  if (uniqueIds.length === 0) return;
  const [rows, [companyRow]] = await Promise.all([
    client
      .select({ id: accountChart.id, code: accountChart.code, name: accountChart.name, type: accountChart.type })
      .from(accountChart)
      .where(and(eq(accountChart.companyId, companyId), inArray(accountChart.id, uniqueIds), eq(accountChart.isPostable, true))),
    client.select({ countryCode: company.countryCode }).from(company).where(eq(company.id, companyId)).limit(1),
  ]);
  if (rows.length !== uniqueIds.length) throw new Error("Cuenta de gasto invalida para la empresa activa.");
  const invalid = rows.find((account) => !isPurchaseLineAccount(account, companyRow?.countryCode));
  if (invalid) {
    throw new Error(`La cuenta ${invalid.code} ${invalid.name} no es de gasto ni de inmovilizado: elige una cuenta del grupo 6 (gastos) o 2 (inmovilizado).`);
  }
}

function partnerTypeForSupplier(currentType: "CUSTOMER" | "SUPPLIER" | "BOTH") {
  return currentType === "CUSTOMER" ? "BOTH" : currentType;
}

function cleanOptional(value: string | null | undefined) {
  return value?.trim() || null;
}

function normalizeCountryCode(value: string | null | undefined) {
  return (value?.trim() || "ES").toUpperCase();
}

async function resolveSupplier(input: {
  companyId: string;
  supplierPartnerId?: string;
  supplierName?: string;
  supplierTaxId?: string;
  supplierEmail?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  supplierAddressLine2?: string;
  supplierPostalCode?: string;
  supplierCity?: string;
  supplierProvince?: string;
  supplierCountryCode?: string;
  client: DbClient;
}) {
  if (input.supplierPartnerId) {
    const [existing] = await input.client
      .select({ id: partner.id, name: partner.name, taxId: partner.taxId, countryCode: partner.countryCode, type: partner.type })
      .from(partner)
      .where(and(eq(partner.id, input.supplierPartnerId), eq(partner.companyId, input.companyId)))
      .limit(1);
    if (!existing) throw new Error("Proveedor no encontrado.");
    if (existing.type === "CUSTOMER") {
      await input.client.update(partner).set({ type: "BOTH", isActive: true, updatedAt: new Date() }).where(eq(partner.id, existing.id));
    }
    return { id: existing.id, identityKey: buildSupplierIdentityKey({ partnerId: existing.id, name: existing.name, taxId: existing.taxId, countryCode: existing.countryCode }) };
  }

  const supplierName = input.supplierName?.trim();
  const supplierTaxId = normalizeSpanishTaxId(input.supplierTaxId);
  const supplierCountryCode = cleanOptional(input.supplierCountryCode);
  const supplierDetails = {
    ...(cleanOptional(input.supplierEmail) ? { email: cleanOptional(input.supplierEmail) } : {}),
    ...(cleanOptional(input.supplierPhone) ? { phone: cleanOptional(input.supplierPhone) } : {}),
    ...(cleanOptional(input.supplierAddress) ? { address: cleanOptional(input.supplierAddress) } : {}),
    ...(cleanOptional(input.supplierAddressLine2) ? { addressLine2: cleanOptional(input.supplierAddressLine2) } : {}),
    ...(cleanOptional(input.supplierPostalCode) ? { postalCode: cleanOptional(input.supplierPostalCode) } : {}),
    ...(cleanOptional(input.supplierCity) ? { city: cleanOptional(input.supplierCity) } : {}),
    ...(cleanOptional(input.supplierProvince) ? { province: cleanOptional(input.supplierProvince) } : {}),
    ...(supplierCountryCode ? { countryCode: normalizeCountryCode(supplierCountryCode) } : {}),
  };

  if (supplierTaxId) {
    const normalizedCountry = normalizeCountryCode(supplierCountryCode);
    const normalizedTaxId = normalizeTaxIdentity(supplierTaxId, normalizedCountry);
    const [existingByTaxId] = await input.client
      .select({ id: partner.id, type: partner.type, name: partner.name })
      .from(partner)
      .where(and(
        eq(partner.companyId, input.companyId),
        eq(partner.countryCode, normalizedCountry),
        eq(partner.taxIdNormalized, normalizedTaxId),
      ))
      .limit(1);
    if (existingByTaxId) {
      await input.client
        .update(partner)
        .set({
          type: partnerTypeForSupplier(existingByTaxId.type),
          isActive: true,
          updatedAt: new Date(),
        })
        .where(and(eq(partner.id, existingByTaxId.id), eq(partner.companyId, input.companyId)));
      return { id: existingByTaxId.id, identityKey: buildSupplierIdentityKey({ partnerId: existingByTaxId.id, name: existingByTaxId.name, taxId: supplierTaxId, countryCode: normalizedCountry }) };
    }
  }

  if (!supplierName && !supplierTaxId) throw new Error("Indica un proveedor o su CIF/NIF.");
  const [existing] = supplierName
    ? await input.client
      .select({ id: partner.id, name: partner.name, type: partner.type, taxIdNormalized: partner.taxIdNormalized })
      .from(partner)
      .where(and(eq(partner.companyId, input.companyId), eq(partner.name, supplierName)))
      .limit(1)
    : [];
  // Mismo nombre pero otro CIF/NIF ya guardado: es otra empresa (o un CIF mal leído) y nunca se
  // sobrescribe el del proveedor existente; se da de alta uno nuevo con el CIF indicado.
  const nameMatchHasOtherTaxId = Boolean(
    existing?.taxIdNormalized && supplierTaxId && existing.taxIdNormalized !== normalizeTaxIdentity(supplierTaxId, supplierCountryCode),
  );
  if (existing && !nameMatchHasOtherTaxId) {
    await input.client
      .update(partner)
      .set({
        type: partnerTypeForSupplier(existing.type),
        ...(supplierTaxId ? { taxId: supplierTaxId, taxIdNormalized: normalizeTaxIdentity(supplierTaxId, supplierCountryCode) } : {}),
        isActive: true,
        updatedAt: new Date(),
      })
      .where(and(eq(partner.id, existing.id), eq(partner.companyId, input.companyId)));
    return { id: existing.id, identityKey: buildSupplierIdentityKey({ partnerId: existing.id, name: existing.name, taxId: supplierTaxId, countryCode: supplierCountryCode }) };
  }

  const [created] = await input.client
    .insert(partner)
    .values({
      companyId: input.companyId,
      number: await reservePartnerNumber(input.client, input.companyId, "SUPPLIER"),
      type: "SUPPLIER",
      name: supplierName || `Proveedor ${supplierTaxId}`,
      taxId: supplierTaxId || null,
      taxIdNormalized: supplierTaxId ? normalizeTaxIdentity(supplierTaxId, supplierCountryCode) : null,
      countryCode: supplierCountryCode ? normalizeCountryCode(supplierCountryCode) : "ES",
      ...supplierDetails,
    })
    .onConflictDoNothing()
    .returning({ id: partner.id, name: partner.name });
  if (!created && supplierTaxId) {
    const [concurrent] = await input.client
      .select({ id: partner.id, name: partner.name })
      .from(partner)
      .where(and(
        eq(partner.companyId, input.companyId),
        eq(partner.countryCode, normalizeCountryCode(supplierCountryCode)),
        eq(partner.taxIdNormalized, normalizeTaxIdentity(supplierTaxId, supplierCountryCode)),
      ))
      .limit(1);
    if (concurrent) return { id: concurrent.id, identityKey: buildSupplierIdentityKey({ partnerId: concurrent.id, name: concurrent.name, taxId: supplierTaxId, countryCode: supplierCountryCode }) };
  }
  if (!created) throw new Error("No se pudo resolver el proveedor de forma concurrente.");
  await syncPartnerSubaccounts(input.client, input.companyId, created.id);
  return { id: created.id, identityKey: buildSupplierIdentityKey({ partnerId: created.id, name: created.name, taxId: supplierTaxId, countryCode: supplierCountryCode }) };
}

const getPaymentStatus = supplierPaymentStatus;

const sameDay = (left: Date, right: Date) => left.toISOString().slice(0, 10) === right.toISOString().slice(0, 10);

function validDate(value: Date | undefined, label: string) {
  if (!value) return undefined;
  if (Number.isNaN(value.getTime())) throw new Error(`${label} no es válida.`);
  return value;
}

/**
 * Factura que se rectifica: tiene que ser de la empresa, del mismo proveedor y estar viva. De ella
 * se toman el número y la fecha del proveedor si la rectificativa no los trae.
 */
async function resolveRectifiedInvoice(input: { companyId: string; supplierPartnerId: string; rectifiedInvoiceId?: string; client: DbClient }) {
  if (!input.rectifiedInvoiceId) return null;
  const [original] = await input.client
    .select({
      id: supplierInvoice.id,
      number: supplierInvoice.number,
      supplierPartnerId: supplierInvoice.supplierPartnerId,
      supplierDocumentNumber: supplierInvoice.supplierDocumentNumber,
      issueDate: supplierInvoice.issueDate,
      status: supplierInvoice.status,
    })
    .from(supplierInvoice)
    .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, input.rectifiedInvoiceId)))
    .limit(1);
  if (!original) throw new Error("La factura que se rectifica no existe en la empresa activa.");
  if (original.supplierPartnerId !== input.supplierPartnerId) throw new Error("La factura que se rectifica es de otro proveedor.");
  if (original.status === "VOID") throw new Error(`La factura ${original.number} está anulada: no se puede rectificar.`);
  return original;
}

async function createSupplierInvoiceHeader(input: {
  tenantId: string;
  companyId: string;
  fiscalYearId: string;
  actorUserId: string;
  origin: SupplierInvoiceOrigin;
  supplierPartnerId: string;
  purchaseOrderId?: string | null;
  goodsReceiptId?: string | null;
  number?: string;
  /** Serie de numeración elegida (registro de facturas recibidas). Sin ella, la serie por defecto. */
  seriesId?: string | null;
  supplierDocumentNumber?: string;
  issueDate: Date;
  accountingDate?: Date;
  dueDate?: Date;
  notes?: string;
  lines: SupplierInvoiceLineInput[];
  attachments?: SupplierInvoiceAttachmentInput[];
  supplierIdentityKey?: string;
  documentSha256?: string | null;
  idempotencyKey?: string;
  currencyCode?: string;
  vatTreatment?: SupplierVatTreatment;
  client: AppDbTransaction;
} & SupplierInvoiceRegisterInput) {
  const documentKind = parseSupplierDocumentKind(input.documentKind);
  const isRectification = documentKind === "RECTIFICATION";
  assertValidLines(input.lines, documentKind);
  const referenceProblem = rectificationReferenceProblem({ ...input, kind: documentKind });
  if (referenceProblem) throw new Error(referenceProblem);
  const operationDate = validDate(input.operationDate, "La fecha de la operación");
  const importDuaDate = validDate(input.importDuaDate, "La fecha del DUA");
  const rectifiedIssueDateInput = validDate(input.rectifiedIssueDate, "La fecha de la factura rectificada");
  const accountingDate = resolveAccountingDate(input.issueDate, input.accountingDate);
  try {
    await assertFiscalPeriodOpen(input.companyId, accountingDate, input.client);
  } catch (error) {
    // Factura recibida tarde: se puede deducir en el periodo en que se registra.
    if (error instanceof AccountingRuleError && !input.accountingDate) {
      throw new AccountingRuleError(
        409,
        "SUPPLIER_INVOICE_PERIOD_LOCKED",
        `${error.message} Si la factura te ha llegado tarde, indica una fecha de registro en un periodo abierto: el IVA se deduce en el periodo en que se registra.`,
      );
    }
    throw error;
  }
  const [supplierRow] = await input.client
    .select({
      name: partner.name,
      taxId: partner.taxId,
      countryCode: partner.countryCode,
      supplierKind: partner.supplierKind,
      paymentTermsDays: partner.paymentTermsDays,
      defaultExpenseAccountId: partner.defaultExpenseAccountId,
      defaultRetentionRate: partner.defaultRetentionRate,
      defaultTaxDeductiblePct: partner.defaultTaxDeductiblePct,
      defaultVatTreatment: partner.defaultVatTreatment,
    })
    .from(partner)
    .where(and(eq(partner.id, input.supplierPartnerId), eq(partner.companyId, input.companyId)))
    .limit(1);
  const supplierDefaults = supplierDefaultsFromRow(supplierRow ?? {});
  // Cuenta de las líneas sin cuenta: la habitual del proveedor y, si no tiene, la de compras de la empresa.
  const supplierDefaultAccountId = supplierDefaults.defaultExpenseAccountId
    ? await getPostableAccountId(input.companyId, supplierDefaults.defaultExpenseAccountId, input.client)
    : undefined;
  const fallbackExpenseAccountId = supplierDefaultAccountId ?? await getDefaultExpenseAccountId(input.companyId, input.client);
  await assertExpenseAccountsBelongToCompany(
    input.companyId,
    input.lines.map((line) => line.expenseAccountId).filter((value): value is string => Boolean(value)),
    input.client,
  );
  // Vencimiento = fecha de factura + días de pago del proveedor si no se indicó otro. Un abono no vence.
  const dueDate = input.dueDate ?? (isRectification ? undefined : computeDueDate(input.issueDate, supplierDefaults.paymentTermsDays));
  const rectified = isRectification
    ? await resolveRectifiedInvoice({ companyId: input.companyId, supplierPartnerId: input.supplierPartnerId, rectifiedInvoiceId: input.rectifiedInvoiceId, client: input.client })
    : null;

  const number =
    input.number?.trim() ||
    (await reserveSeriesNumber(input.client, {
      companyId: input.companyId,
      fiscalYearId: input.fiscalYearId,
      type: "SUPPLIER_INVOICE",
      seriesId: input.seriesId,
    }));
  const supplierIdentityKey = input.supplierIdentityKey ?? buildSupplierIdentityKey({
    partnerId: input.supplierPartnerId,
    name: supplierRow?.name,
    taxId: supplierRow?.taxId,
    countryCode: supplierRow?.countryCode,
  });
  const { homeCountry } = await getCompanyFiscalContext(input.companyId, input.client);
  const vatTreatment = resolveSupplierVatTreatment(input.vatTreatment ?? supplierDefaults.defaultVatTreatment, supplierRow?.countryCode, supplierRow?.supplierKind, homeCountry);
  const isSimplified = Boolean(input.isSimplified);
  if (input.requireSupplierTaxId) {
    const taxIdProblem = supplierTaxIdProblem({ taxId: supplierRow?.taxId, supplierCountryCode: supplierRow?.countryCode, homeCountryCode: homeCountry, vatTreatment, isSimplified });
    if (taxIdProblem) throw new Error(taxIdProblem);
  }
  const surchargeProblem = surchargeTreatmentProblem(vatTreatment, input.lines.some((line) => (line.surchargeRate ?? 0) > 0));
  if (surchargeProblem) throw new Error(surchargeProblem);
  const supplierDocumentNumber = input.supplierDocumentNumber?.trim() || null;
  const supplierDocumentNumberNormalized = normalizeSupplierDocumentNumber(supplierDocumentNumber) || null;
  const [[ownedCompany], [settingsRow]] = await Promise.all([
    input.client
      .select({ baseCurrencyCode: company.baseCurrencyCode })
      .from(company)
      .where(eq(company.id, input.companyId))
      .limit(1),
    input.client
      .select({ prorrataPct: companySettings.prorrataPct })
      .from(companySettings)
      .where(eq(companySettings.companyId, input.companyId))
      .limit(1),
  ]);
  if (!ownedCompany) throw new Error("Empresa activa no encontrada.");
  // Prorrata vigente al registrar: queda guardada en la factura para el 303 y los libros.
  const prorrataPct = clampPct(Number(settingsRow?.prorrataPct ?? 100), 100);
  const currencyCode = input.currencyCode?.trim().toUpperCase() || ownedCompany.baseCurrencyCode;
  if (currencyCode !== ownedCompany.baseCurrencyCode) {
    throw new Error(`La factura está en ${currencyCode}; falta convertirla a ${ownedCompany.baseCurrencyCode} antes de contabilizar.`);
  }

  const [header] = await input.client
    .insert(supplierInvoice)
    .values({
      companyId: input.companyId,
      supplierPartnerId: input.supplierPartnerId,
      purchaseOrderId: input.purchaseOrderId ?? null,
      goodsReceiptId: input.goodsReceiptId ?? null,
      origin: input.origin,
      number,
      supplierDocumentNumber,
      supplierDocumentNumberNormalized,
      supplierIdentityKey,
      documentSha256: input.documentSha256 ?? null,
      idempotencyKey: input.idempotencyKey?.trim() || null,
      currencyCode,
      vatTreatment,
      prorrataPct: prorrataPct.toString(),
      issueDate: input.issueDate,
      accountingDate,
      dueDate: dueDate ?? null,
      status: "POSTED",
      paymentStatus: getPaymentStatus(0, 0, dueDate),
      subtotalAmount: "0.00",
      taxAmount: "0.00",
      retentionAmount: "0.00",
      totalAmount: "0.00",
      documentKind,
      rectifiedInvoiceId: rectified?.id ?? null,
      rectifiedDocumentNumber: isRectification ? input.rectifiedDocumentNumber?.trim() || rectified?.supplierDocumentNumber || rectified?.number || null : null,
      rectifiedIssueDate: isRectification ? rectifiedIssueDateInput ?? rectified?.issueDate ?? null : null,
      rectificationReason: isRectification ? input.rectificationReason?.trim() || null : null,
      // Solo se guarda si difiere de la fecha de expedición (así lo pide el libro registro).
      operationDate: operationDate && !sameDay(operationDate, input.issueDate) ? operationDate : null,
      isSimplified,
      importDuaNumber: vatTreatment === "IMPORT" ? input.importDuaNumber?.trim() || null : null,
      importDuaDate: vatTreatment === "IMPORT" ? importDuaDate ?? null : null,
      supplierCashAccounting: Boolean(input.supplierCashAccounting),
      notes: input.notes?.trim() || null,
    })
    .returning();

  const totals = computeSupplierInvoiceAmounts(input.lines, vatTreatment, standardVatRate(homeCountry), { allowNegative: isRectification });
  if (isRectification && totals.subtotalAmount === 0) throw new Error("La base de la rectificativa es cero: no hay nada que contabilizar.");
  const lineAccountIds = [...new Set(input.lines.map((line) => line.expenseAccountId || fallbackExpenseAccountId).filter((value): value is string => Boolean(value)))];
  const lineAccounts = lineAccountIds.length > 0
    ? await input.client.select({ id: accountChart.id, code: accountChart.code }).from(accountChart).where(and(eq(accountChart.companyId, input.companyId), inArray(accountChart.id, lineAccountIds)))
    : [];
  const accountCodeById = new Map(lineAccounts.flatMap((account) => (account.code ? [[account.id, account.code] as const] : [])));
  const lineValues = buildLineValues(header.id, input.lines, totals.lines, fallbackExpenseAccountId, accountCodeById);
  await input.client.insert(supplierInvoiceLine).values(lineValues);
  const attachments = sanitizeAttachments(input.attachments);
  if (attachments.length > 0) {
    await input.client.insert(supplierInvoiceAttachment).values(
      attachments.map((attachment) => ({
        supplierInvoiceId: header.id,
        companyId: input.companyId,
        ...attachment,
      })),
    );
  }
  const [updated] = await input.client
    .update(supplierInvoice)
    .set({
      subtotalAmount: totals.subtotalAmount.toFixed(2),
      taxAmount: totals.taxAmount.toFixed(2),
      retentionAmount: totals.retentionAmount.toFixed(2),
      surchargeAmount: totals.surchargeAmount.toFixed(2),
      totalAmount: totals.totalAmount.toFixed(2),
      paymentStatus: getPaymentStatus(totals.totalAmount, 0, dueDate),
      updatedAt: new Date(),
    })
    .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, header.id)))
    .returning();

  await postSupplierInvoice({
    tenantId: input.tenantId,
    companyId: input.companyId,
    actorUserId: input.actorUserId,
    supplierInvoiceId: header.id,
    postedAt: accountingDate,
    reference: `${isRectification ? "Rectificativa" : "Factura"} proveedor ${updated.number}`,
    subtotal: totals.subtotalAmount,
    taxAmount: totals.taxAmount,
    retentionAmount: totals.retentionAmount,
    totalAmount: totals.totalAmount,
    vatTreatment,
    prorrataPct,
    expenseLines: buildPostingExpenseLines(
      totals,
      lineValues.map((line) => line.expenseAccountId ?? fallbackExpenseAccountId),
      { absorbRounding: isRectification },
    ),
    dbClient: input.client,
  });

  // Abono enlazado a su factura: se compensa contra lo que esta tenga pendiente (sin asiento: ambos
  // documentos están en la misma subcuenta del proveedor). Lo que sobre queda como saldo a favor.
  if (rectified && totals.totalAmount < 0) {
    await applySupplierCreditInTransaction(
      input.client,
      { tenantId: input.tenantId, companyId: input.companyId, actorUserId: input.actorUserId },
      { creditInvoiceId: header.id, supplierInvoiceId: rectified.id },
    );
  }

  await recordAudit(
    {
      tenantId: input.tenantId,
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: input.origin === "EXPENSE" ? "expense.create" : "purchase.supplierInvoice.create",
      entityName: "supplierInvoice",
      entityId: header.id,
      payload: {
        origin: input.origin,
        vatTreatment,
        totalAmount: totals.totalAmount,
        supplierDocumentNumber: input.supplierDocumentNumber,
        ...(isRectification ? { documentKind, rectifiedInvoiceId: rectified?.id ?? null } : {}),
      },
    },
    input.client,
  );

  return updated;
}

/**
 * Factura de proveedor de una o varias recepciones del mismo pedido. Controla por línea de
 * pedido que lo facturado (acumulado) no supere lo pedido ni lo recibido.
 */
export async function createPurchaseSupplierInvoice(input: CreatePurchaseSupplierInvoiceInput) {
  return db.transaction(async (tx) => {
    const receiptIds = [...new Set(input.goodsReceiptIds.filter(Boolean))];
    if (receiptIds.length === 0) throw new Error("Elige al menos una recepción para facturar.");
    const [ownedOrder] = await tx
      .select({ id: purchaseOrder.id, supplierPartnerId: purchaseOrder.supplierPartnerId })
      .from(purchaseOrder)
      .where(and(eq(purchaseOrder.id, input.purchaseOrderId), eq(purchaseOrder.companyId, input.companyId)))
      .for("update")
      .limit(1);
    if (!ownedOrder) throw new Error("Pedido de compra no encontrado.");
    if (ownedOrder.supplierPartnerId !== input.supplierPartnerId) throw new Error("El proveedor no coincide con el pedido de compra.");

    const ownedReceipts = await tx
      .select({ id: goodsReceipt.id, number: goodsReceipt.number, purchaseOrderId: goodsReceipt.purchaseOrderId })
      .from(goodsReceipt)
      .where(and(eq(goodsReceipt.companyId, input.companyId), inArray(goodsReceipt.id, receiptIds)))
      .for("update");
    if (ownedReceipts.length !== receiptIds.length || ownedReceipts.some((receipt) => receipt.purchaseOrderId !== input.purchaseOrderId)) {
      throw new Error("Alguna recepción no pertenece a ese pedido de compra.");
    }
    const [alreadyLinked, legacyLinked] = await Promise.all([
      tx
        .select({ goodsReceiptId: supplierInvoiceGoodsReceipt.goodsReceiptId, number: supplierInvoice.number })
        .from(supplierInvoiceGoodsReceipt)
        .innerJoin(supplierInvoice, eq(supplierInvoice.id, supplierInvoiceGoodsReceipt.supplierInvoiceId))
        .where(and(eq(supplierInvoiceGoodsReceipt.companyId, input.companyId), inArray(supplierInvoiceGoodsReceipt.goodsReceiptId, receiptIds), ne(supplierInvoice.status, "VOID")))
        .limit(1),
      tx
        .select({ goodsReceiptId: supplierInvoice.goodsReceiptId, number: supplierInvoice.number })
        .from(supplierInvoice)
        .where(and(eq(supplierInvoice.companyId, input.companyId), inArray(supplierInvoice.goodsReceiptId, receiptIds), ne(supplierInvoice.status, "VOID")))
        .limit(1),
    ]);
    const conflict = alreadyLinked[0] ?? legacyLinked[0];
    if (conflict) {
      const receiptNumber = ownedReceipts.find((receipt) => receipt.id === conflict.goodsReceiptId)?.number ?? "";
      throw new Error(`La recepción ${receiptNumber} ya está facturada en ${conflict.number}.`);
    }

    const orderLines = (await tx
      .select({ id: purchaseOrderLine.id, itemId: purchaseOrderLine.itemId, description: purchaseOrderLine.description, quantity: purchaseOrderLine.quantity, unitPrice: purchaseOrderLine.unitPrice })
      .from(purchaseOrderLine)
      .where(eq(purchaseOrderLine.purchaseOrderId, input.purchaseOrderId)))
      .map((line) => ({ ...line, quantity: Number(line.quantity), unitPrice: Number(line.unitPrice) }));
    const [receiptLines, invoicedLines] = await Promise.all([
      tx
        .select({ id: goodsReceiptLine.id, goodsReceiptId: goodsReceiptLine.goodsReceiptId, purchaseOrderLineId: goodsReceiptLine.purchaseOrderLineId, itemId: goodsReceiptLine.itemId, quantity: goodsReceiptLine.quantity })
        .from(goodsReceiptLine)
        .innerJoin(goodsReceipt, eq(goodsReceipt.id, goodsReceiptLine.goodsReceiptId))
        .where(and(eq(goodsReceipt.companyId, input.companyId), eq(goodsReceipt.purchaseOrderId, input.purchaseOrderId))),
      tx
        .select({ purchaseOrderLineId: supplierInvoiceLine.purchaseOrderLineId, itemId: supplierInvoiceLine.itemId, quantity: supplierInvoiceLine.quantity })
        .from(supplierInvoiceLine)
        .innerJoin(supplierInvoice, eq(supplierInvoice.id, supplierInvoiceLine.supplierInvoiceId))
        .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.purchaseOrderId, input.purchaseOrderId), ne(supplierInvoice.status, "VOID"))),
    ]);
    const receiptLineById = new Map(receiptLines.map((line) => [line.id, line]));
    const selectedReceipts = new Set(receiptIds);

    // Cada línea de factura se ata a su línea de pedido (y de recepción si se conoce).
    const lines = input.lines.map((line) => {
      if (line.goodsReceiptLineId) {
        const receiptLine = receiptLineById.get(line.goodsReceiptLineId);
        if (!receiptLine || !selectedReceipts.has(receiptLine.goodsReceiptId)) throw new Error("Una línea de la factura no pertenece a las recepciones elegidas.");
        return { ...line, purchaseOrderLineId: receiptLine.purchaseOrderLineId ?? line.purchaseOrderLineId, itemId: receiptLine.itemId ?? line.itemId };
      }
      if (line.purchaseOrderLineId) {
        if (!orderLines.some((orderLine) => orderLine.id === line.purchaseOrderLineId)) throw new Error("Una línea de la factura no pertenece al pedido de compra.");
        return line;
      }
      return line;
    });
    // El artículo de una línea puede venir de la petición: tiene que ser de la empresa.
    await assertItemsBelongToCompany(tx, input.companyId, lines.map((line) => line.itemId));

    const toRecord = (line: { purchaseOrderLineId?: string | null; itemId?: string | null; quantity: string | number }) => ({
      purchaseOrderLineId: line.purchaseOrderLineId ?? null,
      itemId: line.itemId ?? null,
      quantity: Number(line.quantity),
    });
    const received = quantitiesByOrderLine(orderLines, receiptLines.map(toRecord));
    const alreadyInvoiced = quantitiesByOrderLine(orderLines, invoicedLines.map(toRecord));
    const requested = quantitiesByOrderLine(orderLines, lines.map(toRecord));
    const problem = invoiceQuantityProblem({ orderLines, received, alreadyInvoiced, requested });
    if (problem) throw new Error(problem);

    // Líneas de artículo sin cuenta: la cuenta de compras del artículo, si la tiene.
    const itemIds = [...new Set(lines.flatMap((line) => (!line.expenseAccountId && line.itemId ? [line.itemId] : [])))];
    const itemAccounts = itemIds.length
      ? await tx.select({ id: item.id, purchaseAccountId: item.purchaseAccountId }).from(item).where(and(eq(item.companyId, input.companyId), inArray(item.id, itemIds)))
      : [];
    const accountByItem = new Map(itemAccounts.flatMap((row) => (row.purchaseAccountId ? [[row.id, row.purchaseAccountId] as const] : [])));
    const linesWithAccounts = lines.map((line) => (line.expenseAccountId || !line.itemId ? line : { ...line, expenseAccountId: accountByItem.get(line.itemId) }));

    const created = await createSupplierInvoiceHeader({
      ...input,
      lines: linesWithAccounts,
      goodsReceiptId: receiptIds[0],
      origin: "PURCHASE",
      issueDate: input.issueDate ?? new Date(),
      client: tx,
    });
    await tx.insert(supplierInvoiceGoodsReceipt).values(receiptIds.map((goodsReceiptId) => ({ companyId: input.companyId, supplierInvoiceId: created.id, goodsReceiptId })));

    const invoicedAfter = new Map(alreadyInvoiced);
    for (const [lineId, quantity] of requested) invoicedAfter.set(lineId, (invoicedAfter.get(lineId) ?? 0) + quantity);
    if (isOrderFullyInvoiced(orderLines, invoicedAfter)) {
      await tx
        .update(purchaseOrder)
        .set({ status: "INVOICED" })
        .where(and(eq(purchaseOrder.companyId, input.companyId), eq(purchaseOrder.id, input.purchaseOrderId)));
    }
    return created;
  });
}

export async function createExpenseInvoice(input: CreateExpenseInvoiceInput) {
  return db.transaction(async (tx) => {
    const idempotencyKey = input.idempotencyKey?.trim();
    if (idempotencyKey) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`expense:${input.companyId}:${idempotencyKey}`}))`);
      const [existingByIdempotency] = await tx
        .select()
        .from(supplierInvoice)
        .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.idempotencyKey, idempotencyKey)))
        .limit(1);
      if (existingByIdempotency) return existingByIdempotency;
    }

    const [ocrJob] = input.ocrJobId
      ? await tx
          .select({
            id: expenseOcrJob.id,
            supplierInvoiceId: expenseOcrJob.supplierInvoiceId,
            fileName: expenseOcrJob.fileName,
            fileUrl: expenseOcrJob.fileUrl,
            storageKey: expenseOcrJob.storageKey,
            contentType: expenseOcrJob.contentType,
            sizeBytes: expenseOcrJob.sizeBytes,
            documentSha256: expenseOcrJob.documentSha256,
          })
          .from(expenseOcrJob)
          .where(and(eq(expenseOcrJob.id, input.ocrJobId), eq(expenseOcrJob.companyId, input.companyId)))
          .for("update")
          .limit(1)
      : [];
    if (input.ocrJobId && !ocrJob) throw new Error("El archivo OCR no pertenece a la empresa activa.");
    if (ocrJob?.supplierInvoiceId) throw new Error("El archivo OCR ya está asociado a otra factura de proveedor.");

    const resolvedSupplier = await resolveSupplier({
      companyId: input.companyId,
      supplierPartnerId: input.supplierPartnerId,
      supplierName: input.supplierName,
      supplierTaxId: input.supplierTaxId,
      supplierEmail: input.supplierEmail,
      supplierPhone: input.supplierPhone,
      supplierAddress: input.supplierAddress,
      supplierAddressLine2: input.supplierAddressLine2,
      supplierPostalCode: input.supplierPostalCode,
      supplierCity: input.supplierCity,
      supplierProvince: input.supplierProvince,
      supplierCountryCode: input.supplierCountryCode,
      client: tx,
    });
    // Una rectificativa no consume pedido ni recepción: se enlaza a la factura que rectifica.
    const isRectification = parseSupplierDocumentKind(input.documentKind) === "RECTIFICATION";
    const [linkedReceipt] = input.goodsReceiptId && !isRectification
      ? await tx
          .select({ id: goodsReceipt.id, purchaseOrderId: goodsReceipt.purchaseOrderId })
          .from(goodsReceipt)
          .where(and(eq(goodsReceipt.id, input.goodsReceiptId), eq(goodsReceipt.companyId, input.companyId)))
          .limit(1)
      : [];
    if (input.goodsReceiptId && !isRectification && !linkedReceipt) throw new Error("La recepción seleccionada no pertenece a la empresa activa.");
    const purchaseOrderId = isRectification ? null : input.purchaseOrderId || linkedReceipt?.purchaseOrderId || null;
    const [linkedOrder] = purchaseOrderId
      ? await tx
          .select({ id: purchaseOrder.id, supplierPartnerId: purchaseOrder.supplierPartnerId })
          .from(purchaseOrder)
          .where(and(eq(purchaseOrder.id, purchaseOrderId), eq(purchaseOrder.companyId, input.companyId)))
          .limit(1)
      : [];
    if (purchaseOrderId && !linkedOrder) throw new Error("El pedido seleccionado no pertenece a la empresa activa.");
    if (linkedReceipt && linkedReceipt.purchaseOrderId !== purchaseOrderId) throw new Error("La recepción no pertenece al pedido seleccionado.");
    if (linkedOrder && linkedOrder.supplierPartnerId !== resolvedSupplier.id) throw new Error("El proveedor de la factura no coincide con el pedido seleccionado.");
    await assertNoDuplicateExpenseInvoice({
      companyId: input.companyId,
      supplierDocumentNumber: input.supplierDocumentNumber,
      supplierIdentityKey: resolvedSupplier.identityKey,
      documentSha256: ocrJob?.documentSha256,
      client: tx,
    });
    const ocrAttachment: SupplierInvoiceAttachmentInput[] = ocrJob
      ? [{
          fileName: ocrJob.fileName,
          fileUrl: ocrJob.fileUrl ?? `/api/expenses/ocr/${ocrJob.id}/file`,
          storageKey: ocrJob.storageKey ?? undefined,
          contentType: ocrJob.contentType,
          sizeBytes: ocrJob.sizeBytes ?? undefined,
        }]
      : [];
    const clientAttachments = (input.attachments ?? []).filter((attachment) => !ocrJob || attachment.fileUrl !== ocrJob.fileUrl);
    const created = await createSupplierInvoiceHeader({
      ...input,
      attachments: [...ocrAttachment, ...clientAttachments],
      origin: purchaseOrderId || linkedReceipt ? "PURCHASE" : "EXPENSE",
      supplierPartnerId: resolvedSupplier.id,
      supplierIdentityKey: resolvedSupplier.identityKey,
      documentSha256: ocrJob?.documentSha256,
      idempotencyKey,
      purchaseOrderId,
      goodsReceiptId: linkedReceipt?.id ?? null,
      client: tx,
    });
    if (linkedReceipt) {
      await tx.insert(supplierInvoiceGoodsReceipt).values({ companyId: input.companyId, supplierInvoiceId: created.id, goodsReceiptId: linkedReceipt.id });
    }
    if (purchaseOrderId) {
      await tx
        .update(purchaseOrder)
        .set({ status: "INVOICED" })
        .where(and(eq(purchaseOrder.companyId, input.companyId), eq(purchaseOrder.id, purchaseOrderId)));
    }
    if (ocrJob) {
      await tx
        .update(expenseOcrJob)
        .set({ supplierInvoiceId: created.id })
        .where(and(eq(expenseOcrJob.id, ocrJob.id), eq(expenseOcrJob.companyId, input.companyId)));
      await recordAudit({
        tenantId: input.tenantId,
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: "expense.ocr.attach",
        entityName: "supplierInvoice",
        entityId: created.id,
        payload: { ocrJobId: ocrJob.id, fileName: ocrJob.fileName },
      }, tx);
    }
    return created;
  });
}

export type ExpenseDuplicateAssessment = {
  level: "none" | "possible" | "exact";
  /** «inbox»: repetida dentro de la bandeja; invoiceId es entonces el documento que llegó antes y number su archivo. */
  matches: Array<{ invoiceId: string; number: string; reason: "file" | "supplier-number" | "date-total" | "inbox" }>;
};

export async function assessExpenseDuplicate(input: {
  companyId: string;
  supplierPartnerId?: string;
  supplierTaxId?: string;
  supplierName?: string;
  supplierCountryCode?: string;
  supplierDocumentNumber?: string;
  issueDate?: Date;
  totalAmount?: number;
  documentSha256?: string;
}, client: DbClient = db): Promise<ExpenseDuplicateAssessment> {
  const matches: ExpenseDuplicateAssessment["matches"] = [];
  if (input.documentSha256) {
    const [row] = await client
      .select({ invoiceId: supplierInvoice.id, number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(
        eq(supplierInvoice.companyId, input.companyId),
        eq(supplierInvoice.documentSha256, input.documentSha256),
        ne(supplierInvoice.status, "VOID"),
      ))
      .limit(1);
    if (row) matches.push({ ...row, reason: "file" });
  }

  let identityKey: string | null = null;
  if (input.supplierPartnerId) {
    const [supplier] = await client
      .select({ id: partner.id, name: partner.name, taxId: partner.taxId, countryCode: partner.countryCode })
      .from(partner)
      .where(and(eq(partner.companyId, input.companyId), eq(partner.id, input.supplierPartnerId)))
      .limit(1);
    if (supplier) identityKey = buildSupplierIdentityKey({ partnerId: supplier.id, name: supplier.name, taxId: supplier.taxId, countryCode: supplier.countryCode });
  } else if (normalizeTaxIdentity(input.supplierTaxId, input.supplierCountryCode) || input.supplierName?.trim()) {
    identityKey = buildSupplierIdentityKey({
      partnerId: "unmatched",
      name: input.supplierName,
      taxId: input.supplierTaxId,
      countryCode: input.supplierCountryCode,
    });
  }

  const normalizedNumber = normalizeSupplierDocumentNumber(input.supplierDocumentNumber);
  if (identityKey && normalizedNumber) {
    const [row] = await client
      .select({ invoiceId: supplierInvoice.id, number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(
        eq(supplierInvoice.companyId, input.companyId),
        eq(supplierInvoice.supplierIdentityKey, identityKey),
        eq(supplierInvoice.supplierDocumentNumberNormalized, normalizedNumber),
        ne(supplierInvoice.status, "VOID"),
      ))
      .limit(1);
    if (row && !matches.some((match) => match.invoiceId === row.invoiceId)) matches.push({ ...row, reason: "supplier-number" });
  }

  if (identityKey && input.issueDate && Number.isFinite(input.totalAmount)) {
    const dayStart = new Date(input.issueDate);
    dayStart.setUTCHours(0, 0, 0, 0);
    const dayEnd = new Date(dayStart);
    dayEnd.setUTCDate(dayEnd.getUTCDate() + 1);
    const [row] = await client
      .select({ invoiceId: supplierInvoice.id, number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(
        eq(supplierInvoice.companyId, input.companyId),
        eq(supplierInvoice.supplierIdentityKey, identityKey),
        gte(supplierInvoice.issueDate, dayStart),
        lt(supplierInvoice.issueDate, dayEnd),
        eq(supplierInvoice.totalAmount, Number(input.totalAmount).toFixed(2)),
        ne(supplierInvoice.status, "VOID"),
      ))
      .limit(1);
    if (row && !matches.some((match) => match.invoiceId === row.invoiceId)) matches.push({ ...row, reason: "date-total" });
  }

  const hasExact = matches.some((match) => match.reason === "file" || match.reason === "supplier-number");
  return { level: hasExact ? "exact" : matches.length > 0 ? "possible" : "none", matches };
}

export async function listExpenseInvoices(companyId: string) {
  const [invoices, settlements] = await Promise.all([
    db
      .select({
        id: supplierInvoice.id,
        number: supplierInvoice.number,
        supplierDocumentNumber: supplierInvoice.supplierDocumentNumber,
        supplierName: partner.name,
        purchaseOrderId: supplierInvoice.purchaseOrderId,
        purchaseOrderNumber: purchaseOrder.number,
        goodsReceiptId: supplierInvoice.goodsReceiptId,
        goodsReceiptNumber: goodsReceipt.number,
        origin: supplierInvoice.origin,
        documentKind: supplierInvoice.documentKind,
        rectifiedInvoiceId: supplierInvoice.rectifiedInvoiceId,
        rectifiedDocumentNumber: supplierInvoice.rectifiedDocumentNumber,
        issueDate: supplierInvoice.issueDate,
        dueDate: supplierInvoice.dueDate,
        status: supplierInvoice.status,
        paymentStatus: supplierInvoice.paymentStatus,
        subtotalAmount: supplierInvoice.subtotalAmount,
        taxAmount: supplierInvoice.taxAmount,
        retentionAmount: supplierInvoice.retentionAmount,
        totalAmount: supplierInvoice.totalAmount,
        currencyCode: supplierInvoice.currencyCode,
        notes: supplierInvoice.notes,
      })
      .from(supplierInvoice)
      .innerJoin(partner, eq(partner.id, supplierInvoice.supplierPartnerId))
      .leftJoin(purchaseOrder, eq(purchaseOrder.id, supplierInvoice.purchaseOrderId))
      .leftJoin(goodsReceipt, eq(goodsReceipt.id, supplierInvoice.goodsReceiptId))
      .where(eq(supplierInvoice.companyId, companyId))
      .orderBy(desc(supplierInvoice.issueDate)),
    loadSupplierInvoiceSettlements(db, companyId),
  ]);

  return invoices.map((invoice) => {
    const settlement = settlements.get(invoice.id) ?? { paidCents: 0, creditedCents: 0 };
    const totalAmount = Number(invoice.totalAmount);
    const isVoid = invoice.status === "VOID";
    const paymentStatus = isVoid ? "VOID" : getPaymentStatus(totalAmount, (settlement.paidCents + settlement.creditedCents) / 100, invoice.dueDate);
    return {
      ...invoice,
      paidAmount: (settlement.paidCents / 100).toFixed(2),
      creditedAmount: (settlement.creditedCents / 100).toFixed(2),
      outstandingAmount: (supplierOutstandingCents({ totalCents: amountToCents(invoice.totalAmount), ...settlement, isVoid }) / 100).toFixed(2),
      paymentStatus,
    };
  });
}

export async function listSupplierInvoiceRelations(companyId: string) {
  const [orders, receipts] = await Promise.all([
    db
      .select({ id: purchaseOrder.id, number: purchaseOrder.number, supplierPartnerId: purchaseOrder.supplierPartnerId })
      .from(purchaseOrder)
      .where(eq(purchaseOrder.companyId, companyId))
      .orderBy(desc(purchaseOrder.createdAt)),
    db
      .select({
        id: goodsReceipt.id,
        number: goodsReceipt.number,
        purchaseOrderId: goodsReceipt.purchaseOrderId,
        supplierPartnerId: purchaseOrder.supplierPartnerId,
      })
      .from(goodsReceipt)
      .innerJoin(purchaseOrder, eq(purchaseOrder.id, goodsReceipt.purchaseOrderId))
      .where(eq(goodsReceipt.companyId, companyId))
      .orderBy(desc(goodsReceipt.receivedAt)),
  ]);
  return { orders, receipts };
}

/** Proveedores con sus valores habituales (cuenta, IRPF, deducible, IVA, días de pago) para prellenar facturas. */
export async function listSupplierPartners(companyId: string) {
  const rows = await db
    .select({
      id: partner.id,
      number: partner.number,
      name: partner.name,
      taxId: partner.taxId,
      countryCode: partner.countryCode,
      supplierKind: partner.supplierKind,
      isActive: partner.isActive,
      paymentTermsDays: partner.paymentTermsDays,
      defaultExpenseAccountId: partner.defaultExpenseAccountId,
      defaultRetentionRate: partner.defaultRetentionRate,
      defaultTaxDeductiblePct: partner.defaultTaxDeductiblePct,
      defaultVatTreatment: partner.defaultVatTreatment,
    })
    .from(partner)
    .where(and(eq(partner.companyId, companyId), inArray(partner.type, ["SUPPLIER", "BOTH"])))
    .orderBy(partner.name, partner.id);
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    name: row.name,
    taxId: row.taxId,
    countryCode: row.countryCode,
    supplierKind: row.supplierKind,
    isActive: row.isActive,
    defaults: supplierDefaultsFromRow(row),
  }));
}

export type SupplierPartnerOption = Awaited<ReturnType<typeof listSupplierPartners>>[number];

export async function getExpenseInvoice(companyId: string, id: string) {
  const [invoiceRow] = await db
    .select({
      id: supplierInvoice.id,
      number: supplierInvoice.number,
      supplierDocumentNumber: supplierInvoice.supplierDocumentNumber,
      origin: supplierInvoice.origin,
      purchaseOrderId: supplierInvoice.purchaseOrderId,
      goodsReceiptId: supplierInvoice.goodsReceiptId,
      supplierPartnerId: supplierInvoice.supplierPartnerId,
      supplierName: partner.name,
      supplierTaxId: partner.taxId,
      vatTreatment: supplierInvoice.vatTreatment,
      documentKind: supplierInvoice.documentKind,
      rectifiedInvoiceId: supplierInvoice.rectifiedInvoiceId,
      rectifiedDocumentNumber: supplierInvoice.rectifiedDocumentNumber,
      rectifiedIssueDate: supplierInvoice.rectifiedIssueDate,
      rectificationReason: supplierInvoice.rectificationReason,
      operationDate: supplierInvoice.operationDate,
      isSimplified: supplierInvoice.isSimplified,
      importDuaNumber: supplierInvoice.importDuaNumber,
      importDuaDate: supplierInvoice.importDuaDate,
      supplierCashAccounting: supplierInvoice.supplierCashAccounting,
      surchargeAmount: supplierInvoice.surchargeAmount,
      issueDate: supplierInvoice.issueDate,
      accountingDate: supplierInvoice.accountingDate,
      voidedAt: supplierInvoice.voidedAt,
      dueDate: supplierInvoice.dueDate,
      status: supplierInvoice.status,
      paymentStatus: supplierInvoice.paymentStatus,
      subtotalAmount: supplierInvoice.subtotalAmount,
      taxAmount: supplierInvoice.taxAmount,
      retentionAmount: supplierInvoice.retentionAmount,
      totalAmount: supplierInvoice.totalAmount,
      currencyCode: supplierInvoice.currencyCode,
      notes: supplierInvoice.notes,
      createdAt: supplierInvoice.createdAt,
      updatedAt: supplierInvoice.updatedAt,
    })
    .from(supplierInvoice)
    .innerJoin(partner, eq(partner.id, supplierInvoice.supplierPartnerId))
    .where(and(eq(supplierInvoice.companyId, companyId), eq(supplierInvoice.id, id)))
    .limit(1);
  if (!invoiceRow) return null;

  const [lines, attachments, payments, rectifications, creditApplications] = await Promise.all([
    db
      .select({
        id: supplierInvoiceLine.id,
        description: supplierInvoiceLine.description,
        quantity: supplierInvoiceLine.quantity,
        unitPrice: supplierInvoiceLine.unitPrice,
        taxRate: supplierInvoiceLine.taxRate,
        taxDeductiblePct: supplierInvoiceLine.taxDeductiblePct,
        retentionRate: supplierInvoiceLine.retentionRate,
        subtotalAmount: supplierInvoiceLine.subtotalAmount,
        taxAmount: supplierInvoiceLine.taxAmount,
        retentionAmount: supplierInvoiceLine.retentionAmount,
        surchargeRate: supplierInvoiceLine.surchargeRate,
        surchargeAmount: supplierInvoiceLine.surchargeAmount,
        isInvestmentGood: supplierInvoiceLine.isInvestmentGood,
        lineTotal: supplierInvoiceLine.lineTotal,
        expenseAccountId: supplierInvoiceLine.expenseAccountId,
        expenseAccountCode: accountChart.code,
        expenseAccountName: accountChart.name,
      })
      .from(supplierInvoiceLine)
      .leftJoin(accountChart, eq(accountChart.id, supplierInvoiceLine.expenseAccountId))
      .where(eq(supplierInvoiceLine.supplierInvoiceId, id)),
    db
      .select({
        id: supplierInvoiceAttachment.id,
        fileName: supplierInvoiceAttachment.fileName,
        fileUrl: supplierInvoiceAttachment.fileUrl,
        storageKey: supplierInvoiceAttachment.storageKey,
        contentType: supplierInvoiceAttachment.contentType,
        sizeBytes: supplierInvoiceAttachment.sizeBytes,
        createdAt: supplierInvoiceAttachment.createdAt,
      })
      .from(supplierInvoiceAttachment)
      .where(and(eq(supplierInvoiceAttachment.companyId, companyId), eq(supplierInvoiceAttachment.supplierInvoiceId, id))),
    db
      .select({ id: supplierPayment.id, number: supplierPayment.number, amountApplied: supplierInvoicePayment.amountApplied, postedAt: supplierPayment.postedAt })
      .from(supplierInvoicePayment)
      .innerJoin(supplierPayment, eq(supplierPayment.id, supplierInvoicePayment.supplierPaymentId))
      .where(and(eq(supplierInvoicePayment.companyId, companyId), eq(supplierInvoicePayment.supplierInvoiceId, id))),
    // Rectificativas / abonos registrados contra esta factura.
    db
      .select({
        id: supplierInvoice.id,
        number: supplierInvoice.number,
        supplierDocumentNumber: supplierInvoice.supplierDocumentNumber,
        issueDate: supplierInvoice.issueDate,
        status: supplierInvoice.status,
        totalAmount: supplierInvoice.totalAmount,
        rectificationReason: supplierInvoice.rectificationReason,
      })
      .from(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, companyId), eq(supplierInvoice.rectifiedInvoiceId, id)))
      .orderBy(desc(supplierInvoice.issueDate)),
    listSupplierCreditApplications(companyId, id),
  ]);
  const paidAmount = payments.reduce((total, payment) => total + Number(payment.amountApplied), 0);
  // Suma (con signo) de las rectificativas vivas: negativa si son abonos.
  const rectifiedAmount = rectifications.filter((row) => row.status !== "VOID").reduce((total, row) => total + amountToCents(row.totalAmount), 0) / 100;
  const isVoid = invoiceRow.status === "VOID";
  const totalCents = amountToCents(invoiceRow.totalAmount);
  // Abonos compensados contra esta factura (reducen lo pendiente) y, si el documento es un abono,
  // lo que ya se ha compensado o cobrado de él: el resto es saldo a favor frente al proveedor.
  const creditedCents = creditApplications.asInvoice.reduce((total, row) => total + amountToCents(row.amount), 0);
  const creditAppliedCents = creditApplications.asCredit.reduce((total, row) => total + amountToCents(row.amount), 0);
  return {
    ...invoiceRow,
    rectifications,
    rectifiedAmount: rectifiedAmount.toFixed(2),
    paidAmount: paidAmount.toFixed(2),
    creditedAmount: (creditedCents / 100).toFixed(2),
    creditApplications,
    creditRemainingAmount: (supplierCreditRemainingCents({ totalCents, appliedCents: creditAppliedCents, isVoid }) / 100).toFixed(2),
    outstandingAmount: (supplierOutstandingCents({ totalCents, paidCents: amountToCents(paidAmount), creditedCents, isVoid }) / 100).toFixed(2),
    paymentStatus: isVoid ? "VOID" : getPaymentStatus(Number(invoiceRow.totalAmount), paidAmount + creditedCents / 100, invoiceRow.dueDate),
    lines,
    attachments,
    payments,
  };
}

export async function voidExpenseInvoice(input: { tenantId: string; companyId: string; actorUserId: string; id: string; reason?: string }) {
  return db.transaction(async (tx) => {
    const [invoiceRow] = await tx
      .select({
        id: supplierInvoice.id,
        origin: supplierInvoice.origin,
        status: supplierInvoice.status,
        number: supplierInvoice.number,
        subtotalAmount: supplierInvoice.subtotalAmount,
        taxAmount: supplierInvoice.taxAmount,
        retentionAmount: supplierInvoice.retentionAmount,
        totalAmount: supplierInvoice.totalAmount,
        issueDate: supplierInvoice.issueDate,
        accountingDate: supplierInvoice.accountingDate,
        purchaseOrderId: supplierInvoice.purchaseOrderId,
      })
      .from(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, input.id)))
      // Bloqueo: un pago o una anulación simultáneos esperan a que termine esta.
      .for("update")
      .limit(1);
    if (!invoiceRow) return null;
    if (invoiceRow.status === "VOID") throw new Error("La factura de proveedor ya está anulada.");

    const paymentRows = await tx
      .select({ amountApplied: supplierInvoicePayment.amountApplied })
      .from(supplierInvoicePayment)
      .where(and(eq(supplierInvoicePayment.companyId, input.companyId), eq(supplierInvoicePayment.supplierInvoiceId, input.id)));
    const paidAmount = paymentRows.reduce((total, payment) => total + Number(payment.amountApplied), 0);
    if (paidAmount > 0) throw new Error("No se puede anular una factura con pagos registrados. Anula o corrige el pago primero.");
    const [activeRectification] = await tx
      .select({ number: supplierInvoice.number })
      .from(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.rectifiedInvoiceId, input.id), ne(supplierInvoice.status, "VOID")))
      .limit(1);
    if (activeRectification) throw new Error(`No se puede anular: la factura tiene la rectificativa ${activeRectification.number}. Anula antes la rectificativa.`);
    // Compensaciones: al anular un abono sus facturas recuperan el pendiente; al anular una factura,
    // los abonos que la compensaban recuperan su saldo a favor.
    await releaseSupplierCreditApplications(tx, input.companyId, { id: invoiceRow.id, number: invoiceRow.number });

    // La anulación se contabiliza en el periodo de la factura si sigue abierto (la factura y su
    // anulación se compensan en el mismo 303); si ya está cerrado o presentado, hoy.
    const today = new Date();
    const reversedAt = invoiceRow.accountingDate <= today
      ? await resolveOpenPostingDate(input.companyId, invoiceRow.accountingDate, today, tx)
      : today;
    await reverseAutomaticEntries({
      tenantId: input.tenantId,
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      postedAt: reversedAt,
      reference: `Anulación factura proveedor ${invoiceRow.number}`,
      sourceType: "supplierInvoice",
      sourceId: input.id,
      reason: input.reason?.trim() || `Anulación de factura de proveedor ${invoiceRow.number}`,
      dbClient: tx,
    });

    const [updated] = await tx
      .update(supplierInvoice)
      .set({ status: "VOID", paymentStatus: "VOID", voidedAt: reversedAt, notes: input.reason?.trim() || undefined, updatedAt: new Date() })
      .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, input.id)))
      .returning();

    if (invoiceRow.purchaseOrderId) {
      const [otherActiveInvoice, receipt] = await Promise.all([
        tx
          .select({ id: supplierInvoice.id })
          .from(supplierInvoice)
          .where(and(
            eq(supplierInvoice.companyId, input.companyId),
            eq(supplierInvoice.purchaseOrderId, invoiceRow.purchaseOrderId),
            ne(supplierInvoice.id, input.id),
            ne(supplierInvoice.status, "VOID"),
          ))
          .limit(1),
        tx
          .select({ id: goodsReceipt.id })
          .from(goodsReceipt)
          .where(and(eq(goodsReceipt.companyId, input.companyId), eq(goodsReceipt.purchaseOrderId, invoiceRow.purchaseOrderId)))
          .limit(1),
      ]);
      await tx
        .update(purchaseOrder)
        .set({ status: otherActiveInvoice[0] ? "INVOICED" : receipt[0] ? "RECEIVED" : "APPROVED" })
        .where(and(eq(purchaseOrder.companyId, input.companyId), eq(purchaseOrder.id, invoiceRow.purchaseOrderId)));
    }

    await recordAudit(
      {
        tenantId: input.tenantId,
        companyId: input.companyId,
        actorUserId: input.actorUserId,
        action: "expense.void",
        entityName: "supplierInvoice",
        entityId: input.id,
        payload: { reason: input.reason, reversalPosted: true },
      },
      tx,
    );

    return updated;
  });
}

export async function deleteVoidedExpenseInvoice(input: { tenantId: string; companyId: string; actorUserId: string; id: string }) {
  return db.transaction(async (tx) => {
    const [invoiceRow] = await tx
      .select({ id: supplierInvoice.id, number: supplierInvoice.number, status: supplierInvoice.status })
      .from(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, input.id)))
      .for("update")
      .limit(1);
    if (!invoiceRow) return null;
    if (invoiceRow.status !== "VOID") throw new Error("Solo se puede eliminar una factura de proveedor previamente anulada.");

    const [applications, linkedPayments] = await Promise.all([
      tx
        .select({ id: supplierInvoicePayment.id })
        .from(supplierInvoicePayment)
        .where(and(eq(supplierInvoicePayment.companyId, input.companyId), eq(supplierInvoicePayment.supplierInvoiceId, input.id)))
        .limit(1),
      tx
        .select({ id: supplierPayment.id })
        .from(supplierPayment)
        .where(and(eq(supplierPayment.companyId, input.companyId), eq(supplierPayment.supplierInvoiceId, input.id)))
        .limit(1),
    ]);
    if (applications[0] || linkedPayments[0]) throw new Error("No se puede eliminar una factura que conserva pagos vinculados.");

    const accountingEntries = await tx
      .select({ id: journalEntry.id, number: journalEntry.number, postedAt: journalEntry.postedAt })
      .from(journalEntry)
      .where(and(eq(journalEntry.companyId, input.companyId), eq(journalEntry.sourceType, "supplierInvoice"), eq(journalEntry.sourceId, input.id)));
    // Borrar un asiento de un ejercicio cerrado o de un periodo con el modelo ya presentado
    // cambiaría saldos y declaraciones ya cerrados: en ese caso la factura anulada se conserva.
    for (const entry of accountingEntries) {
      try {
        await assertFiscalPeriodOpen(input.companyId, entry.postedAt, tx);
      } catch (error) {
        if (!(error instanceof AccountingRuleError)) throw error;
        throw new Error(
          `No se puede eliminar: el asiento ${entry.number} del ${entry.postedAt.toISOString().slice(0, 10)} está en un ejercicio cerrado o en un periodo con el modelo fiscal ya presentado. La factura anulada se conserva con su asiento de anulación.`,
        );
      }
    }

    await recordAudit({
      tenantId: input.tenantId,
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      action: "expense.delete",
      entityName: "supplierInvoice",
      entityId: input.id,
      payload: { number: invoiceRow.number, deletedJournalEntryIds: accountingEntries.map((entry) => entry.id) },
    }, tx);

    if (accountingEntries.length > 0) {
      await tx.delete(journalEntry).where(inArray(journalEntry.id, accountingEntries.map((entry) => entry.id)));
    }
    const [deleted] = await tx
      .delete(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, input.companyId), eq(supplierInvoice.id, input.id), eq(supplierInvoice.status, "VOID")))
      .returning({ id: supplierInvoice.id, number: supplierInvoice.number });
    return deleted ?? null;
  });
}

export async function refreshSupplierInvoicePaymentStatus(companyId: string, supplierInvoiceId: string, client: DbClient = db) {
  const [invoiceRow] = await client
    .select({ id: supplierInvoice.id, totalAmount: supplierInvoice.totalAmount, dueDate: supplierInvoice.dueDate })
    .from(supplierInvoice)
    .where(and(eq(supplierInvoice.companyId, companyId), eq(supplierInvoice.id, supplierInvoiceId)))
    .limit(1);
  if (!invoiceRow) return null;

  // Pagos + abonos compensados: una factura cubierta por su abono queda pagada.
  const settlement = await loadSupplierInvoiceSettlement(client, companyId, supplierInvoiceId);
  const paymentStatus = getPaymentStatus(Number(invoiceRow.totalAmount), (settlement.paidCents + settlement.creditedCents) / 100, invoiceRow.dueDate);
  const [updated] = await client
    .update(supplierInvoice)
    .set({ paymentStatus, updatedAt: new Date() })
    .where(and(eq(supplierInvoice.companyId, companyId), eq(supplierInvoice.id, supplierInvoiceId)))
    .returning();
  return updated;
}
