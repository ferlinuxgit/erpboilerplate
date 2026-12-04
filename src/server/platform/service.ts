import { and, desc, eq, gte, ilike, inArray, isNotNull, like, max, or, sql } from "drizzle-orm";
import { notFound } from "next/navigation";

import { auditLog, company, customPlan, membership, ocrCreditLedger, session, subscription, tenant, user } from "@/db/schema";
import { computeBillingAccess } from "@/lib/billing/access";
import { BASE_PLAN, customPlanMonthlyCents, isPaidModule, modulesMonthlyCents } from "@/lib/billing/catalog";
import { logger } from "@/lib/logger";
import { getUserSession } from "@/lib/current-user";
import { db } from "@/lib/db";
import { ForbiddenError, HttpError, UnauthorizedError } from "@/lib/http";
import { recordAudit } from "@/server/audit";
import { billingEnforced } from "@/server/billing/access";

/**
 * Panel interno de la plataforma: ver todos los espacios, suspenderlos, dar cortesía o créditos y
 * bloquear usuarios. Solo para administradores de la plataforma (`user.platformAdmin`); todo queda
 * en la auditoría del espacio afectado.
 */

async function loadAdmin() {
  const session = await getUserSession();
  if (!session?.user) return null;
  const [row] = await db.select({ id: user.id, name: user.name, platformAdmin: user.platformAdmin }).from(user).where(eq(user.id, session.user.id)).limit(1);
  return row?.platformAdmin ? row : null;
}

/** Para la API: 401 sin sesión, 403 si no es administrador de la plataforma. */
export async function requirePlatformAdmin() {
  const session = await getUserSession();
  if (!session?.user) throw new UnauthorizedError();
  const admin = await loadAdmin();
  if (!admin) throw new ForbiddenError("Solo para administradores de la plataforma.");
  return admin;
}

