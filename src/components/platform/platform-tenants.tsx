"use client";

import { ArrowSquareOut, MagnifyingGlass } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { CustomPlanEditor, type CustomPlanData } from "@/components/platform/custom-plan-editor";
import { ACTION_LABEL, INTERVAL_LABEL, ROLE_LABEL, TENANT_STATE, platformPatch } from "@/components/platform/platform-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageSection } from "@/components/ui/page";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatEuros } from "@/lib/billing/catalog";
import { formatDate, formatDateTime } from "@/lib/format";

export type TenantRow = {
  id: string;
  name: string;
  createdAt: string;
  trialEndsAt: string | null;
  billingExempt: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  deletionRequestedAt: string | null;
  ownerEmail: string;
  ownerName: string;
  state: string;
  addons: string[] | null;
  members: number;
  companies: number;
  creditBalance: number;
  monthOcrCostUsd: number;
  monthReadings: number;
  monthlyRevenueCents: number;
  customPlanName: string | null;
  customPlanAmountCents: number | null;
  customPlanInterval: string | null;
};
type Member = { userId: string; name: string; email: string; role: string; disabledAt: string | null; platformAdmin: boolean };
type Movement = { id: string; kind: string; delta: number; description: string; costMicroUsd: number | null; createdAt: string };
type Detail = {
  members: Member[];
  credits: Movement[];
  companies: { id: string; name: string; legalName: string | null; vatNumber: string | null; countryCode: string }[];
  subscription: { plan: string; status: string; stripeCustomerId: string | null; stripeSubscriptionId: string | null; stripeModulesSubscriptionId: string | null; currentPeriodEndsAt: string | null; cancelAtPeriodEnd: boolean; addons: string[] } | null;
  customPlan: CustomPlanData | null;
  customPlanStatus: string | null;
  activity: { id: string; action: string; createdAt: string; actorName: string | null; payload: string | null }[];
};

export const STATE_FILTERS = [
  { value: "", label: "Todos los estados" },
  { value: "paying", label: "De pago (incluye personalizados)" },
  { value: "custom", label: "Con plan personalizado" },
  { value: "trial", label: "En prueba" },
  { value: "risk", label: "Impago o en gracia" },
  { value: "readonly", label: "Solo lectura" },
  { value: "exempt", label: "Cortesía" },
  { value: "suspended", label: "Suspendidos" },
] as const;

const stripeLink = (path: string) => `https://dashboard.stripe.com/${path}`;

