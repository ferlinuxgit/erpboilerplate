import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { bankAccount, bankConnection, bankConnectionAccount, bankTransaction, company, membership } from "@/db/schema";
import { getBankConnectionsConfig, isBankConnectionsEnabledFor, type BankConnectionsConfig, type BankProviderId } from "@/lib/bank-connections-config";
import { normalizeIban } from "@/lib/bank-import/iban";
import type { ImportedMovement } from "@/lib/bank-import/types";
import { db } from "@/lib/db";
import { AccountingRuleError } from "@/server/accounting/errors";
import { recordAudit } from "@/server/audit";
import { decryptSecret, encryptSecret } from "@/server/bank-connections/crypto";
import { EnableBankingClient, type EnableBankingAspsp, type PsuType } from "@/server/bank-connections/enable-banking";
import { GoCardlessClient, type Institution } from "@/server/bank-connections/gocardless";
import {
  CONSENT_RENEWAL_WARNING_DAYS,
  DEFAULT_ACCESS_DAYS,
  connectionStatusFromRequisition,
  consentDaysLeft,
  mapBookedTransactions,
  mapEnableBankingTransactions,
  syncDateFrom,
} from "@/server/bank-connections/mapping";
import { BankProviderError } from "@/server/bank-connections/provider-error";
import { currentFiscalYearId, importMovements } from "@/server/treasury/import";
import { autoApplyRules } from "@/server/treasury/workbench";

/*
 * Conexión bancaria PSD2 a través de un agregador (Enable Banking o GoCardless Bank Account Data):
 * 1. El usuario elige su banco → se pide al agregador el enlace del banco (solo lectura de saldos,
 *    datos y movimientos) y el usuario da su consentimiento en la web del banco.
 * 2. El banco redirige a /treasury/bank-connections/callback → se leen las cuentas autorizadas y
 *    se enlazan con nuestras cuentas bancarias por IBAN (o a mano).
 * 3. "Sincronizar ahora" o el worker (cada BANK_SYNC_INTERVAL_HOURS) traen los movimientos
 *    contabilizados y los pasan por la importación de extractos (Banco ↔ 555, deduplicación por
 *    el identificador del banco y reglas automáticas).
 * 4. El consentimiento caduca (90 días en GoCardless; hasta 180 en Enable Banking, según el
 *    banco): se avisa antes y se renueva con otro permiso.
 * Cada conexión guarda su proveedor y sigue usándolo aunque las nuevas vayan por otro.
 */

type Actor = { companyId: string; tenantId: string; actorUserId: string };

/** Duración máxima del permiso que pedimos en Enable Banking (la mayoría de bancos admiten 180 días). */
const ENABLE_BANKING_MAX_ACCESS_DAYS = 180;
/** Historial que se pide en la primera sincronización con Enable Banking (muchos bancos limitan a 90 días). */
const ENABLE_BANKING_HISTORY_DAYS = 90;

function requireConfig(): BankConnectionsConfig {
  const config = getBankConnectionsConfig();
  if (!config) throw new AccountingRuleError(409, "BANK_CONNECTIONS_DISABLED", "La conexión bancaria automática no está activada en este servidor.");
  return config;
}

/** Rechaza a los usuarios fuera de BANK_CONNECTIONS_ALLOWED_EMAILS (o con la conexión sin configurar). */
export function assertBankConnectionsAllowed(email: string | null | undefined) {
  if (!isBankConnectionsEnabledFor(email)) {
    throw new AccountingRuleError(409, "BANK_CONNECTIONS_DISABLED", "La conexión bancaria automática no está disponible para tu cuenta.");
  }
}

function providerDisabled(): never {
  throw new AccountingRuleError(409, "BANK_PROVIDER_DISABLED", "El servicio con el que se creó esta conexión ya no está configurado: desconéctala y vuelve a conectar el banco.");
}

function goCardless(config: BankConnectionsConfig) {
  return config.gocardless ? new GoCardlessClient(config.gocardless) : providerDisabled();
}

function enableBanking(config: BankConnectionsConfig) {
  return config.enableBanking ? new EnableBankingClient(config.enableBanking) : providerDisabled();
}

function isProvider(value: string): value is BankProviderId {
  return value === "GOCARDLESS" || value === "ENABLE_BANKING";
}

