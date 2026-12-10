import { NextResponse } from "next/server";

import { mailInboxPayloadSchema } from "@/app/api/expenses/mail-inbox/schema";
import { handleRouteError, invalidJsonResponse, jsonError, readJsonBody } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { deleteMailInboxSettings, getMailInboxSettings, saveMailInboxSettings } from "@/server/ocr/mail-inbox";

/** Buzón al que el banco envía los extractos Norma 43. La contraseña nunca se devuelve. */
export async function GET() {
  try {
    const { ctx } = await requirePermission("treasury.read");
    return NextResponse.json(await getMailInboxSettings(ctx.company.id, "BANK_STATEMENTS"));
  } catch (error) {
    return handleRouteError(error, "treasury.statementInbox.read");
  }
}

export async function PUT(request: Request) {
  try {
    const { ctx, user } = await requirePermission("settings.manage", "Solo un administrador puede configurar el buzón de extractos.");
    const payload = await readJsonBody(request);
    if (!payload) return invalidJsonResponse();
    const parsed = mailInboxPayloadSchema.safeParse(payload);
    if (!parsed.success) return jsonError(400, "Revisa los datos del buzón de correo.");
    const saved = await saveMailInboxSettings({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id }, {
      ...parsed.data,
      password: parsed.data.password || undefined,
      processedMailbox: parsed.data.processedMailbox || undefined,
    }, "BANK_STATEMENTS");
    return NextResponse.json(saved);
  } catch (error) {
    return handleRouteError(error, "treasury.statementInbox.update", "No se pudo guardar el buzón de extractos.");
  }
}

export async function DELETE() {
  try {
    const { ctx, user } = await requirePermission("settings.manage", "Solo un administrador puede quitar el buzón de extractos.");
    await deleteMailInboxSettings({ tenantId: ctx.tenant.id, companyId: ctx.company.id, actorUserId: user.id }, "BANK_STATEMENTS");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return handleRouteError(error, "treasury.statementInbox.delete", "No se pudo quitar el buzón de extractos.");
  }
}
