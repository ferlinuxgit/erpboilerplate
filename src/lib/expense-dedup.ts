export function normalizeSupplierDocumentNumber(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function normalizeTaxIdentity(value: string | null | undefined, countryCode?: string | null) {
  const normalized = (value ?? "")
    .normalize("NFKC")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const country = (countryCode ?? "").trim().toUpperCase();
  return country && normalized.startsWith(country) && normalized.length - country.length >= 6
    ? normalized.slice(country.length)
    : normalized;
}

export function normalizeSupplierName(value: string | null | undefined) {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function buildSupplierIdentityKey(input: {
  partnerId: string;
  countryCode?: string | null;
  taxId?: string | null;
  name?: string | null;
}) {
  const countryCode = (input.countryCode?.trim() || "ES").toUpperCase();
  const taxId = normalizeTaxIdentity(input.taxId, countryCode);
  if (!taxId) {
    const name = normalizeSupplierName(input.name);
    return name ? `name:${countryCode}:${name}` : `partner:${input.partnerId}`;
  }
  return `tax:${countryCode}:${taxId}`;
}

type InboxDocument = {
  id: string;
  fileName: string;
  documentSha256: string | null;
  extracted: { supplierTaxId?: string; supplierName?: string; supplierCountryCode?: string; supplierDocumentNumber?: string } | null;
};

/**
 * Documentos repetidos dentro de la bandeja (aún sin registrar): el mismo archivo, o la misma
 * factura (proveedor y número) llegada dos veces, p. ej. por correo y subida a mano. Se marca el
 * que llegó después; el primero queda limpio para registrarlo. `documents` va en orden de llegada.
 */
export function findInboxRepeats(documents: readonly InboxDocument[]) {
  const seen = new Map<string, InboxDocument>();
  const repeats = new Map<string, { earlierId: string; fileName: string; reason: "file" | "supplier-number" }>();
  for (const document of documents) {
    const draft = document.extracted;
    const number = normalizeSupplierDocumentNumber(draft?.supplierDocumentNumber);
    const hasSupplier = Boolean(normalizeTaxIdentity(draft?.supplierTaxId) || normalizeSupplierName(draft?.supplierName));
    const keys: Array<[string, "file" | "supplier-number"]> = [
      ...(document.documentSha256 ? [[`file:${document.documentSha256}`, "file"] as [string, "file"]] : []),
      ...(number && hasSupplier
        ? [[`number:${buildSupplierIdentityKey({ partnerId: "unmatched", countryCode: draft?.supplierCountryCode, taxId: draft?.supplierTaxId, name: draft?.supplierName })}:${number}`, "supplier-number"] as [string, "supplier-number"]]
        : []),
    ];
    const earlier = keys.map(([key, reason]) => ({ match: seen.get(key), reason })).find((entry) => entry.match);
    if (earlier?.match) repeats.set(document.id, { earlierId: earlier.match.id, fileName: earlier.match.fileName, reason: earlier.reason });
    for (const [key] of keys) if (!seen.has(key)) seen.set(key, document);
  }
  return repeats;
}