function friendlyProviderError(error: unknown) {
  if (error instanceof BankProviderError) {
    if (error.rateLimited) return "El banco limita cuántas veces al día se pueden leer los movimientos. Se reintentará más tarde.";
    if (error.consentExpired) return "El permiso del banco ha caducado o se ha retirado: renueva la conexión.";
    if (error.status >= 500) return "El servicio de conexión bancaria no responde ahora mismo. Inténtalo más tarde.";
    return `El servicio de conexión bancaria rechazó la operación (${error.status}).`;
  }
  return "No se pudo conectar con el servicio de conexión bancaria.";
}

/** Identificador de un banco de Enable Banking (se identifican por país y nombre). */
function aspspId(aspsp: Pick<EnableBankingAspsp, "country" | "name">) {
  return `${aspsp.country}|${aspsp.name}`;
}

function parseAspspId(id: string) {
  const separator = id.indexOf("|");
  if (separator <= 0) return null;
  return { country: id.slice(0, separator), name: id.slice(separator + 1) };
}

export type BankInstitution = { id: string; name: string; bic: string | null; logo: string | null; psuTypes: PsuType[] };

const institutionsCache = new Map<string, { at: number; rows: BankInstitution[]; aspsps: EnableBankingAspsp[] }>();

async function loadInstitutions(config: BankConnectionsConfig, country: string, now: number) {
  const key = `${config.defaultProvider}:${country}`;
  const cached = institutionsCache.get(key);
  if (cached && now - cached.at < 12 * 3_600_000) return cached;
  let rows: BankInstitution[];
  let aspsps: EnableBankingAspsp[] = [];
  if (config.defaultProvider === "ENABLE_BANKING") {
    aspsps = await enableBanking(config).listAspsps(country);
    rows = aspsps.map((aspsp) => ({ id: aspspId(aspsp), name: aspsp.name, bic: aspsp.bic ?? null, logo: aspsp.logo ?? null, psuTypes: aspsp.psu_types ?? [] }));
  } else {
    const institutions: Institution[] = await goCardless(config).listInstitutions(country);
    rows = institutions.map((row) => ({ id: row.id, name: row.name, bic: row.bic ?? null, logo: row.logo ?? null, psuTypes: [] }));
  }
  const entry = { at: now, rows: rows.sort((a, b) => a.name.localeCompare(b.name, "es")), aspsps };
  institutionsCache.set(key, entry);
  return entry;
}

/** Bancos disponibles (España por defecto) en el proveedor de las conexiones nuevas, en caché 12 h. */
export async function listBankInstitutions(country = "ES", now = Date.now()) {
  const config = requireConfig();
  try {
    return (await loadInstitutions(config, country, now)).rows;
  } catch (error) {
    if (error instanceof AccountingRuleError) throw error;
    throw new AccountingRuleError(409, "PROVIDER_ERROR", friendlyProviderError(error));
  }
}

export function resetBankInstitutionsCache() {
  institutionsCache.clear();
}

/** Conexiones de la empresa con sus cuentas (sin identificadores del proveedor). */
export async function listBankConnections(companyId: string, now = new Date()) {
  const [connections, accounts] = await Promise.all([
    db
      .select({
        id: bankConnection.id,
        provider: bankConnection.provider,
        institutionId: bankConnection.institutionId,
        institutionName: bankConnection.institutionName,
        institutionLogo: bankConnection.institutionLogo,
        status: bankConnection.status,
        accessValidForDays: bankConnection.accessValidForDays,
        consentGrantedAt: bankConnection.consentGrantedAt,
        consentExpiresAt: bankConnection.consentExpiresAt,
        lastSyncedAt: bankConnection.lastSyncedAt,
        lastSyncError: bankConnection.lastSyncError,
        createdAt: bankConnection.createdAt,
      })
      .from(bankConnection)
      .where(and(eq(bankConnection.companyId, companyId), ne(bankConnection.status, "REVOKED")))
      .orderBy(desc(bankConnection.createdAt)),
    db
      .select({
        id: bankConnectionAccount.id,
        connectionId: bankConnectionAccount.connectionId,
        iban: bankConnectionAccount.iban,
        name: bankConnectionAccount.name,
        currency: bankConnectionAccount.currency,
        bankAccountId: bankConnectionAccount.bankAccountId,
        lastSyncedAt: bankConnectionAccount.lastSyncedAt,
        lastSyncError: bankConnectionAccount.lastSyncError,
      })
      .from(bankConnectionAccount)
      .where(eq(bankConnectionAccount.companyId, companyId))
      .orderBy(asc(bankConnectionAccount.createdAt)),
  ]);
  return connections.map((connection) => {
    const daysLeft = consentDaysLeft(connection.consentExpiresAt, now);
    return {
      ...connection,
      daysLeft,
      needsRenewal: connection.status === "EXPIRED" || (daysLeft !== null && daysLeft <= CONSENT_RENEWAL_WARNING_DAYS),
      accounts: accounts.filter((account) => account.connectionId === connection.id),
    };
  });
}

