import { createHash } from "node:crypto";

import { and, eq, ne } from "drizzle-orm";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

import { expenseMailInbox, expenseOcrJob, supplierInvoice } from "@/db/schema";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { openSecret, sealSecret } from "@/lib/secret-box";
import { recordAudit } from "@/server/audit";
import { isModuleEnabled } from "@/server/modules/service";
import { createExpenseOcrJob, sanitizeFileName } from "@/server/ocr/expense-ocr";
import { isAllowedSender, mailInboxErrorMessage, parseAllowedSenders, selectInvoiceAttachments } from "@/server/ocr/mail-inbox-model";
import { selectStatementAttachments } from "@/lib/bank-import/statement-mail";
import { importNorma43FromMail } from "@/server/treasury/statement-mail";

/**
 * Buzón de facturas por correo: la empresa configura una cuenta IMAP (p. ej. facturas@miempresa.es)
 * a la que reenvía las facturas recibidas. El worker la revisa cada pocos minutos y cada PDF o imagen
 * adjunto de un remitente permitido entra en la bandeja de gastos y se lee con OpenAI.
 *
 * El mismo mecanismo sirve para los extractos Norma 43 que el banco envía por correo (tipo
 * BANK_STATEMENTS): cada extracto se importa en la cuenta bancaria con el mismo IBAN.
 *
 * Solo se procesan los correos que lleguen después de activarlo (se guarda el último UID leído).
 * Los procesados se marcan como leídos y, si se indica, se mueven a otra carpeta.
 */

const SECRET_PURPOSE = "expense-mail-inbox";
const MAX_MESSAGES_PER_CHECK = 25;
const MAX_MESSAGE_BYTES = 40 * 1024 * 1024;

function encryptionSecret() {
  const secret = process.env.MAIL_INBOX_ENCRYPTION_KEY?.trim() || process.env.JWT_SECRET?.trim();
  if (!secret) throw new Error("Falta JWT_SECRET (o MAIL_INBOX_ENCRYPTION_KEY) para cifrar la contraseña del buzón.");
  return secret;
}

type InboxRow = typeof expenseMailInbox.$inferSelect;

export type MailInboxKind = "EXPENSES" | "BANK_STATEMENTS";

const KIND_LABELS: Record<MailInboxKind, { audit: string; missing: string }> = {
  EXPENSES: { audit: "expense.mailInbox", missing: "Configura primero el buzón de facturas." },
  BANK_STATEMENTS: { audit: "treasury.statementInbox", missing: "Configura primero el buzón de extractos." },
};

export type MailInboxConnection = { host: string; port: number; secure: boolean; username: string; password: string; mailbox: string };

export type MailInboxSettingsView = {
  configured: boolean;
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  hasPassword: boolean;
  mailbox: string;
  processedMailbox: string;
  allowedSenders: string;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastImportedCount: number;
};

function toView(row: InboxRow | undefined): MailInboxSettingsView {
  return {
    configured: Boolean(row),
    enabled: row?.enabled ?? false,
    host: row?.host ?? "",
    port: row?.port ?? 993,
    secure: row?.secure ?? true,
    username: row?.username ?? "",
    hasPassword: Boolean(row?.passwordEncrypted),
    mailbox: row?.mailbox ?? "INBOX",
    processedMailbox: row?.processedMailbox ?? "",
    allowedSenders: row?.allowedSenders ?? "",
    lastCheckedAt: row?.lastCheckedAt?.toISOString() ?? null,
    lastSuccessAt: row?.lastSuccessAt?.toISOString() ?? null,
    lastError: row?.lastError ?? null,
    lastImportedCount: row?.lastImportedCount ?? 0,
  };
}

async function loadRow(companyId: string, kind: MailInboxKind) {
  const [row] = await db.select().from(expenseMailInbox).where(and(eq(expenseMailInbox.companyId, companyId), eq(expenseMailInbox.kind, kind))).limit(1);
  return row;
}

export async function getMailInboxSettings(companyId: string, kind: MailInboxKind = "EXPENSES") {
  return toView(await loadRow(companyId, kind));
}

export type MailInboxSettingsInput = {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  /** Vacía = conservar la guardada. */
  password?: string;
  mailbox: string;
  processedMailbox?: string;
  allowedSenders: string;
};

