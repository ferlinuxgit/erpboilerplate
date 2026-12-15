import { NextResponse } from "next/server";

import { handleRouteError, jsonError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { rotateInboundAddress } from "@/server/inbound-mail/service";

import { kindFromParam } from "../shared";

/** Cambia la dirección por una nueva: la anterior deja de recibir al momento. */
export async function POST(_request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const kind = kindFromParam((await params).kind);
    if (!kind) return jsonError(404, "Tipo de dirección desconocido.");
    const { ctx, user } = await requirePermission("settings.manage", "Solo un administrador puede cambiar la dirección de correo.");
    return NextResponse.json(await rotateInboundAddress({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id }, kind));
  } catch (error) {
    return handleRouteError(error, "inboundMail.rotate", "No se pudo cambiar la dirección de correo.");
  }
}
