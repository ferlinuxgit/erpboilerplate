import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

import { subscription } from "@/db/schema";
import { db } from "@/lib/db";
import { handleRouteError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { recordAudit } from "@/server/audit";
import { applyCustomPlanToSubscription, createCustomPlanCheckoutFor } from "@/server/billing/custom-plan";
import { billingReturnUrl } from "@/server/billing/requests";

/**
 * Contratar el plan personalizado (cobro por Stripe): sin suscripción en curso se abre el pago;
 * con una en curso se cambia a él (prorrateado) sin volver a pedir la tarjeta.
 */
export async function POST() {
  try {
    const { ctx, user } = await requirePermission("billing.write");
    const [current] = await db.select({ status: subscription.status, stripeSubscriptionId: subscription.stripeSubscriptionId }).from(subscription).where(eq(subscription.tenantId, ctx.tenant.id)).limit(1);
    if (current?.stripeSubscriptionId && ["ACTIVE", "TRIALING", "PAST_DUE"].includes(current.status)) {
      await applyCustomPlanToSubscription({ tenantId: ctx.tenant.id, actorUserId: user.id });
      return NextResponse.json({ switched: true });
    }
    const checkout = await createCustomPlanCheckoutFor({ tenantId: ctx.tenant.id, tenantName: ctx.tenant.name, email: user.email, returnUrl: billingReturnUrl() });
    await recordAudit({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id, action: "billing.customPlan.checkout", entityName: "subscription", entityId: checkout.id });
    return NextResponse.json({ url: checkout.url });
  } catch (error) {
    return handleRouteError(error, "billing.customPlan", "No se pudo contratar el plan. Inténtalo de nuevo en unos minutos.");
  }
}
