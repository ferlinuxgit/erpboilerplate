import type { Metadata } from "next";
import Link from "next/link";

import { ACTION_LABEL, TENANT_STATE, USER_FILTERS } from "@/components/platform/platform-api";
import { PlatformTenants } from "@/components/platform/platform-tenants";
import { PlatformUsers } from "@/components/platform/platform-users";
import { MetricCard, PageHeader, PageSection, PageShell } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatEuros } from "@/lib/billing/catalog";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  countPlatformUsers,
  listPlatformActivity,
  listPlatformTenants,
  listPlatformUsers,
  manualPlansDue,
  requirePlatformAdminPage,
  summarizePlatform,
  type PlatformTenantRow,
  type PlatformUserFilter,
} from "@/server/platform/service";

export const metadata: Metadata = { title: "Plataforma" };

const TABS = [
  { id: "resumen", label: "Resumen" },
  { id: "espacios", label: "Espacios" },
  { id: "usuarios", label: "Usuarios" },
  { id: "actividad", label: "Actividad" },
] as const;
type TabId = (typeof TABS)[number]["id"];

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function param(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
}

/** Filtro de estado de la pestaña Espacios. */
function matchesState(row: PlatformTenantRow, filter: string) {
  switch (filter) {
    case "paying": return ["active", "grace", "custom"].includes(row.state);
    case "custom": return Boolean(row.customPlanName);
    case "trial": return row.state === "trial";
    case "risk": return ["grace", "past_due"].includes(row.state);
    case "readonly": return ["past_due", "trial_expired", "canceled"].includes(row.state);
    case "exempt": return row.state === "exempt";
    case "suspended": return row.state === "suspended";
    default: return true;
  }
}

const tenantHref = (id: string) => `/plataforma?tab=espacios&q=${id}`;

function serializeTenant(row: PlatformTenantRow) {
  return {
    ...row,
    createdAt: row.createdAt.toISOString(),
    trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
    suspendedAt: row.suspendedAt?.toISOString() ?? null,
    deletionRequestedAt: row.deletionRequestedAt?.toISOString() ?? null,
    pastDueSince: row.pastDueSince?.toISOString() ?? null,
    currentPeriodEndsAt: row.currentPeriodEndsAt?.toISOString() ?? null,
    customPlanPaidUntil: row.customPlanPaidUntil?.toISOString() ?? null,
  };
}

