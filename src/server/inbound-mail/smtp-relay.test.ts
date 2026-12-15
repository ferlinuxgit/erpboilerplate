import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import nodemailer from "nodemailer";
import { afterEach, describe, expect, it } from "vitest";

import { generateInboundToken, INBOUND_HEADERS, verifyInboundSignature } from "@/lib/inbound-mail";
import { createInboundSmtpServer } from "@/server/inbound-mail/smtp-relay";

const SECRET = "s".repeat(40);
const DOMAIN = "in.norpie.com";
const known = `gastos-${generateInboundToken()}@${DOMAIN}`;

type Call = { path: string; body: Buffer; validSignature: boolean };

/** App simulada: sabe qué direcciones existen y qué responde al entregar. */
function fakeApp(options: { deliverStatus?: number; down?: boolean } = {}) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
    if (options.down) throw new Error("ECONNREFUSED");
    const url = new URL(String(input));
    const path = `${url.pathname}${url.search}`;
    const body = Buffer.from(init?.body as Uint8Array | string);
    const headers = new Headers(init?.headers);
    const validSignature = verifyInboundSignature({ secret: SECRET, timestamp: headers.get(INBOUND_HEADERS.timestamp), signature: headers.get(INBOUND_HEADERS.signature), path, body });
    calls.push({ path, body, validSignature });
    if (url.pathname.endsWith("/recipient")) {
      const { recipient } = JSON.parse(body.toString()) as { recipient: string };
      return new Response("{}", { status: recipient === known ? 200 : 404 });
    }
    return new Response("{}", { status: options.deliverStatus ?? 200 });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

let server: ReturnType<typeof createInboundSmtpServer> | null = null;

async function start(app: ReturnType<typeof fakeApp>, maxBytes = 1024 * 1024, tls?: { key: Buffer; cert: Buffer }) {
  server = createInboundSmtpServer({ appUrl: "https://norpie.test", secret: SECRET, domain: DOMAIN, hostname: "mx.norpie.test", maxBytes, fetch: app.fetchImpl, tls });
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const { port } = server.server.address() as AddressInfo;
  return nodemailer.createTransport({ host: "127.0.0.1", port, secure: false, ignoreTLS: true, tls: { rejectUnauthorized: false } });
}

afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

const message = (to: string) => ({
  from: "proveedor@ejemplo.es",
  to,
  subject: "Factura 123",
  text: "Adjunto la factura",
  attachments: [{ filename: "factura.pdf", content: Buffer.from("%PDF-1.4 prueba"), contentType: "application/pdf" }],
});

describe("servicio SMTP de correo entrante", () => {
  it("entrega a la app, firmado, el correo a una dirección que existe", async () => {
    const app = fakeApp();
    const transport = await start(app);
    const info = await transport.sendMail(message(known));
    expect(info.accepted).toEqual([known]);
    const delivery = app.calls.find((call) => call.path.startsWith("/api/inbound-mail/message"));
    expect(delivery?.validSignature).toBe(true);
    expect(delivery?.path).toContain(`recipient=${encodeURIComponent(known)}`);
    expect(delivery?.path).toContain("sender=proveedor%40ejemplo.es");
    expect(delivery?.body.toString()).toContain("Subject: Factura 123");
    expect(delivery?.body.toString()).toContain("factura.pdf");
  });

  it("rechaza en RCPT las direcciones que no existen o de otro dominio", async () => {
    const app = fakeApp();
    const transport = await start(app);
    await expect(transport.sendMail(message(`gastos-${generateInboundToken()}@${DOMAIN}`))).rejects.toMatchObject({ responseCode: 550 });
    await expect(transport.sendMail(message("alguien@otro.com"))).rejects.toMatchObject({ responseCode: 550 });
    expect(app.calls.some((call) => call.path.startsWith("/api/inbound-mail/message"))).toBe(false);
  });

  it("si la app no responde contesta con error temporal (el origen reintenta)", async () => {
    const transport = await start(fakeApp({ down: true }));
    await expect(transport.sendMail(message(known))).rejects.toMatchObject({ responseCode: 451 });
  });

  it("si la app falla al procesar, error temporal para no perder el correo", async () => {
    const transport = await start(fakeApp({ deliverStatus: 500 }));
    await expect(transport.sendMail(message(known))).rejects.toMatchObject({ responseCode: 451 });
  });

  it("con certificado ofrece STARTTLS y entrega el correo cifrado", async () => {
    const dir = mkdtempSync(join(tmpdir(), "inbound-tls-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=mx.norpie.test", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
    const app = fakeApp();
    await start(app, 1024 * 1024, { key: readFileSync(join(dir, "key.pem")), cert: readFileSync(join(dir, "cert.pem")) });
    const { port } = server!.server.address() as AddressInfo;
    // requireTLS: si el servidor no ofreciera STARTTLS, el envío fallaría.
    const transport = nodemailer.createTransport({ host: "127.0.0.1", port, secure: false, requireTLS: true, tls: { rejectUnauthorized: false } });
    const info = await transport.sendMail(message(known));
    expect(info.accepted).toEqual([known]);
    expect(app.calls.some((call) => call.path.startsWith("/api/inbound-mail/message"))).toBe(true);
  });

  it("rechaza correos más grandes que el límite", async () => {
    const app = fakeApp();
    const transport = await start(app, 2048);
    await expect(transport.sendMail({ ...message(known), attachments: [{ filename: "grande.pdf", content: Buffer.alloc(8192, 1) }] })).rejects.toMatchObject({ responseCode: 552 });
  });
});
