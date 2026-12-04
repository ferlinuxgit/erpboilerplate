import { describe, expect, it } from "vitest";

import { getLegalOwner } from "@/lib/legal/owner";

describe("getLegalOwner", () => {
  it("usa los datos legales propios si existen", () => {
    expect(getLegalOwner({ LEGAL_OWNER_NAME: " Ana ", LEGAL_OWNER_NIF: "X", LEGAL_OWNER_ADDRESS: "C/ A", LEGAL_CONTACT_EMAIL: "a@b.es", VERIFACTU_PRODUCER_NAME: "Otro" }))
      .toEqual({ name: "Ana", nif: "X", address: "C/ A", email: "a@b.es" });
  });

  it("cae en los datos del productor VERI*FACTU y en SALES_EMAIL", () => {
    expect(getLegalOwner({ VERIFACTU_PRODUCER_NAME: "P", VERIFACTU_PRODUCER_NIF: "N", VERIFACTU_PRODUCER_ADDRESS: "D", LEGAL_CONTACT_EMAIL: " ", SALES_EMAIL: "v@b.es" }))
      .toEqual({ name: "P", nif: "N", address: "D", email: "v@b.es" });
  });

  it("devuelve null si no hay nada configurado", () => {
    expect(getLegalOwner({})).toEqual({ name: null, nif: null, address: null, email: null });
  });
});
