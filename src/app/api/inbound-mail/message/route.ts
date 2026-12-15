import { NextResponse } from "next/server";

import { logger } from "@/lib/logger";
import { deliverInboundMessage } from "@/server/inbound-mail/service";

import { inboundAuthError } from "../auth";

/** Igual que el límite del servicio SMTP (`INBOUND_MAIL_MAX_BYTES`), con margen. */
const MAX_MESSAGE_BYTES = 40 * 1024 * 1024;

/**
 * Entrega de un correo recibido por el servicio SMTP: el cuerpo es el mensaje en bruto (RFC 822) y
 * la query lleva destinatario y remitente del sobre; todo va firmado con HMAC.
 * 200 aceptado · 404 la dirección no existe (rechazo definitivo) · 5xx error temporal (se reintenta).
 */
export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_MESSAGE_BYTES) return NextResponse.json({ message: "Correo demasiado grande." }, { status: 413 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.byteLength > MAX_MESSAGE_BYTES) return NextResponse.json({ message: "Correo demasiado grande." }, { status: 413 });
  const authError = inboundAuthError(request, raw);
  if (authError) return authError;

  const url = new URL(request.url);
  const recipient = url.searchParams.get("recipient") ?? "";
  const sender = url.searchParams.get("sender") || null;
  try {
    const result = await deliverInboundMessage({ recipient, sender, raw });
    if (result.status === "unknown-recipient") return NextResponse.json({ message: "La dirección no existe." }, { status: 404 });
    return NextResponse.json(result);
  } catch (error) {
    logger.error({ error: error instanceof Error ? error.message : String(error) }, "inbound_mail.message_failed");
    return NextResponse.json({ message: "No se pudo procesar el correo. Se reintentará." }, { status: 500 });
  }
}
