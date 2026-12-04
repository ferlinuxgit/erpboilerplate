import Link from "next/link";
import { ArrowRight, Check } from "@phosphor-icons/react/dist/ssr";

import { RetroWindow } from "@/components/marketing/retro-window";
import { buttonVariants } from "@/components/ui/button";
import { BASE_PLAN, TRIAL_DAYS, formatEuros } from "@/lib/billing/catalog";
import type { Faq } from "@/lib/marketing/content";

/** Encabezado de sección: antetítulo entre corchetes, título y entradilla. */
export function SectionHeading({ eyebrow, title, description, id, align = "left" }: { eyebrow: string; title: string; description?: string; id: string; align?: "left" | "center" }) {
  return (
    <div className={align === "center" ? "mx-auto max-w-3xl text-center" : "max-w-3xl"}>
      <p className="font-mono text-xs font-bold uppercase tracking-[0.06em] text-link">[ {eyebrow} ]</p>
      <h2 className="mt-2 scroll-mt-20 font-mono text-2xl font-bold leading-tight text-balance sm:text-3xl" id={id}>{title}</h2>
      {description ? <p className="mt-2 text-base leading-7 text-muted-foreground">{description}</p> : null}
    </div>
  );
}

/** Lista con marcas de verificación. */
export function CheckList({ items, className, dense }: { items: readonly string[]; className?: string; dense?: boolean }) {
  return (
    <ul className={className ?? "space-y-1.5"}>
      {items.map((item) => (
        <li className={`flex gap-2 ${dense ? "text-sm" : "text-sm leading-6"}`} key={item}>
          <Check aria-hidden="true" className={`${dense ? "mt-0.5" : "mt-1"} size-4 shrink-0 text-success-text`} weight="bold" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** Preguntas frecuentes plegables (sin JavaScript). */
export function FaqList({ faqs }: { faqs: readonly Faq[] }) {
  return (
    <div className="space-y-2">
      {faqs.map((faq) => (
        <details className="group rounded-surface border border-window-dark-shadow bg-window-surface shadow-raised open:shadow-sunken" key={faq.question}>
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-bold [&::-webkit-details-marker]:hidden">
            {faq.question}
            <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center border border-window-dark-shadow bg-window-highlight font-mono text-sm shadow-raised group-open:rotate-45">+</span>
          </summary>
          <p className="px-3 pb-3 text-sm leading-6 text-window-muted">{faq.answer}</p>
        </details>
      ))}
    </div>
  );
}

const FINAL_POINTS = [
  "Facturación, gastos, contabilidad e impuestos en el plan base",
  "VERI*FACTU, SII y Facturae incluidos y al día",
  "Tu asesoría entra gratis con su portal",
  "Usuarios ilimitados, sin coste por persona",
];

/** Llamada final de las páginas públicas. */
export function FinalCta() {
  return (
    <section aria-labelledby="empieza" className="retro-checker border-t border-window-dark-shadow">
      <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
        <RetroWindow bodyClassName="grid gap-5 p-5 sm:p-6 lg:grid-cols-[1.2fr_0.8fr] lg:items-center" elevation="featured" title="Nuevo espacio de trabajo">
          <div>
            <h2 className="font-mono text-2xl font-bold text-balance sm:text-3xl" id="empieza">{TRIAL_DAYS} días gratis con todos los módulos</h2>
            <p className="mt-1 text-sm text-window-muted">Crea tu cuenta en un minuto, sin tarjeta. Si no te convence, no pagas nada y tus datos se quedan donde están.</p>
            <CheckList className="mt-4 grid gap-1.5 sm:grid-cols-2" dense items={FINAL_POINTS} />
          </div>
          <div className="rounded-surface border border-window-dark-shadow bg-card p-4 shadow-sunken">
            <p className="font-mono text-xs font-bold uppercase text-muted-foreground">Después, desde</p>
            <p className="mt-1 flex items-baseline gap-1">
              <span className="font-mono text-4xl font-bold tabular-nums">{formatEuros(BASE_PLAN.monthlyCents)}</span>
              <span className="text-sm text-muted-foreground">/mes + IVA</span>
            </p>
            <p className="text-xs text-muted-foreground">{formatEuros(BASE_PLAN.yearlyCents)} al año, pago anual.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Link className={buttonVariants({ size: "lg" })} href="/auth/register">Crear cuenta gratis <ArrowRight aria-hidden="true" weight="bold" /></Link>
              <Link className={buttonVariants({ variant: "outline", size: "lg" })} href="/auth/login">Ya tengo cuenta</Link>
            </div>
          </div>
        </RetroWindow>
      </div>
    </section>
  );
}
