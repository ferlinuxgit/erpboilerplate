import { describe, expect, it } from "vitest";

import { checkInvoiceRecipient, sameCompanyName } from "./invoice-recipient";

const company = { taxIds: ["ESB12345674"], names: ["Norpie", "Norpie Soluciones, S.L."] };

describe("destinatario de una factura recibida", () => {
  it("acepta la factura con nuestro NIF, con o sin prefijo ES y separadores", () => {
    expect(checkInvoiceRecipient({ customerName: "Otra cosa", customerTaxId: "B-12345674" }, company).status).toBe("match");
    expect(checkInvoiceRecipient({ customerTaxId: "ES B12345674" }, company).status).toBe("match");
  });

  it("bloquea la factura con el NIF de otra empresa", () => {
    const check = checkInvoiceRecipient({ customerName: "Vecinos, S.A.", customerTaxId: "A-58818501" }, company);
    expect(check.status).toBe("other-tax-id");
    expect("warning" in check && check.warning).toMatch(/^Bloqueo: la factura va a nombre de «Vecinos, S.A.» \(A58818501\)/);
  });

  it("sin NIF compara el nombre: avisa (sin bloquear) si es de otro", () => {
    expect(checkInvoiceRecipient({ customerName: "NORPIE SOLUCIONES SL" }, company).status).toBe("match");
    const other = checkInvoiceRecipient({ customerName: "Ferretería López" }, company);
    expect(other.status).toBe("other-name");
    expect("warning" in other && other.warning).not.toMatch(/^Bloqueo/);
  });

  it("no dice nada sin destinatario (tickets) ni sin datos de la empresa", () => {
    expect(checkInvoiceRecipient({}, company).status).toBe("unread");
    expect(checkInvoiceRecipient({ customerName: "Alguien" }, { taxIds: [], names: [] }).status).toBe("unread");
  });

  it("compara nombres sin forma jurídica, acentos ni puntuación", () => {
    expect(sameCompanyName("Cafés Álamo, S.L.U.", "CAFES ALAMO SLU")).toBe(true);
    expect(sameCompanyName("Norpie", "Norpie Soluciones S.L.")).toBe(true);
    expect(sameCompanyName("Norpie", "Nortia")).toBe(false);
    expect(sameCompanyName("S.L.", "Norpie")).toBe(false);
  });
});