function numberOr(value: string | number | null | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

type StartPlan = { institutionName: string; institutionLogo: string | null; accessDays: number; historyDays: number; psuType: PsuType | null };
type Started = { link: string; requisitionId?: string; agreementId?: string };

/** Datos del banco en Enable Banking: duración máxima del permiso y tipo de titular. */
async function planEnableBanking(config: BankConnectionsConfig, institutionId: string, requestedPsuType: PsuType | null, now: number): Promise<StartPlan> {
  const parsed = parseAspspId(institutionId);
  if (!parsed) throw new AccountingRuleError(400, "INSTITUTION_NOT_FOUND", "Elige tu banco de la lista.");
  const { aspsps } = await loadInstitutions({ ...config, defaultProvider: "ENABLE_BANKING" }, parsed.country, now);
  const aspsp = aspsps.find((candidate) => candidate.name === parsed.name && candidate.country === parsed.country);
  if (!aspsp) throw new AccountingRuleError(404, "INSTITUTION_NOT_FOUND", "Ese banco ya no está disponible en el servicio de conexión.");
  const supported = aspsp.psu_types ?? [];
  // Por defecto, cuenta de empresa si el banco la admite; si no, la de particular (autónomos).
  const psuType = requestedPsuType && (supported.length === 0 || supported.includes(requestedPsuType))
    ? requestedPsuType
    : supported.includes("business") || supported.length === 0 ? "business" : "personal";
  const maxDays = Math.floor(numberOr(aspsp.maximum_consent_validity, ENABLE_BANKING_MAX_ACCESS_DAYS * 86_400) / 86_400);
  return {
    institutionName: aspsp.name,
    institutionLogo: aspsp.logo ?? null,
    accessDays: Math.max(1, Math.min(maxDays, ENABLE_BANKING_MAX_ACCESS_DAYS)),
    historyDays: ENABLE_BANKING_HISTORY_DAYS,
    psuType,
  };
}

/**
 * Inicia (o renueva, con `connectionId`) una conexión y devuelve el enlace del banco al que hay
 * que llevar al usuario.
 */
export async function startBankConnection(actor: Actor, input: { institutionId: string; connectionId?: string | null; psuType?: PsuType | null }, now = new Date()) {
  const config = requireConfig();
  let existing: { id: string; institutionId: string; provider: string; psuType: string | null } | null = null;
  if (input.connectionId) {
    const [row] = await db
      .select({ id: bankConnection.id, institutionId: bankConnection.institutionId, provider: bankConnection.provider, psuType: bankConnection.psuType })
      .from(bankConnection)
      .where(and(eq(bankConnection.companyId, actor.companyId), eq(bankConnection.id, input.connectionId)))
      .limit(1);
    if (!row) throw new AccountingRuleError(404, "CONNECTION_NOT_FOUND", "Conexión no encontrada.");
    existing = row;
  }
  const provider: BankProviderId = existing && isProvider(existing.provider) ? existing.provider : config.defaultProvider;
  const institutionId = existing?.institutionId ?? input.institutionId;
  const requestedPsuType = (existing?.psuType as PsuType | null | undefined) ?? input.psuType ?? null;
  try {
    let plan: StartPlan;
    if (provider === "ENABLE_BANKING") {
      plan = await planEnableBanking(config, institutionId, requestedPsuType, now.getTime());
    } else {
      const institution = await goCardless(config).getInstitution(institutionId);
      plan = {
        institutionName: institution.name,
        institutionLogo: institution.logo ?? null,
        historyDays: Math.min(numberOr(institution.transaction_total_days, 90), 730),
        accessDays: Math.min(numberOr(institution.max_access_valid_for_days, DEFAULT_ACCESS_DAYS), DEFAULT_ACCESS_DAYS),
        psuType: null,
      };
    }
    const connectionId = existing?.id ?? (await db
      .insert(bankConnection)
      .values({
        companyId: actor.companyId,
        provider,
        institutionId,
        institutionName: plan.institutionName,
        institutionLogo: plan.institutionLogo,
        psuType: plan.psuType,
        status: "PENDING",
        accessValidForDays: plan.accessDays,
        historyDays: plan.historyDays,
        createdByUserId: actor.actorUserId,
      })
      .returning({ id: bankConnection.id }))[0].id;
    const redirect = `${config.appUrl}/treasury/bank-connections/callback`;
    const reference = `${connectionId}.${now.getTime()}`;
    let started: Started;
    if (provider === "ENABLE_BANKING") {
      const parsed = parseAspspId(institutionId)!;
      const auth = await enableBanking(config).startAuthorization({
        aspspName: parsed.name,
        country: parsed.country,
        validUntil: new Date(now.getTime() + plan.accessDays * 86_400_000),
        redirectUrl: redirect,
        state: reference,
        psuType: plan.psuType ?? "business",
      });
      started = { link: auth.url };
    } else {
      const client = goCardless(config);
      const agreement = await client.createAgreement({ institutionId, maxHistoricalDays: plan.historyDays, accessValidForDays: plan.accessDays });
      const requisition = await client.createRequisition({ institutionId, agreementId: agreement.id, redirect, reference });
      started = { link: requisition.link ?? "", requisitionId: requisition.id, agreementId: agreement.id };
    }
    // En una renovación la conexión sigue funcionando con el permiso anterior hasta volver del banco
    // (en Enable Banking la sesión nueva solo existe al volver, así que no se toca la anterior).
    await db
      .update(bankConnection)
      .set({
        ...(started.requisitionId ? { requisitionIdEncrypted: encryptSecret(started.requisitionId, config.encryptionSecret) } : {}),
        ...(started.agreementId ? { agreementIdEncrypted: encryptSecret(started.agreementId, config.encryptionSecret) } : {}),
        accessValidForDays: plan.accessDays,
        historyDays: plan.historyDays,
        updatedAt: now,
      })
      .where(and(eq(bankConnection.companyId, actor.companyId), eq(bankConnection.id, connectionId)));
    await recordAudit({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      actorUserId: actor.actorUserId,
      action: existing ? "treasury.bank_connection.renew" : "treasury.bank_connection.start",
      entityName: "bankConnection",
      entityId: connectionId,
      payload: { provider, institutionId, institutionName: plan.institutionName, accessDays: plan.accessDays, historyDays: plan.historyDays, psuType: plan.psuType },
    });
    if (!started.link) throw new AccountingRuleError(409, "PROVIDER_ERROR", "El servicio de conexión no devolvió el enlace del banco.");
    return { connectionId, link: started.link };
  } catch (error) {
    if (error instanceof AccountingRuleError) throw error;
    throw new AccountingRuleError(409, "PROVIDER_ERROR", friendlyProviderError(error));
  }
}

type AuthorizedAccount = { externalId: string; iban: string | null; currency: string | null; name: string | null };
type Authorization =
  | { linked: true; accounts: AuthorizedAccount[]; sessionId?: string; expiresAt: Date | null }
  | { linked: false; status: "PENDING" | "EXPIRED" | "REVOKED" | "ERROR" };

/** Parámetros de la vuelta del banco: GoCardless manda `ref`; Enable Banking, `code`/`error` y `state`. */
export type BankCallback = { reference: string; code?: string | null; error?: string | null };

/** Vuelta del banco: lee las cuentas autorizadas y las enlaza por IBAN con las nuestras. */
export async function completeBankConnection(actor: Actor, callback: BankCallback, now = new Date()) {
  const config = requireConfig();
  const connectionId = callback.reference.split(".")[0] ?? "";
  const [connection] = await db
    .select({ id: bankConnection.id, provider: bankConnection.provider, requisitionIdEncrypted: bankConnection.requisitionIdEncrypted, accessValidForDays: bankConnection.accessValidForDays, status: bankConnection.status })
    .from(bankConnection)
    .where(and(eq(bankConnection.companyId, actor.companyId), eq(bankConnection.id, connectionId)))
    .limit(1);
  if (!connection) throw new AccountingRuleError(404, "CONNECTION_NOT_FOUND", "No encontramos la conexión que estabas autorizando.");

  let authorization: Authorization;
  try {
    if (connection.provider === "ENABLE_BANKING") {
      if (!callback.code || callback.error) {
        authorization = { linked: false, status: "PENDING" };
      } else {
        const session = await enableBanking(config).createSession(callback.code);
        const validUntil = session.access?.valid_until ? new Date(session.access.valid_until) : null;
        authorization = {
          linked: true,
          sessionId: session.session_id,
          expiresAt: validUntil && !Number.isNaN(validUntil.getTime()) ? validUntil : null,
          accounts: (session.accounts ?? []).map((account) => ({
            externalId: account.uid,
            iban: account.account_id?.iban ? normalizeIban(account.account_id.iban) : null,
            currency: account.currency ?? null,
            name: account.name ?? account.product ?? account.details ?? null,
          })),
        };
      }
    } else {
      if (!connection.requisitionIdEncrypted) throw new AccountingRuleError(404, "CONNECTION_NOT_FOUND", "No encontramos la conexión que estabas autorizando.");
      const client = goCardless(config);
      const requisition = await client.getRequisition(decryptSecret(connection.requisitionIdEncrypted, config.encryptionSecret));
      const status = connectionStatusFromRequisition(requisition.status);
      if (status !== "LINKED") {
        authorization = { linked: false, status };
      } else {
        const accounts: AuthorizedAccount[] = [];
        for (const externalId of requisition.accounts) {
          try {
            const response = await client.getAccountDetails(externalId);
            accounts.push({ externalId, iban: response.account?.iban ? normalizeIban(response.account.iban) : null, currency: response.account?.currency ?? null, name: response.account?.name ?? response.account?.product ?? response.account?.ownerName ?? null });
          } catch {
            accounts.push({ externalId, iban: null, currency: null, name: null });
          }
        }
        authorization = { linked: true, accounts, expiresAt: null };
      }
    }
  } catch (error) {
    if (error instanceof AccountingRuleError) throw error;
    throw new AccountingRuleError(409, "PROVIDER_ERROR", friendlyProviderError(error));
  }

  if (!authorization.linked) {
    // Una renovación abandonada no estropea la conexión que ya funcionaba.
    if (connection.status !== "LINKED") {
      await db.update(bankConnection).set({ status: authorization.status, lastSyncError: "No se completó el permiso en el banco.", updatedAt: now }).where(eq(bankConnection.id, connection.id));
    }
    return { connectionId: connection.id, status: authorization.status, accounts: 0 };
  }

  const details = authorization.accounts;
  const [existingAccounts, ownAccounts] = await Promise.all([
    db.select({ id: bankConnectionAccount.id, iban: bankConnectionAccount.iban }).from(bankConnectionAccount).where(and(eq(bankConnectionAccount.companyId, actor.companyId), eq(bankConnectionAccount.connectionId, connection.id))),
    db.select({ id: bankAccount.id, iban: bankAccount.iban }).from(bankAccount).where(and(eq(bankAccount.companyId, actor.companyId), eq(bankAccount.isActive, true))),
  ]);
  const linkedElsewhere = new Set((await db
    .select({ bankAccountId: bankConnectionAccount.bankAccountId })
    .from(bankConnectionAccount)
    .where(and(eq(bankConnectionAccount.companyId, actor.companyId), ne(bankConnectionAccount.connectionId, connection.id))))
    .map((row) => row.bankAccountId)
    .filter((id): id is string => Boolean(id)));
  const ownByIban = new Map(ownAccounts.map((account) => [normalizeIban(account.iban), account.id]));
  const previousSession = connection.provider === "ENABLE_BANKING" && connection.requisitionIdEncrypted ? connection.requisitionIdEncrypted : null;
  // En modo restringido de Enable Banking, un banco no vinculado en su panel devuelve 0 cuentas sin error.
  const noAccountsWarning = details.length === 0 ? "El banco no devolvió ninguna cuenta. Revisa que diste permiso a tus cuentas (y, si el servicio está en modo de pruebas, que estén vinculadas en su panel)." : null;

  await db.transaction(async (tx) => {
    const kept = new Set<string>();
    for (const detail of details) {
      const encrypted = encryptSecret(detail.externalId, config.encryptionSecret);
      const previous = detail.iban ? existingAccounts.find((account) => account.iban === detail.iban && !kept.has(account.id)) : undefined;
      if (previous) {
        kept.add(previous.id);
        await tx.update(bankConnectionAccount).set({ externalAccountIdEncrypted: encrypted, name: detail.name, currency: detail.currency, lastSyncError: null }).where(eq(bankConnectionAccount.id, previous.id));
        continue;
      }
      const match = detail.iban ? ownByIban.get(detail.iban) : undefined;
      await tx.insert(bankConnectionAccount).values({
        companyId: actor.companyId,
        connectionId: connection.id,
        externalAccountIdEncrypted: encrypted,
        iban: detail.iban,
        name: detail.name,
        currency: detail.currency,
        bankAccountId: match && !linkedElsewhere.has(match) ? match : null,
      });
    }
    const stale = existingAccounts.filter((account) => !kept.has(account.id)).map((account) => account.id);
    if (stale.length) await tx.delete(bankConnectionAccount).where(inArray(bankConnectionAccount.id, stale));
    await tx
      .update(bankConnection)
      .set({
        status: "LINKED",
        ...(authorization.sessionId ? { requisitionIdEncrypted: encryptSecret(authorization.sessionId, config.encryptionSecret) } : {}),
        consentGrantedAt: now,
        consentExpiresAt: authorization.expiresAt ?? new Date(now.getTime() + connection.accessValidForDays * 86_400_000),
        lastSyncError: noAccountsWarning,
        updatedAt: now,
      })
      .where(eq(bankConnection.id, connection.id));
    await recordAudit({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      actorUserId: actor.actorUserId,
      action: "treasury.bank_connection.link",
      entityName: "bankConnection",
      entityId: connection.id,
      payload: { provider: connection.provider, accounts: details.length, matchedByIban: details.filter((detail) => detail.iban && ownByIban.has(detail.iban)).length },
    }, tx);
  });

  // Renovación en Enable Banking: la sesión anterior ya no hace falta (si falla, caducará sola).
  if (previousSession && authorization.sessionId) {
    try {
      const old = decryptSecret(previousSession, config.encryptionSecret);
      if (old !== authorization.sessionId) await enableBanking(config).deleteSession(old);
    } catch {
      // Sin importancia: la sesión antigua caduca por sí sola.
    }
  }
  return { connectionId: connection.id, status: "LINKED" as const, accounts: details.length };
}

/** Enlaza (o desenlaza, con null) una cuenta del banco con una cuenta bancaria del ERP. */
export async function linkConnectionAccount(actor: Actor, connectionId: string, accountId: string, bankAccountId: string | null) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ id: bankConnectionAccount.id })
      .from(bankConnectionAccount)
      .where(and(eq(bankConnectionAccount.companyId, actor.companyId), eq(bankConnectionAccount.connectionId, connectionId), eq(bankConnectionAccount.id, accountId)))
      .limit(1);
    if (!row) throw new AccountingRuleError(404, "ACCOUNT_NOT_FOUND", "Cuenta de la conexión no encontrada.");
    if (bankAccountId) {
      const [own] = await tx.select({ id: bankAccount.id }).from(bankAccount).where(and(eq(bankAccount.companyId, actor.companyId), eq(bankAccount.id, bankAccountId), eq(bankAccount.isActive, true))).limit(1);
      if (!own) throw new AccountingRuleError(404, "BANK_ACCOUNT_NOT_FOUND", "Cuenta bancaria no encontrada o archivada.");
      const [taken] = await tx
        .select({ id: bankConnectionAccount.id })
        .from(bankConnectionAccount)
        .where(and(eq(bankConnectionAccount.companyId, actor.companyId), eq(bankConnectionAccount.bankAccountId, bankAccountId), ne(bankConnectionAccount.id, accountId)))
        .limit(1);
      if (taken) throw new AccountingRuleError(409, "BANK_ACCOUNT_TAKEN", "Esa cuenta ya recibe los movimientos de otra conexión.");
    }
    await tx.update(bankConnectionAccount).set({ bankAccountId }).where(eq(bankConnectionAccount.id, accountId));
    await recordAudit({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      actorUserId: actor.actorUserId,
      action: "treasury.bank_connection.map_account",
      entityName: "bankConnectionAccount",
      entityId: accountId,
      payload: { connectionId, bankAccountId },
    }, tx);
    return { id: accountId, bankAccountId };
  });
}

