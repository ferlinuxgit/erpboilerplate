"use client";

import { Copy } from "@phosphor-icons/react";
import { useId, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { AccessibleField, readApiError } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/page";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { getCsrfHeader } from "@/lib/csrf-client";
import { formatDateTime } from "@/lib/format";
import type { InboundAddressView } from "@/server/inbound-mail/service";

const COPY = {
  expenses: {
    testId: "inbound-address-expenses",
    intro: "Reenvía aquí las facturas que recibas, o dásela a tus proveedores: cada PDF o imagen adjunta aparece en la bandeja de gastos, ya leída con IA. No tienes que configurar ningún buzón.",
    createLabel: "Crear mi dirección para facturas",
    sendersHelp: "Opcional. Si pones direcciones o dominios (@proveedor.com), solo se aceptan sus correos. Vacío: cualquiera que conozca la dirección.",
    imported: (count: number) => `${count} ${count === 1 ? "documento" : "documentos"} a la bandeja`,
  },
  statements: {
    testId: "inbound-address-statements",
    intro: "Pon esta dirección en la banca online de empresa como destino del envío diario del extracto Norma 43: cada extracto se importa en la cuenta con el mismo IBAN, sin duplicados. No tienes que configurar ningún buzón.",
    createLabel: "Crear mi dirección para extractos",
    sendersHelp: "Opcional. Pon el dominio desde el que envía tu banco (por ejemplo @bbva.com) para aceptar solo sus correos. Vacío: cualquiera que conozca la dirección.",
    imported: (count: number) => `${count} ${count === 1 ? "movimiento importado" : "movimientos importados"}`,
  },
} as const;

/**
 * Dirección de correo propia de la empresa en Norpie (`gastos-…@in.norpie.com`): la forma más
 * sencilla de recibir facturas o extractos por email, sin contraseñas de buzón.
 */
export function InboundAddressCard({ canManage = true, initial, variant }: { canManage?: boolean; initial: InboundAddressView; variant: "expenses" | "statements" }) {
  const copy = COPY[variant];
  const id = useId();
  const [view, setView] = useState(initial);
  const [senders, setSenders] = useState(initial.allowedSenders);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const api = `/api/settings/inbound-mail/${variant}`;

  async function call(action: string, url: string, init: RequestInit, success?: string) {
    setBusy(action);
    setError(null);
    try {
      const response = await fetch(url, { ...init, headers: { "Content-Type": "application/json", ...getCsrfHeader(), ...init.headers } });
      if (!response.ok) throw new Error(await readApiError(response, "No se pudo guardar la dirección."));
      const next = (await response.json()) as InboundAddressView;
      setView(next);
      setSenders(next.allowedSenders);
      if (success) toast.success(success);
      return true;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo guardar la dirección.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function copyAddress() {
    if (!view.address) return;
    try {
      await navigator.clipboard.writeText(view.address);
      toast.success("Dirección copiada.");
    } catch {
      toast.error("No se pudo copiar: selecciónala y cópiala a mano.");
    }
  }

  if (!view.available) return null;

  return (
    <div className="space-y-3 border border-window-dark-shadow bg-window-panel p-3" data-testid={copy.testId}>
      <p className="text-sm">{copy.intro}</p>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}

      {!view.address ? (
        canManage ? (
          <Button data-testid="inbound-address-create" disabled={busy !== null} onClick={() => void call("create", api, { method: "POST" }, "Dirección creada.")} type="button">
            {busy === "create" ? "Creando…" : copy.createLabel}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Pide a un administrador que cree la dirección.</p>
        )
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 break-all border border-window-shadow bg-card px-2 py-1 font-mono text-sm font-bold select-all" data-testid="inbound-address">
              {view.address}
            </code>
            <Button onClick={() => void copyAddress()} size="sm" type="button" variant="outline">
              <Copy aria-hidden="true" /> Copiar
            </Button>
            <StatusBadge tone={view.enabled ? "success" : "warning"}>{view.enabled ? "Activa" : "Pausada"}</StatusBadge>
          </div>
          <p className="text-xs text-muted-foreground" data-testid="inbound-address-stats">
            {view.receivedCount === 0
              ? "Todavía no ha llegado ningún correo."
              : `${view.receivedCount} ${view.receivedCount === 1 ? "correo recibido" : "correos recibidos"} · el último ${view.lastReceivedAt ? formatDateTime(view.lastReceivedAt) : ""} (${copy.imported(view.lastImportedCount)})`}
          </p>
          {view.lastError ? <InlineAlert tone="warning">{view.lastError}</InlineAlert> : null}

          {canManage ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-xs font-bold text-muted-foreground">Opciones</summary>
              <div className="mt-2 space-y-3">
                <AccessibleField helperText={copy.sendersHelp} id={`${id}-senders`} label="Remitentes permitidos">
                  <Textarea id={`${id}-senders`} onChange={(event) => setSenders(event.target.value)} placeholder="@proveedor.com, tu@correo.es" rows={2} value={senders} />
                </AccessibleField>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={busy !== null || senders === view.allowedSenders}
                    onClick={() => void call("senders", api, { method: "PATCH", body: JSON.stringify({ allowedSenders: senders }) }, "Remitentes guardados.")}
                    size="sm"
                    type="button"
                  >
                    Guardar remitentes
                  </Button>
                  <Button
                    disabled={busy !== null}
                    onClick={() => void call("toggle", api, { method: "PATCH", body: JSON.stringify({ enabled: !view.enabled }) }, view.enabled ? "Dirección pausada: los correos se rechazarán." : "Dirección activada.")}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {view.enabled ? "Pausar" : "Activar"}
                  </Button>
                  <Button disabled={busy !== null} onClick={() => setConfirmRotate(true)} size="sm" type="button" variant="ghost">
                    Cambiar dirección…
                  </Button>
                </div>
              </div>
            </details>
          ) : null}
        </>
      )}

      <Dialog
        description="Te daremos una dirección nueva y la actual dejará de recibir correo al momento. Tendrás que cambiarla allí donde la hayas puesto (proveedores, banco…). Úsalo si te llega correo basura."
        onClose={() => setConfirmRotate(false)}
        open={confirmRotate}
        title="¿Cambiar la dirección?"
      >
        <DialogFooter>
          <Button onClick={() => setConfirmRotate(false)} type="button" variant="outline">Cancelar</Button>
          <Button
            disabled={busy !== null}
            onClick={async () => {
              if (await call("rotate", `${api}/rotate`, { method: "POST" }, "Dirección cambiada.")) setConfirmRotate(false);
            }}
            type="button"
          >
            Cambiar dirección
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
