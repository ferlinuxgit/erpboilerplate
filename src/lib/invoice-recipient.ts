/**
 * ¿La factura recibida va a nombre de nuestra empresa? Se compara el destinatario que lee la IA
 * («Facturar a», «Cliente», «Bill to») con el NIF y los nombres de la empresa activa.
 *
 * - NIF del destinatario distinto del nuestro → bloqueo: hay que confirmar antes de registrarla
 *   (una factura a otra empresa no da derecho a deducir el IVA ni es gasto nuestro).
 * - Sin NIF, pero con un nombre que no se parece al nuestro → aviso (no bloquea: muchos servicios
 *   extranjeros facturan a nombre de la persona o de su correo).
 * - Sin destinatario (tickets, facturas simplificadas) → nada que comprobar.
 */

export type InvoiceRecipient = { customerName?: string | null; customerTaxId?: string | null };
export type CompanyIdentity = { taxIds: readonly (string | null | undefined)[]; names: readonly (string | null | undefined)[] };
export type RecipientCheck =
  | { status: "match" | "unread" }
  | { status: "other-tax-id" | "other-name"; warning: string };

/** NIF comparable: sin separadores ni el prefijo ES de un NIF-IVA español. */
export function comparableTaxId(value: string | null | undefined) {
  const compact = (value ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "");
  return compact.startsWith("ES") && compact.length > 9 ? compact.slice(2) : compact;
}

const LEGAL_FORMS = new Set([
  "sl", "slu", "sll", "slne", "sa", "sau", "sc", "scp", "cb", "sccl", "coop", "sociedad", "limitada", "anonima", "unipersonal",
  "ltd", "limited", "llc", "inc", "corp", "corporation", "co", "company", "gmbh", "ag", "bv", "nv", "sas", "sarl", "srl", "spa", "plc", "oy", "ab", "as",
]);

function nameTokens(value: string | null | undefined) {
  const plain = (value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    // «S.L.», «S. L. U.» → «sl», «slu»: se juntan las iniciales sueltas antes de partir en palabras.
    .replace(/\b([a-z])\.\s?(?=[a-z]\b\.?)/g, "$1")
    .replace(/[^a-z0-9]+/g, " ");
  return plain.split(" ").filter((token) => token.length > 1 && !LEGAL_FORMS.has(token));
}

/** Mismo nombre salvo forma jurídica, puntuación o palabras de más (nombre comercial dentro del legal). */
export function sameCompanyName(a: string | null | undefined, b: string | null | undefined) {
  const left = nameTokens(a);
  const right = nameTokens(b);
  if (left.length === 0 || right.length === 0) return false;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  const longerSet = new Set(longer);
  return shorter.every((token) => longerSet.has(token)) || left.join("") === right.join("");
}

export function checkInvoiceRecipient(recipient: InvoiceRecipient, company: CompanyIdentity): RecipientCheck {
  const ownTaxIds = new Set(company.taxIds.map(comparableTaxId).filter(Boolean));
  const customerTaxId = comparableTaxId(recipient.customerTaxId);
  const customerName = recipient.customerName?.trim() || "";
  const label = customerName ? `«${customerName}»${customerTaxId ? ` (${customerTaxId})` : ""}` : customerTaxId;

  if (customerTaxId && ownTaxIds.size > 0) {
    if (ownTaxIds.has(customerTaxId)) return { status: "match" };
    return {
      status: "other-tax-id",
      warning: `Bloqueo: la factura va a nombre de ${label}, no de tu empresa. Comprueba que es tuya antes de registrarla: una factura a otra empresa no es gasto tuyo ni permite deducir el IVA.`,
    };
  }
  if (!customerName || !company.names.some((name) => nameTokens(name).length > 0)) return { status: "unread" };
  if (company.names.some((name) => sameCompanyName(name, customerName))) return { status: "match" };
  return {
    status: "other-name",
    warning: `La factura va a nombre de ${label}, que no coincide con tu empresa: comprueba que es para ti.`,
  };
}
