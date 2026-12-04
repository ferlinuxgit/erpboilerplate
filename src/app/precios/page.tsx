import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Calculator, Check, Handshake, ListChecks, Minus, Rocket, Sparkle } from "@phosphor-icons/react/dist/ssr";

import { PriceCalculator } from "@/components/marketing/price-calculator";
import { RetroWindow } from "@/components/marketing/retro-window";
import { CheckList, FaqList, FinalCta, SectionHeading } from "@/components/marketing/sections";
import { SiteFooter, SiteHeader } from "@/components/marketing/site-chrome";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { BASE_PLAN, MODULE_MONTHLY_CENTS, OCR_PACKS, PAST_DUE_GRACE_DAYS, TRIAL_DAYS, WELCOME_OCR_CREDITS, formatEuros } from "@/lib/billing/catalog";
import { AUDIENCES, CORE_FEATURE_GROUPS, buildPricingFaqs } from "@/lib/marketing/content";
import { MODULES, getModule } from "@/modules/registry";

export const metadata: Metadata = {
  title: { absolute: "Precios · Norpie" },
  description: `Plan base de ${formatEuros(BASE_PLAN.yearlyCents)} al año con facturación, contabilidad e impuestos, y módulos sueltos mes a mes. ${TRIAL_DAYS} días gratis, sin tarjeta.`,
};

const CUSTOM_PLAN_POINTS = [
  "Los módulos que necesitéis, a un precio cerrado",
  "Pago mensual o anual, con tarjeta o por transferencia",
  "Para cadenas, franquicias y grupos de empresas",
  "También para asesorías que llevan a muchos clientes",
];