export type SyncResult = { imported: number; duplicates: number; skipped: number; autoAssigned: number; errors: string[] };

/** Movimientos contabilizados de una cuenta del agregador desde `dateFrom`. */
async function fetchMovements(config: BankConnectionsConfig, provider: string, externalId: string, dateFrom: string): Promise<{ movements: ImportedMovement[]; skipped: number }> {
  if (provider === "ENABLE_BANKING") return mapEnableBankingTransactions(await enableBanking(config).getTransactions(externalId, dateFrom));
  const response = await goCardless(config).getAccountTransactions(externalId, dateFrom);
  return mapBookedTransactions(response.transactions?.booked ?? []);
}

/** Sincroniza los movimientos contabilizados de las cuentas enlazadas de una conexión. */
export async function syncBankConnection(actor: Actor, connectionId: string, now = new Date()): Promise<SyncResult> {
  const config = requireConfig();
  const [connection] = await db
    .select({ id: bankConnection.id, provider: bankConnection.provider, status: bankConnection.status, consentExpiresAt: bankConnection.consentExpiresAt, historyDays: bankConnection.historyDays })
    .from(bankConnection)
    .where(and(eq(bankConnection.companyId, actor.companyId), eq(bankConnection.id, connectionId)))
    .limit(1);
  if (!connection) throw new AccountingRuleError(404, "CONNECTION_NOT_FOUND", "Conexión no encontrada.");
  if (connection.status === "LINKED" && connection.consentExpiresAt && connection.consentExpiresAt.getTime() < now.getTime()) {
    await db.update(bankConnection).set({ status: "EXPIRED", updatedAt: now }).where(eq(bankConnection.id, connection.id));
    throw new AccountingRuleError(409, "CONSENT_EXPIRED", "El permiso del banco ha caducado: renueva la conexión para seguir recibiendo movimientos.");
  }
  if (connection.status !== "LINKED") throw new AccountingRuleError(409, "CONNECTION_NOT_LINKED", "La conexión no está activa: complétala o renuévala primero.");

  const accounts = await db
    .select({
      id: bankConnectionAccount.id,
      externalAccountIdEncrypted: bankConnectionAccount.externalAccountIdEncrypted,
      bankAccountId: bankConnectionAccount.bankAccountId,
      lastBookingDate: bankConnectionAccount.lastBookingDate,
      isActive: bankAccount.isActive,
    })
    .from(bankConnectionAccount)
    .innerJoin(bankAccount, eq(bankAccount.id, bankConnectionAccount.bankAccountId))
    .where(and(eq(bankConnectionAccount.companyId, actor.companyId), eq(bankConnectionAccount.connectionId, connection.id)));

  const result: SyncResult = { imported: 0, duplicates: 0, skipped: 0, autoAssigned: 0, errors: [] };
  const importedIds: string[] = [];
  let expired = false;
  for (const account of accounts) {
    if (!account.bankAccountId || !account.isActive) continue;
    try {
      const [other] = await db
        .select({ latest: sql<Date | null>`max(${bankTransaction.postedAt})`.mapWith((value: string | Date | null) => (value ? new Date(value) : null)) })
        .from(bankTransaction)
        .where(and(eq(bankTransaction.bankAccountId, account.bankAccountId), or(isNull(bankTransaction.importSource), ne(bankTransaction.importSource, "PSD2"))));
      const dateFrom = syncDateFrom({ now, historyDays: connection.historyDays, lastBookingDate: account.lastBookingDate, lastOtherSourceDate: other?.latest ?? null });
      const mapped = await fetchMovements(config, connection.provider, decryptSecret(account.externalAccountIdEncrypted, config.encryptionSecret), dateFrom);
      const imported = await importMovements(actor, account.bankAccountId, mapped.movements, "PSD2");
      importedIds.push(...imported.importedIds);
      result.imported += imported.importedIds.length;
      result.duplicates += imported.duplicates.length;
      result.skipped += mapped.skipped + imported.locked.length;
      const latest = mapped.movements.reduce<Date | null>((max, movement) => (!max || movement.postedAt > max ? movement.postedAt : max), account.lastBookingDate);
      await db.update(bankConnectionAccount).set({ lastSyncedAt: now, lastBookingDate: latest, lastSyncError: null }).where(eq(bankConnectionAccount.id, account.id));
    } catch (error) {
      if (error instanceof BankProviderError && error.consentExpired) expired = true;
      const message = error instanceof AccountingRuleError ? error.message : friendlyProviderError(error);
      result.errors.push(message);
      await db.update(bankConnectionAccount).set({ lastSyncError: message }).where(eq(bankConnectionAccount.id, account.id));
    }
  }
  if (importedIds.length) {
    const auto = await autoApplyRules({ ...actor, activeFiscalYearId: await currentFiscalYearId(actor.companyId, now) }, importedIds);
    result.autoAssigned = auto.applied;
  }
  await db
    .update(bankConnection)
    .set({ lastSyncedAt: now, lastSyncError: result.errors[0] ?? null, status: expired ? "EXPIRED" : "LINKED", updatedAt: now })
    .where(eq(bankConnection.id, connection.id));
  await recordAudit({
    tenantId: actor.tenantId,
    companyId: actor.companyId,
    actorUserId: actor.actorUserId,
    action: "treasury.bank_connection.sync",
    entityName: "bankConnection",
    entityId: connection.id,
    payload: { ...result, errors: result.errors.length },
  });
  return result;
}