function validate(input: MailInboxSettingsInput, hasStoredPassword: boolean) {
  if (!input.host.trim()) throw new HttpError(400, "Indica el servidor IMAP (p. ej. imap.gmail.com).");
  if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new HttpError(400, "El puerto IMAP no es válido (normalmente 993).");
  if (!input.username.trim()) throw new HttpError(400, "Indica el usuario del buzón (normalmente la dirección de correo).");
  if (!input.password && !hasStoredPassword) throw new HttpError(400, "Indica la contraseña del buzón (o una contraseña de aplicación).");
  if (parseAllowedSenders(input.allowedSenders).length === 0) {
    throw new HttpError(400, "Indica al menos un remitente permitido (tu correo o el dominio de tus proveedores): así nadie más puede meter documentos en tu bandeja.");
  }
}

export async function saveMailInboxSettings(actor: { tenantId: string; companyId: string; actorUserId: string }, input: MailInboxSettingsInput, kind: MailInboxKind = "EXPENSES") {
  const existing = await loadRow(actor.companyId, kind);
  validate(input, Boolean(existing?.passwordEncrypted));
  const connectionChanged = !existing
    || existing.host !== input.host.trim()
    || existing.username !== input.username.trim()
    || existing.mailbox !== (input.mailbox.trim() || "INBOX");
  const values = {
    enabled: input.enabled,
    host: input.host.trim(),
    port: input.port,
    secure: input.secure,
    username: input.username.trim(),
    passwordEncrypted: input.password ? sealSecret(input.password, SECRET_PURPOSE, encryptionSecret()) : existing!.passwordEncrypted,
    mailbox: input.mailbox.trim() || "INBOX",
    processedMailbox: input.processedMailbox?.trim() || null,
    allowedSenders: parseAllowedSenders(input.allowedSenders).join(", "),
    configuredByUserId: actor.actorUserId,
    // Otra cuenta o carpeta: se vuelve a empezar desde los correos nuevos.
    ...(connectionChanged ? { uidValidity: null, lastUid: null } : {}),
    lastError: null,
    updatedAt: new Date(),
  };
  await db
    .insert(expenseMailInbox)
    .values({ ...values, tenantId: actor.tenantId, companyId: actor.companyId, kind })
    .onConflictDoUpdate({ target: [expenseMailInbox.companyId, expenseMailInbox.kind], set: values });
  await recordAudit({
    tenantId: actor.tenantId,
    companyId: actor.companyId,
    actorUserId: actor.actorUserId,
    action: `${KIND_LABELS[kind].audit}.update`,
    entityName: "expenseMailInbox",
    entityId: actor.companyId,
    payload: { enabled: input.enabled, host: values.host, username: values.username, mailbox: values.mailbox, passwordChanged: Boolean(input.password) },
  });
  return getMailInboxSettings(actor.companyId, kind);
}

export async function deleteMailInboxSettings(actor: { tenantId: string; companyId: string; actorUserId: string }, kind: MailInboxKind = "EXPENSES") {
  await db.delete(expenseMailInbox).where(and(eq(expenseMailInbox.companyId, actor.companyId), eq(expenseMailInbox.kind, kind)));
  await recordAudit({ tenantId: actor.tenantId, companyId: actor.companyId, actorUserId: actor.actorUserId, action: `${KIND_LABELS[kind].audit}.delete`, entityName: "expenseMailInbox", entityId: actor.companyId, payload: {} });
}

function imapClient(connection: MailInboxConnection) {
  return new ImapFlow({
    host: connection.host,
    port: connection.port,
    secure: connection.secure,
    auth: { user: connection.username, pass: connection.password },
    logger: false,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
  });
}

