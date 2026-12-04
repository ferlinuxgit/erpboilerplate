"use client";

import { MagnifyingGlass } from "@phosphor-icons/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { ROLE_LABEL, USER_FILTERS, platformPatch } from "@/components/platform/platform-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageSection } from "@/components/ui/page";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDate, formatDateTime } from "@/lib/format";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  platformAdmin: boolean;
  disabledAt: string | null;
  twoFactor: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  activeSessions: number;
  spaces: { tenantId: string; tenantName: string; role: string }[];
};

type Action = { action: string; label: string; success: string; confirm?: string; variant?: "outline" | "ghost" | "destructive" };

function actionsFor(row: UserRow, selfId: string): Action[] {
  const actions: Action[] = [{ action: "revokeSessions", label: "Cerrar sesiones", success: "Sesiones cerradas.", variant: "ghost" }];
  if (!row.emailVerified) actions.push({ action: "verifyEmail", label: "Marcar email verificado", success: "Email marcado como verificado.", variant: "ghost" });
  if (row.twoFactor) actions.push({ action: "resetTwoFactor", label: "Quitar 2 pasos", success: "Verificación en dos pasos quitada.", confirm: `¿Quitar la verificación en dos pasos de ${row.email}? Hazlo solo si has comprobado su identidad (p. ej. ha perdido el móvil).`, variant: "ghost" });
  if (row.id !== selfId) {
    actions.push(row.platformAdmin
      ? { action: "removeAdmin", label: "Quitar admin", success: "Ya no es administrador de la plataforma.", confirm: `¿Quitar a ${row.email} el acceso a este panel?`, variant: "ghost" }
      : { action: "makeAdmin", label: "Hacer admin", success: "Ahora es administrador de la plataforma.", confirm: `¿Dar a ${row.email} acceso total a este panel (todos los clientes y cobros)?`, variant: "ghost" });
    actions.push(row.disabledAt
      ? { action: "enable", label: "Desbloquear", success: "Usuario desbloqueado.", variant: "outline" }
      : { action: "disable", label: "Bloquear", success: "Usuario bloqueado.", confirm: `¿Bloquear a ${row.email}? No podrá entrar y se cerrarán sus sesiones.`, variant: "destructive" });
  }
  return actions;
}

/** Todos los usuarios de la plataforma con sus espacios y acciones de soporte. */
export function PlatformUsers({ users, selfId, initialQuery, initialFilter }: { users: UserRow[]; selfId: string; initialQuery: string; initialFilter: string }) {
  const router = useRouter();
  const [query, setQuery] = useState(initialQuery);
  const [filter, setFilter] = useState(initialFilter);
  const [busy, setBusy] = useState<string | null>(null);

  const search = (nextQuery: string, nextFilter: string) => {
    const params = new URLSearchParams({ tab: "usuarios" });
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    if (nextFilter && nextFilter !== "all") params.set("filtro", nextFilter);
    router.push(`/plataforma?${params}`);
  };

  const run = async (row: UserRow, entry: Action) => {
    if (entry.confirm && !window.confirm(entry.confirm)) return;
    setBusy(`${row.id}:${entry.action}`);
    try {
      await platformPatch(`/api/platform/users/${row.id}`, { action: entry.action });
      toast.success(entry.success);
      router.refresh();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo completar la acción.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <PageSection title="Usuarios" description={`${users.length} resultado${users.length === 1 ? "" : "s"} (como máximo 300; afina con la búsqueda). Todo queda en la auditoría.`}>
      <form className="mb-3 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); search(query, filter); }}>
        <Input aria-label="Buscar usuario por nombre, email o id" className="max-w-md" onChange={(event) => setQuery(event.target.value)} placeholder="Nombre, email o id" value={query} />
        <Select aria-label="Filtrar usuarios" className="w-auto" onChange={(event) => { setFilter(event.target.value); search(query, event.target.value); }} value={filter}>
          {USER_FILTERS.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
        </Select>
        <Button type="submit" variant="outline"><MagnifyingGlass aria-hidden="true" />Buscar</Button>
      </form>
      <ul className="divide-y divide-window-shadow rounded-surface border border-window-dark-shadow" data-testid="platform-users">
        {users.map((row) => (
          <li className="space-y-1.5 p-2.5" key={row.id}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-sm font-bold">{row.name} <span className="font-normal text-muted-foreground">· {row.email}</span></p>
                <p className="text-xs text-muted-foreground">
                  Alta {formatDate(row.createdAt)} · {row.lastSeenAt ? `última actividad ${formatDateTime(row.lastSeenAt)}` : "sin sesiones"} · {row.activeSessions} sesión{row.activeSessions === 1 ? "" : "es"} abierta{row.activeSessions === 1 ? "" : "s"}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {row.platformAdmin ? <StatusBadge tone="info">Admin plataforma</StatusBadge> : null}
                {row.disabledAt ? <StatusBadge tone="danger">Bloqueado</StatusBadge> : null}
                {!row.emailVerified ? <StatusBadge tone="warning">Sin verificar</StatusBadge> : null}
                {row.twoFactor ? <StatusBadge tone="success">2 pasos</StatusBadge> : null}
              </div>
            </div>
            <p className="text-xs">
              {row.spaces.length === 0 ? <span className="text-muted-foreground">Sin espacios.</span> : row.spaces.map((space, index) => (
                <span key={space.tenantId}>
                  {index > 0 ? " · " : ""}
                  <Link className="text-link underline-offset-2 hover:underline" href={`/plataforma?tab=espacios&q=${space.tenantId}`}>{space.tenantName}</Link>
                  <span className="text-muted-foreground"> ({ROLE_LABEL[space.role] ?? space.role.toLowerCase()})</span>
                </span>
              ))}
            </p>
            <div className="flex flex-wrap gap-1">
              {actionsFor(row, selfId).map((entry) => (
                <Button disabled={busy !== null} key={entry.action} onClick={() => void run(row, entry)} size="sm" type="button" variant={entry.variant ?? "ghost"}>
                  {busy === `${row.id}:${entry.action}` ? "…" : entry.label}
                </Button>
              ))}
            </div>
          </li>
        ))}
        {users.length === 0 ? <li className="p-3 text-sm text-muted-foreground">Ningún usuario coincide con la búsqueda.</li> : null}
      </ul>
    </PageSection>
  );
}
