import { NextResponse } from "next/server";
import { z } from "zod";

import { handleRouteError, invalidJsonResponse, jsonError, readJsonBody } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { createInboundAddress, getInboundAddress, updateInboundAddress } from "@/server/inbound-mail/service";

import { kindFromParam } from "./shared";

type Params = { params: Promise<{ kind: string }> };

const updateSchema = z.object({
  enabled: z.boolean().optional(),
  allowedSenders: z.string().max(4000).optional(),
});

/** Dirección de correo propia de la empresa para facturas (`expenses`) o extractos (`statements`). */
export async function GET(_request: Request, { params }: Params) {
  try {
    const kind = kindFromParam((await params).kind);
    if (!kind) return jsonError(404, "Tipo de dirección desconocido.");
    const { ctx } = await requirePermission("settings.manage");
    return NextResponse.json(await getInboundAddress(ctx.company.id, kind));
  } catch (error) {
    return handleRouteError(error, "inboundMail.read");
  }
}

/** Crea la dirección (o la reactiva). */
export async function POST(_request: Request, { params }: Params) {
  try {
    const kind = kindFromParam((await params).kind);
    if (!kind) return jsonError(404, "Tipo de dirección desconocido.");
    const { ctx, user } = await requirePermission("settings.manage", "Solo un administrador puede crear la dirección de correo.");
    const view = await createInboundAddress({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id }, kind);
    return NextResponse.json(view, { status: 201 });
  } catch (error) {
    return handleRouteError(error, "inboundMail.create", "No se pudo crear la dirección de correo.");
  }
}

/** Activa/pausa la dirección o cambia los remitentes permitidos. */
export async function PATCH(request: Request, { params }: Params) {
  try {
    const kind = kindFromParam((await params).kind);
    if (!kind) return jsonError(404, "Tipo de dirección desconocido.");
    const { ctx, user } = await requirePermission("settings.manage", "Solo un administrador puede cambiar la dirección de correo.");
    const payload = await readJsonBody(request);
    if (!payload) return invalidJsonResponse();
    const parsed = updateSchema.safeParse(payload);
    if (!parsed.success) return jsonError(400, "Revisa los datos de la dirección.");
    const view = await updateInboundAddress({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id }, kind, parsed.data);
    return NextResponse.json(view);
  } catch (error) {
    return handleRouteError(error, "inboundMail.update", "No se pudo guardar la dirección de correo.");
  }
}
