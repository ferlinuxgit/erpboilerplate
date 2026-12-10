import { createSign } from "node:crypto";

import type { EnableBankingConfig } from "@/lib/bank-connections-config";
import { BankProviderError } from "@/server/bank-connections/provider-error";

/*
 * Cliente HTTP mínimo de la API de Enable Banking (solo lectura de cuentas, AIS).
 * - Cada petición lleva un JWT RS256 firmado con la clave privada de la aplicación
 *   (cabecera kid = id de la aplicación; caduca en 1 h, el máximo admitido es 24 h).
 * - Flujo: POST /auth → el usuario da el permiso en su banco → vuelve con ?code&state →
 *   POST /sessions {code} → sesión con sus cuentas → GET /accounts/{uid}/transactions.
 * - `fetchImpl` permite simular todas las llamadas en las pruebas (nunca se llama a la API real).
 */

export type PsuType = "business" | "personal";

export type EnableBankingAspsp = {
  name: string;
  country: string;
  logo?: string | null;
  bic?: string | null;
  psu_types?: PsuType[];
  /** Duración máxima del consentimiento, en segundos. */
  maximum_consent_validity?: number | null;
  beta?: boolean;
};

export type EnableBankingAccount = {
  uid: string;
  account_id?: { iban?: string | null } | null;
  name?: string | null;
  details?: string | null;
  product?: string | null;
  currency?: string | null;
};

export type EnableBankingSession = {
  session_id: string;
  accounts: EnableBankingAccount[];
  aspsp?: { name: string; country: string };
  psu_type?: PsuType;
  access?: { valid_until?: string };
};

export type EnableBankingAmount = { amount: string; currency?: string | null };

export type EnableBankingTransaction = {
  entry_reference?: string | null;
  transaction_id?: string | null;
  transaction_amount: EnableBankingAmount;
  credit_debit_indicator?: "CRDT" | "DBIT" | string | null;
  status?: string | null;
  booking_date?: string | null;
  value_date?: string | null;
  transaction_date?: string | null;
  creditor?: { name?: string | null } | null;
  debtor?: { name?: string | null } | null;
  remittance_information?: string[] | null;
  bank_transaction_code?: { description?: string | null } | null;
  balance_after_transaction?: EnableBankingAmount | null;
  reference_number?: string | null;
  note?: string | null;
};

const CONSENT_ERRORS = new Set(["EXPIRED_SESSION", "REVOKED_SESSION", "CLOSED_SESSION", "SESSION_DOES_NOT_EXIST", "WRONG_SESSION_STATUS", "ASPSP_ACCOUNT_NOT_ACCESSIBLE"]);

export class EnableBankingError extends BankProviderError {
  /** Código de error de Enable Banking (p. ej. EXPIRED_SESSION). */
  readonly code: string | null;

  constructor(status: number, code: string | null, detail: string) {
    super("Enable Banking", status, code ? `${code} · ${detail}` : detail);
    this.name = "EnableBankingError";
    this.code = code;
  }

  get consentExpired() {
    return Boolean(this.code && CONSENT_ERRORS.has(this.code));
  }

  get rateLimited() {
    return this.status === 429 || this.code === "ASPSP_RATE_LIMIT_EXCEEDED";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function base64url(value: string | Buffer) {
  return Buffer.from(value).toString("base64url");
}

/** JWT de la aplicación (RS256). */
export function signEnableBankingJwt(config: Pick<EnableBankingConfig, "applicationId" | "privateKey">, nowMs: number, ttlSeconds = 3600) {
  const iat = Math.floor(nowMs / 1000);
  const header = base64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: config.applicationId }));
  const payload = base64url(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + ttlSeconds }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  return `${header}.${payload}.${signer.sign(config.privateKey).toString("base64url")}`;
}

/** Máximo de páginas por consulta de movimientos (salvaguarda frente a bucles del banco). */
const MAX_TRANSACTION_PAGES = 50;

export class EnableBankingClient {
  private readonly config: EnableBankingConfig;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private token: { value: string; expiresAt: number } | null = null;

  constructor(config: EnableBankingConfig, options: { fetchImpl?: FetchLike; now?: () => number } = {}) {
    this.config = config;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => Date.now());
  }

  private bearer() {
    const now = this.now();
    if (!this.token || this.token.expiresAt - 60_000 < now) {
      this.token = { value: signEnableBankingJwt(this.config, now), expiresAt: now + 3_600_000 };
    }
    return this.token.value;
  }

  private async call<T>(path: string, init: RequestInit = {}) {
    const headers: Record<string, string> = { Accept: "application/json", Authorization: `Bearer ${this.bearer()}` };
    if (init.body) headers["Content-Type"] = "application/json";
    const response = await this.fetchImpl(`${this.config.baseUrl}${path}`, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(30_000) });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (!response.ok) {
      const record = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
      const code = typeof record.error === "string" ? record.error : null;
      const detail = typeof record.message === "string" ? record.message : response.statusText || "Error";
      throw new EnableBankingError(response.status, code, detail);
    }
    return body as T;
  }

  async listAspsps(country = "ES") {
    const response = await this.call<{ aspsps: EnableBankingAspsp[] }>(`/aspsps?country=${encodeURIComponent(country.toUpperCase())}&service=AIS`);
    return response.aspsps ?? [];
  }

  startAuthorization(input: { aspspName: string; country: string; validUntil: Date; redirectUrl: string; state: string; psuType: PsuType }) {
    return this.call<{ url: string; authorization_id?: string }>("/auth", {
      method: "POST",
      body: JSON.stringify({
        access: { valid_until: input.validUntil.toISOString(), balances: true, transactions: true },
        aspsp: { name: input.aspspName, country: input.country },
        state: input.state,
        redirect_url: input.redirectUrl,
        psu_type: input.psuType,
        language: "es",
      }),
    });
  }

  createSession(code: string) {
    return this.call<EnableBankingSession>("/sessions", { method: "POST", body: JSON.stringify({ code }) });
  }

  deleteSession(sessionId: string) {
    return this.call<unknown>(`/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
  }

  /** Movimientos desde `dateFrom` (AAAA-MM-DD), siguiendo todas las páginas (`continuation_key`). */
  async getTransactions(accountUid: string, dateFrom?: string) {
    const transactions: EnableBankingTransaction[] = [];
    let continuationKey: string | null = null;
    for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
      const query = new URLSearchParams();
      if (dateFrom) query.set("date_from", dateFrom);
      if (continuationKey) query.set("continuation_key", continuationKey);
      const suffix = query.toString() ? `?${query.toString()}` : "";
      const response: { transactions?: EnableBankingTransaction[]; continuation_key?: string | null } = await this.call(`/accounts/${encodeURIComponent(accountUid)}/transactions${suffix}`);
      transactions.push(...(response.transactions ?? []));
      continuationKey = response.continuation_key ?? null;
      // Puede llegar una página vacía con continuation_key: hay que seguir pidiendo.
      if (!continuationKey) break;
    }
    return transactions;
  }
}
