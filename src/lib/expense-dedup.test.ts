import { describe, expect, it } from "vitest";

import { buildSupplierIdentityKey, findInboxRepeats, normalizeSupplierDocumentNumber, normalizeSupplierName, normalizeTaxIdentity } from "./expense-dedup";

describe("expense duplicate canonicalization", () => {
  it("maps common visual variants of an invoice number to the same key", () => {
    expect(normalizeSupplierDocumentNumber(" F-2026/001 ")).toBe("F2026001");
    expect(normalizeSupplierDocumentNumber("f 2026.001")).toBe("F2026001");
    expect(normalizeSupplierDocumentNumber("Ｆ－２０２６／００１")).toBe("F2026001");
  });

  it("uses country and normalized tax id as supplier identity", () => {
    expect(normalizeTaxIdentity(" ES B-123.45674 ")).toBe("ESB12345674");
    expect(normalizeTaxIdentity("ES B-123.45674", "ES")).toBe("B12345674");
    expect(buildSupplierIdentityKey({ partnerId: "p-1", countryCode: "es", taxId: "B-12345674" })).toBe("tax:ES:B12345674");
    expect(buildSupplierIdentityKey({ partnerId: "p-1" })).toBe("partner:p-1");
  });

  it("falls back to a conservative canonical supplier name when no tax id exists", () => {
    expect(normalizeSupplierName("  Cafés Álamo, S.L. ")).toBe("CAFESALAMOSL");
    expect(buildSupplierIdentityKey({ partnerId: "p-1", countryCode: "ES", name: "Cafés Álamo SL" })).toBe("name:ES:CAFESALAMOSL");
  });
});

describe("facturas repetidas en la bandeja", () => {
  const doc = (id: string, sha: string | null, extracted: Parameters<typeof findInboxRepeats>[0][number]["extracted"] = null) => ({ id, fileName: `${id}.pdf`, documentSha256: sha, extracted });

  it("marca la copia que llega después con el mismo archivo, no la primera", () => {
    const repeats = findInboxRepeats([doc("a", "x"), doc("b", "y"), doc("c", "x")]);
    expect([...repeats.keys()]).toEqual(["c"]);
    expect(repeats.get("c")).toEqual({ earlierId: "a", fileName: "a.pdf", reason: "file" });
  });

  it("reconoce la misma factura (proveedor y número) aunque el archivo sea otro", () => {
    const repeats = findInboxRepeats([
      doc("a", "x", { supplierTaxId: "B12345674", supplierDocumentNumber: "F-2026/001" }),
      doc("b", "y", { supplierTaxId: "ES B-12345674", supplierCountryCode: "ES", supplierDocumentNumber: "f 2026 001" }),
      doc("c", "z", { supplierTaxId: "A58818501", supplierDocumentNumber: "F-2026/001" }),
    ]);
    expect(repeats.get("b")).toMatchObject({ earlierId: "a", reason: "supplier-number" });
    expect(repeats.has("c")).toBe(false);
  });

  it("sin proveedor el número solo no basta", () => {
    expect(findInboxRepeats([doc("a", "x", { supplierDocumentNumber: "1" }), doc("b", "y", { supplierDocumentNumber: "1" })]).size).toBe(0);
  });
});
