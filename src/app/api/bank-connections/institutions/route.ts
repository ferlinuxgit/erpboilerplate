import { NextResponse } from "next/server";

import { handleRouteError } from "@/lib/http";
import { requirePermission } from "@/lib/rbac-server";
import { assertBankConnectionsAllowed, listBankInstitutions } from "@/server/bank-connections/service";

/** Bancos españoles disponibles para la conexión PSD2 (nombre, id, logo y tipos de titular admitidos). */
export async function GET() {
  try {
    const { user } = await requirePermission("treasury.write", "Tu rol no permite conectar bancos.");
    assertBankConnectionsAllowed(user.email);
    const rows = await listBankInstitutions("ES");
    return NextResponse.json(rows.map((row) => ({ id: row.id, name: row.name, bic: row.bic, logo: row.logo, psuTypes: row.psuTypes })));
  } catch (error) {
    return handleRouteError(error, "bank_connections.institutions", "No se pudo cargar la lista de bancos.");
  }
}