/** Retira el permiso en el proveedor y deja de sincronizar. */
export async function revokeBankConnection(actor: Actor, connectionId: string, now = new Date()) {
  const config = getBankConnectionsConfig();
  const [connection] = await db
    .select({ id: bankConnection.id, provider: bankConnection.provider, requisitionIdEncrypted: bankConnection.requisitionIdEncrypted })
    .from(bankConnection)
    .where(and(eq(bankConnection.companyId, actor.companyId), eq(bankConnection.id, connectionId)))
    .limit(1);
  if (!connection) return null;
  const providerConfigured = config && (connection.provider === "ENABLE_BANKING" ? config.enableBanking : config.gocardless);
  if (config && providerConfigured && connection.requisitionIdEncrypted) {
    try {
      const externalId = decryptSecret(connection.requisitionIdEncrypted, config.encryptionSecret);
      if (connection.provider === "ENABLE_BANKING") await enableBanking(config).deleteSession(externalId);
      else await goCardless(config).deleteRequisition(externalId);
    } catch (error) {
      // Si ya no existe en el proveedor da igual: lo importante es dejar de usarla aquí.
      const gone = error instanceof BankProviderError && (error.status === 404 || error.consentExpired);
      if (!gone) throw new AccountingRuleError(409, "PROVIDER_ERROR", friendlyProviderError(error));
    }
  }
  await db.transaction(async (tx) => {
    await tx.delete(bankConnectionAccount).where(eq(bankConnectionAccount.connectionId, connection.id));
    await tx
      .update(bankConnection)
      .set({ status: "REVOKED", requisitionIdEncrypted: null, agreementIdEncrypted: null, updatedAt: now })
      .where(eq(bankConnection.id, connection.id));
    await recordAudit({ tenantId: actor.tenantId, companyId: actor.companyId, actorUserId: actor.actorUserId, action: "treasury.bank_connection.revoke", entityName: "bankConnection", entityId: connection.id, payload: {} }, tx);
  });
  return { id: connection.id };
}

