import { SMTPServer, type SMTPServerOptions } from "smtp-server";

import { INBOUND_HEADERS, INBOUND_PATHS, inboundRequestPath, parseInboundAddress, signInboundRequest } from "@/lib/inbound-mail";

/**
 * Servicio SMTP de correo entrante: recibe en el puerto 25 (vía mapeo a `port`) el correo para
 * `*@INBOUND_MAIL_DOMAIN` y lo entrega a la app por HTTPS firmado con HMAC. No guarda nada ni toca la
 * base de datos: si la app no responde, contesta con un error temporal (4xx) y el servidor de origen
 * reintenta más tarde, como hace cualquier servidor de correo.
 *
 * Importa solo `@/lib/inbound-mail` y `smtp-server`, para empaquetarse en una imagen mínima.
 */

export type RelayLogger = { info: (message: string, data?: Record<string, unknown>) => void; warn: (message: string, data?: Record<string, unknown>) => void };

export type RelayConfig = {
  /** URL de la app (https://norpie.com). */
  appUrl: string;
  secret: string;
  domain: string;
  /** Nombre del servidor en el saludo SMTP (mx.norpie.com). */
  hostname: string;
  maxBytes: number;
  maxRecipients?: number;
  /** Conexiones por IP y minuto. */
  maxConnectionsPerMinute?: number;
  tls?: { key: Buffer; cert: Buffer };
  fetch?: typeof fetch;
  logger?: RelayLogger;
  now?: () => number;
};

type SmtpError = Error & { responseCode?: number };

function smtpError(code: number, message: string): SmtpError {
  const error: SmtpError = new Error(message);
  error.responseCode = code;
  return error;
}

const silentLogger: RelayLogger = { info: () => undefined, warn: () => undefined };

export function createInboundSmtpServer(config: RelayConfig) {
  const doFetch = config.fetch ?? fetch;
  const log = config.logger ?? silentLogger;
  const now = config.now ?? Date.now;
  const maxRecipients = config.maxRecipients ?? 10;
  const maxPerMinute = config.maxConnectionsPerMinute ?? 30;
  const connections = new Map<string, { windowStart: number; count: number }>();
  const recipientCache = new Map<string, { accept: boolean; expires: number }>();

  async function signedPost(path: string, body: Buffer | string, contentType: string) {
    const timestamp = Math.floor(now() / 1000);
    return doFetch(new URL(path, config.appUrl), {
      method: "POST",
      headers: {
        "content-type": contentType,
        [INBOUND_HEADERS.timestamp]: String(timestamp),
        [INBOUND_HEADERS.signature]: signInboundRequest(config.secret, timestamp, path, body),
      },
      body: typeof body === "string" ? body : new Uint8Array(body),
      signal: AbortSignal.timeout(120_000),
    });
  }

  /** true = existe, false = no existe, null = la app no responde (error temporal). */
  async function recipientExists(address: string): Promise<boolean | null> {
    const cached = recipientCache.get(address);
    if (cached && cached.expires > now()) return cached.accept;
    try {
      const response = await signedPost(INBOUND_PATHS.recipient, JSON.stringify({ recipient: address }), "application/json");
      if (response.status !== 200 && response.status !== 404) {
        log.warn("recipient check failed", { status: response.status });
        return null;
      }
      const accept = response.status === 200;
      recipientCache.set(address, { accept, expires: now() + (accept ? 60_000 : 15_000) });
      return accept;
    } catch (error) {
      log.warn("recipient check unreachable", { error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  }

  async function deliver(recipient: string, sender: string | null, raw: Buffer) {
    const path = inboundRequestPath(INBOUND_PATHS.message, sender ? { recipient, sender } : { recipient });
    try {
      const response = await signedPost(path, raw, "message/rfc822");
      return response.status;
    } catch (error) {
      log.warn("delivery unreachable", { error: error instanceof Error ? error.message : String(error) });
      return 0;
    }
  }

  const options: SMTPServerOptions = {
    name: config.hostname,
    banner: "Norpie inbound mail",
    authOptional: true,
    disabledCommands: config.tls ? ["AUTH"] : ["AUTH", "STARTTLS"],
    hideSTARTTLS: !config.tls,
    ...(config.tls ? { key: config.tls.key, cert: config.tls.cert } : {}),
    size: config.maxBytes,
    maxClients: 50,
    socketTimeout: 60_000,
    closeTimeout: 30_000,
    logger: false,

    onConnect(session, callback) {
      const ip = session.remoteAddress;
      const entry = connections.get(ip);
      const current = now();
      if (!entry || current - entry.windowStart > 60_000) {
        connections.set(ip, { windowStart: current, count: 1 });
        if (connections.size > 10_000) connections.clear();
        return callback();
      }
      entry.count += 1;
      if (entry.count > maxPerMinute) return callback(smtpError(421, "Too many connections, try again later"));
      return callback();
    },

    onMailFrom(address, _session, callback) {
      const args = address.args ? (address.args as Record<string, string>) : {};
      const declared = Number(args.SIZE ?? 0);
      if (declared > config.maxBytes) return callback(smtpError(552, "Message exceeds the maximum size"));
      return callback();
    },

    onRcptTo(address, session, callback) {
      if (session.envelope.rcptTo.length >= maxRecipients) return callback(smtpError(452, "Too many recipients"));
      const recipient = address.address.toLowerCase();
      if (!parseInboundAddress(recipient, config.domain)) return callback(smtpError(550, "5.1.1 No such user here"));
      void recipientExists(recipient).then((exists) => {
        if (exists === null) return callback(smtpError(451, "4.3.0 Temporary failure, try again later"));
        if (!exists) return callback(smtpError(550, "5.1.1 No such user here"));
        return callback();
      });
    },

    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", (error) => callback(error));
      stream.on("end", () => {
        if ((stream as typeof stream & { sizeExceeded?: boolean }).sizeExceeded) {
          return callback(smtpError(552, "Message exceeds the maximum size"));
        }
        const raw = Buffer.concat(chunks);
        const sender = session.envelope.mailFrom ? session.envelope.mailFrom.address || null : null;
        const recipients = session.envelope.rcptTo.map((rcpt) => rcpt.address.toLowerCase());
        void (async () => {
          let temporaryFailure = false;
          for (const recipient of recipients) {
            const status = await deliver(recipient, sender, raw);
            log.info("delivered", { recipient: recipient.replace(/-[a-z0-9]+@/, "-…@"), status, bytes: raw.byteLength, remote: session.remoteAddress });
            if (status === 413) return callback(smtpError(552, "Message exceeds the maximum size"));
            // 404: la dirección se dio de baja entre RCPT y DATA (se descarta). Cualquier otro fallo
            // (app caída, firma o reloj desajustados…) es temporal: el origen reintenta y no se pierde.
            if (status !== 404 && (status < 200 || status >= 300)) temporaryFailure = true;
          }
          if (temporaryFailure) return callback(smtpError(451, "4.3.0 Temporary failure, try again later"));
          return callback(null, "Message accepted");
        })();
      });
    },
  };

  return new SMTPServer(options);
}
