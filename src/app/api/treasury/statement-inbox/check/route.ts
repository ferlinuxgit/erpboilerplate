import { NextResponse } from "next/server";

import { handleRouteError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { checkCompanyMailInbox } from "@/server/ocr/mail-inbox";

/** «Comprobar ahora»: importa ya los extractos nuevos (si no, el worker lo hace cada pocos minutos). */
export async function POST() {
  try {
    const { ctx } = await requirePermission("treasury.write");
    return NextResponse.json(await checkCompanyMailInbox(ctx.company.id, "BANK_STATEMENTS"));
  } catch (error) {
    return handleRouteError(error, "treasury.statementInbox.check", "No se pudo revisar el buzón de extractos.");
  }
}