/**
 * Tarea programada (worker de recurrencias): sincroniza las conexiones activas cuya última
 * sincronización tenga más de BANK_SYNC_INTERVAL_HOURS y marca como caducadas las vencidas.
 * Cada conexión es independiente: un fallo no detiene las demás.
 */
export async function syncDueBankConnections(now = new Date()) {
  const config = getBankConnectionsConfig();
  if (!config) return { enabled: false, synced: 0, failed: 0, expired: 0, imported: 0 };
  const expiredRows = await db
    .update(bankConnection)
    .set({ status: "EXPIRED", updatedAt: now })
    .where(and(eq(bankConnection.status, "LINKED"), lt(bankConnection.consentExpiresAt, now)))
    .returning({ id: bankConnection.id });
  const threshold = new Date(now.getTime() - config.syncIntervalHours * 3_600_000);
  const due = await db
    .select({ id: bankConnection.id, companyId: bankConnection.companyId, tenantId: company.tenantId, createdByUserId: bankConnection.createdByUserId })
    .from(bankConnection)
    .innerJoin(company, eq(company.id, bankConnection.companyId))
    .where(and(eq(bankConnection.status, "LINKED"), or(isNull(bankConnection.lastSyncedAt), lt(bankConnection.lastSyncedAt, threshold))))
    .orderBy(asc(bankConnection.lastSyncedAt))
    .limit(200);
  let synced = 0;
  let failed = 0;
  let imported = 0;
  for (const row of due) {
    let actorUserId = row.createdByUserId;
    if (!actorUserId) {
      const [owner] = await db.select({ userId: membership.userId }).from(membership).where(and(eq(membership.tenantId, row.tenantId), eq(membership.role, "OWNER"))).limit(1);
      actorUserId = owner?.userId ?? null;
    }
    if (!actorUserId) {
      failed += 1;
      continue;
    }
    try {
      const result = await syncBankConnection({ companyId: row.companyId, tenantId: row.tenantId, actorUserId }, row.id, now);
      imported += result.imported;
      if (result.errors.length) failed += 1;
      else synced += 1;
    } catch {
      failed += 1;
    }
  }
  return { enabled: true, synced, failed, expired: expiredRows.length, imported };
}

