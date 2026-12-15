import { describe, expect, it } from "vitest";

import {
  formatInboundAddress,
  generateInboundToken,
  getInboundMailConfig,
  inboundRequestPath,
  parseInboundAddress,
  signInboundRequest,
  verifyInboundSignature,
} from "@/lib/inbound-mail";

const SECRET = "s".repeat(40);

describe("direcciones de correo entrante", () => {
  it("solo se activa con dominio y secreto largo", () => {
    expect(getInboundMailConfig({})).toBeNull();
    expect(getInboundMailConfig({ INBOUND_MAIL_DOMAIN: "in.norpie.com", INBOUND_MAIL_SECRET: "corto" })).toBeNull();
    expect(getInboundMailConfig({ INBOUND_MAIL_DOMAIN: " @In.Norpie.com ", INBOUND_MAIL_SECRET: SECRET })).toEqual({ domain: "in.norpie.com", secret: SECRET });
  });

  it("genera tokens distintos de 12 caracteres sin letras ambiguas", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateInboundToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(token).toMatch(/^[a-km-np-z2-9]{12}$/);
  });

  it("lee la dirección con su tipo y token, con mayúsculas o +etiqueta", () => {
    const token = generateInboundToken();
    const address = formatInboundAddress("EXPENSES", token, "in.norpie.com");
    expect(address).toBe(`gastos-${token}@in.norpie.com`);
    expect(parseInboundAddress(address.toUpperCase(), "in.norpie.com")).toEqual({ kind: "EXPENSES", token });
    expect(parseInboundAddress(`<extractos-${token}+bbva@in.norpie.com>`, "in.norpie.com")).toEqual({ kind: "BANK_STATEMENTS", token });
  });

  it("rechaza otros dominios, prefijos o tokens mal formados", () => {
    const token = generateInboundToken();
    expect(parseInboundAddress(`gastos-${token}@otro.com`, "in.norpie.com")).toBeNull();
    expect(parseInboundAddress(`ventas-${token}@in.norpie.com`, "in.norpie.com")).toBeNull();
    expect(parseInboundAddress("gastos-corto@in.norpie.com", "in.norpie.com")).toBeNull();
    expect(parseInboundAddress("gastos-000000000000@in.norpie.com", "in.norpie.com")).toBeNull();
  });
});

describe("firma HMAC entre el servicio SMTP y la app", () => {
  const now = 1_800_000_000_000;
  const timestamp = Math.floor(now / 1000);
  const path = inboundRequestPath("/api/inbound-mail/message", { recipient: "gastos-x@in.norpie.com", sender: "a@b.es" });

  it("acepta la firma correcta", () => {
    const signature = signInboundRequest(SECRET, timestamp, path, Buffer.from("correo"));
    expect(verifyInboundSignature({ secret: SECRET, timestamp: String(timestamp), signature, path, body: Buffer.from("correo"), now })).toBe(true);
  });

  it("rechaza cuerpo, ruta (destinatario), secreto u hora distintos", () => {
    const signature = signInboundRequest(SECRET, timestamp, path, "correo");
    expect(verifyInboundSignature({ secret: SECRET, timestamp: String(timestamp), signature, path, body: "otro", now })).toBe(false);
    expect(verifyInboundSignature({ secret: SECRET, timestamp: String(timestamp), signature, path: path.replace("gastos-x", "gastos-y"), body: "correo", now })).toBe(false);
    expect(verifyInboundSignature({ secret: "t".repeat(40), timestamp: String(timestamp), signature, path, body: "correo", now })).toBe(false);
    expect(verifyInboundSignature({ secret: SECRET, timestamp: String(timestamp), signature, path, body: "correo", now: now + 600_000 })).toBe(false);
    expect(verifyInboundSignature({ secret: SECRET, timestamp: null, signature, path, body: "correo", now })).toBe(false);
    expect(verifyInboundSignature({ secret: SECRET, timestamp: String(timestamp), signature: "zz", path, body: "correo", now })).toBe(false);
  });
});
