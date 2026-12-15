import { and, eq, sql } from "drizzle-orm";

import { inboundMailAddress } from "@/db/schema";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { formatInboundAddress, generateInboundToken, getInboundMailConfig, parseInboundAddress, type InboundMailKind } from "@/lib/inbound-mail";
import { logger } from "@/lib/logger";
import { recordAudit } from "@/server/audit";
import { isModuleEnabled } from "@/server/modules/service";
import { importMailMessage } from "@/server/ocr/mail-inbox";
import { parseAllowedSenders } from "@/server/ocr/mail-inbox-model";

/**
 * Direcciones de correo propias de la plataforma (`gastos-<token>@in.norpie.com`,
 * `extractos-<token>@…`): la empresa reenvía ahí sus facturas o programa el envío de sus extractos
 * Norma 43 sin configurar ningún buzón. El servicio SMTP (`scripts/inbound-mail-server.ts`) pregunta
 * aquí si un destinatario existe y entrega cada correo; la importación es la misma que la del IMAP.
 */

type Actor = { tenantId: string; companyId: string; actorUserId: string };
type AddressRow = typeof inboundMailAddress.$inferSelect;

const MODULE_OF: Record<InboundMailKind, "invoice-reading" | "banking"> = {
  EXPENSES: "invoice-reading",
  BANK_STATEMENTS: "banking",
};

const AUDIT_OF: Record<InboundMailKind, string> = {
  EXPENSES: "expense.inboundAddress",
  BANK_STATEMENTS: "treasury.inboundAddress",
};

export type InboundAddressView = {
  /** El servidor tiene el correo entrante configurado (si no, la función no se ofrece). */
  available: boolean;
  address: string | null;
  enabled: boolean;
  allowedSenders: string;
  receivedCount: number;
  lastReceivedAt: string | null;
  lastImportedCount: number;
  lastError: string | null;
};

function toView(row: AddressRow | undefined, kind: InboundMailKind): InboundAddressView {
  const config = getInboundMailConfig();
  return {
    available: Boolean(config),
    address: config && row ? formatInboundAddress(kind, row.token, config.domain) : null,
    enabled: row?.enabled ?? false,
    allowedSenders: row?.allowedSenders ?? "",
    receivedCount: row?.receivedCount ?? 0,
    lastReceivedAt: row?.lastReceivedAt?.toISOString() ?? null,
    lastImportedCount: row?.lastImportedCount ?? 0,
    lastError: row?.lastError ?? null,
  };
}

async function loadRow(companyId: string, kind: InboundMailKind) {
  const [row] = await db.select().from(inboundMailAddress).where(and(eq(inboundMailAddress.companyId, companyId), eq(inboundMailAddress.kind, kind))).limit(1);
  return row;
}

function requireAvailable() {
  const config = getInboundMailConfig();
  if (!config) throw new HttpError(409, "El correo entrante no está activado en este servidor.");
  return config;
}

export async function getInboundAddress(companyId: string, kind: InboundMailKind) {
  return toView(await loadRow(companyId, kind), kind);
}

/** Crea la dirección de la empresa (o la reactiva si ya existía). */
export async function createInboundAddress(actor: Actor, kind: InboundMailKind) {
  requireAvailable();
  const existing = await loadRow(actor.companyId, kind);
  if (existing) {
    if (!existing.enabled) await db.update(inboundMailAddress).set({ enabled: true, updatedAt: new Date() }).where(eq(inboundMailAddress.id, existing.id));
  } else {
    await db
      .insert(inboundMailAddress)
      .values({ tenantId: actor.tenantId, companyId: actor.companyId, kind, token: generateInboundToken(), createdByUserId: actor.actorUserId })
      .onConflictDoNothing();
  }
  await recordAudit({ tenantId: actor.tenantId, companyId: actor.companyId, actorUserId: actor.actorUserId, action: `${AUDIT_OF[kind]}.create`, entityName: "inboundMailAddress", entityId: actor.companyId, payload: {} });
  return getInboundAddress(actor.companyId, kind);
}

/** Cambia la dirección: la anterior deja de funcionar al momento (p. ej. si recibe correo basura). */
export async function rotateInboundAddress(actor: Actor, kind: InboundMailKind) {
  requireAvailable();
  const existing = await loadRow(actor.companyId, kind);
  if (!existing) throw new HttpError(404, "Todavía no tienes dirección de correo.");
  await db
    .update(inboundMailAddress)
    .set({ token: generateInboundToken(), createdByUserId: actor.actorUserId, lastError: null, updatedAt: new Date() })
    .where(eq(inboundMailAddress.id, existing.id));
  await recordAudit({ tenantId: actor.tenantId, companyId: actor.companyId, actorUserId: actor.actorUserId, action: `${AUDIT_OF[kind]}.rotate`, entityName: "inboundMailAddress", entityId: existing.id, payload: {} });
  return getInboundAddress(actor.companyId, kind);
}

