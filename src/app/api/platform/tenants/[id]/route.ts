import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRouteError, invalidJsonResponse, jsonError, readJsonBody } from "@/lib/http";
import { logger } from "@/lib/logger";
import { applyCustomPlanToSubscription, customPlanInputSchema, registerCustomPlanPayment, removeCustomPlan, saveCustomPlan } from "@/server/billing/custom-plan";
import { applyPlatformTenantAction, getPlatformTenantDetail, listPlatformActivity, listPlatformCreditMovements, listPlatformTenantMembers, listPlatformTenants, requirePlatformAdmin } from "@/server/platform/service";
import { purgeTenant } from "@/server/tenant/lifecycle";

const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("suspend"), reason: z.string().trim().min(3, "Indica el motivo.").max(300) }),
  z.object({ action: z.literal("unsuspend") }),
  z.object({ action: z.literal("exempt"), exempt: z.boolean() }),
  z.object({ action: z.literal("extendTrial"), days: z.number().int().min(1).max(365) }),
  z.object({ action: z.literal("grantCredits"), credits: z.number().int().min(-100_000).max(100_000).refine((value) => value !== 0), note: z.string().trim().max(200).default("") }),
  // Purga definitiva de un espacio dado de baja: hay que escribir su nombre exacto.
  z.object({ action: z.literal("purge"), confirmName: z.string() }),
  // Plan personalizado: crear o cambiar, retirar, registrar un pago manual o aplicarlo a su suscripción de Stripe.
  z.object({ action: z.literal("saveCustomPlan"), plan: customPlanInputSchema }),
  z.object({ action: z.literal("removeCustomPlan") }),
  z.object({ action: z.literal("customPlanPayment"), periods: z.number().int().min(1).max(36), note: z.string().trim().max(200).default("") }),
  z.object({ action: z.literal("applyCustomPlan") }),
]);

/** Detalle de un espacio para el panel de plataforma: miembros y movimientos de créditos. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requirePlatformAdmin();
    const { id } = await params;
    const [members, credits, detail, activity] = await Promise.all([listPlatformTenantMembers(id), listPlatformCreditMovements(id), getPlatformTenantDetail(id), listPlatformActivity({ tenantId: id, limit: 30 })]);
    return NextResponse.json({ members, credits, ...detail, activity });
  } catch (error) {
    return handleRouteError(error, "platform.tenant.get");
  }
}

/** Suspender, reactivar, cortesía, ampliar la prueba o ajustar créditos de un espacio. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requirePlatformAdmin();
    const { id } = await params;
    const payload = await readJsonBody(request);
    if (!payload) return invalidJsonResponse();
    const parsed = actionSchema.safeParse(payload);
    if (!parsed.success) return jsonError(400, parsed.error.issues[0]?.message ?? "Acción no válida.");
    if (parsed.data.action === "purge") {
      const [target] = await listPlatformTenants({ q: id, limit: 1 });
      if (!target || target.name !== parsed.data.confirmName) return jsonError(400, "Escribe el nombre exacto del espacio para confirmar la purga.");
      await purgeTenant({ tenantId: id, actorUserId: admin.id });
      logger.warn({ tenantId: id, name: target.name, adminId: admin.id }, "platform.tenant.purged");
      return NextResponse.json({ ok: true });
    }
    switch (parsed.data.action) {
      case "saveCustomPlan":
        await saveCustomPlan(admin.id, id, parsed.data.plan);
        break;
      case "removeCustomPlan":
        await removeCustomPlan(admin.id, id);
        break;
      case "customPlanPayment": {
        const paidUntil = await registerCustomPlanPayment(admin.id, id, parsed.data.periods, parsed.data.note);
        return NextResponse.json({ ok: true, paidUntil: paidUntil.toISOString() });
      }
      case "applyCustomPlan":
        await applyCustomPlanToSubscription({ tenantId: id, actorUserId: admin.id });
        break;
      default:
        await applyPlatformTenantAction(admin.id, id, parsed.data);
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleRouteError(error, "platform.tenant.patch");
  }
}
