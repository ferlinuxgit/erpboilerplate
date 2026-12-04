"use client";

import { useState } from "react";
import { toast } from "sonner";

import { INTERVAL_LABEL, platformPatch } from "@/components/platform/platform-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { Textarea } from "@/components/ui/textarea";
import { BASE_PLAN, MODULE_MONTHLY_CENTS, formatEuros } from "@/lib/billing/catalog";
import { formatDate } from "@/lib/format";
import { MODULES, type ModuleId } from "@/modules/registry";

export type CustomPlanData = {
  name: string;
  amountCents: number;
  interval: string;
  modules: string[];
  billing: string;
  paidUntil: string | null;
  internalNotes: string | null;
};

const STATUS: Record<string, { label: string; tone: "success" | "info" | "warning" | "neutral" }> = {
  manual: { label: "Cobro manual", tone: "neutral" },
  not_subscribed: { label: "Pendiente de que lo contrate", tone: "info" },
  switch_pending: { label: "Su suscripción aún no lo cobra", tone: "warning" },
  change_pending: { label: "Cambio de precio sin aplicar", tone: "warning" },
  applied: { label: "Cobrándose en Stripe", tone: "success" },
};

function parseEuros(value: string) {
  const normalized = value.replace(/\s|€/g, "").replace(/\./g, "").replace(",", ".");
  const number = Number(normalized);
  return Number.isFinite(number) ? Math.round(number * 100) : NaN;
}

function centsToInput(cents: number) {
  return (cents / 100).toLocaleString("es-ES", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2, useGrouping: false });
}

/** Precio de referencia (plan base + módulos sueltos) para comparar con el pactado. */
function referenceMonthlyCents(modules: ReadonlySet<ModuleId>) {
  return BASE_PLAN.monthlyCents + [...modules].reduce((total, id) => total + MODULE_MONTHLY_CENTS[id], 0);
}

