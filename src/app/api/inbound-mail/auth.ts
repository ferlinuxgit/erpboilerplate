import { NextResponse } from "next/server";

import { getInboundMailConfig, INBOUND_HEADERS, verifyInboundSignature } from "@/lib/inbound-mail";

/**
 * Comprueba la firma HMAC del servicio SMTP. Devuelve la respuesta de error, o null si es válida.
 * Sin correo entrante configurado responde 503 (el servicio SMTP lo trata como error temporal).
 */
export function inboundAuthError(request: Request, body: Buffer | string) {
  const config = getInboundMailConfig();
  if (!config) return NextResponse.json({ message: "Correo entrante no configurado." }, { status: 503 });
  const url = new URL(request.url);
  const valid = verifyInboundSignature({
    secret: config.secret,
    timestamp: request.headers.get(INBOUND_HEADERS.timestamp),
    signature: request.headers.get(INBOUND_HEADERS.signature),
    path: `${url.pathname}${url.search}`,
    body,
  });
  return valid ? null : NextResponse.json({ message: "Firma no válida." }, { status: 401 });
}
