import { and, asc, eq, inArray } from "drizzle-orm";

import {
  customer,
  invoice,
  invoiceLine,
  invoicePayment,
  partner,
  supplierInvoice,
  supplierInvoiceAttachment,
  supplierInvoiceLine,
  supplierInvoicePayment,
} from "@/db/schema";
import { db } from "@/lib/db";
import { creditedByInvoiceSubquery, netOutstandingSql, paidByInvoiceSubquery } from "@/server/invoices/sql";
import { supplierInvoiceOutstandingSql } from "@/server/supplier-invoices/outstanding";

/** Factura a la que apunta una conciliación (emitida a cliente o recibida de proveedor). */
export type InvoiceRef = { kind: "customer" | "supplier"; id: string; number: string };

export type InvoicePreview = {
  kind: "customer" | "supplier";
  id: string;
  number: string;
  /** Número que puso el proveedor en su factura (si lo hay). */
  documentNumber: string | null;
  partnerName: string;
  partnerTaxId: string | null;
  issueDate: Date;
  dueDate: Date | null;
  total: number;
  outstanding: number;
  lines: Array<{ description: string; quantity: number; unitPrice: number; lineTotal: number }>;
  /** Ficha completa (para abrirla aparte si hace falta). */
  href: string;
  /** PDF o imagen de la factura, para enseñarla tal cual. */
  document: { url: string; contentType: string; fileName: string } | null;
};

const MAX_LINES = 20;

export function supplierInvoiceHref(id: string, origin: string, number: string) {
  return origin === "EXPENSE" ? `/expenses/${id}` : `/purchases/supplier-invoices?q=${encodeURIComponent(number)}`;
}

/** Resumen de una factura para la vista rápida de la conciliación (sin salir de la tabla). */
export async function getInvoicePreview(companyId: string, kind: "customer" | "supplier", id: string): Promise<InvoicePreview | null> {
  if (kind === "customer") {
    const paid = paidByInvoiceSubquery(companyId);
    const credited = creditedByInvoiceSubquery(companyId);
    const [row] = await db
      .select({
        id: invoice.id,
        number: invoice.number,
        partnerName: customer.name,
        partnerTaxId: partner.taxId,
        issueDate: invoice.issueDate,
        dueDate: invoice.dueDate,
        total: invoice.totalAmount,
        outstanding: netOutstandingSql(paid, credited),
      })
      .from(invoice)
      .innerJoin(customer, eq(customer.id, invoice.customerId))
      .leftJoin(partner, eq(partner.id, customer.partnerId))
      .leftJoin(paid, eq(paid.invoiceId, invoice.id))
      .leftJoin(credited, eq(credited.invoiceId, invoice.id))
      .where(and(eq(invoice.id, id), eq(invoice.companyId, companyId)))
      .limit(1);
    if (!row) return null;
    const lines = await db
      .select({ description: invoiceLine.description, quantity: invoiceLine.quantity, unitPrice: invoiceLine.unitPrice, lineTotal: invoiceLine.lineTotal })
      .from(invoiceLine)
      .where(eq(invoiceLine.invoiceId, row.id))
      .orderBy(asc(invoiceLine.id))
      .limit(MAX_LINES);
    return {
      kind,
      id: row.id,
      number: row.number,
      documentNumber: null,
      partnerName: row.partnerName,
      partnerTaxId: row.partnerTaxId ?? null,
      issueDate: row.issueDate,
      dueDate: row.dueDate,
      total: Number(row.total),
      outstanding: Number(row.outstanding),
      lines: lines.map(numericLine),
      href: `/invoices/${row.id}`,
      document: { url: `/api/invoices/${row.id}/pdf`, contentType: "application/pdf", fileName: `${row.number}.pdf` },
    };
  }

  const [row] = await db
    .select({
      id: supplierInvoice.id,
      number: supplierInvoice.number,
      documentNumber: supplierInvoice.supplierDocumentNumber,
      origin: supplierInvoice.origin,
      partnerName: partner.name,
      partnerTaxId: partner.taxId,
      issueDate: supplierInvoice.issueDate,
      dueDate: supplierInvoice.dueDate,
      total: supplierInvoice.totalAmount,
      outstanding: supplierInvoiceOutstandingSql,
    })
    .from(supplierInvoice)
    .innerJoin(partner, eq(partner.id, supplierInvoice.supplierPartnerId))
    .where(and(eq(supplierInvoice.id, id), eq(supplierInvoice.companyId, companyId)))
    .limit(1);
  if (!row) return null;
  const [lines, [attachment]] = await Promise.all([
    db
      .select({ description: supplierInvoiceLine.description, quantity: supplierInvoiceLine.quantity, unitPrice: supplierInvoiceLine.unitPrice, lineTotal: supplierInvoiceLine.lineTotal })
      .from(supplierInvoiceLine)
      .where(eq(supplierInvoiceLine.supplierInvoiceId, row.id))
      .orderBy(asc(supplierInvoiceLine.id))
      .limit(MAX_LINES),
    db
      .select({ fileName: supplierInvoiceAttachment.fileName, fileUrl: supplierInvoiceAttachment.fileUrl, contentType: supplierInvoiceAttachment.contentType })
      .from(supplierInvoiceAttachment)
      .where(and(eq(supplierInvoiceAttachment.supplierInvoiceId, row.id), eq(supplierInvoiceAttachment.companyId, companyId)))
      .orderBy(asc(supplierInvoiceAttachment.createdAt))
      .limit(1),
  ]);
  return {
    kind,
    id: row.id,
    number: row.number,
    documentNumber: row.documentNumber,
    partnerName: row.partnerName,
    partnerTaxId: row.partnerTaxId ?? null,
    issueDate: row.issueDate,
    dueDate: row.dueDate,
    total: Number(row.total),
    outstanding: Number(row.outstanding),
    lines: lines.map(numericLine),
    href: supplierInvoiceHref(row.id, row.origin, row.number),
    document: attachment?.contentType
      ? { url: attachment.fileUrl, contentType: attachment.contentType, fileName: attachment.fileName }
      : null,
  };
}

