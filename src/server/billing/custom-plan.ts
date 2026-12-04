import { eq } from "drizzle-orm";
import { z } from "zod";

import { customPlan, subscription, tenant } from "@/db/schema";
import { isPaidModule, type CustomPlanInterval } from "@/lib/billing/catalog";
import { db } from "@/lib/db";
import { HttpError } from "@/lib/http";
import { missingDependencies, type ModuleId } from "@/modules/registry";
import { recordAudit } from "@/server/audit";

/**
 * Plan personalizado de un espacio (ver `customPlan` en el esquema): lo crea y cambia la plataforma;
 * el cliente lo ve en Facturación y, si se cobra por Stripe, lo contrata o pasa a él desde allí.
 */

const LIVE = ["ACTIVE", "TRIALING", "PAST_DUE"];

export const customPlanInputSchema = z.object({
  name: z.string().trim().min(2, "Ponle un nombre al plan.").max(80),
  amountCents: z.number().int().min(0, "El importe no puede ser negativo.").max(10_000_000),
  interval: z.enum(["month", "year"]),
  modules: z.array(z.string()).max(20).default([]),
  billing: z.enum(["stripe", "manual"]),
  /** Cobro manual: fecha (AAAA-MM-DD) hasta la que está pagado. */
  paidUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  internalNotes: z.string().trim().max(1000).optional().default(""),
});

export type CustomPlanInput = z.infer<typeof customPlanInputSchema>;

/** Módulos válidos y sin repetir; se añaden solas sus dependencias (Hostelería lleva el TPV). */
export function normalizeCustomPlanModules(values: readonly string[]): ModuleId[] {
  const unknown = values.filter((value) => !isPaidModule(value));
  if (unknown.length) throw new HttpError(400, "Algún módulo no existe.");
  const modules = new Set(values as ModuleId[]);
  for (const moduleId of [...modules]) for (const dependency of missingDependencies(moduleId, [...modules])) modules.add(dependency.id);
  return [...modules].sort();
}

/** Suma periodos (meses o años) a una fecha, respetando el día del mes cuando existe. */
export function addPlanPeriods(from: Date, interval: CustomPlanInterval, periods: number) {
  const result = new Date(from);
  if (interval === "year") result.setUTCFullYear(result.getUTCFullYear() + periods);
  else {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() + periods);
    const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCDate(Math.min(day, lastDay));
  }
  return result;
}

export async function getCustomPlan(tenantId: string) {
  const [row] = await db.select().from(customPlan).where(eq(customPlan.tenantId, tenantId)).limit(1);
  return row ?? null;
}

async function loadSubscription(tenantId: string) {
  const [row] = await db
    .select({ plan: subscription.plan, status: subscription.status, stripeCustomerId: subscription.stripeCustomerId, stripeSubscriptionId: subscription.stripeSubscriptionId, stripeModulesSubscriptionId: subscription.stripeModulesSubscriptionId })
    .from(subscription)
    .where(eq(subscription.tenantId, tenantId))
    .limit(1);
  return row ?? null;
}

/**
 * Situación del plan personalizado respecto a su cobro: si la suscripción de Stripe ya lo lleva
 * con el importe actual o hay que contratarlo / aplicar el cambio.
 */
export function customPlanBillingStatus(plan: { billing: string; amountCents: number; interval: string; appliedAmountCents: number | null; appliedInterval: string | null }, sub: { plan: string; status: string; stripeSubscriptionId: string | null } | null) {
  if (plan.billing !== "stripe") return "manual" as const;
  const live = Boolean(sub?.stripeSubscriptionId && LIVE.includes(sub.status));
  if (!live) return "not_subscribed" as const;
  if (sub?.plan !== "custom") return "switch_pending" as const;
  if (plan.appliedAmountCents !== plan.amountCents || plan.appliedInterval !== plan.interval) return "change_pending" as const;
  return "applied" as const;
}

export type CustomPlanBillingStatus = ReturnType<typeof customPlanBillingStatus>;

/** Crea o cambia el plan personalizado del espacio. */
export async function saveCustomPlan(adminId: string, tenantId: string, input: CustomPlanInput) {
  const [target] = await db.select({ id: tenant.id }).from(tenant).where(eq(tenant.id, tenantId)).limit(1);
  if (!target) throw new HttpError(404, "Ese espacio no existe.");
  const modules = normalizeCustomPlanModules(input.modules);
  if (input.billing === "stripe" && input.amountCents <= 0) throw new HttpError(400, "Un plan que se cobra por Stripe necesita un importe mayor que cero. Para darlo gratis usa la cortesía.");
  const paidUntil = input.billing === "manual" && input.paidUntil ? new Date(`${input.paidUntil}T23:59:59Z`) : null;
  const values = {
    name: input.name,
    amountCents: input.amountCents,
    interval: input.interval,
    modules,
    billing: input.billing,
    paidUntil,
    internalNotes: input.internalNotes || null,
    updatedAt: new Date(),
  };
  await db.transaction(async (tx) => {
    await tx.insert(customPlan).values({ tenantId, ...values, createdByUserId: adminId }).onConflictDoUpdate({ target: customPlan.tenantId, set: values });
    // Si su suscripción ya lleva el plan personalizado, los módulos cambian al momento.
    const [sub] = await tx.select({ plan: subscription.plan }).from(subscription).where(eq(subscription.tenantId, tenantId)).limit(1);
    if (sub?.plan === "custom") await tx.update(subscription).set({ addons: modules }).where(eq(subscription.tenantId, tenantId));
    await recordAudit({ tenantId, actorUserId: adminId, action: "platform.tenant.customPlan.save", entityName: "custom_plan", entityId: tenantId, payload: { ...values, paidUntil: paidUntil?.toISOString() ?? null } }, tx);
  });
  return getCustomPlan(tenantId);
}