export async function updateInboundAddress(actor: Actor, kind: InboundMailKind, input: { enabled?: boolean; allowedSenders?: string }) {
  const existing = await loadRow(actor.companyId, kind);
  if (!existing) throw new HttpError(404, "Todavía no tienes dirección de correo.");
  const allowedSenders = input.allowedSenders === undefined ? existing.allowedSenders : parseAllowedSenders(input.allowedSenders).join(", ");
  await db
    .update(inboundMailAddress)
    .set({ enabled: input.enabled ?? existing.enabled, allowedSenders, updatedAt: new Date() })
    .where(eq(inboundMailAddress.id, existing.id));
  await recordAudit({ tenantId: actor.tenantId, companyId: actor.companyId, actorUserId: actor.actorUserId, action: `${AUDIT_OF[kind]}.update`, entityName: "inboundMailAddress", entityId: existing.id, payload: { enabled: input.enabled, allowedSenders } });
  return getInboundAddress(actor.companyId, kind);
}

/** Dirección activa a la que va un correo (o null: el servicio SMTP lo rechaza antes de recibirlo). */
export async function resolveInboundRecipient(address: string) {
  const config = getInboundMailConfig();
  if (!config) return null;
  const parsed = parseInboundAddress(address, config.domain);
  if (!parsed) return null;
  const [row] = await db
    .select()
    .from(inboundMailAddress)
    .where(and(eq(inboundMailAddress.token, parsed.token), eq(inboundMailAddress.kind, parsed.kind), eq(inboundMailAddress.enabled, true)))
    .limit(1);
  if (!row) return null;
  if (!(await isModuleEnabled(row.companyId, MODULE_OF[parsed.kind]))) return null;
  return { row, kind: parsed.kind };
}

export type InboundDeliveryResult =
  | { status: "unknown-recipient" }
  | { status: "accepted"; imported: number; ignoredSender: boolean; skipped: number };

/** Mensaje para la pantalla cuando un correo no aporta nada (para que el usuario sepa por qué). */
function deliveryNote(kind: InboundMailKind, result: { imported: number; ignoredSender: boolean; skipped: number; unmatchedAccounts?: string[] }, sender: string | null) {
  if (result.ignoredSender) return `Se ignoró un correo de ${sender ?? "remitente desconocido"}: no está entre los remitentes permitidos.`;
  if (result.unmatchedAccounts?.length) {
    return `Se ignoraron movimientos de ${result.unmatchedAccounts.length === 1 ? "la cuenta" : "las cuentas"} ${result.unmatchedAccounts.join(", ")}: da de alta su IBAN en Tesorería › Cuentas bancarias y reenvía el extracto.`;
  }
  if (result.imported === 0) {
    return kind === "EXPENSES"
      ? "Llegó un correo sin facturas: adjunta el PDF o la imagen de la factura."
      : "Llegó un correo sin extracto Norma 43 adjunto (o sin movimientos nuevos).";
  }
  return null;
}

/** Entrega un correo recibido por SMTP a la empresa de su dirección. */
export async function deliverInboundMessage(input: { recipient: string; sender: string | null; raw: Buffer }): Promise<InboundDeliveryResult> {
  const resolved = await resolveInboundRecipient(input.recipient);
  if (!resolved) return { status: "unknown-recipient" };
  const { row, kind } = resolved;
  try {
    const result = await importMailMessage(
      {
        tenantId: row.tenantId,
        companyId: row.companyId,
        actorUserId: row.createdByUserId,
        kind,
        allowedSenders: parseAllowedSenders(row.allowedSenders),
        allowAnySenderWhenEmpty: true,
      },
      input.raw,
    );
    await db
      .update(inboundMailAddress)
      .set({
        receivedCount: sql`${inboundMailAddress.receivedCount} + 1`,
        lastReceivedAt: new Date(),
        lastImportedCount: result.imported,
        lastError: deliveryNote(kind, result, input.sender),
      })
      .where(eq(inboundMailAddress.id, row.id));
    logger.info({ companyId: row.companyId, kind, imported: result.imported, skipped: result.skipped, ignoredSender: result.ignoredSender }, "inbound_mail.delivered");
    return { status: "accepted", imported: result.imported, ignoredSender: result.ignoredSender, skipped: result.skipped };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn({ companyId: row.companyId, kind, error: message }, "inbound_mail.delivery_failed");
    await db.update(inboundMailAddress).set({ lastError: `No se pudo procesar el último correo: ${message}` }).where(eq(inboundMailAddress.id, row.id));
    throw error;
  }
}
