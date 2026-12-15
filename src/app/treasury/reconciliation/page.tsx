import { redirect } from "next/navigation";

import { pendingMovementsHref } from "@/components/treasury/manual-reconcile-button";
import type { RawSearchParams } from "@/lib/list-params";

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * La conciliación ya no es una pantalla aparte: se hace en la tabla de movimientos bancarios,
 * filtrada por los pendientes. Se mantiene la URL para enlaces y marcadores antiguos.
 */
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<RawSearchParams> }) {
  const rawParams = await searchParams;
  redirect(pendingMovementsHref({ account: firstParam(rawParams.account) }));
}
