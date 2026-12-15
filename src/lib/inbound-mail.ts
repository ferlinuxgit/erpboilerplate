import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Correo entrante en direcciones propias de la plataforma (p. ej. `gastos-k7m2p9x4qd@in.norpie.com`).
 *
 * Un servicio SMTP aparte (`scripts/inbound-mail-server.ts`) recibe el correo y lo entrega a la app
 * por HTTPS firmado con HMAC (`INBOUND_MAIL_SECRET`). Este módulo es común a los dos: no toca la base
 * de datos ni importa nada de Next, para que el servicio SMTP se empaquete solo con lo imprescindible.
 */

export type InboundMailKind = "EXPENSES" | "BANK_STATEMENTS";

/** Prefijo legible de la dirección según el tipo (la parte que identifica es el token). */
export const INBOUND_PREFIXES: Record<InboundMailKind, string> = {
  EXPENSES: "gastos",
  BANK_STATEMENTS: "extractos",
};

const TOKEN_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"; // sin 0/o/1/l para dictarlo sin errores
const TOKEN_LENGTH = 12;
/** Margen de reloj aceptado entre el servicio SMTP y la app. */
export const SIGNATURE_MAX_SKEW_SECONDS = 300;

export type InboundMailConfig = { domain: string; secret: string };

/** Configuración del correo entrante, o null si no está activado (`INBOUND_MAIL_DOMAIN` + `INBOUND_MAIL_SECRET`). */
export function getInboundMailConfig(env: Record<string, string | undefined> = process.env): InboundMailConfig | null {
  const domain = env.INBOUND_MAIL_DOMAIN?.trim().toLowerCase().replace(/^@/, "");
  const secret = env.INBOUND_MAIL_SECRET?.trim();
  if (!domain || !secret || secret.length < 32 || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return null;
  return { domain, secret };
}

/** Token aleatorio (≈ 60 bits): imposible de adivinar, corto para copiarlo. */
export function generateInboundToken() {
  const bytes = randomBytes(TOKEN_LENGTH);
  let token = "";
  for (const byte of bytes) token += TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length];
  return token;
}

export function formatInboundAddress(kind: InboundMailKind, token: string, domain: string) {
  return `${INBOUND_PREFIXES[kind]}-${token}@${domain}`;
}

/**
 * Lee una dirección de destino: devuelve tipo y token si es del dominio configurado y tiene la
 * forma `<prefijo>-<token>` (admite `+etiqueta` y mayúsculas, como hace cualquier buzón).
 */
export function parseInboundAddress(address: string, domain: string): { kind: InboundMailKind; token: string } | null {
  const normalized = address.trim().toLowerCase().replace(/^<|>$/g, "");
  const at = normalized.lastIndexOf("@");
  if (at <= 0 || normalized.slice(at + 1) !== domain.toLowerCase()) return null;
  const local = normalized.slice(0, at).split("+")[0];
  for (const [kind, prefix] of Object.entries(INBOUND_PREFIXES) as Array<[InboundMailKind, string]>) {
    if (!local.startsWith(`${prefix}-`)) continue;
    const token = local.slice(prefix.length + 1);
    if (token.length === TOKEN_LENGTH && [...token].every((char) => TOKEN_ALPHABET.includes(char))) return { kind, token };
  }
  return null;
}

/**
 * Firma de una petición del servicio SMTP: HMAC-SHA256 de `timestamp.ruta.sha256(cuerpo)`. La ruta
 * incluye la query (destinatario y remitente), así que tampoco se pueden cambiar sin invalidarla.
 */
export function signInboundRequest(secret: string, timestamp: number, path: string, body: Buffer | string) {
  const digest = createHash("sha256").update(body).digest("hex");
  return createHmac("sha256", secret).update(`${timestamp}.${path}.${digest}`).digest("hex");
}

export function verifyInboundSignature(input: { secret: string; timestamp: string | null; signature: string | null; path: string; body: Buffer | string; now?: number }) {
  const timestamp = Number(input.timestamp);
  if (!input.signature || !Number.isInteger(timestamp)) return false;
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  if (Math.abs(now - timestamp) > SIGNATURE_MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(signInboundRequest(input.secret, timestamp, input.path, input.body), "hex");
  const received = Buffer.from(input.signature.replace(/^sha256=/, ""), "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export const INBOUND_HEADERS = {
  timestamp: "x-inbound-timestamp",
  signature: "x-inbound-signature",
} as const;

/** Rutas de la app a las que llama el servicio SMTP. */
export const INBOUND_PATHS = {
  recipient: "/api/inbound-mail/recipient",
  message: "/api/inbound-mail/message",
} as const;

/** Ruta firmada de una petición (con la query ordenada tal cual se envía). */
export function inboundRequestPath(base: string, query: Record<string, string>) {
  const params = new URLSearchParams(query);
  const search = params.toString();
  return search ? `${base}?${search}` : base;
}
