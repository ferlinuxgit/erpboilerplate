import { NextResponse } from "next/server";

import { isHttpError } from "@/lib/http";
import { logger } from "@/lib/logger";
import { requirePermission } from "@/lib/rbac-server";
import { assertBankConnectionsAllowed, completeBankConnection } from "@/server/bank-connections/service";
import { publicOrigin } from "@/server/oauth/core";

/**
 * Vuelta desde la web del banco tras dar (o denegar) el permiso PSD2. GoCardless añade
 * `?ref=<referencia>`; Enable Banking, `?state=<referencia>&code=…` (o `error=…` si se canceló).
 * Se completan las cuentas y se vuelve a la pantalla de conexiones.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  // Detrás del proxy `request.url` trae el origen interno (localhost:3000): se usa el público.
  const origin = publicOrigin(request);
  const back = new URL("/treasury/bank-connections", origin);
  const reference = (url.searchParams.get("ref") ?? url.searchParams.get("state"))?.trim();
  if (!reference) {
    back.searchParams.set("result", "missing");
    return NextResponse.redirect(back);
  }
  try {
    const { ctx, user } = await requirePermission("treasury.write");
    assertBankConnectionsAllowed(user.email);
    const result = await completeBankConnection(
      { companyId: ctx.company.id, tenantId: ctx.tenant.id, actorUserId: user.id },
      { reference, code: url.searchParams.get("code"), error: url.searchParams.get("error") },
    );
    back.searchParams.set("result", result.status === "LINKED" ? "linked" : "not-linked");
    if (result.status === "LINKED") back.searchParams.set("accounts", String(result.accounts));
  } catch (error) {
    if (isHttpError(error) && error.status === 401) return NextResponse.redirect(new URL("/auth/login", origin));
    if (!isHttpError(error)) logger.error({ err: error, scope: "bank_connections.callback" }, "route.unexpected_error");
    back.searchParams.set("result", "error");
  }
  return NextResponse.redirect(back);
}