/** Editor del plan personalizado de un espacio (panel de plataforma). */
export function CustomPlanEditor({ tenantId, plan, status, onChanged }: { tenantId: string; plan: CustomPlanData | null; status: string | null; onChanged: () => Promise<void> | void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(plan?.name ?? "Plan personalizado");
  const [amount, setAmount] = useState(plan ? centsToInput(plan.amountCents) : "");
  const [interval, setPlanInterval] = useState(plan?.interval ?? "month");
  const [billing, setBilling] = useState(plan?.billing ?? "stripe");
  const [paidUntil, setPaidUntil] = useState(plan?.paidUntil?.slice(0, 10) ?? "");
  const [notes, setNotes] = useState(plan?.internalNotes ?? "");
  const [modules, setModules] = useState<Set<ModuleId>>(() => new Set((plan?.modules ?? []) as ModuleId[]));
  const [busy, setBusy] = useState(false);
  const url = `/api/platform/tenants/${tenantId}`;

  const run = async (work: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await work();
      toast.success(success);
      await onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo completar la acción.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: ModuleId, checked: boolean) =>
    setModules((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(id);
        for (const dependency of MODULES.find((entry) => entry.id === id)?.dependsOn ?? []) next.add(dependency);
      } else {
        next.delete(id);
        for (const entry of MODULES) if (entry.dependsOn?.includes(id)) next.delete(entry.id);
      }
      return next;
    });

  const save = () => {
    const amountCents = parseEuros(amount);
    if (!Number.isInteger(amountCents) || amountCents < 0) {
      toast.error("Escribe el importe en euros, por ejemplo 49 o 49,90.");
      return;
    }
    void run(async () => {
      await platformPatch(url, { action: "saveCustomPlan", plan: { name, amountCents, interval, modules: [...modules], billing, paidUntil: billing === "manual" && paidUntil ? paidUntil : null, internalNotes: notes } });
      setEditing(false);
    }, "Plan personalizado guardado.");
  };

  if (!editing) {
    return (
      <div className="space-y-2 rounded-surface border border-window-shadow bg-card p-2.5" data-testid="custom-plan">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-mono text-xs font-bold uppercase">Plan personalizado</p>
          {status ? <StatusBadge tone={STATUS[status]?.tone ?? "neutral"}>{STATUS[status]?.label ?? status}</StatusBadge> : null}
        </div>
        {plan ? (
          <>
            <p className="text-sm"><strong>{plan.name}</strong> · <span className="font-mono">{formatEuros(plan.amountCents)}/{INTERVAL_LABEL[plan.interval]}</span> + IVA · cobro {plan.billing === "stripe" ? "por Stripe" : "manual"}</p>
            <p className="text-xs text-muted-foreground">Incluye el plan base{plan.modules.length ? ` y ${plan.modules.map((id) => MODULES.find((entry) => entry.id === id)?.name ?? id).join(", ")}` : " (sin módulos)"}.</p>
            {plan.billing === "manual" ? <p className="text-xs">{plan.paidUntil ? `Pagado hasta el ${formatDate(plan.paidUntil)}` : "Sin pagos registrados: la cuenta no está activa por este plan."}</p> : null}
            {plan.internalNotes ? <p className="whitespace-pre-wrap text-xs text-muted-foreground">Nota interna: {plan.internalNotes}</p> : null}
            <div className="flex flex-wrap gap-1.5">
              <Button disabled={busy} onClick={() => setEditing(true)} size="sm" type="button" variant="outline">Cambiar</Button>
              {plan.billing === "manual" ? (
                <Button disabled={busy} onClick={() => { const periods = Number(window.prompt(`¿Cuántos periodos (${INTERVAL_LABEL[plan.interval]}es) ha pagado?`, "1")); if (Number.isInteger(periods) && periods > 0) void run(() => platformPatch(url, { action: "customPlanPayment", periods, note: "" }), "Pago registrado."); }} size="sm" type="button">Registrar pago</Button>
              ) : null}
              {status === "switch_pending" || status === "change_pending" ? (
                <Button disabled={busy} onClick={() => { if (window.confirm("Se cambiará su suscripción de Stripe a este plan ahora, con prorrateo. ¿Seguir?")) void run(() => platformPatch(url, { action: "applyCustomPlan" }), "Suscripción cambiada al plan personalizado."); }} size="sm" type="button">Aplicar a su suscripción</Button>
              ) : null}
              <Button disabled={busy} onClick={() => { if (window.confirm("¿Retirar el plan personalizado? Volverá al plan base y módulos normales.")) void run(() => platformPatch(url, { action: "removeCustomPlan" }), "Plan personalizado retirado."); }} size="sm" type="button" variant="ghost">Retirar</Button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Usa el plan y los módulos normales.</p>
            <Button disabled={busy} onClick={() => setEditing(true)} size="sm" type="button" variant="outline">Crear plan personalizado</Button>
          </div>
        )}
      </div>
    );
  }

  const reference = referenceMonthlyCents(modules);
  return (
    <form className="space-y-3 rounded-surface border border-window-dark-shadow bg-card p-2.5" data-testid="custom-plan-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <p className="font-mono text-xs font-bold uppercase">{plan ? "Cambiar plan personalizado" : "Nuevo plan personalizado"}</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_9rem_8rem]">
        <div className="grid gap-1">
          <Label htmlFor={`cp-name-${tenantId}`}>Nombre (lo ve el cliente)</Label>
          <Input id={`cp-name-${tenantId}`} maxLength={80} onChange={(event) => setName(event.target.value)} required value={name} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`cp-amount-${tenantId}`}>Importe sin IVA (€)</Label>
          <Input id={`cp-amount-${tenantId}`} inputMode="decimal" onChange={(event) => setAmount(event.target.value)} placeholder="49,90" required value={amount} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor={`cp-interval-${tenantId}`}>Cada</Label>
          <Select id={`cp-interval-${tenantId}`} onChange={(event) => setPlanInterval(event.target.value)} value={interval}>
            <option value="month">Mes</option>
            <option value="year">Año</option>
          </Select>
        </div>
      </div>

      <fieldset>
        <legend className="mb-1 text-xs font-bold">Cómo se cobra</legend>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="flex items-center gap-1.5"><input checked={billing === "stripe"} name={`cp-billing-${tenantId}`} onChange={() => setBilling("stripe")} type="radio" />Con tarjeta (Stripe)</label>
          <label className="flex items-center gap-1.5"><input checked={billing === "manual"} name={`cp-billing-${tenantId}`} onChange={() => setBilling("manual")} type="radio" />Manual (transferencia)</label>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          {billing === "stripe"
            ? "El cliente lo contrata en Plan y facturación. Si ya paga una suscripción, podrás pasarla a este plan con prorrateo."
            : "Tú registras cada pago; la cuenta queda activa hasta la fecha pagada y después pasa a solo lectura."}
        </p>
      </fieldset>

      {billing === "manual" ? (
        <div className="grid max-w-xs gap-1">
          <Label htmlFor={`cp-paid-${tenantId}`}>Pagado hasta (opcional)</Label>
          <Input id={`cp-paid-${tenantId}`} onChange={(event) => setPaidUntil(event.target.value)} type="date" value={paidUntil} />
        </div>
      ) : null}

      <fieldset>
        <legend className="mb-1 text-xs font-bold">Módulos incluidos (el plan base siempre va)</legend>
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {MODULES.map((manifest) => (
            <li key={manifest.id}>
              <label className="flex min-h-9 items-center gap-2 rounded-control border border-window-shadow px-2 py-1 text-sm has-checked:bg-window-panel">
                <input checked={modules.has(manifest.id)} onChange={(event) => toggle(manifest.id, event.target.checked)} type="checkbox" />
                <span className="flex-1">{manifest.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{formatEuros(MODULE_MONTHLY_CENTS[manifest.id])}</span>
              </label>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-xs text-muted-foreground">A precio de tarifa serían unos {formatEuros(reference)}/mes ({formatEuros(reference * 12)}/año).</p>
      </fieldset>

      <div className="grid gap-1">
        <Label htmlFor={`cp-notes-${tenantId}`}>Nota interna (no la ve el cliente)</Label>
        <Textarea id={`cp-notes-${tenantId}`} maxLength={1000} onChange={(event) => setNotes(event.target.value)} rows={2} value={notes} />
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button disabled={busy} type="submit">{busy ? "Guardando…" : "Guardar plan"}</Button>
        <Button disabled={busy} onClick={() => setEditing(false)} type="button" variant="ghost">Cancelar</Button>
      </div>
    </form>
  );
}
