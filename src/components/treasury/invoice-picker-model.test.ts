import { describe, expect, it } from "vitest";

import { validateAllocations } from "@/lib/bank-import/allocations";
import { planSingleInvoice, rankInvoices } from "@/components/treasury/invoice-picker-model";

const invoices = [
  { id: "a", number: "F-2026-0001", partnerName: "Talleres Pérez SL", outstanding: 500 },
  { id: "b", number: "F-2026-0002", partnerName: "Cliente Grande SA", outstanding: 1210 },
  { id: "c", number: "F-2026-0003", partnerName: "Otro Cliente SL", outstanding: 1200 },
  { id: "d", number: "F-2026-0004", partnerName: "Distribuciones Norte", outstanding: 90 },
];

describe("rankInvoices", () => {
  it("puts the invoice quoted in the concept first, then same amount, then the named customer, then the closest amount", () => {
    expect(rankInvoices({ amount: 300, description: "TRANSF. PAGO FRA F-2026-0004 DISTRIBUCIONES" }, invoices)[0].invoice.id).toBe("d");
    expect(rankInvoices({ amount: 1210, description: "TRANSFERENCIA RECIBIDA" }, invoices).map((row) => row.invoice.id)).toEqual(["b", "c", "a", "d"]);
    expect(rankInvoices({ amount: 450, description: "TRANSFERENCIA DE TALLERES PEREZ" }, invoices)[0].invoice.id).toBe("a");
  });
});

describe("planSingleInvoice", () => {
  it("settles the invoice when the amount matches", () => {
    const plan = planSingleInvoice({ amount: 1210 }, invoices[1], "fee");
    expect(plan).toEqual({ kind: "exact", allocations: [{ type: "CUSTOMER_INVOICE", targetId: "b", amount: 1210 }] });
  });

  it("offers a partial payment or (for deposits) a deducted fee when the movement is smaller", () => {
    const plan = planSingleInvoice({ amount: 1195.5 }, invoices[1], "fee-account");
    expect(plan.kind).toBe("less");
    if (plan.kind !== "less") return;
    expect(plan.likelyFee).toBe(true);
    expect(plan.feeAmount).toBe(14.5);
    expect(validateAllocations(1195.5, plan.partial)).toEqual([]);
    expect(validateAllocations(1195.5, plan.fee!)).toEqual([]);
    const supplier = planSingleInvoice({ amount: -400 }, invoices[0], "fee-account");
    expect(supplier.kind === "less" && supplier.fee).toBeNull();
    expect(supplier.kind === "less" && supplier.partial).toEqual([{ type: "SUPPLIER_INVOICE", targetId: "a", amount: 400 }]);
  });

  it("asks to split when the movement is bigger than what is pending", () => {
    expect(planSingleInvoice({ amount: 600 }, invoices[0], null)).toEqual({ kind: "more", excess: 100 });
  });
});