/** Retira el plan personalizado (no si su suscripción de Stripe lo está cobrando). */
export async function removeCustomPlan(adminId: string, tenantId: string) {
  const sub = await loadSubscription(tenantId);
  if (sub?.plan === "custom" && LIVE.includes(sub.status)) {
    throw new HttpError(409, "Su suscripción de Stripe está cobrando este plan: cancélala antes (portal o panel de Stripe) o cambia el plan en lugar de retirarlo.");
  }
  await db.transaction(async (tx) => {
    await tx.delete(customPlan).where(eq(customPlan.tenantId, tenantId));
    await recordAudit({ tenantId, actorUserId: adminId, action: "platform.tenant.customPlan.remove", entityName: "custom_plan", entityId: tenantId }, tx);
  });
}

/** Cobro manual recibido: alarga la fecha pagada uno o varios periodos (desde hoy si ya venció). */
export async function registerCustomPlanPayment(adminId: string, tenantId: string, periods: number, note: string) {
  const plan = await getCustomPlan(tenantId);
  if (!plan) throw new HttpError(404, "Este espacio no tiene plan personalizado.");
  if (plan.billing !== "manual") throw new HttpError(409, "Este plan se cobra por Stripe: los pagos se registran solos.");
  const now = new Date();
  const from = plan.paidUntil && plan.paidUntil > now ? plan.paidUntil : now;
  const paidUntil = addPlanPeriods(from, plan.interval as CustomPlanInterval, periods);
  await db.transaction(async (tx) => {
    await tx.update(customPlan).set({ paidUntil, updatedAt: now }).where(eq(customPlan.tenantId, tenantId));
    await recordAudit({ tenantId, actorUserId: adminId, action: "platform.tenant.customPlan.payment", entityName: "custom_plan", entityId: tenantId, payload: { periods, amountCents: plan.amountCents * periods, paidUntil: paidUntil.toISOString(), note } }, tx);
  });
  return paidUntil;
}

/**
 * Aplica el plan personalizado (cobro por Stripe) a la suscripción en curso del espacio. Sin
 * suscripción viva no hay nada que cambiar: el cliente lo contrata desde Facturación.
 */
export async function applyCustomPlanToSubscription(input: { tenantId: string; actorUserId: string }) {
  const [plan, sub, [owner]] = await Promise.all([
    getCustomPlan(input.tenantId),
    loadSubscription(input.tenantId),
    db.select({ name: tenant.name }).from(tenant).where(eq(tenant.id, input.tenantId)).limit(1),
  ]);
  if (!plan) throw new HttpError(404, "Este espacio no tiene plan personalizado.");
  if (plan.billing !== "stripe") throw new HttpError(409, "Este plan se cobra a mano, no por Stripe.");
  if (!sub?.stripeSubscriptionId || !LIVE.includes(sub.status)) throw new HttpError(409, "No tiene una suscripción en curso: el cliente contrata el plan personalizado desde Plan y facturación.");
  const { customPlanPriceSpec, switchSubscriptionToCustomPlan } = await import("@/server/billing/stripe");
  const spec = customPlanPriceSpec({ tenantId: input.tenantId, tenantName: owner?.name ?? input.tenantId, name: plan.name, amountCents: plan.amountCents, interval: plan.interval as CustomPlanInterval });
  await switchSubscriptionToCustomPlan({ stripeSubscriptionId: sub.stripeSubscriptionId, stripeModulesSubscriptionId: sub.stripeModulesSubscriptionId, spec });
  // El webhook lo confirma; se guarda ya para que el cambio se note al instante.
  await db.update(subscription).set({ plan: "custom", addons: plan.modules, stripeModulesSubscriptionId: null, modulesStatus: null }).where(eq(subscription.tenantId, input.tenantId));
  await db.update(customPlan).set({ appliedAmountCents: plan.amountCents, appliedInterval: plan.interval }).where(eq(customPlan.tenantId, input.tenantId));
  await recordAudit({ tenantId: input.tenantId, actorUserId: input.actorUserId, action: "billing.customPlan.apply", entityName: "subscription", entityId: sub.stripeSubscriptionId, payload: { amountCents: plan.amountCents, interval: plan.interval, modules: plan.modules } });
}

/** Checkout para contratar el plan personalizado (sin suscripción en curso). */
export async function createCustomPlanCheckoutFor(input: { tenantId: string; tenantName: string; email: string; returnUrl: string }) {
  const plan = await getCustomPlan(input.tenantId);
  if (!plan || plan.billing !== "stripe") throw new HttpError(409, "No tienes un plan personalizado que se pague con tarjeta.");
  const { createCustomPlanCheckout, customPlanPriceSpec, ensureStripeCustomer } = await import("@/server/billing/stripe");
  const customerId = await ensureStripeCustomer({ tenantId: input.tenantId, email: input.email, name: input.tenantName });
  const spec = customPlanPriceSpec({ tenantId: input.tenantId, tenantName: input.tenantName, name: plan.name, amountCents: plan.amountCents, interval: plan.interval as CustomPlanInterval });
  return createCustomPlanCheckout({ tenantId: input.tenantId, customerId, spec, returnUrl: input.returnUrl });
}