/** Para las páginas: quien no es administrador ve un 404 (el panel no se anuncia). */
export async function requirePlatformAdminPage() {
  const admin = await loadAdmin();
  if (!admin) notFound();
  return admin;
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function listPlatformTenants(input: { q?: string; limit?: number } = {}) {
  const q = input.q?.trim();
  const owner = db.$with("owner").as(db.select({ tenantId: tenant.id, email: user.email, name: user.name }).from(tenant).innerJoin(user, eq(user.id, tenant.ownerId)));
  const rows = await db
    .with(owner)
    .select({
      id: tenant.id,
      name: tenant.name,
      createdAt: tenant.createdAt,
      trialEndsAt: tenant.trialEndsAt,
      billingExempt: tenant.billingExempt,
      suspendedAt: tenant.suspendedAt,
      suspendedReason: tenant.suspendedReason,
      deletionRequestedAt: tenant.deletionRequestedAt,
      ownerEmail: owner.email,
      ownerName: owner.name,
      status: subscription.status,
      addons: subscription.addons,
      pastDueSince: subscription.pastDueSince,
      currentPeriodEndsAt: subscription.currentPeriodEndsAt,
      subscriptionPlan: subscription.plan,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      stripeCustomerId: subscription.stripeCustomerId,
      stripeSubscriptionId: subscription.stripeSubscriptionId,
      customPlanName: customPlan.name,
      customPlanAmountCents: customPlan.amountCents,
      customPlanInterval: customPlan.interval,
      customPlanBilling: customPlan.billing,
      customPlanModules: customPlan.modules,
      customPlanPaidUntil: customPlan.paidUntil,
    })
    .from(tenant)
    .innerJoin(owner, eq(owner.tenantId, tenant.id))
    .leftJoin(subscription, eq(subscription.tenantId, tenant.id))
    .leftJoin(customPlan, eq(customPlan.tenantId, tenant.id))
    .where(q ? or(ilike(tenant.name, `%${q}%`), ilike(owner.email, `%${q}%`), eq(tenant.id, q)) : undefined)
    .orderBy(desc(tenant.createdAt))
    .limit(Math.min(input.limit ?? 100, 5000));
  const ids = rows.map((row) => row.id);
  const [members, companies, credits] = ids.length
    ? await Promise.all([
        db.select({ tenantId: membership.tenantId, count: sql<number>`count(*)::int` }).from(membership).where(inArray(membership.tenantId, ids)).groupBy(membership.tenantId),
        db.select({ tenantId: company.tenantId, count: sql<number>`count(*)::int` }).from(company).where(inArray(company.tenantId, ids)).groupBy(company.tenantId),
        db
          .select({
            tenantId: ocrCreditLedger.tenantId,
            balance: sql<number>`coalesce(sum(${ocrCreditLedger.delta}), 0)::int`,
            monthCostMicroUsd: sql<number>`coalesce(sum(${ocrCreditLedger.costMicroUsd}) filter (where ${ocrCreditLedger.createdAt} >= ${monthStart()}), 0)::bigint`,
            monthReadings: sql<number>`count(*) filter (where ${ocrCreditLedger.kind} = 'USAGE' and ${ocrCreditLedger.createdAt} >= ${monthStart()})::int`,
          })
          .from(ocrCreditLedger)
          .where(inArray(ocrCreditLedger.tenantId, ids))
          .groupBy(ocrCreditLedger.tenantId),
      ])
    : [[], [], []];
  const enforced = billingEnforced();
  const now = new Date();
  return rows.map((row) => {
    const access = computeBillingAccess({
      enforced,
      trialEndsAt: row.trialEndsAt,
      billingExempt: row.billingExempt,
      suspendedAt: row.suspendedAt,
      suspendedReason: row.suspendedReason,
      deletionRequestedAt: row.deletionRequestedAt,
      subscription: row.status ? { status: row.status, addons: row.addons ?? [], pastDueSince: row.pastDueSince, currentPeriodEndsAt: row.currentPeriodEndsAt } : null,
      customPlan: row.customPlanBilling ? { billing: row.customPlanBilling, modules: row.customPlanModules ?? [], paidUntil: row.customPlanPaidUntil } : null,
    });
    const custom = row.customPlanAmountCents !== null && row.customPlanInterval ? { amountCents: row.customPlanAmountCents, interval: row.customPlanInterval } : null;
    // Ingreso recurrente estimado al mes (sin IVA): lo que paga ahora mismo.
    let monthlyRevenueCents = 0;
    // Plan manual pagado: cuenta aunque el cobro con Stripe no esté activado en el servidor.
    const manualPaid = row.customPlanBilling === "manual" && row.customPlanPaidUntil && row.customPlanPaidUntil > now;
    if ((access.state === "custom" || manualPaid) && custom) monthlyRevenueCents = customPlanMonthlyCents(custom);
    else if (access.state === "active" || access.state === "grace") {
      monthlyRevenueCents = row.subscriptionPlan === "custom" && custom ? customPlanMonthlyCents(custom) : BASE_PLAN.monthlyCents + modulesMonthlyCents((row.addons ?? []).filter(isPaidModule));
    }
    const credit = credits.find((entry) => entry.tenantId === row.id);
    return {
      ...row,
      state: access.state,
      members: members.find((entry) => entry.tenantId === row.id)?.count ?? 0,
      companies: companies.find((entry) => entry.tenantId === row.id)?.count ?? 0,
      creditBalance: credit?.balance ?? 0,
      monthOcrCostUsd: Number(credit?.monthCostMicroUsd ?? 0) / 1_000_000,
      monthReadings: credit?.monthReadings ?? 0,
      monthlyRevenueCents,
    };
  });
}

export type PlatformTenantRow = Awaited<ReturnType<typeof listPlatformTenants>>[number];

/** Totales de la plataforma: espacios por estado y coste real de la IA este mes. */
export function summarizePlatform(rows: readonly PlatformTenantRow[]) {
  const count = (state: string) => rows.filter((row) => row.state === state).length;
  const soon = Date.now() + 7 * 86_400_000;
  const since30 = Date.now() - 30 * 86_400_000;
  return {
    tenants: rows.length,
    paying: count("active") + count("grace") + count("custom"),
    custom: rows.filter((row) => row.customPlanName).length,
    exempt: count("exempt"),
    grace: count("grace"),
    trialEndingSoon: rows.filter((row) => row.state === "trial" && row.trialEndsAt && row.trialEndsAt.getTime() <= soon).length,
    newLast30: rows.filter((row) => row.createdAt.getTime() >= since30).length,
    monthlyRevenueCents: rows.reduce((total, row) => total + row.monthlyRevenueCents, 0),
    trial: count("trial"),
    readOnly: rows.filter((row) => ["past_due", "trial_expired", "canceled"].includes(row.state)).length,
    suspended: count("suspended"),
    monthOcrCostUsd: rows.reduce((total, row) => total + row.monthOcrCostUsd, 0),
    monthReadings: rows.reduce((total, row) => total + row.monthReadings, 0),
  };
}

/** Planes personalizados de cobro manual que vencen en 7 días o ya vencieron. */
export function manualPlansDue(rows: readonly PlatformTenantRow[], now = new Date()) {
  const limit = now.getTime() + 7 * 86_400_000;
  return rows.filter((row) => row.customPlanBilling === "manual" && (!row.customPlanPaidUntil || row.customPlanPaidUntil.getTime() < limit));
}

export type PlatformTenantAction =
  | { action: "suspend"; reason: string }
  | { action: "unsuspend" }
  | { action: "exempt"; exempt: boolean }
  | { action: "extendTrial"; days: number }
  | { action: "grantCredits"; credits: number; note: string };

export async function applyPlatformTenantAction(adminId: string, tenantId: string, input: PlatformTenantAction) {
  const [target] = await db.select({ id: tenant.id, trialEndsAt: tenant.trialEndsAt }).from(tenant).where(eq(tenant.id, tenantId)).limit(1);
  if (!target) throw new HttpError(404, "Ese espacio no existe.");
  await db.transaction(async (tx) => {
    switch (input.action) {
      case "suspend":
        await tx.update(tenant).set({ suspendedAt: new Date(), suspendedReason: input.reason.slice(0, 300), updatedAt: new Date() }).where(eq(tenant.id, tenantId));
        break;
      case "unsuspend":
        await tx.update(tenant).set({ suspendedAt: null, suspendedReason: null, updatedAt: new Date() }).where(eq(tenant.id, tenantId));
        break;
      case "exempt":
        await tx.update(tenant).set({ billingExempt: input.exempt, updatedAt: new Date() }).where(eq(tenant.id, tenantId));
        break;
      case "extendTrial": {
        // Desde hoy o desde el final actual, lo que sea más tarde.
        const from = target.trialEndsAt && target.trialEndsAt > new Date() ? target.trialEndsAt : new Date();
        await tx.update(tenant).set({ trialEndsAt: new Date(from.getTime() + input.days * 86_400_000), updatedAt: new Date() }).where(eq(tenant.id, tenantId));
        break;
      }
      case "grantCredits":
        await tx.insert(ocrCreditLedger).values({ tenantId, kind: "ADJUSTMENT", delta: input.credits, description: input.note.slice(0, 200) || "Ajuste de la plataforma", actorUserId: adminId });
        break;
    }
    await recordAudit({ tenantId, actorUserId: adminId, action: `platform.tenant.${input.action}`, entityName: "tenant", entityId: tenantId, payload: input }, tx);
  });
}

export async function listPlatformTenantMembers(tenantId: string) {
  return db
    .select({ userId: user.id, name: user.name, email: user.email, role: membership.role, disabledAt: user.disabledAt, platformAdmin: user.platformAdmin })
    .from(membership)
    .innerJoin(user, eq(user.id, membership.userId))
    .where(eq(membership.tenantId, tenantId));
}

export type PlatformUserAction = { action: "disable" | "enable" | "revokeSessions" | "makeAdmin" | "removeAdmin" | "verifyEmail" | "resetTwoFactor" };

/**
 * Acciones de soporte sobre un usuario: bloquear (cierra también sus sesiones), desbloquear, cerrar
 * sesiones, dar o quitar acceso a este panel, marcar el email como verificado o quitar la
 * verificación en dos pasos (móvil perdido; cierra sus sesiones). Queda en la auditoría de cada
 * espacio del usuario (o en la de la plataforma si no tiene ninguno).
 */
export async function applyPlatformUserAction(adminId: string, userId: string, input: PlatformUserAction) {
  if (userId === adminId && (input.action === "disable" || input.action === "removeAdmin")) throw new HttpError(409, "No puedes hacerte eso a ti mismo.");
  const [target] = await db.select({ id: user.id, email: user.email }).from(user).where(eq(user.id, userId)).limit(1);
  if (!target) throw new HttpError(404, "Ese usuario no existe.");
  const tenants = await db.select({ tenantId: membership.tenantId }).from(membership).where(eq(membership.userId, userId));
  const now = new Date();
  await db.transaction(async (tx) => {
    switch (input.action) {
      case "disable":
      case "enable":
        await tx.update(user).set({ disabledAt: input.action === "disable" ? now : null, updatedAt: now }).where(eq(user.id, userId));
        break;
      case "makeAdmin":
      case "removeAdmin":
        await tx.update(user).set({ platformAdmin: input.action === "makeAdmin", updatedAt: now }).where(eq(user.id, userId));
        break;
      case "verifyEmail":
        await tx.update(user).set({ emailVerified: true, updatedAt: now }).where(eq(user.id, userId));
        break;
      case "resetTwoFactor":
        await tx.update(user).set({ totpSecretEncrypted: null, totpEnabledAt: null, totpLastStep: null, totpRecoveryHashes: [], updatedAt: now }).where(eq(user.id, userId));
        break;
      case "revokeSessions":
        break;
    }
    if (["disable", "revokeSessions", "resetTwoFactor", "removeAdmin"].includes(input.action)) await tx.delete(session).where(eq(session.userId, userId));
    const auditTenants = tenants.length ? tenants.map((entry) => entry.tenantId) : [PLATFORM_AUDIT_TENANT];
    for (const tenantId of auditTenants) {
      await recordAudit({ tenantId, actorUserId: adminId, action: `platform.user.${input.action}`, entityName: "user", entityId: userId, payload: { ...input, email: target.email } }, tx);
    }
  });
  logger.warn({ adminId, userId, action: input.action }, "platform.user.action");
}

/** «Espacio» de la auditoría para acciones de la plataforma que no son de ningún espacio. */
export const PLATFORM_AUDIT_TENANT = "platform";

export type PlatformUserFilter = "all" | "admins" | "blocked" | "unverified" | "twoFactor" | "noSpace";

/** Todos los usuarios de la plataforma, con sus espacios, su última actividad y su seguridad. */
export async function listPlatformUsers(input: { q?: string; filter?: PlatformUserFilter; limit?: number } = {}) {
  const q = input.q?.trim();
  const filter = input.filter ?? "all";
  const lastSeen = db.$with("last_seen").as(db.select({ userId: session.userId, lastSeenAt: max(session.updatedAt).as("lastSeenAt"), sessions: sql<number>`count(*) filter (where ${session.expiresAt} > now())::int`.as("sessions") }).from(session).groupBy(session.userId));
  const conditions = [
    q ? or(ilike(user.email, `%${q}%`), ilike(user.name, `%${q}%`), eq(user.id, q)) : undefined,
    filter === "admins" ? eq(user.platformAdmin, true) : undefined,
    filter === "blocked" ? isNotNull(user.disabledAt) : undefined,
    filter === "unverified" ? eq(user.emailVerified, false) : undefined,
    filter === "twoFactor" ? isNotNull(user.totpEnabledAt) : undefined,
    filter === "noSpace" ? sql`not exists (select 1 from ${membership} where ${membership.userId} = ${user.id})` : undefined,
  ].filter(Boolean);
  const rows = await db
    .with(lastSeen)
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      platformAdmin: user.platformAdmin,
      disabledAt: user.disabledAt,
      twoFactor: sql<boolean>`${user.totpEnabledAt} is not null`,
      createdAt: user.createdAt,
      lastSeenAt: lastSeen.lastSeenAt,
      activeSessions: lastSeen.sessions,
    })
    .from(user)
    .leftJoin(lastSeen, eq(lastSeen.userId, user.id))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(user.createdAt))
    .limit(Math.min(input.limit ?? 300, 1000));
  const ids = rows.map((row) => row.id);
  const spaces = ids.length
    ? await db
        .select({ userId: membership.userId, tenantId: tenant.id, tenantName: tenant.name, role: membership.role })
        .from(membership)
        .innerJoin(tenant, eq(tenant.id, membership.tenantId))
        .where(inArray(membership.userId, ids))
    : [];
  return rows.map((row) => ({
    ...row,
    lastSeenAt: row.lastSeenAt ? new Date(row.lastSeenAt) : null,
    activeSessions: row.activeSessions ?? 0,
    spaces: spaces.filter((entry) => entry.userId === row.id).map(({ tenantId, tenantName, role }) => ({ tenantId, tenantName, role })),
  }));
}

