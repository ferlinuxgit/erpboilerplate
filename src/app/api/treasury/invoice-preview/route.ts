import { NextResponse } from "next/server";

import { handleRouteError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { getInvoicePreview } from "@/server/treasury/invoice-preview";

/** Resumen de una factura (cliente o proveedor) para comprobarla sin salir de la conciliación. */
export async function GET(request: Request) {
  try {
    const { ctx } = await requirePermission("treasury.read", "Tu rol no permite ver la tesorería.");
    const url = new URL(request.url);
    const kind = url.searchParams.get("kind");
    const id = url.searchParams.get("id")?.trim();
    if ((kind !== "customer" && kind !== "supplier") || !id) {
      return NextResponse.json({ message: "Indica la factura." }, { status: 400 });
    }
    const preview = await getInvoicePreview(ctx.company.id, kind, id);
    if (!preview) return NextResponse.json({ message: "Factura no encontrada." }, { status: 404 });
    return NextResponse.json(preview, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return handleRouteError(error, "treasury.invoicePreview", "No se pudo cargar la factura.");
  }
}