function TenantList({ title, description, rows, detail }: { title: string; description: string; rows: PlatformTenantRow[]; detail: (row: PlatformTenantRow) => string }) {
  return (
    <PageSection title={title} description={description}>
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">Ninguno.</p> : (
        <ul className="divide-y divide-window-shadow text-sm">
          {rows.slice(0, 8).map((row) => (
            <li className="flex flex-wrap items-center justify-between gap-2 py-1.5" key={row.id}>
              <Link className="min-w-0 truncate font-bold text-link underline-offset-2 hover:underline" href={tenantHref(row.id)}>{row.name}</Link>
              <span className="text-xs text-muted-foreground">{detail(row)}</span>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}

/** Panel interno de la plataforma (solo administradores): clientes, usuarios, cobro, IA y soporte. */
export default async function PlatformPage({ searchParams }: { searchParams: SearchParams }) {
  const admin = await requirePlatformAdminPage();
  const params = await searchParams;
  const rawTab = param(params.tab);
  const tab: TabId = TABS.some((entry) => entry.id === rawTab) ? (rawTab as TabId) : param(params.q) ? "espacios" : "resumen";
  const q = param(params.q);

  return (
    <PageShell>
      <PageHeader title="Plataforma" description="Todos los clientes de Norpie: espacios, usuarios, suscripciones, planes personalizados y soporte. Todo queda auditado." />
      <nav aria-label="Secciones de la plataforma" className="flex flex-wrap gap-1 border-b border-window-dark-shadow">
        {TABS.map((entry) => (
          <Link
            aria-current={tab === entry.id ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex min-h-9 items-center rounded-t-surface border border-window-dark-shadow px-3 font-mono text-xs font-bold pointer-coarse:min-h-11",
              tab === entry.id ? "border-b-card bg-card" : "bg-window-panel text-window-muted hover:bg-window-highlight",
            )}
            href={`/plataforma?tab=${entry.id}`}
            key={entry.id}
          >
            {entry.label}
          </Link>
        ))}
      </nav>
      {tab === "resumen" ? <Overview /> : null}
      {tab === "espacios" ? <Tenants q={q} state={param(params.estado)} /> : null}
      {tab === "usuarios" ? <Users filter={param(params.filtro) || "all"} q={q} selfId={admin.id} /> : null}
      {tab === "actividad" ? <Activity /> : null}
    </PageShell>
  );
}

async function Overview() {
  const [tenants, users] = await Promise.all([listPlatformTenants({ limit: 5000 }), countPlatformUsers()]);
  const summary = summarizePlatform(tenants);
  const trialsEnding = tenants.filter((row) => row.state === "trial" && row.trialEndsAt).sort((a, b) => a.trialEndsAt!.getTime() - b.trialEndsAt!.getTime());
  const atRisk = tenants.filter((row) => ["grace", "past_due"].includes(row.state));
  const manualDue = manualPlansDue(tenants);
  const topRevenue = [...tenants].filter((row) => row.monthlyRevenueCents > 0).sort((a, b) => b.monthlyRevenueCents - a.monthlyRevenueCents);
  const recent = tenants.slice(0, 8);
  return (
    <>
      <section aria-label="Cifras" className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <MetricCard helper="sin IVA, lo que pagan ahora" label="Ingresos al mes" value={formatEuros(summary.monthlyRevenueCents)} />
        <MetricCard helper={`${summary.custom} con plan personalizado`} href="/plataforma?tab=espacios&estado=paying" label="De pago" value={String(summary.paying)} />
        <MetricCard helper={`${summary.trialEndingSoon} acaban en 7 días`} href="/plataforma?tab=espacios&estado=trial" label="En prueba" value={String(summary.trial)} />
        <MetricCard helper={`${summary.grace} en gracia`} href="/plataforma?tab=espacios&estado=readonly" label="Solo lectura" tone={summary.readOnly ? "warning" : "neutral"} value={String(summary.readOnly)} />
        <MetricCard helper={`${summary.newLast30} nuevos en 30 días · ${summary.exempt} cortesía · ${summary.suspended} suspendidos`} href="/plataforma?tab=espacios" label="Espacios" value={String(summary.tenants)} />
        <MetricCard helper={`${users.new30} nuevos en 30 días · ${users.twoFactor} con 2 pasos · ${users.blocked} bloqueados`} href="/plataforma?tab=usuarios" label="Usuarios" value={String(users.total)} />
      </section>
      <section aria-label="Uso de la IA" className="grid gap-3 sm:grid-cols-2">
        <MetricCard helper={`${summary.monthReadings} lecturas de facturas este mes`} label="Coste de la IA del mes" value={`${summary.monthOcrCostUsd.toFixed(2)} $`} />
        <MetricCard helper="ingresos al mes por cada cliente de pago" label="Ingreso medio" value={summary.paying ? formatEuros(Math.round(summary.monthlyRevenueCents / summary.paying)) : "—"} />
      </section>
      <div className="grid gap-3 lg:grid-cols-2">
        <TenantList description="Las más cercanas primero: buen momento para escribirles." detail={(row) => `acaba el ${formatDate(row.trialEndsAt!)} · ${row.ownerEmail}`} rows={trialsEnding} title="Pruebas que terminan" />
        <TenantList description="Cobro fallido: en gracia o ya en solo lectura." detail={(row) => `${TENANT_STATE[row.state]?.label ?? row.state} · ${row.ownerEmail}`} rows={atRisk} title="Impagos" />
        <TenantList description="Cobro manual que vence en 7 días o ya vencido." detail={(row) => (row.customPlanPaidUntil ? `pagado hasta ${formatDate(row.customPlanPaidUntil)}` : "sin pagos registrados")} rows={manualDue} title="Planes manuales por cobrar" />
        <TenantList description="Los que más pagan al mes." detail={(row) => `${formatEuros(row.monthlyRevenueCents)}/mes · ${TENANT_STATE[row.state]?.label ?? row.state}`} rows={topRevenue} title="Mejores clientes" />
        <TenantList description="Últimas altas." detail={(row) => `${formatDate(row.createdAt)} · ${row.ownerEmail}`} rows={recent} title="Nuevos espacios" />
      </div>
    </>
  );
}

async function Tenants({ q, state }: { q: string; state: string }) {
  const rows = (await listPlatformTenants({ q, limit: 5000 })).filter((row) => matchesState(row, state)).slice(0, 300);
  return <PlatformTenants initialQuery={q} initialState={state} key={`${q}|${state}`} tenants={rows.map(serializeTenant)} />;
}

async function Users({ q, filter, selfId }: { q: string; filter: string; selfId: string }) {
  const valid = USER_FILTERS.some((entry) => entry.value === filter) ? (filter as PlatformUserFilter) : "all";
  const rows = await listPlatformUsers({ q, filter: valid });
  return (
    <PlatformUsers
      initialFilter={valid}
      initialQuery={q}
      key={`${q}|${valid}`}
      selfId={selfId}
      users={rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), disabledAt: row.disabledAt?.toISOString() ?? null, lastSeenAt: row.lastSeenAt?.toISOString() ?? null }))}
    />
  );
}


async function Activity() {
  const rows = await listPlatformActivity({ limit: 200 });
  return (
    <PageSection description="Las 200 últimas acciones de los administradores y de cobro de los clientes." title="Actividad">
      {rows.length === 0 ? <p className="text-xs text-muted-foreground">Sin actividad todavía.</p> : (
        <ul className="divide-y divide-window-shadow text-sm" data-testid="platform-activity">
          {rows.map((row) => (
            <li className="flex flex-wrap items-center justify-between gap-2 py-1.5" key={row.id}>
              <span className="min-w-0">
                <span className="font-bold">{ACTION_LABEL[row.action] ?? row.action}</span>
                {row.tenantName ? <> · <Link className="text-link underline-offset-2 hover:underline" href={tenantHref(row.tenantId)}>{row.tenantName}</Link></> : null}
                {row.action.startsWith("platform.") ? <StatusBadge className="ml-1.5" tone="info">Admin</StatusBadge> : null}
              </span>
              <span className="text-xs text-muted-foreground">{row.actorName ?? "Sistema"}{row.actorEmail ? ` (${row.actorEmail})` : ""} · {formatDateTime(row.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </PageSection>
  );
}