/** Prueba la conexión (con la contraseña indicada o la guardada). Devuelve cuántos correos hay en la carpeta. */
export async function testMailInboxConnection(companyId: string, input: Omit<MailInboxSettingsInput, "enabled" | "allowedSenders"> & { allowedSenders?: string }, kind: MailInboxKind = "EXPENSES") {
  const stored = await loadRow(companyId, kind);
  const password = input.password || (stored?.passwordEncrypted ? openSecret(stored.passwordEncrypted, SECRET_PURPOSE, encryptionSecret()) : "");
  if (!password) throw new HttpError(400, "Indica la contraseña del buzón para probar la conexión.");
  const client = imapClient({ host: input.host.trim(), port: input.port, secure: input.secure, username: input.username.trim(), password, mailbox: input.mailbox.trim() || "INBOX" });
  try {
    await client.connect();
    const lock = await client.getMailboxLock(input.mailbox.trim() || "INBOX");
    try {
      const mailbox = client.mailbox;
      return { messages: mailbox ? mailbox.exists : 0 };
    } finally {
      lock.release();
    }
  } catch (error) {
    throw new HttpError(400, mailInboxErrorMessage(error));
  } finally {
    await client.logout().catch(() => undefined);
  }
}

/** `imported`: documentos enviados a la bandeja (facturas) o movimientos importados (extractos). */
type CheckResult = { imported: number; ignoredSenders: number; skippedAttachments: number; messages: number; unmatchedAccounts: string[] };
export type MessageResult = { imported: number; ignoredSender: boolean; skipped: number; unmatchedAccounts?: string[] };

/**
 * Destino de un correo recibido: la empresa, quién figura como autor de lo importado y qué hacer
 * con él. Lo comparten el buzón IMAP y las direcciones propias de la plataforma (correo entrante).
 */
export type MailImportTarget = {
  tenantId: string;
  companyId: string;
  actorUserId: string;
  kind: MailInboxKind;
  /** Lista de remitentes permitidos ya leída. */
  allowedSenders: string[];
  /** Si la lista está vacía se acepta a cualquiera (la dirección propia es secreta); el IMAP exige lista. */
  allowAnySenderWhenEmpty?: boolean;
};

function targetOf(row: InboxRow): MailImportTarget {
  return { tenantId: row.tenantId, companyId: row.companyId, actorUserId: row.configuredByUserId, kind: row.kind as MailInboxKind, allowedSenders: parseAllowedSenders(row.allowedSenders) };
}
type ParsedMail = Awaited<ReturnType<typeof simpleParser>>;

/** Extractos Norma 43 adjuntos: se importan en la cuenta bancaria con el mismo IBAN. */
async function importStatementMessage(row: MailImportTarget, parsed: ParsedMail, fromAddress: string | null): Promise<MessageResult> {
  const { accepted, skipped } = selectStatementAttachments(parsed.attachments.map((attachment) => ({
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
    content: attachment.content,
  })));
  let imported = 0;
  const unmatchedAccounts: string[] = [];
  for (const file of accepted) {
    try {
      const result = await importNorma43FromMail(
        { tenantId: row.tenantId, companyId: row.companyId, actorUserId: row.actorUserId },
        file,
        { from: fromAddress, subject: parsed.subject ?? null },
      );
      imported += result.imported;
      unmatchedAccounts.push(...result.unmatchedAccounts);
    } catch (error) {
      logger.warn({ companyId: row.companyId, fileName: file.fileName, error: error instanceof Error ? error.message : String(error) }, "statement_mail_inbox.attachment_rejected");
    }
  }
  return { imported, ignoredSender: false, skipped: skipped.length, unmatchedAccounts };
}

