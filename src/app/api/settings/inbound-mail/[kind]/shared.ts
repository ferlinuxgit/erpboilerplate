import type { InboundMailKind } from "@/lib/inbound-mail";

/** Tipo de dirección en la URL: `expenses` (facturas de gasto) o `statements` (extractos Norma 43). */
export function kindFromParam(value: string): InboundMailKind | null {
  if (value === "expenses") return "EXPENSES";
  if (value === "statements") return "BANK_STATEMENTS";
  return null;
}