export type PlatformUserRow = Awaited<ReturnType<typeof listPlatformUsers>>[number];

/** Cuántos usuarios hay en total (para el resumen). */
export async function countPlatformUsers() {
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      blocked: sql<number>`count(*) filter (where ${user.disabledAt} is not null)::int`,
      twoFactor: sql<number>`count(*) filter (where ${user.totpEnabledAt} is not null)::int`,
      new30: sql<number>`count(*) filter (where ${user.createdAt} >= now() - interval '30 days')::int`,
    })
    .from(user);
  return row ?? { total: 0, blocked: 0, twoFactor: 0, new30: 0 };
}

/** Acciones de la plataforma y de cobro recientes, de todos los espacios. */
export async function listPlatformActivity(input: { tenantId?: string; limit?: number } = {}) {
  const actor = db.$with("actor").as(db.select({ id: user.id, name: user.name, email: user.email }).from(user));
  return db
    .with(actor)
    .select({ id: auditLog.id, tenantId: auditLog.tenantId, tenantName: tenant.name, action: auditLog.action, entityName: auditLog.entityName, entityId: auditLog.entityId, payload: auditLog.payload, createdAt: auditLog.createdAt, actorName: actor.name, actorEmail: actor.email })
    .from(auditLog)
    .leftJoin(tenant, eq(tenant.id, auditLog.tenantId))
    .leftJoin(actor, eq(actor.id, auditLog.actorUserId))
    .where(and(or(like(auditLog.action, "platform.%"), like(auditLog.action, "billing.%")), input.tenantId ? eq(auditLog.tenantId, input.tenantId) : undefined))
    .orderBy(desc(auditLog.createdAt))
    .limit(Math.min(input.limit ?? 100, 500));
}