export function PlatformTenants({ initialQuery, initialState, tenants }: { initialQuery: string; initialState: string; tenants: TenantRow[] }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [stateFilter, setStateFilter] = useState(initialState);
  const [open, setOpen] = useState<string | null>(tenants.length === 1 ? tenants[0].id : null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadDetail(id: string) {
    const response = await fetch(`/api/platform/tenants/${id}`);
    setDetail(response.ok ? await response.json() : null);
  }

  // Un solo resultado (p. ej. al venir desde el resumen): se abre con su detalle.
  const onlyTenantId = tenants.length === 1 ? tenants[0].id : null;
  useEffect(() => {
    if (!onlyTenantId) return;
    void fetch(`/api/platform/tenants/${onlyTenantId}`).then(async (response) => setDetail(response.ok ? await response.json() : null));
  }, [onlyTenantId]);

  const refresh = async () => {
    router.refresh();
    if (open) await loadDetail(open);
  };

  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(success);
      await refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo completar la acción.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => {
    if (open === id) {
      setOpen(null);
      return;
    }
    setOpen(id);
    setDetail(null);
    void loadDetail(id);
  };

  const tenantAction = (id: string, body: Record<string, unknown>, success: string) => run(() => platformPatch(`/api/platform/tenants/${id}`, body), success);
  const search = (nextQuery: string, nextState: string) => {
    const params = new URLSearchParams({ tab: "espacios" });
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    if (nextState) params.set("estado", nextState);
    router.push(`/plataforma?${params}`);
  };

  return (
    <PageSection title="Espacios" description={`${tenants.length} resultado${tenants.length === 1 ? "" : "s"}. Pulsa en uno para ver su suscripción, sus usuarios, su plan y las acciones de soporte.`}>
      <form className="mb-3 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); search(query, stateFilter); }}>
        <Input aria-label="Buscar espacio por nombre, email del propietario o id" className="max-w-md" onChange={(event) => setQuery(event.target.value)} placeholder="Nombre, email del propietario o id" value={query} />
        <Select aria-label="Filtrar por estado" className="w-auto" onChange={(event) => { setStateFilter(event.target.value); search(query, event.target.value); }} value={stateFilter}>
          {STATE_FILTERS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
        </Select>
        <Button type="submit" variant="outline"><MagnifyingGlass aria-hidden="true" />Buscar</Button>
      </form>
      <ul className="divide-y divide-window-shadow rounded-surface border border-window-dark-shadow" data-testid="platform-tenants">
        {tenants.map((row) => {
          const state = TENANT_STATE[row.state] ?? TENANT_STATE.disabled;
          return (
            <li key={row.id}>
              <button aria-expanded={open === row.id} className="flex w-full flex-wrap items-center justify-between gap-2 p-2.5 text-left hover:bg-window-panel" onClick={() => toggle(row.id)} type="button">
                <span className="min-w-0">
                  <span className="block font-mono text-sm font-bold">{row.name}</span>
                  <span className="block text-xs text-muted-foreground">{row.ownerName} · {row.ownerEmail} · alta {formatDate(row.createdAt)} · {row.companies} empresa{row.companies === 1 ? "" : "s"} · {row.members} usuario{row.members === 1 ? "" : "s"}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs">
                  {row.monthlyRevenueCents > 0 ? <span className="font-mono font-bold">{formatEuros(row.monthlyRevenueCents)}/mes</span> : null}
                  <span className="font-mono">{row.creditBalance} créditos · {row.monthOcrCostUsd.toFixed(3)} $ IA</span>
                  {row.customPlanName ? <StatusBadge tone="info">{`${row.customPlanName} · ${formatEuros(row.customPlanAmountCents ?? 0)}/${INTERVAL_LABEL[row.customPlanInterval ?? "month"]}`}</StatusBadge> : null}
                  <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                </span>
              </button>
              {open === row.id ? (
                <div className="space-y-3 border-t border-window-shadow bg-window-panel p-3 text-sm">
                  <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                    <p>Prueba hasta: {row.trialEndsAt ? formatDate(row.trialEndsAt) : "—"}</p>
                    <p>Módulos contratados: {row.addons?.length ? row.addons.join(", ") : "ninguno"}</p>
                    {row.suspendedAt ? <p className="text-danger-text">Suspendido el {formatDate(row.suspendedAt)}: {row.suspendedReason}</p> : null}
                    {row.deletionRequestedAt ? <p className="text-danger-text">Baja solicitada el {formatDate(row.deletionRequestedAt)}</p> : null}
                    <p className="font-mono">id: {row.id}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {row.suspendedAt ? (
                      <Button disabled={busy} onClick={() => void tenantAction(row.id, { action: "unsuspend" }, "Espacio reactivado.")} size="sm" type="button" variant="outline">Reactivar</Button>
                    ) : (
                      <Button disabled={busy} onClick={() => { const reason = window.prompt("Motivo de la suspensión (lo verá el cliente):"); if (reason) void tenantAction(row.id, { action: "suspend", reason }, "Espacio suspendido."); }} size="sm" type="button" variant="outline">Suspender</Button>
                    )}
                    <Button disabled={busy} onClick={() => void tenantAction(row.id, { action: "exempt", exempt: !row.billingExempt }, row.billingExempt ? "Cortesía retirada." : "Cuenta de cortesía.")} size="sm" type="button" variant="outline">
                      {row.billingExempt ? "Quitar cortesía" : "Dar cortesía"}
                    </Button>
                    <Button disabled={busy} onClick={() => { const days = Number(window.prompt("¿Cuántos días más de prueba?", "14")); if (Number.isInteger(days) && days > 0) void tenantAction(row.id, { action: "extendTrial", days }, `Prueba ampliada ${days} días.`); }} size="sm" type="button" variant="outline">Ampliar prueba</Button>
                    <Button disabled={busy} onClick={() => { const credits = Number(window.prompt("Créditos a añadir (negativo para quitar):", "50")); if (Number.isInteger(credits) && credits !== 0) void tenantAction(row.id, { action: "grantCredits", credits, note: "Ajuste de soporte" }, "Créditos ajustados."); }} size="sm" type="button" variant="outline">Ajustar créditos</Button>
                    {row.deletionRequestedAt ? (
                      <Button disabled={busy} onClick={() => { const confirmName = window.prompt(`Purga DEFINITIVA de todos los datos y documentos. Escribe el nombre exacto del espacio («${row.name}») para confirmar:`); if (confirmName) void tenantAction(row.id, { action: "purge", confirmName }, "Espacio purgado."); }} size="sm" type="button" variant="destructive">Purgar datos</Button>
                    ) : null}
                  </div>
                  {detail ? (
                    <>
                      <CustomPlanEditor key={`${row.id}-${detail.customPlan?.amountCents ?? "none"}-${detail.customPlan?.paidUntil ?? ""}-${detail.customPlanStatus ?? ""}`} onChanged={refresh} plan={detail.customPlan} status={detail.customPlanStatus} tenantId={row.id} />
                      <div className="grid gap-3 lg:grid-cols-2">
                        <div>
                          <p className="mb-1 font-mono text-xs font-bold uppercase">Suscripción</p>
                          {detail.subscription ? (
                            <dl className="grid grid-cols-[9rem_1fr] gap-x-2 gap-y-0.5 rounded-surface border border-window-shadow bg-card p-2 text-xs">
                              <dt className="text-muted-foreground">Plan · estado</dt><dd>{detail.subscription.plan} · {detail.subscription.status}{detail.subscription.cancelAtPeriodEnd ? " · se cancela" : ""}</dd>
                              <dt className="text-muted-foreground">Periodo hasta</dt><dd>{detail.subscription.currentPeriodEndsAt ? formatDate(detail.subscription.currentPeriodEndsAt) : "—"}</dd>
                              <dt className="text-muted-foreground">Cliente Stripe</dt><dd>{detail.subscription.stripeCustomerId ? <a className="inline-flex items-center gap-1 font-mono text-link underline-offset-2 hover:underline" href={stripeLink(`customers/${detail.subscription.stripeCustomerId}`)} rel="noreferrer" target="_blank">{detail.subscription.stripeCustomerId}<ArrowSquareOut aria-hidden="true" /></a> : "—"}</dd>
                              <dt className="text-muted-foreground">Suscripción</dt><dd>{detail.subscription.stripeSubscriptionId ? <a className="inline-flex items-center gap-1 font-mono text-link underline-offset-2 hover:underline" href={stripeLink(`subscriptions/${detail.subscription.stripeSubscriptionId}`)} rel="noreferrer" target="_blank">{detail.subscription.stripeSubscriptionId}<ArrowSquareOut aria-hidden="true" /></a> : "—"}</dd>
                              {detail.subscription.stripeModulesSubscriptionId ? <><dt className="text-muted-foreground">Suscr. módulos</dt><dd className="font-mono">{detail.subscription.stripeModulesSubscriptionId}</dd></> : null}
                            </dl>
                          ) : <p className="rounded-surface border border-window-shadow bg-card p-2 text-xs text-muted-foreground">Nunca ha empezado a pagar.</p>}
                          <p className="mb-1 mt-3 font-mono text-xs font-bold uppercase">Empresas</p>
                          <ul className="divide-y divide-window-shadow rounded-surface border border-window-shadow bg-card text-xs">
                            {detail.companies.map((entry) => <li className="p-2" key={entry.id}>{entry.legalName || entry.name}{entry.vatNumber ? ` · ${entry.vatNumber}` : ""} · {entry.countryCode}</li>)}
                          </ul>
                        </div>
                        <div>
                          <p className="mb-1 font-mono text-xs font-bold uppercase">Usuarios</p>
                          <ul className="divide-y divide-window-shadow rounded-surface border border-window-shadow bg-card text-xs">
                            {detail.members.map((member) => (
                              <li className="flex flex-wrap items-center justify-between gap-2 p-2" key={member.userId}>
                                <span>{member.name} · {member.email} · {ROLE_LABEL[member.role] ?? member.role}{member.disabledAt ? <span className="ml-1 font-bold text-danger-text">bloqueado</span> : null}</span>
                                <span className="flex gap-1">
                                  <Button disabled={busy} onClick={() => void run(() => platformPatch(`/api/platform/users/${member.userId}`, { action: "revokeSessions" }), "Sesiones cerradas.")} size="sm" type="button" variant="ghost">Cerrar sesiones</Button>
                                  <Button disabled={busy || member.platformAdmin} onClick={() => void run(() => platformPatch(`/api/platform/users/${member.userId}`, { action: member.disabledAt ? "enable" : "disable" }), member.disabledAt ? "Usuario desbloqueado." : "Usuario bloqueado.")} size="sm" type="button" variant="ghost">
                                    {member.disabledAt ? "Desbloquear" : "Bloquear"}
                                  </Button>
                                </span>
                              </li>
                            ))}
                          </ul>
                          <p className="mb-1 mt-3 font-mono text-xs font-bold uppercase">Créditos (90 días)</p>
                          <ul className="max-h-48 divide-y divide-window-shadow overflow-y-auto rounded-surface border border-window-shadow bg-card text-xs">
                            {detail.credits.map((movement) => (
                              <li className="flex justify-between gap-2 p-2" key={movement.id}>
                                <span className="min-w-0 truncate">{formatDate(movement.createdAt)} · {movement.description}{movement.costMicroUsd ? ` · ${(movement.costMicroUsd / 1_000_000).toFixed(4)} $` : ""}</span>
                                <span className="font-mono font-bold">{movement.delta > 0 ? "+" : ""}{movement.delta}</span>
                              </li>
                            ))}
                            {detail.credits.length === 0 ? <li className="p-2 text-muted-foreground">Sin movimientos.</li> : null}
                          </ul>
                        </div>
                      </div>
                      <div>
                        <p className="mb-1 font-mono text-xs font-bold uppercase">Actividad de cobro y soporte</p>
                        <ul className="max-h-48 divide-y divide-window-shadow overflow-y-auto rounded-surface border border-window-shadow bg-card text-xs">
                          {detail.activity.map((entry) => (
                            <li className="flex flex-wrap justify-between gap-2 p-2" key={entry.id}>
                              <span>{ACTION_LABEL[entry.action] ?? entry.action}</span>
                              <span className="text-muted-foreground">{entry.actorName ?? "Sistema"} · {formatDateTime(entry.createdAt)}</span>
                            </li>
                          ))}
                          {detail.activity.length === 0 ? <li className="p-2 text-muted-foreground">Sin actividad.</li> : null}
                        </ul>
                      </div>
                    </>
                  ) : <p className="text-xs text-muted-foreground">Cargando…</p>}
                </div>
              ) : null}
            </li>
          );
        })}
        {tenants.length === 0 ? <li className="p-3 text-sm text-muted-foreground">Ningún espacio coincide con la búsqueda.</li> : null}
      </ul>
    </PageSection>
  );
}
