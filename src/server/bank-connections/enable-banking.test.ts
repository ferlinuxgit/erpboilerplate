import { createVerify, generateKeyPairSync } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { getBankConnectionsConfig, isBankConnectionsEnabledFor, readPrivateKey } from "@/lib/bank-connections-config";
import { EnableBankingClient, EnableBankingError, signEnableBankingJwt } from "@/server/bank-connections/enable-banking";
import { mapEnableBankingTransactions } from "@/server/bank-connections/mapping";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const config = { applicationId: "app-123", privateKey, baseUrl: "https://eb.test" };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

/** fetch simulado: responde con la función de la primera ruta que encaje (nunca sale a la red). */
function fakeFetch(handler: (path: string, init?: RequestInit) => Response) {
  const calls: Array<{ path: string; init?: RequestInit }> = [];
  const impl = vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.replace(config.baseUrl, "");
    calls.push({ path, init });
    return handler(path, init);
  });
  return { impl, calls };
}

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

describe("Enable Banking client", () => {
  it("signs an RS256 application JWT with the expected header and claims", () => {
    const token = signEnableBankingJwt(config, 1_700_000_000_000);
    const [header, payload, signature] = token.split(".");
    expect(decodePart(header)).toEqual({ typ: "JWT", alg: "RS256", kid: "app-123" });
    expect(decodePart(payload)).toEqual({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat: 1_700_000_000, exp: 1_700_003_600 });
    const verifier = createVerify("RSA-SHA256");
    verifier.update(`${header}.${payload}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("lists banks of a country and starts the authorization with the consent window", async () => {
    const { impl, calls } = fakeFetch((path) => (path.startsWith("/aspsps")
      ? json({ aspsps: [{ name: "Banco Santander", country: "ES", psu_types: ["business", "personal"], maximum_consent_validity: 15552000 }] })
      : json({ url: "https://bank.test/consent", authorization_id: "auth-1" })));
    const client = new EnableBankingClient(config, { fetchImpl: impl, now: () => Date.UTC(2026, 11, 10) });
    const aspsps = await client.listAspsps("es");
    expect(aspsps[0].name).toBe("Banco Santander");
    expect(calls[0].path).toBe("/aspsps?country=ES&service=AIS");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);

    const auth = await client.startAuthorization({ aspspName: "Banco Santander", country: "ES", validUntil: new Date(Date.UTC(2027, 5, 8)), redirectUrl: "https://erp.test/treasury/bank-connections/callback", state: "conn-1.123", psuType: "business" });
    expect(auth.url).toBe("https://bank.test/consent");
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      access: { valid_until: "2027-06-08T00:00:00.000Z", balances: true, transactions: true },
      aspsp: { name: "Banco Santander", country: "ES" },
      state: "conn-1.123",
      redirect_url: "https://erp.test/treasury/bank-connections/callback",
      psu_type: "business",
      language: "es",
    });
  });

  it("follows continuation keys (including empty pages) when reading transactions", async () => {
    const pages: Record<string, unknown> = {
      "": { transactions: [{ entry_reference: "a", transaction_amount: { amount: "1.00", currency: "EUR" }, credit_debit_indicator: "CRDT", status: "BOOK", booking_date: "2026-12-01" }], continuation_key: "k1" },
      k1: { transactions: [], continuation_key: "k2" },
      k2: { transactions: [{ entry_reference: "b", transaction_amount: { amount: "2.00", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-12-02" }], continuation_key: null },
    };
    const { impl, calls } = fakeFetch((path) => json(pages[new URL(`https://x${path}`).searchParams.get("continuation_key") ?? ""]));
    const client = new EnableBankingClient(config, { fetchImpl: impl });
    const transactions = await client.getTransactions("acc-uid", "2026-11-01");
    expect(transactions.map((transaction) => transaction.entry_reference)).toEqual(["a", "b"]);
    expect(calls.map((call) => call.path)).toEqual([
      "/accounts/acc-uid/transactions?date_from=2026-11-01",
      "/accounts/acc-uid/transactions?date_from=2026-11-01&continuation_key=k1",
      "/accounts/acc-uid/transactions?date_from=2026-11-01&continuation_key=k2",
    ]);
  });

  it("classifies expired sessions and bank rate limits", async () => {
    const { impl } = fakeFetch(() => json({ message: "Session expired", code: 401, error: "EXPIRED_SESSION" }, 401));
    const client = new EnableBankingClient(config, { fetchImpl: impl });
    const error = await client.getTransactions("acc").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(EnableBankingError);
    expect((error as EnableBankingError).consentExpired).toBe(true);
    expect((error as EnableBankingError).rateLimited).toBe(false);
    expect(new EnableBankingError(429, "ASPSP_RATE_LIMIT_EXCEEDED", "limit").rateLimited).toBe(true);
    expect(new EnableBankingError(401, "UNAUTHORIZED_ACCESS", "bad jwt").consentExpired).toBe(false);
  });
});

describe("Enable Banking transaction mapping", () => {
  it("signs amounts from credit_debit_indicator, keeps only booked EUR movements and dedupes by entry_reference", () => {
    const { movements, skipped } = mapEnableBankingTransactions([
      { entry_reference: "ref-1", transaction_amount: { amount: "42.30", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-12-01", value_date: "2026-12-02", creditor: { name: "Iberdrola" }, remittance_information: ["Recibo luz noviembre"], balance_after_transaction: { amount: "957.70", currency: "EUR" } },
      { entry_reference: "ref-2", transaction_amount: { amount: "1210.00", currency: "EUR" }, credit_debit_indicator: "CRDT", status: "BOOK", booking_date: "2026-12-03", debtor: { name: "Cliente SL" }, remittance_information: ["Factura F-2026-0042"] },
      { entry_reference: "ref-3", transaction_amount: { amount: "-15.00", currency: "EUR" }, status: "BOOK", booking_date: "2026-12-04" },
      { transaction_amount: { amount: "10.00", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "PDNG", booking_date: "2026-12-05" },
      { transaction_amount: { amount: "10.00", currency: "USD" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-12-05" },
    ]);
    expect(skipped).toBe(2);
    expect(movements.map((movement) => [movement.amount, movement.reference, movement.description])).toEqual([
      [-42.3, "ref-1", "Iberdrola · Recibo luz noviembre"],
      [1210, "ref-2", "Cliente SL · Factura F-2026-0042"],
      [-15, "ref-3", "Movimiento bancario"],
    ]);
    expect(movements[0]).toMatchObject({ postedAt: new Date("2026-12-01T00:00:00.000Z"), valueDate: new Date("2026-12-02T00:00:00.000Z"), balanceAfter: 957.7 });
  });

  it("builds a stable fingerprint when the bank gives no entry_reference", () => {
    const transaction = { transaction_amount: { amount: "5.00", currency: "EUR" }, credit_debit_indicator: "DBIT", status: "BOOK", booking_date: "2026-12-01", remittance_information: ["Comisión"] };
    const first = mapEnableBankingTransactions([transaction]).movements[0].reference;
    expect(first).toMatch(/^eb:[0-9a-f]{32}$/);
    expect(mapEnableBankingTransactions([{ ...transaction }]).movements[0].reference).toBe(first);
  });
});

describe("provider configuration", () => {
  it("prefers Enable Banking for new connections and reads the key as PEM, escaped PEM or base64", () => {
    const escaped = privateKey.replace(/\n/g, "\\n");
    expect(readPrivateKey(escaped)).toBe(privateKey.trim());
    expect(readPrivateKey(Buffer.from(privateKey).toString("base64"))).toBe(privateKey.trim());
    expect(readPrivateKey("not-a-key")).toBe("");

    const base = { JWT_SECRET: "x".repeat(32), APP_URL: "https://erp.test" };
    const both = getBankConnectionsConfig({ ...base, GOCARDLESS_SECRET_ID: "id", GOCARDLESS_SECRET_KEY: "key", ENABLE_BANKING_APPLICATION_ID: "app", ENABLE_BANKING_PRIVATE_KEY: escaped });
    expect(both?.defaultProvider).toBe("ENABLE_BANKING");
    expect(both?.enableBanking).toMatchObject({ applicationId: "app", baseUrl: "https://api.enablebanking.com" });
    expect(getBankConnectionsConfig({ ...base, GOCARDLESS_SECRET_ID: "id", GOCARDLESS_SECRET_KEY: "key", ENABLE_BANKING_APPLICATION_ID: "app", ENABLE_BANKING_PRIVATE_KEY: escaped, BANK_CONNECTIONS_PROVIDER: "gocardless" })?.defaultProvider).toBe("GOCARDLESS");
    expect(getBankConnectionsConfig({ ...base, ENABLE_BANKING_APPLICATION_ID: "app" })).toBeNull();
  });

  it("limits the connection to the allowed emails when a list is configured", () => {
    const env = { JWT_SECRET: "x".repeat(32), GOCARDLESS_SECRET_ID: "id", GOCARDLESS_SECRET_KEY: "key" };
    expect(isBankConnectionsEnabledFor("cualquiera@empresa.es", env)).toBe(true);
    const limited = { ...env, BANK_CONNECTIONS_ALLOWED_EMAILS: " Yo@Correo.es, otro@correo.es " };
    expect(isBankConnectionsEnabledFor("yo@correo.es", limited)).toBe(true);
    expect(isBankConnectionsEnabledFor("YO@correo.es", limited)).toBe(true);
    expect(isBankConnectionsEnabledFor("cualquiera@empresa.es", limited)).toBe(false);
    expect(isBankConnectionsEnabledFor(null, limited)).toBe(false);
    expect(isBankConnectionsEnabledFor("yo@correo.es", { BANK_CONNECTIONS_ALLOWED_EMAILS: "yo@correo.es" })).toBe(false);
  });
});