function numericLine(line: { description: string; quantity: string; unitPrice: string; lineTotal: string }) {
  return { description: line.description, quantity: Number(line.quantity), unitPrice: Number(line.unitPrice), lineTotal: Number(line.lineTotal) };
}

/**
 * Facturas de unos cobros/pagos ya registrados (propuestas «cobro existente»): el reparto apunta
 * al cobro, pero para comprobarlo lo que interesa es su factura.
 */
export async function invoicesOfPayments(companyId: string, customerPaymentIds: string[], supplierPaymentIds: string[]) {
  const [customerRows, supplierRows] = await Promise.all([
    customerPaymentIds.length
      ? db
          .select({ paymentId: invoicePayment.id, id: invoice.id, number: invoice.number })
          .from(invoicePayment)
          .innerJoin(invoice, eq(invoice.id, invoicePayment.invoiceId))
          .where(and(eq(invoicePayment.companyId, companyId), inArray(invoicePayment.id, customerPaymentIds)))
      : Promise.resolve([]),
    supplierPaymentIds.length
      ? db
          .select({ paymentId: supplierInvoicePayment.id, id: supplierInvoice.id, number: supplierInvoice.number })
          .from(supplierInvoicePayment)
          .innerJoin(supplierInvoice, eq(supplierInvoice.id, supplierInvoicePayment.supplierInvoiceId))
          .where(and(eq(supplierInvoicePayment.companyId, companyId), inArray(supplierInvoicePayment.id, supplierPaymentIds)))
      : Promise.resolve([]),
  ]);
  const byPayment = new Map<string, InvoiceRef>();
  for (const row of customerRows) byPayment.set(row.paymentId, { kind: "customer", id: row.id, number: row.number });
  for (const row of supplierRows) byPayment.set(row.paymentId, { kind: "supplier", id: row.id, number: row.number });
  return byPayment;
}
