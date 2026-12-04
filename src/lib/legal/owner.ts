/**
 * Titular del servicio para las páginas legales (aviso legal, privacidad, términos…).
 *
 * Los datos personales del titular no viven en el repositorio: se leen del entorno.
 * - LEGAL_OWNER_NAME, LEGAL_OWNER_NIF, LEGAL_OWNER_ADDRESS: si faltan, se usan los del productor
 *   de VERI*FACTU (VERIFACTU_PRODUCER_NAME, VERIFACTU_PRODUCER_NIF, VERIFACTU_PRODUCER_ADDRESS),
 *   que en una instalación propia son la misma persona.
 * - LEGAL_CONTACT_EMAIL: correo para avisos legales y derechos de protección de datos
 *   (si falta, SALES_EMAIL).
 */
export type LegalOwner = {
  name: string | null;
  nif: string | null;
  address: string | null;
  email: string | null;
};

function pick(...values: (string | undefined)[]) {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function getLegalOwner(env: Record<string, string | undefined> = process.env): LegalOwner {
  return {
    name: pick(env.LEGAL_OWNER_NAME, env.VERIFACTU_PRODUCER_NAME),
    nif: pick(env.LEGAL_OWNER_NIF, env.VERIFACTU_PRODUCER_NIF),
    address: pick(env.LEGAL_OWNER_ADDRESS, env.VERIFACTU_PRODUCER_ADDRESS),
    email: pick(env.LEGAL_CONTACT_EMAIL, env.SALES_EMAIL),
  };
}

/** Fecha de la última revisión de los textos legales (cámbiala al modificarlos). */
export const LEGAL_UPDATED_AT = "4 de diciembre de 2026";

export const LEGAL_DOCS = [
  { slug: "aviso-legal", title: "Aviso legal" },
  { slug: "terminos", title: "Términos del servicio" },
  { slug: "privacidad", title: "Política de privacidad" },
  { slug: "encargo-tratamiento", title: "Encargo del tratamiento" },
  { slug: "cookies", title: "Política de cookies" },
] as const;

export type LegalSlug = (typeof LEGAL_DOCS)[number]["slug"];