/** Detalle de un espacio: empresas, suscripción y plan personalizado. */
export async function getPlatformTenantDetail(tenantId: string) {
  const [companies, [sub], [plan]] = await Promise.all([
    db.select({ id: company.id, name: company.name, legalName: company.legalName, vatNumber: company.vatNumber, countryCode: company.countryCode, createdAt: company.createdAt }).from(company).where(eq(company.tenantId, tenantId)),
    db.select().from(subscription).where(eq(subscription.tenantId, tenantId)).limit(1),
    db.select().from(customPlan).where(eq(customPlan.tenantId, tenantId)).limit(1),
  ]);
  const { customPlanBillingStatus } = await import("@/server/billing/custom-plan");
  return { companies, subscription: sub ?? null, customPlan: plan ?? null, customPlanStatus: plan ? customPlanBillingStatus(plan, sub ?? null) : null };
}

/** Movimientos de créditos recientes del espacio (con coste real de cada lectura). */
export async function listPlatformCreditMovements(tenantId: string) {
  return db
    .select({ id: ocrCreditLedger.id, kind: ocrCreditLedger.kind, delta: ocrCreditLedger.delta, description: ocrCreditLedger.description, costMicroUsd: ocrCreditLedger.costMicroUsd, inputTokens: ocrCreditLedger.inputTokens, outputTokens: ocrCreditLedger.outputTokens, createdAt: ocrCreditLedger.createdAt })
    .from(ocrCreditLedger)
    .where(and(eq(ocrCreditLedger.tenantId, tenantId), gte(ocrCreditLedger.createdAt, new Date(Date.now() - 90 * 86_400_000))))
    .orderBy(desc(ocrCreditLedger.createdAt))
    .limit(50);
}
