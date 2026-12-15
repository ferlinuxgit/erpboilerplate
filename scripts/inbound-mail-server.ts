import { readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";

import { getInboundMailConfig } from "../src/lib/inbound-mail";
import { createInboundSmtpServer } from "../src/server/inbound-mail/smtp-relay";

/**
 * Servicio de correo entrante (contenedor aparte en Coolify, `Dockerfile.inbound-mail`).
 *
 * Variables: INBOUND_MAIL_DOMAIN (in.norpie.com), INBOUND_MAIL_SECRET (la misma que la app),
 * INBOUND_MAIL_APP_URL (https://norpie.com), INBOUND_MAIL_HOSTNAME (mx.norpie.com),
 * INBOUND_MAIL_PORT (2525; se publica como 25), INBOUND_MAIL_MAX_BYTES (25 MB),
 * INBOUND_MAIL_TLS_KEY_FILE / INBOUND_MAIL_TLS_CERT_FILE (opcional: STARTTLS) y PORT (3000, salud).
 *
 * El certificado se revisa cada 10 minutos: si se renueva se recarga sin cortar el servicio, y si
 * aparece por primera vez el proceso sale para que Docker lo reinicie ya con STARTTLS.
 */

function log(level: "info" | "warn" | "error", message: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ level, time: new Date().toISOString(), service: "inbound-mail", message, ...data }));
}

const config = getInboundMailConfig();
const appUrl = process.env.INBOUND_MAIL_APP_URL?.trim() || process.env.APP_URL?.trim();
if (!config || !appUrl) {
  log("error", "Faltan INBOUND_MAIL_DOMAIN, INBOUND_MAIL_SECRET (≥ 32 caracteres) o INBOUND_MAIL_APP_URL.");
  process.exit(1);
}

const keyFile = process.env.INBOUND_MAIL_TLS_KEY_FILE?.trim();
const certFile = process.env.INBOUND_MAIL_TLS_CERT_FILE?.trim();

/** Certificado y clave, si están configurados y presentes (si no, se recibe sin STARTTLS). */
function readTls() {
  if (!keyFile || !certFile) return null;
  try {
    const key = readFileSync(keyFile);
    const cert = readFileSync(certFile);
    return key.byteLength && cert.byteLength ? { key, cert, version: statSync(certFile).mtimeMs } : null;
  } catch {
    return null;
  }
}

const tls = readTls();
if (keyFile && certFile && !tls) log("warn", "TLS configurado pero sin certificado todavía: se recibe sin STARTTLS", { certFile });
const smtpPort = Number(process.env.INBOUND_MAIL_PORT ?? 2525);
const healthPort = Number(process.env.PORT ?? 3000);

const server = createInboundSmtpServer({
  appUrl,
  secret: config.secret,
  domain: config.domain,
  hostname: process.env.INBOUND_MAIL_HOSTNAME?.trim() || `mx.${config.domain}`,
  maxBytes: Number(process.env.INBOUND_MAIL_MAX_BYTES ?? 25 * 1024 * 1024),
  tls: tls ? { key: tls.key, cert: tls.cert } : undefined,
  logger: { info: (message, data) => log("info", message, data), warn: (message, data) => log("warn", message, data) },
});
server.on("error", (error) => log("warn", "smtp error", { error: error.message }));
server.listen(smtpPort, () => log("info", "SMTP listening", { port: smtpPort, domain: config.domain, tls: Boolean(tls) }));

let tlsVersion = tls?.version ?? null;
if (keyFile && certFile) {
  setInterval(() => {
    const current = readTls();
    if (!current || current.version === tlsVersion) return;
    if (tlsVersion === null) {
      log("info", "certificado disponible: reinicio para activar STARTTLS");
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(0), 10_000).unref();
      return;
    }
    try {
      server.updateSecureContext({ key: current.key, cert: current.cert });
      tlsVersion = current.version;
      log("info", "certificado renovado y recargado");
    } catch (error) {
      log("warn", "no se pudo recargar el certificado", { error: error instanceof Error ? error.message : String(error) });
    }
  }, 10 * 60_000).unref();
}

// Salud para Docker/Coolify: el proceso está vivo y escuchando.
const health = createServer((request, response) => {
  const ok = request.url === "/api/health" || request.url === "/health";
  response.writeHead(ok ? 200 : 404, { "content-type": "application/json" });
  response.end(JSON.stringify({ ok }));
});
health.listen(healthPort, () => log("info", "health listening", { port: healthPort }));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    log("info", "shutting down", { signal });
    health.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  });
}