/** Importa un correo (en bruto, RFC 822): sus facturas van a la bandeja de gastos o sus extractos a tesorería. */
export async function importMailMessage(row: MailImportTarget, raw: Buffer): Promise<MessageResult> {
  const parsed = await simpleParser(raw);
  const fromAddress = parsed.from?.value?.[0]?.address ?? null;
  const anySender = row.allowAnySenderWhenEmpty && row.allowedSenders.length === 0;
  if (!anySender && !isAllowedSender(fromAddress, row.allowedSenders)) {
    logger.info({ companyId: row.companyId, kind: row.kind, from: fromAddress }, "expense_mail_inbox.sender_ignored");
    return { imported: 0, ignoredSender: true, skipped: 0 };
  }
  if (row.kind === "BANK_STATEMENTS") return importStatementMessage(row, parsed, fromAddress);
  const messageId = parsed.messageId ?? null;
  const { accepted, skipped } = selectInvoiceAttachments(parsed.attachments.map((attachment) => ({
    filename: attachment.filename,
    contentType: attachment.contentType,
    size: attachment.size,
    content: attachment.content,
  })));
  let imported = 0;
  let duplicates = 0;
  for (const attachment of accepted) {
    // Reintento tras un corte: el mismo adjunto del mismo correo no se importa dos veces.
    if (messageId) {
      const [already] = await db
        .select({ id: expenseOcrJob.id })
        .from(expenseOcrJob)
        .where(and(eq(expenseOcrJob.companyId, row.companyId), eq(expenseOcrJob.sourceMessageId, messageId), eq(expenseOcrJob.fileName, sanitizeFileName(attachment.fileName))))
        .limit(1);
      if (already) continue;
    }
    // La misma factura reenviada otra vez (o enviada a la vez por correo y subida a mano): si el
    // archivo ya está en la bandeja o registrado, no se vuelve a meter ni a leer.
    if (await isKnownExpenseDocument(row.companyId, attachment.content)) {
      logger.info({ companyId: row.companyId, fileName: attachment.fileName }, "expense_mail_inbox.duplicate_skipped");
      duplicates += 1;
      continue;
    }
    try {
      await createExpenseOcrJob({
        tenantId: row.tenantId,
        companyId: row.companyId,
        actorUserId: row.actorUserId,
        fileName: attachment.fileName,
        contentType: attachment.contentType,
        buffer: attachment.content,
        extractionProvider: "openai",
        source: { type: "email", from: fromAddress, subject: parsed.subject ?? null, messageId },
      });
      imported += 1;
    } catch (error) {
      // Archivo dañado o que no es lo que dice ser: se registra y se sigue con el resto.
      logger.warn({ companyId: row.companyId, fileName: attachment.fileName, error: error instanceof Error ? error.message : String(error) }, "expense_mail_inbox.attachment_rejected");
    }
  }
  return { imported, ignoredSender: false, skipped: skipped.length + duplicates };
}

async function isKnownExpenseDocument(companyId: string, content: Buffer) {
  const documentSha256 = createHash("sha256").update(content).digest("hex");
  const [[inInbox], [registered]] = await Promise.all([
    db.select({ id: expenseOcrJob.id })
      .from(expenseOcrJob)
      .where(and(eq(expenseOcrJob.companyId, companyId), eq(expenseOcrJob.documentSha256, documentSha256)))
      .limit(1),
    db.select({ id: supplierInvoice.id })
      .from(supplierInvoice)
      .where(and(eq(supplierInvoice.companyId, companyId), eq(supplierInvoice.documentSha256, documentSha256), ne(supplierInvoice.status, "VOID")))
      .limit(1),
  ]);
  return Boolean(inInbox || registered);
}

/** Aviso para la pantalla cuando un extracto trae cuentas que no están dadas de alta en la empresa. */
function unmatchedWarning(accounts: string[]) {
  if (accounts.length === 0) return null;
  return `Se ignoraron movimientos de ${accounts.length === 1 ? "la cuenta" : "las cuentas"} ${accounts.join(", ")}: da de alta su IBAN en Tesorería › Cuentas bancarias y reenvía el extracto.`;
}

