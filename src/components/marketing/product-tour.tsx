"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { RetroWindow } from "@/components/marketing/retro-window";
import { StatusBadge } from "@/components/ui/status-badge";

type Tone = "success" | "info" | "warning" | "danger" | "neutral";

/** Tabla pequeña de datos de ejemplo. */
function SampleTable({ caption, columns, rows }: { caption: string; columns: readonly string[]; rows: readonly (readonly (string | { text: string; tone: Tone })[])[] }) {
  return (
    <table className="w-full border border-window-dark-shadow bg-card text-left text-sm shadow-sunken">
      <caption className="sr-only">{caption}</caption>
      <thead className="bg-window-panel font-mono text-xs text-window-muted">
        <tr>
          {columns.map((column, index) => (
            <th className={`px-2 py-1.5 font-bold ${index === columns.length - 1 ? "text-right" : ""} ${index === 1 && columns.length > 3 ? "hidden sm:table-cell" : ""}`} key={column} scope="col">{column}</th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-window-shadow">
        {rows.map((row, rowIndex) => (
          <tr key={rowIndex}>
            {row.map((cell, index) => (
              <td className={`px-2 py-1.5 ${index === row.length - 1 ? "text-right" : ""} ${index === 1 && row.length > 3 ? "hidden truncate sm:table-cell" : ""} ${index === 0 ? "font-mono text-xs" : ""} ${typeof cell === "string" && /€|%/.test(cell) ? "font-mono tabular-nums" : ""}`} key={index}>
                {typeof cell === "string" ? cell : <StatusBadge tone={cell.tone}>{cell.text}</StatusBadge>}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Metrics({ items }: { items: readonly { label: string; value: string }[] }) {
  return (
    <dl className="grid grid-cols-3 gap-2">
      {items.map((metric) => (
        <div className="min-w-0 rounded-control border border-window-dark-shadow bg-card px-2 py-1.5 shadow-sunken" key={metric.label}>
          <dt className="truncate font-mono text-[0.68rem] font-bold uppercase text-muted-foreground">{metric.label}</dt>
          <dd className="mt-0.5 truncate font-mono text-base font-bold tabular-nums sm:text-xl">{metric.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 rounded-control border border-window-dark-shadow bg-window-highlight px-2 py-1.5 text-xs leading-5">{children}</p>;
}

const TABS: readonly { id: string; label: string; title: string; render: () => ReactNode }[] = [
  {
    id: "panel",
    label: "Panel",
    title: "Panel · Noviembre",
    render: () => (
      <>
        <Metrics items={[{ label: "Facturado", value: "24.380 €" }, { label: "Por cobrar", value: "3.912 €" }, { label: "En bancos", value: "41.207 €" }]} />
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div className="rounded-control border border-window-dark-shadow bg-card p-2 shadow-sunken">
            <p className="font-mono text-xs font-bold uppercase text-muted-foreground">Ventas por mes</p>
            <div aria-hidden="true" className="mt-2 flex h-16 items-end gap-1">
              {[38, 52, 45, 61, 58, 74, 66, 82].map((height, index) => (
                <span className="flex-1 border border-window-dark-shadow bg-primary" key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
          </div>
          <ul className="space-y-1 rounded-control border border-window-dark-shadow bg-card p-2 text-xs shadow-sunken">
            <li className="font-mono font-bold uppercase text-muted-foreground">Pendiente</li>
            <li className="flex justify-between gap-2"><span>Modelo 303 · 4T</span><StatusBadge tone="warning">Vence el 30</StatusBadge></li>
            <li className="flex justify-between gap-2"><span>2 facturas vencidas</span><StatusBadge tone="danger">Reclamar</StatusBadge></li>
            <li className="flex justify-between gap-2"><span>5 movimientos sin conciliar</span><StatusBadge tone="info">Revisar</StatusBadge></li>
          </ul>
        </div>
      </>
    ),
  },
  {
    id: "facturas",
    label: "Facturas",
    title: "Ventas · Facturas",
    render: () => (
      <>
        <SampleTable
          caption="Facturas de ejemplo"
          columns={["Número", "Cliente", "Estado", "Total"]}
          rows={[
            ["F-2026-0142", "Talleres Ruiz, S.L.", { text: "Cobrada", tone: "success" }, "1.452,00 €"],
            ["F-2026-0141", "Café Marítimo", { text: "Enviada", tone: "info" }, "318,40 €"],
            ["F-2026-0140", "Lucía Pérez Gil", { text: "Vence hoy", tone: "warning" }, "96,80 €"],
            ["R-2026-0007", "Talleres Ruiz, S.L.", { text: "Abono", tone: "neutral" }, "−120,00 €"],
          ]}
        />
        <Note>Cada factura se registra con VERI*FACTU al emitirla y su PDF lleva el QR de la Agencia Tributaria.</Note>
      </>
    ),
  },
  {
    id: "gastos",
    label: "Gastos",
    title: "Compras · Facturas recibidas",
    render: () => (
      <>
        <SampleTable
          caption="Gastos de ejemplo"
          columns={["Fecha", "Proveedor", "Origen", "Total"]}
          rows={[
            ["28/11", "Gasolinera Sur", { text: "Foto", tone: "info" }, "42,30 €"],
            ["27/11", "Suministros Norte", { text: "Correo", tone: "info" }, "605,00 €"],
            ["25/11", "Alquiler local", { text: "Recurrente", tone: "neutral" }, "900,00 €"],
          ]}
        />
        <Note>La IA ha leído proveedor, fecha, base, IVA y retención. Solo tienes que confirmar.</Note>
      </>
    ),
  },
  {
    id: "banco",
    label: "Banco",
    title: "Tesorería · Conciliación",
    render: () => (
      <>
        <SampleTable
          caption="Movimientos de ejemplo"
          columns={["Fecha", "Concepto", "Estado", "Importe"]}
          rows={[
            ["28/11", "TRANSF TALLERES RUIZ", { text: "F-2026-0142", tone: "success" }, "1.452,00 €"],
            ["28/11", "COMISION MANTENIMIENTO", { text: "Regla → 626", tone: "success" }, "−6,00 €"],
            ["27/11", "BIZUM 6612", { text: "Sin emparejar", tone: "warning" }, "45,00 €"],
          ]}
        />
        <Note>Los movimientos llegan por PSD2 o con el fichero de tu banco. Solo revisas lo que no cuadra.</Note>
      </>
    ),
  },
  {
    id: "contabilidad",
    label: "Contabilidad",
    title: "Contabilidad · Diario",
    render: () => (
      <>
        <SampleTable
          caption="Asiento de ejemplo"
          columns={["Cuenta", "Descripción", "Debe", "Haber"]}
          rows={[
            ["430.0042", "Talleres Ruiz, S.L.", "1.452,00 €", ""],
            ["700.0000", "Ventas de mercaderías", "", "1.200,00 €"],
            ["477.0021", "IVA repercutido 21 %", "", "252,00 €"],
          ]}
        />
        <Note>Asiento 2026/0318 · generado al emitir la factura F-2026-0142. Cuadra: 1.452,00 € = 1.452,00 €.</Note>
      </>
    ),
  },
  {
    id: "impuestos",
    label: "Impuestos",
    title: "Impuestos · Modelo 303 · 4T",
    render: () => (
      <>
        <Metrics items={[{ label: "Repercutido", value: "5.119 €" }, { label: "Soportado", value: "3.015 €" }, { label: "A ingresar", value: "2.104 €" }]} />
        <ul className="mt-3 space-y-1 rounded-control border border-window-dark-shadow bg-card p-2 text-xs shadow-sunken">
          <li className="flex justify-between gap-2"><span>Libro de IVA cuadrado con el diario</span><StatusBadge tone="success">OK</StatusBadge></li>
          <li className="flex justify-between gap-2"><span>Facturas sin registrar en VERI*FACTU</span><StatusBadge tone="success">0</StatusBadge></li>
          <li className="flex justify-between gap-2"><span>Fichero para la sede de la AEAT</span><StatusBadge tone="info">Listo</StatusBadge></li>
        </ul>
      </>
    ),
  },
  {
    id: "tpv",
    label: "TPV",
    title: "TPV · Mesa 4",
    render: () => (
      <>
        <SampleTable
          caption="Comanda de ejemplo"
          columns={["Uds.", "Producto", "Importe"]}
          rows={[
            ["2", "Menú del día", "28,00 €"],
            ["1", "Agua 1 l", "2,50 €"],
            ["2", "Café solo", "2,80 €"],
          ]}
        />
        <div className="mt-2 flex items-center justify-between rounded-control border border-window-dark-shadow bg-window-highlight px-2 py-1.5">
          <span className="font-mono text-xs font-bold uppercase">Total · factura simplificada</span>
          <span className="font-mono text-lg font-bold tabular-nums">33,30 €</span>
        </div>
      </>
    ),
  },
];

/**
 * Simulación de la aplicación en el titular: pestañas con pantallas de ejemplo de cada área.
 * No guarda nada ni llama a ningún servicio.
 */
export function ProductTour() {
  const [active, setActive] = useState(TABS[0].id);
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tab = TABS.find((entry) => entry.id === active) ?? TABS[0];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((entry) => entry.id === active);
    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = TABS[(next + TABS.length) % TABS.length];
    setActive(target.id);
    refs.current[target.id]?.focus();
  };

  return (
    <div className="min-w-0" data-testid="product-tour">
      <div aria-label="Áreas de Norpie" className="mb-2 flex gap-1 overflow-x-auto pb-1" onKeyDown={onKeyDown} role="tablist">
        {TABS.map((entry) => {
          const selected = entry.id === active;
          return (
            <button
              aria-controls={`tour-panel-${entry.id}`}
              aria-selected={selected}
              className={`min-h-9 shrink-0 rounded-control border border-window-dark-shadow px-2.5 font-mono text-xs font-bold ${selected ? "bg-primary text-primary-foreground shadow-pressed" : "bg-window-surface shadow-raised hover:bg-window-highlight"}`}
              id={`tour-tab-${entry.id}`}
              key={entry.id}
              onClick={() => setActive(entry.id)}
              ref={(node) => { refs.current[entry.id] = node; }}
              role="tab"
              tabIndex={selected ? 0 : -1}
              type="button"
            >
              {entry.label}
            </button>
          );
        })}
      </div>
      <RetroWindow elevation="featured" title={tab.title} titleAside={<StatusBadge className="hidden bg-window-surface sm:inline-flex" tone="success">VERI*FACTU OK</StatusBadge>}>
        <div aria-labelledby={`tour-tab-${tab.id}`} id={`tour-panel-${tab.id}`} role="tabpanel" tabIndex={0}>
          {tab.render()}
          <p className="mt-2 font-mono text-xs text-window-muted">Simulación con datos de ejemplo · pulsa las pestañas para ver cada área.</p>
        </div>
      </RetroWindow>
    </div>
  );
}
