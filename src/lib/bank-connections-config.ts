/**
 * Configuración de la conexión bancaria PSD2. Hay dos agregadores posibles:
 * - Enable Banking (ENABLE_BANKING_APPLICATION_ID + ENABLE_BANKING_PRIVATE_KEY).
 * - GoCardless Bank Account Data, antes Nordigen (GOCARDLESS_SECRET_ID + GOCARDLESS_SECRET_KEY);
 *   ya no admite altas nuevas, se mantiene para quien tenga cuenta.
 * Solo servidor: los secretos nunca se exponen al cliente. Sin ninguno configurado la
 * funcionalidad queda oculta (se explica cómo activarla). Las conexiones nuevas usan Enable Banking
 * si está configurado (o el que fije BANK_CONNECTIONS_PROVIDER); cada conexión existente sigue con
 * el proveedor con el que se creó.
 *
 * BANK_CONNECTIONS_ALLOWED_EMAILS (correos separados por comas) limita la conexión PSD2 a esos
 * usuarios, p. ej. mientras el agregador está en modo restringido (solo cuentas propias vinculadas).
 * Vacío = disponible para todos.
 */

export const GOCARDLESS_DEFAULT_BASE_URL = "https://bankaccountdata.gocardless.com/api/v2";
export const ENABLE_BANKING_DEFAULT_BASE_URL = "https://api.enablebanking.com";
export const DEFAULT_BANK_SYNC_INTERVAL_HOURS = 6;

export type BankProviderId = "GOCARDLESS" | "ENABLE_BANKING";

export type GoCardlessConfig = { secretId: string; secretKey: string; baseUrl: string };
export type EnableBankingConfig = { applicationId: string; privateKey: string; baseUrl: string };

export type BankConnectionsConfig = {
  /** Proveedor de las conexiones nuevas. */
  defaultProvider: BankProviderId;
  gocardless: GoCardlessConfig | null;
  enableBanking: EnableBankingConfig | null;
  /** Clave (texto) de la que se deriva la de cifrado de los identificadores guardados. */
  encryptionSecret: string;
  appUrl: string;
  syncIntervalHours: number;
  /** Usuarios (correo en minúsculas) que pueden usar la conexión; null = todos. */
  allowedEmails: string[] | null;
};

export function parseAllowedEmails(raw: string | undefined) {
  const emails = (raw ?? "").split(/[\s,;]+/).map((entry) => entry.trim().toLowerCase()).filter((entry) => entry.includes("@"));
  return emails.length > 0 ? [...new Set(emails)] : null;
}

export function bankSyncIntervalHours(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.BANK_SYNC_INTERVAL_HOURS ?? DEFAULT_BANK_SYNC_INTERVAL_HOURS);
  // Muchos bancos permiten 4 consultas de movimientos al día por cuenta sin el usuario delante: menos de 6 h no aporta.
  return Number.isFinite(value) && value >= 1 ? Math.min(value, 24 * 7) : DEFAULT_BANK_SYNC_INTERVAL_HOURS;
}

/**
 * Clave privada RSA (PEM) de la aplicación de Enable Banking. Acepta el PEM tal cual, con los saltos
 * de línea escritos como "\n" (variables de entorno de una línea) o codificado en base64.
 */
export function readPrivateKey(raw: string | undefined) {
  const value = raw?.trim();
  if (!value) return "";
  if (value.includes("-----BEGIN")) return value.replace(/\\n/g, "\n").trim();
  try {
    const decoded = Buffer.from(value, "base64").toString("utf8").trim();
    return decoded.includes("-----BEGIN") ? decoded : "";
  } catch {
    return "";
  }
}

export function getBankConnectionsConfig(env: Record<string, string | undefined> = process.env): BankConnectionsConfig | null {
  const encryptionSecret = env.BANK_CONNECTIONS_ENCRYPTION_KEY?.trim() || env.JWT_SECRET?.trim() || "";
  if (!encryptionSecret) return null;

  const secretId = env.GOCARDLESS_SECRET_ID?.trim();
  const secretKey = env.GOCARDLESS_SECRET_KEY?.trim();
  const gocardless = secretId && secretKey
    ? { secretId, secretKey, baseUrl: (env.GOCARDLESS_BASE_URL?.trim() || GOCARDLESS_DEFAULT_BASE_URL).replace(/\/+$/, "") }
    : null;

  const applicationId = env.ENABLE_BANKING_APPLICATION_ID?.trim();
  const privateKey = readPrivateKey(env.ENABLE_BANKING_PRIVATE_KEY);
  const enableBanking = applicationId && privateKey
    ? { applicationId, privateKey, baseUrl: (env.ENABLE_BANKING_BASE_URL?.trim() || ENABLE_BANKING_DEFAULT_BASE_URL).replace(/\/+$/, "") }
    : null;

  if (!gocardless && !enableBanking) return null;
  const requested = env.BANK_CONNECTIONS_PROVIDER?.trim().toUpperCase();
  const defaultProvider: BankProviderId = requested === "GOCARDLESS" && gocardless
    ? "GOCARDLESS"
    : requested === "ENABLE_BANKING" && enableBanking
      ? "ENABLE_BANKING"
      : enableBanking ? "ENABLE_BANKING" : "GOCARDLESS";

  return {
    defaultProvider,
    gocardless,
    enableBanking,
    encryptionSecret,
    appUrl: (env.APP_URL?.trim() || "http://localhost:3000").replace(/\/+$/, ""),
    syncIntervalHours: bankSyncIntervalHours(env),
    allowedEmails: parseAllowedEmails(env.BANK_CONNECTIONS_ALLOWED_EMAILS),
  };
}

export function isBankConnectionsEnabled(env: Record<string, string | undefined> = process.env) {
  return getBankConnectionsConfig(env) !== null;
}

/** ¿Puede este usuario usar la conexión PSD2? (configurada y, si hay lista, con su correo en ella). */
export function isBankConnectionsEnabledFor(email: string | null | undefined, env: Record<string, string | undefined> = process.env) {
  const config = getBankConnectionsConfig(env);
  if (!config) return false;
  return config.allowedEmails === null || Boolean(email && config.allowedEmails.includes(email.trim().toLowerCase()));
}

/** Nombre del agregador para los textos de la pantalla. */
export function bankProviderLabel(provider: BankProviderId) {
  return provider === "ENABLE_BANKING" ? "Enable Banking" : "GoCardless (Bank Account Data)";
}