export default function PricingPage() {
  const cheapestModule = Math.min(...Object.values(MODULE_MONTHLY_CENTS));
  const allModulesCents = Object.values(MODULE_MONTHLY_CENTS).reduce((total, cents) => total + cents, 0);
  const faqs = buildPricingFaqs({
    trialDays: TRIAL_DAYS,
    baseYearly: formatEuros(BASE_PLAN.yearlyCents),
    baseMonthly: formatEuros(BASE_PLAN.monthlyCents),
    cheapestModule: formatEuros(cheapestModule),
    graceDays: PAST_DUE_GRACE_DAYS,
  });
  // Contacto de ventas para el plan a medida (opcional): sin él, se pide desde la prueba.
  const salesEmail = process.env.SALES_EMAIL?.trim();
  const presets = AUDIENCES.map((audience) => ({ id: audience.id, label: audience.title, modules: audience.modules }));

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-window-surface focus:p-2" href="#contenido">Saltar al contenido</a>
      <SiteHeader />

      <main className="flex-1" id="contenido">
        {/* Titular */}
        <section aria-labelledby="titular" className="retro-checker border-b border-window-dark-shadow">
          <div className="mx-auto max-w-6xl px-4 py-10 text-center sm:py-14">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.06em] text-link">[ Precios ]</p>
            <h1 className="mx-auto mt-2 max-w-3xl font-mono text-4xl font-bold leading-[1.1] text-balance sm:text-5xl" id="titular">Un precio que cabe en cualquier negocio</h1>
            <p className="mx-auto mt-4 max-w-2xl text-base leading-7 text-muted-foreground sm:text-lg">Lo esencial por {formatEuros(BASE_PLAN.monthlyCents)} al mes. Lo demás, solo si lo usas.</p>
            <ul className="mt-5 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm">
              {[`${TRIAL_DAYS} días gratis con todo`, "Sin tarjeta", "VERI*FACTU incluido", "Usuarios ilimitados"].map((item) => (
                <li className="flex items-center gap-1.5" key={item}><Check aria-hidden="true" className="text-success-text" weight="bold" />{item}</li>
              ))}
            </ul>
          </div>
        </section>

        {/* Planes */}
        <section aria-labelledby="planes" className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
          <h2 className="sr-only" id="planes">Planes</h2>
          <div className="grid gap-4 lg:grid-cols-3">
            <RetroWindow as="article" elevation="featured" title="Plan base" titleAside={<StatusBadge className="bg-window-surface" tone="success">El de todos</StatusBadge>}>
              <h3 className="font-mono text-lg font-bold">{BASE_PLAN.name}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{BASE_PLAN.description}</p>
              <p className="mt-4 flex items-baseline gap-1">
                <span className="font-mono text-5xl font-bold tabular-nums">{formatEuros(BASE_PLAN.monthlyCents)}</span>
                <span className="text-sm text-muted-foreground">/mes + IVA</span>
              </p>
              <p className="text-sm font-bold">{formatEuros(BASE_PLAN.yearlyCents)} al año, pago anual</p>
              <Link className={buttonVariants({ size: "lg", className: "mt-4 w-full" })} href="/auth/register">Probar {TRIAL_DAYS} días gratis</Link>
              <p className="mt-4 font-mono text-xs font-bold uppercase text-muted-foreground">Lo que incluye</p>
              <CheckList className="mt-2 space-y-1.5" items={BASE_PLAN.features} />
            </RetroWindow>

            <RetroWindow as="article" title="Base + módulos">
              <h3 className="font-mono text-lg font-bold">A la medida de tu día a día</h3>
              <p className="mt-1 text-sm text-muted-foreground">Suma solo los módulos que uses, mes a mes y sin permanencia.</p>
              <p className="mt-4 flex items-baseline gap-1">
                <span className="text-sm text-muted-foreground">desde</span>
                <span className="font-mono text-5xl font-bold tabular-nums">+{formatEuros(cheapestModule)}</span>
                <span className="text-sm text-muted-foreground">/mes</span>
              </p>
              <p className="text-sm font-bold">Con todos: +{formatEuros(allModulesCents)} al mes</p>
              <Link className={buttonVariants({ variant: "outline", size: "lg", className: "mt-4 w-full" })} href="#calculadora">Calcular mi precio</Link>
              <p className="mt-4 font-mono text-xs font-bold uppercase text-muted-foreground">Todo lo del plan base, y además</p>
              <ul className="mt-2 space-y-1">
                {MODULES.map((manifest) => (
                  <li className="flex items-center justify-between gap-2 text-sm" key={manifest.id}>
                    <span className="flex gap-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success-text" weight="bold" />{manifest.name}</span>
                    <span className="font-mono text-xs font-bold tabular-nums">+{formatEuros(MODULE_MONTHLY_CENTS[manifest.id])}</span>
                  </li>
                ))}
              </ul>
            </RetroWindow>

            <RetroWindow as="article" className="scroll-mt-20" title="Plan a medida">
              <h3 className="font-mono text-lg font-bold" id="a-medida">Para equipos grandes</h3>
              <p className="mt-1 text-sm text-muted-foreground">Un solo precio pactado para todo lo que necesitéis, en lugar de módulos sueltos.</p>
              <p className="mt-4 font-mono text-3xl font-bold">Hablamos</p>
              <p className="text-sm font-bold">Precio cerrado, sin sorpresas</p>
              {salesEmail ? (
                <a className={buttonVariants({ variant: "outline", size: "lg", className: "mt-4 w-full" })} href={`mailto:${salesEmail}?subject=${encodeURIComponent("Plan a medida en Norpie")}`}>Escríbenos</a>
              ) : (
                <Link className={buttonVariants({ variant: "outline", size: "lg", className: "mt-4 w-full" })} href="/auth/register">Empieza la prueba y pídelo</Link>
              )}
              <p className="mt-4 font-mono text-xs font-bold uppercase text-muted-foreground">Qué te preparamos</p>
              <CheckList className="mt-2 space-y-1.5" items={CUSTOM_PLAN_POINTS} />
              <p className="mt-3 text-xs text-muted-foreground">Cuando lo tengas, lo verás en Plan y facturación con todo lo que incluye.</p>
            </RetroWindow>
          </div>
          <p className="mt-4 text-center text-sm text-muted-foreground">Precios sin IVA. Tu asesoría entra gratis en todos los planes.</p>
        </section>

        {/* Calculadora */}
        <section aria-labelledby="calculadora" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading description="Elige tu tipo de negocio para empezar o marca los módulos uno a uno." eyebrow="Calculadora" id="calculadora" title="Calcula tu precio en diez segundos" />
            <RetroWindow as="div" className="mt-6" title="Calcula tu precio">
              <PriceCalculator presets={presets} />
            </RetroWindow>
          </div>
        </section>

        {/* Comparativa */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading description="Todo lo que hace Norpie y dónde está: en el plan base o en un módulo." eyebrow="Comparativa" id="comparativa" title="Qué incluye cada cosa" />
          <div className="mt-8 overflow-x-auto rounded-surface border border-window-dark-shadow bg-card shadow-window">
            <table className="w-full min-w-[36rem] text-left text-sm">
              <caption className="sr-only">Funciones de Norpie y si van en el plan base o en un módulo</caption>
              <thead className="sticky top-0 bg-chrome-active font-mono text-xs text-chrome-active-foreground">
                <tr>
                  <th className="px-3 py-2 font-bold" scope="col">Función</th>
                  <th className="w-32 px-3 py-2 text-center font-bold" scope="col">Plan base</th>
                  <th className="w-44 px-3 py-2 text-center font-bold" scope="col">Con módulo</th>
                </tr>
              </thead>
              {CORE_FEATURE_GROUPS.map((group) => (
                <tbody className="divide-y divide-window-shadow" key={group.id}>
                  <tr className="bg-window-panel">
                    <th className="px-3 py-1.5 font-mono text-xs font-bold uppercase" colSpan={3} scope="colgroup">{group.title}</th>
                  </tr>
                  {group.items.map((item) => (
                    <tr key={item}>
                      <th className="px-3 py-1.5 font-normal" scope="row">{item}</th>
                      <td className="px-3 py-1.5 text-center"><Check aria-label="Incluido" className="inline size-4 text-success-text" weight="bold" /></td>
                      <td className="px-3 py-1.5 text-center"><Minus aria-label="No hace falta" className="inline size-4 text-muted-foreground" /></td>
                    </tr>
                  ))}
                </tbody>
              ))}
              {MODULES.map((manifest) => (
                <tbody className="divide-y divide-window-shadow" key={manifest.id}>
                  <tr className="bg-window-panel">
                    <th className="px-3 py-1.5 font-mono text-xs font-bold uppercase" colSpan={3} scope="colgroup">
                      {manifest.name} <span className="font-normal normal-case text-muted-foreground">· +{formatEuros(MODULE_MONTHLY_CENTS[manifest.id])}/mes{manifest.dependsOn?.length ? ` · necesita ${manifest.dependsOn.map((dep) => getModule(dep).name).join(", ")}` : ""}</span>
                    </th>
                  </tr>
                  {manifest.features.map((feature) => (
                    <tr key={feature}>
                      <th className="px-3 py-1.5 font-normal" scope="row">{feature}</th>
                      <td className="px-3 py-1.5 text-center"><Minus aria-label="No incluido" className="inline size-4 text-muted-foreground" /></td>
                      <td className="px-3 py-1.5 text-center font-mono text-xs font-bold">{manifest.name}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </section>

        {/* Lecturas con IA */}
        <section aria-labelledby="lecturas" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading description={`Pago único, sin cuota y sin caducidad. Con la prueba te regalamos ${WELCOME_OCR_CREDITS} lecturas.`} eyebrow="Lectura de facturas con IA" id="lecturas" title="Paga solo las facturas que lee la IA" />
            <ul className="mt-8 grid gap-3 sm:grid-cols-3">
              {OCR_PACKS.map((pack, index) => (
                <li className="rounded-surface border border-window-dark-shadow bg-window-surface p-4 shadow-raised" key={pack.code}>
                  <p className="flex items-center gap-1.5 font-mono text-sm font-bold"><Sparkle aria-hidden="true" className="text-link" />{pack.credits.toLocaleString("es-ES")} lecturas</p>
                  <p className="mt-2 font-mono text-3xl font-bold tabular-nums">{formatEuros(pack.cents)}</p>
                  <p className="text-xs text-window-muted">{formatEuros(Math.round((pack.cents / pack.credits) * 100) / 100)} por factura{index > 0 ? " · más barato por factura" : ""}</p>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-window-muted">Necesita el módulo de Lectura de facturas con IA (+{formatEuros(MODULE_MONTHLY_CENTS["invoice-reading"])}/mes). Un PDF muy largo puede gastar alguna lectura más.</p>
          </div>
        </section>

        {/* Salir de dudas */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading align="center" eyebrow="Tres formas de salir de dudas" id="dudas" title="¿No sabes qué necesitas?" />
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {[
              { icon: Rocket, title: "Pruébalo tú mismo", text: `${TRIAL_DAYS} días con todos los módulos, sin tarjeta. Al final verás qué has usado.`, href: "/auth/register", cta: "Crear cuenta gratis" },
              { icon: Calculator, title: "Hazte la cuenta", text: "Elige tu tipo de negocio en la calculadora y ajusta los módulos.", href: "#calculadora", cta: "Ir a la calculadora" },
              { icon: ListChecks, title: "Repasa las funciones", text: "Mira qué hace cada parte de Norpie antes de decidir.", href: "/#funciones", cta: "Ver funciones" },
            ].map((option) => (
              <li className="flex flex-col rounded-surface border border-window-dark-shadow bg-card p-4 shadow-raised" key={option.title}>
                <option.icon aria-hidden="true" className="size-7 text-link" weight="duotone" />
                <h3 className="mt-2 font-mono text-sm font-bold">{option.title}</h3>
                <p className="mt-1 flex-1 text-sm leading-6 text-muted-foreground">{option.text}</p>
                <Link className={buttonVariants({ variant: "outline", className: "mt-3 self-start" })} href={option.href}>{option.cta} <ArrowRight aria-hidden="true" /></Link>
              </li>
            ))}
          </ul>
          <p className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Handshake aria-hidden="true" className="text-link" />¿Asesoría o cadena con muchos locales? <Link className="text-link underline-offset-2 hover:underline" href="#a-medida">Mira el plan a medida</Link></p>
        </section>

        {/* Preguntas */}
        <section aria-labelledby="preguntas-precios" className="border-t border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:py-16">
            <SectionHeading eyebrow="Preguntas frecuentes" id="preguntas-precios" title="Dudas sobre precios" />
            <div className="mt-6">
              <FaqList faqs={faqs} />
            </div>
          </div>
        </section>

        <FinalCta />
      </main>

      <SiteFooter />
    </div>
  );
}