/** Revisa el buzón de una empresa e importa los adjuntos de los correos nuevos. */
export async function checkMailInbox(row: InboxRow): Promise<CheckResult> {
  const startedAt = new Date();
  const result: CheckResult = { imported: 0, ignoredSenders: 0, skippedAttachments: 0, messages: 0, unmatchedAccounts: [] };
  const password = openSecret(row.passwordEncrypted, SECRET_PURPOSE, encryptionSecret());
  const client = imapClient({ host: row.host, port: row.port, secure: row.secure, username: row.username, password, mailbox: row.mailbox });
  try {
    await client.connect();
    const lock = await client.getMailboxLock(row.mailbox);
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error("No se pudo abrir la carpeta del buzón.");
      const uidValidity = mailbox.uidValidity.toString();
      // Primera revisión (o la carpeta cambió de UIDVALIDITY): se empieza desde los correos que lleguen ahora.
      if (row.lastUid === null || row.uidValidity !== uidValidity) {
        const startUid = Math.max(mailbox.uidNext - 1, 0);
        await db.update(expenseMailInbox).set({ uidValidity, lastUid: startUid, lastCheckedAt: startedAt, lastSuccessAt: startedAt, lastError: null, lastImportedCount: 0 }).where(eq(expenseMailInbox.id, row.id));
        return result;
      }
      const lastUid = row.lastUid;
      const pending: Array<{ uid: number; source: Buffer }> = [];
      if (mailbox.exists > 0 && mailbox.uidNext - 1 > lastUid) {
        // Se descargan primero (no se pueden lanzar otros comandos durante un FETCH) y luego se procesan.
        for await (const message of client.fetch(`${lastUid + 1}:*`, { uid: true, size: true, source: true }, { uid: true })) {
          if (message.uid <= lastUid || !message.source) continue;
          if ((message.size ?? message.source.byteLength) > MAX_MESSAGE_BYTES) continue;
          pending.push({ uid: message.uid, source: message.source });
          if (pending.length >= MAX_MESSAGES_PER_CHECK) break;
        }
      }
      let processedUpTo = lastUid;
      const processedUids: number[] = [];
      for (const message of pending.sort((left, right) => left.uid - right.uid)) {
        const imported = await importMailMessage(targetOf(row), message.source);
        result.messages += 1;
        result.imported += imported.imported;
        result.skippedAttachments += imported.skipped;
        for (const label of imported.unmatchedAccounts ?? []) if (!result.unmatchedAccounts.includes(label)) result.unmatchedAccounts.push(label);
        if (imported.ignoredSender) result.ignoredSenders += 1;
        else processedUids.push(message.uid);
        processedUpTo = message.uid;
        // Se avanza el punto de lectura mensaje a mensaje: si algo falla después, no se repite lo hecho.
        await db.update(expenseMailInbox).set({ lastUid: processedUpTo }).where(eq(expenseMailInbox.id, row.id));
      }
      if (processedUids.length > 0) {
        await client.messageFlagsAdd(processedUids, ["\\Seen"], { uid: true }).catch(() => undefined);
        if (row.processedMailbox) await client.messageMove(processedUids, row.processedMailbox, { uid: true }).catch(() => undefined);
      }
      await db
        .update(expenseMailInbox)
        .set({ lastCheckedAt: startedAt, lastSuccessAt: new Date(), lastError: unmatchedWarning(result.unmatchedAccounts), lastImportedCount: result.imported })
        .where(eq(expenseMailInbox.id, row.id));
      if (result.messages > 0) logger.info({ companyId: row.companyId, ...result }, "expense_mail_inbox.checked");
      return result;
    } finally {
      lock.release();
    }
  } catch (error) {
    const message = mailInboxErrorMessage(error);
    await db.update(expenseMailInbox).set({ lastCheckedAt: startedAt, lastError: message }).where(eq(expenseMailInbox.id, row.id));
    logger.warn({ companyId: row.companyId, error: error instanceof Error ? error.message : String(error) }, "expense_mail_inbox.check_failed");
    throw new HttpError(502, message);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

/** «Comprobar ahora» desde la configuración. */
export async function checkCompanyMailInbox(companyId: string, kind: MailInboxKind = "EXPENSES") {
  const row = await loadRow(companyId, kind);
  if (!row) throw new HttpError(404, KIND_LABELS[kind].missing);
  if (!row.enabled) throw new HttpError(409, "Activa el buzón para poder revisarlo.");
  return checkMailInbox(row);
}

/** Worker: revisa todos los buzones activos (uno detrás de otro; un fallo no detiene al resto). */
export async function checkAllMailInboxes() {
  const rows = await db.select().from(expenseMailInbox).where(eq(expenseMailInbox.enabled, true));
  let imported = 0;
  for (const row of rows) {
    // Con el módulo desactivado el buzón no se revisa (se conserva su configuración).
    if (!(await isModuleEnabled(row.companyId, row.kind === "BANK_STATEMENTS" ? "banking" : "invoice-reading"))) continue;
    try {
      imported += (await checkMailInbox(row)).imported;
    } catch {
      // Ya registrado en lastError y en el log.
    }
  }
  return { inboxes: rows.length, imported };
}
