import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";
import { resolveInboundRecipient } from "@/server/inbound-mail/service";

import { inboundAuthError } from "../auth";

/**
 * ¿Existe esta dirección? El servicio SMTP lo pregunta en `RCPT TO` para rechazar en el momento el
 * correo a direcciones inexistentes (sin aceptarlo y devolverlo después). Firmado con HMAC.
 */
export async function POST(request: Request) {
  const body = await request.text();
  const authError = inboundAuthError(request, body);
  if (authError) return authError;
  try {
    const { recipient } = JSON.parse(body) as { recipient?: unknown };
    if (typeof recipient !== "string" || recipient.length > 320) return NextResponse.json({ accept: false }, { status: 400 });
    const resolved = await resolveInboundRecipient(recipient);
    return NextResponse.json({ accept: Boolean(resolved) }, { status: resolved ? 200 : 404 });
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, "inbound_mail.recipient_failed");
    return NextResponse.json({ message: "Error temporal." }, { status: 500 });
  }
}
