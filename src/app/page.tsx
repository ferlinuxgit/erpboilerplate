import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  Bank,
  Briefcase,
  Calculator,
  Camera,
  ChatsCircle,
  Check,
  Cloud,
  Code,
  CreditCard,
  Desktop,
  EnvelopeSimple,
  FileText,
  ForkKnife,
  Globe,
  Lightning,
  LockKey,
  Package,
  Receipt,
  Robot,
  Scales,
  ShieldCheck,
  ShoppingCart,
  Sparkle,
  Storefront,
  UserCircle,
  UsersThree,
  WhatsappLogo,
} from "@phosphor-icons/react/dist/ssr";

import { ProductTour } from "@/components/marketing/product-tour";
import { RetroWindow } from "@/components/marketing/retro-window";
import { CheckList, FaqList, FinalCta, SectionHeading } from "@/components/marketing/sections";
import { SiteFooter, SiteHeader } from "@/components/marketing/site-chrome";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { BASE_PLAN, MODULE_MONTHLY_CENTS, PAST_DUE_GRACE_DAYS, TRIAL_DAYS, WELCOME_OCR_CREDITS, formatEuros } from "@/lib/billing/catalog";
import {
  ADVISOR_POINTS,
  AUDIENCES,
  AUTOMATION_CHAIN,
  CAPTURE_CHANNELS,
  COMMITMENTS,
  CORE_FEATURE_GROUPS,
  INTEGRATIONS,
  PILLARS,
  PROOF_POINTS,
  WHY_REASONS,
  buildFaqs,
} from "@/lib/marketing/content";
import { MODULES, getModule, type ModuleCategory, type ModuleId } from "@/modules/registry";

export const metadata: Metadata = {
  title: { absolute: "Norpie · Facturación, contabilidad e impuestos con VERI*FACTU" },
  description: `Factura con VERI*FACTU, lleva la contabilidad y prepara los modelos de la AEAT en un solo sitio. Desde ${formatEuros(BASE_PLAN.monthlyCents)} al mes (${formatEuros(BASE_PLAN.yearlyCents)} al año), ${TRIAL_DAYS} días gratis.`,
};

const GROUP_ICONS = { facturacion: Receipt, gastos: ShoppingCart, contabilidad: Scales, impuestos: Calculator, maestros: UsersThree, ia: Robot } as const;
const AUDIENCE_ICONS = { autonomos: UserCircle, pymes: Briefcase, comercios: Storefront, hosteleria: ForkKnife, asesorias: Scales } as const;
const CAPTURE_ICONS = { subir: Desktop, correo: EnvelopeSimple, movil: Camera } as const;
const WHY_ICONS = { fiscal: FileText, precio: Calculator, datos: Cloud, ia: Sparkle, seguridad: ShieldCheck } as const;
const INTEGRATION_ICONS = { aeat: Scales, face: FileText, bancos: Bank, norma43: FileText, claude: Robot, chatgpt: ChatsCircle, stripe: CreditCard, redsys: CreditCard, whatsapp: WhatsappLogo, correo: EnvelopeSimple, api: Code, sepa: Globe } as const;
const CATEGORY_ORDER: readonly ModuleCategory[] = ["Ventas", "Compras y gastos", "Finanzas", "Operaciones"];

const CHAT = [
  { from: "user", text: "¿Cuánto me deben y quién va con retraso?" },
  { from: "ai", text: "Tienes 3.912 € pendientes de cobro. Dos facturas pasan de 30 días: Café Marítimo (318,40 €) y Lucía Pérez (96,80 €). ¿Les mando un recordatorio?" },
  { from: "user", text: "Sí, y hazle a Talleres Ruiz la factura de mantenimiento de este mes." },
  { from: "ai", text: "Hecho: recordatorios enviados y factura F-2026-0143 de 1.452,00 € emitida con VERI*FACTU." },
] as const;

const AI_POINTS = [
  { title: "Pregunta como hablas", text: "Ventas, cobros, IVA del trimestre o stock: responde con los datos reales de tu empresa." },
  { title: "Y además lo hace", text: "Crea clientes, emite facturas o registra gastos desde el chat. Tú decides qué puede hacer." },
  { title: "Lo controlas tú", text: "Cada conexión se autoriza con tu usuario, respeta tus permisos y la retiras con un clic." },
];

export default function Home() {
  const faqs = buildFaqs({ trialDays: TRIAL_DAYS, graceDays: PAST_DUE_GRACE_DAYS, welcomeCredits: WELCOME_OCR_CREDITS });
  const cheapestModule = Math.min(...Object.values(MODULE_MONTHLY_CENTS));

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-window-surface focus:p-2" href="#contenido">Saltar al contenido</a>
      <SiteHeader />

      <main className="flex-1" id="contenido">
        {/* Titular */}
        <section aria-labelledby="titular" className="retro-checker border-b border-window-dark-shadow">
          <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-10 sm:py-14 lg:grid-cols-[1fr_1fr] lg:py-20">
            <div>
              <StatusBadge tone="info">Preparado para VERI*FACTU</StatusBadge>
              <h1 className="mt-3 font-mono text-4xl font-bold leading-[1.1] text-balance sm:text-5xl" id="titular">
                Factura, contabiliza y presenta impuestos. Sin cambiar de programa.
              </h1>
              <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground sm:text-lg sm:leading-8">
                El ERP para autónomos, pymes, comercios y hostelería: cada factura genera su asiento y su apunte de IVA, y los modelos de la AEAT salen de tus propios libros.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Link className={buttonVariants({ size: "lg" })} href="/auth/register">
                  Probar {TRIAL_DAYS} días gratis <ArrowRight aria-hidden="true" weight="bold" />
                </Link>
                <Link className={buttonVariants({ variant: "outline", size: "lg" })} href="/precios">Ver precios</Link>
              </div>
              <p className="mt-3 text-sm text-muted-foreground">Sin tarjeta · Todo incluido durante la prueba · Desde {formatEuros(BASE_PLAN.yearlyCents)}/año + IVA</p>
              <ul className="mt-5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-muted-foreground">
                <li className="flex items-center gap-1"><LockKey aria-hidden="true" />Verificación en 2 pasos</li>
                <li className="flex items-center gap-1"><ShieldCheck aria-hidden="true" />Registro de actividad</li>
                <li className="flex items-center gap-1"><Cloud aria-hidden="true" />Copia completa exportable</li>
              </ul>
            </div>
            <ProductTour />
          </div>
        </section>

        {/* Cifras */}
        <section aria-label="En cifras" className="border-b border-window-dark-shadow bg-window-panel">
          <dl className="mx-auto grid max-w-6xl grid-cols-2 gap-px px-4 py-6 lg:grid-cols-4">
            {PROOF_POINTS.map((point) => (
              <div className="px-2 py-2" key={point.label}>
                <dt className="sr-only">{point.label}</dt>
                <dd className="font-mono text-lg font-bold sm:text-xl">{point.value}</dd>
                <dd className="text-sm text-window-muted">{point.label}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Norpie + tu IA */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <div className="grid items-center gap-8 lg:grid-cols-[0.95fr_1.05fr]">
            <div>
              <SectionHeading
                description="Conecta Claude o ChatGPT a tu cuenta: consultan tus datos reales y hacen el trabajo sin salir del chat."
                eyebrow="Norpie + tu IA"
                id="ia"
                title="Lleva tu empresa hablando con ella"
              />
              <ul className="mt-6 space-y-3">
                {AI_POINTS.map((point) => (
                  <li className="flex gap-3" key={point.title}>
                    <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center border border-window-dark-shadow bg-window-highlight shadow-raised"><Lightning className="size-4 text-link" weight="duotone" /></span>
                    <span>
                      <span className="block font-bold">{point.title}</span>
                      <span className="text-sm leading-6 text-muted-foreground">{point.text}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-5 text-sm text-muted-foreground">Funciona con Claude, ChatGPT y cualquier asistente compatible con MCP. Incluido en el plan base.</p>
            </div>
            <RetroWindow as="figure" elevation="featured" title="Chat · Norpie conectado">
              <ol className="space-y-2">
                {CHAT.map((message, index) => (
                  <li className={message.from === "user" ? "flex justify-end" : "flex"} key={index}>
                    <p className={`max-w-[85%] rounded-control border border-window-dark-shadow px-2.5 py-1.5 text-sm leading-6 ${message.from === "user" ? "bg-primary text-primary-foreground shadow-raised-tinted" : "bg-card shadow-sunken"}`}>
                      <span className="sr-only">{message.from === "user" ? "Tú: " : "Asistente: "}</span>
                      {message.text}
                    </p>
                  </li>
                ))}
              </ol>
              <figcaption className="mt-3 font-mono text-xs text-window-muted">Conversación de ejemplo.</figcaption>
            </RetroWindow>
          </div>
        </section>

        {/* Día a día */}
        <section aria-labelledby="dia-a-dia" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading eyebrow="Facturación, tesorería e impuestos" id="dia-a-dia" title="Factura. Concilia. Presenta." />
            <div className="mt-8 grid gap-4 lg:grid-cols-3">
              {PILLARS.map((pillar, index) => (
                <RetroWindow as="article" key={pillar.id} title={`${index + 1} · ${pillar.title}`}>
                  <h3 className="font-bold leading-snug">{pillar.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-window-muted">{pillar.text}</p>
                  <CheckList className="mt-3 space-y-1.5" items={pillar.items} />
                </RetroWindow>
              ))}
            </div>
          </div>
        </section>

        {/* Lectura de facturas */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading
            description={`Súbelas como te venga bien y la IA lee proveedor, fecha, importes, IVA y retenciones. Con la prueba tienes ${WELCOME_OCR_CREDITS} lecturas de regalo.`}
            eyebrow="Lectura de facturas con IA"
            id="lectura"
            title="Escanea y olvídate del tecleo"
          />
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {CAPTURE_CHANNELS.map((channel) => {
              const Icon = CAPTURE_ICONS[channel.id as keyof typeof CAPTURE_ICONS] ?? Sparkle;
              return (
                <article className="rounded-surface border border-window-dark-shadow bg-card p-4 shadow-raised" key={channel.id}>
                  <Icon aria-hidden="true" className="size-7 text-link" weight="duotone" />
                  <h3 className="mt-2 font-mono text-sm font-bold">{channel.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{channel.text}</p>
                </article>
              );
            })}
          </div>
          <p className="mt-4 text-sm text-muted-foreground">
            Da igual que subas cuatro tickets al mes o cientos de facturas: pagas solo las lecturas que haces, sin cuota.{" "}
            <Link className="text-link underline-offset-2 hover:underline" href="/precios#lecturas">Ver packs de lectura</Link>
          </p>
        </section>

        {/* Cómo funciona */}
        <section aria-labelledby="como-funciona" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading description="Fácil como una app de facturas, completo como un ERP: los datos entran una vez y llegan a todas partes." eyebrow="Cómo funciona" id="como-funciona" title="Una factura, cuatro tareas hechas" />
            <ol className="mt-8 grid gap-3 md:grid-cols-4">
              {[
                { title: "Emites la factura", text: "Con tus series, tu logo y el IVA o IGIC que toca a cada cliente." },
                { title: "Se registra en Hacienda", text: "VERI*FACTU firma y envía el registro y pone el QR en el PDF." },
                { title: "Se contabiliza sola", text: "Asiento en el diario, apunte en el libro de IVA y vencimiento de cobro." },
                { title: "Llega al modelo", text: "El 303, el 390 y el 347 salen de tus libros, sin volver a teclear nada." },
              ].map((step, index) => (
                <li className="rounded-surface border border-window-dark-shadow bg-window-surface p-3 shadow-raised" key={step.title}>
                  <span className="grid size-7 place-items-center border border-window-dark-shadow bg-primary font-mono text-sm font-bold text-primary-foreground shadow-raised-tinted">{index + 1}</span>
                  <h3 className="mt-2 font-mono text-sm font-bold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-window-muted">{step.text}</p>
                </li>
              ))}
            </ol>
            <RetroWindow as="figure" className="mt-6" title="Y con los gastos, igual · un ticket de punta a punta">
              <ol className="grid gap-2 md:grid-cols-4">
                {AUTOMATION_CHAIN.map((step, index) => (
                  <li className="flex items-start gap-2 rounded-control border border-window-dark-shadow bg-card p-2 shadow-sunken" key={step.label}>
                    <span aria-hidden="true" className="font-mono text-xs font-bold text-muted-foreground">{index + 1}.</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-xs font-bold">{step.label}</span>
                      <span className="block text-xs text-muted-foreground">{step.detail}</span>
                      <StatusBadge className="mt-1" tone="success">{step.status}</StatusBadge>
                    </span>
                  </li>
                ))}
              </ol>
              <figcaption className="mt-2 font-mono text-xs text-window-muted">Ejemplo: lectura con IA y conciliación bancaria son módulos opcionales.</figcaption>
            </RetroWindow>
          </div>
        </section>

        {/* Núcleo */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading
            description={`Todo esto entra en el plan base de ${formatEuros(BASE_PLAN.yearlyCents)} al año (${formatEuros(BASE_PLAN.monthlyCents)} al mes), para todos los usuarios de tu empresa.`}
            eyebrow="Incluido en el plan base"
            id="funciones"
            title="Lo esencial para llevar tu empresa al día"
          />
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CORE_FEATURE_GROUPS.map((group) => {
              const Icon = GROUP_ICONS[group.id as keyof typeof GROUP_ICONS] ?? Sparkle;
              return (
                <RetroWindow as="article" key={group.id} title={group.title}>
                  <div className="flex items-start gap-2">
                    <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center border border-window-dark-shadow bg-window-highlight shadow-raised">
                      <Icon className="size-5 text-link" weight="duotone" />
                    </span>
                    <h3 className="pt-1 font-bold leading-snug">{group.summary}</h3>
                  </div>
                  <CheckList className="mt-3 space-y-1.5" items={group.items} />
                </RetroWindow>
              );
            })}
          </div>
        </section>

        {/* Módulos */}
        <section aria-labelledby="modulos" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading
              description={`Activa solo lo que tu negocio necesita, desde ${formatEuros(cheapestModule)} al mes cada uno. Desactivar un módulo nunca borra datos.`}
              eyebrow="Módulos opcionales"
              id="modulos"
              title="Crece con módulos, no con otro programa"
            />
            <div className="mt-8 space-y-8">
              {CATEGORY_ORDER.map((category) => {
                const modules = MODULES.filter((manifest) => manifest.category === category);
                if (modules.length === 0) return null;
                return (
                  <div key={category}>
                    <h3 className="font-mono text-xs font-bold uppercase tracking-[0.06em] text-window-muted">{category}</h3>
                    <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {modules.map((manifest) => (
                        <article className="flex flex-col rounded-surface border border-window-dark-shadow bg-card p-3 shadow-raised" key={manifest.id}>
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="font-bold">{manifest.name}</h4>
                            <p className="shrink-0 font-mono text-sm font-bold tabular-nums">+{formatEuros(MODULE_MONTHLY_CENTS[manifest.id])}<span className="text-xs font-normal text-muted-foreground">/mes</span></p>
                          </div>
                          <p className="mt-1 text-sm leading-6 text-muted-foreground">{manifest.description}</p>
                          <CheckList className="mt-2 space-y-1" dense items={manifest.features} />
                          {manifest.dependsOn?.length ? <p className="mt-auto pt-2 text-xs text-muted-foreground">Necesita: {manifest.dependsOn.map((dep) => getModule(dep).name).join(", ")}.</p> : null}
                        </article>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Por qué */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading description="Cinco razones, sin rodeos." eyebrow="Por qué Norpie" id="por-que" title="Lo que marca la diferencia" />
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            {WHY_REASONS.map((reason) => {
              const Icon = WHY_ICONS[reason.id as keyof typeof WHY_ICONS] ?? Sparkle;
              return (
                <article className="flex flex-col rounded-surface border border-window-dark-shadow bg-window-surface p-3 shadow-raised" key={reason.id}>
                  <Icon aria-hidden="true" className="size-6 text-link" weight="duotone" />
                  <h3 className="mt-2 font-mono text-sm font-bold">{reason.title}</h3>
                  <p className="mt-1 text-sm leading-6 text-window-muted">{reason.text}</p>
                  <ul className="mt-auto flex flex-wrap gap-1 pt-3">
                    {reason.tags.map((tag) => <li className="rounded-control border border-window-shadow bg-window-panel px-1.5 py-0.5 font-mono text-[0.68rem] font-bold" key={tag}>{tag}</li>)}
                  </ul>
                </article>
              );
            })}
          </div>
        </section>

        {/* Integraciones */}
        <section aria-labelledby="integraciones" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading
              description="Hacienda, tu banco, tus cobros y tus asistentes de IA hablan con Norpie. Sin datos duplicados ni trabajo a mano."
              eyebrow="Abierto por diseño"
              id="integraciones"
              title="Conectado con lo que ya usas"
            />
            <ul className="mt-8 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {INTEGRATIONS.map((integration) => {
                const Icon = INTEGRATION_ICONS[integration.id as keyof typeof INTEGRATION_ICONS] ?? Package;
                return (
                  <li className="flex items-start gap-2 rounded-surface border border-window-dark-shadow bg-window-surface p-2.5 shadow-raised" key={integration.id}>
                    <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-link" weight="duotone" />
                    <span className="min-w-0">
                      <span className="block font-mono text-sm font-bold">{integration.name}</span>
                      <span className="block text-xs leading-5 text-window-muted">{integration.text}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Asesorías */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <div className="grid items-center gap-8 lg:grid-cols-2">
            <div>
              <SectionHeading
                description="Tus clientes llevan su día a día en Norpie y tú trabajas sobre sus libros reales, desde un solo sitio."
                eyebrow="Para asesorías"
                id="asesorias"
                title="¿Eres asesor? Norpie también es para ti"
              />
              <CheckList className="mt-5 space-y-2" items={ADVISOR_POINTS} />
              <div className="mt-6 flex flex-wrap gap-2">
                <Link className={buttonVariants({ size: "lg" })} href="/asesor/acceso">Entrar al portal del asesor</Link>
                <Link className={buttonVariants({ variant: "outline", size: "lg" })} href="/precios#a-medida">Plan para asesorías</Link>
              </div>
            </div>
            <RetroWindow as="figure" elevation="featured" title="Portal del asesor · Clientes">
              <table className="w-full border border-window-dark-shadow bg-card text-left text-sm shadow-sunken">
                <caption className="sr-only">Clientes de ejemplo de una asesoría</caption>
                <thead className="bg-window-panel font-mono text-xs text-window-muted">
                  <tr>
                    <th className="px-2 py-1.5 font-bold" scope="col">Cliente</th>
                    <th className="px-2 py-1.5 font-bold" scope="col">Pendiente</th>
                    <th className="px-2 py-1.5 text-right font-bold" scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-window-shadow">
                  {[
                    { name: "Talleres Ruiz, S.L.", pending: "303 · 4T", status: "Listo", tone: "success" as const },
                    { name: "Café Marítimo", pending: "8 gastos sin revisar", status: "Revisar", tone: "warning" as const },
                    { name: "Lucía Pérez Gil", pending: "130 · 4T", status: "Listo", tone: "success" as const },
                    { name: "Ferretería Lobo, S.L.", pending: "Cierre 2026", status: "En curso", tone: "info" as const },
                  ].map((row) => (
                    <tr key={row.name}>
                      <td className="truncate px-2 py-1.5">{row.name}</td>
                      <td className="px-2 py-1.5 font-mono text-xs">{row.pending}</td>
                      <td className="px-2 py-1.5 text-right"><StatusBadge tone={row.tone}>{row.status}</StatusBadge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <figcaption className="mt-2 font-mono text-xs text-window-muted">Datos de ejemplo.</figcaption>
            </RetroWindow>
          </div>
        </section>

        {/* Para quién */}
        <section aria-labelledby="para-quien" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading eyebrow="Para quién" id="para-quien" title="Pensado para cómo trabaja tu negocio" />
            <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {AUDIENCES.map((audience) => {
                const Icon = AUDIENCE_ICONS[audience.id as keyof typeof AUDIENCE_ICONS] ?? Package;
                return (
                  <li className="flex flex-col rounded-surface border border-window-dark-shadow bg-window-surface p-3 shadow-raised" key={audience.id}>
                    <Icon aria-hidden="true" className="size-6 text-link" weight="duotone" />
                    <h3 className="mt-2 font-mono text-sm font-bold">{audience.title}</h3>
                    <p className="mt-1 text-sm leading-6 text-window-muted">{audience.text}</p>
                    <p className="mt-auto pt-2 text-xs text-window-muted">
                      {audience.modules.length ? `Suele añadir: ${audience.modules.map((id) => getModule(id as ModuleId).name).join(", ")}` : "Con el plan base"}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Compromisos */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:py-20">
          <SectionHeading description="Las condiciones, claras desde el primer día." eyebrow="Sin letra pequeña" id="compromisos" title="Lo que te prometemos (y cumplimos)" />
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {COMMITMENTS.map((commitment) => (
              <li className="flex gap-3 rounded-surface border border-window-dark-shadow bg-card p-3 shadow-raised" key={commitment.title}>
                <Check aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success-text" weight="bold" />
                <span>
                  <span className="block font-bold">{commitment.title}</span>
                  <span className="text-sm leading-6 text-muted-foreground">{commitment.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Precios (resumen; el detalle está en /precios) */}
        <section aria-labelledby="precios" className="border-y border-window-dark-shadow bg-window-panel">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:py-16">
            <SectionHeading
              description="Un plan base anual con todo lo esencial y módulos sueltos mes a mes. Precios sin IVA."
              eyebrow="Precios"
              id="precios"
              title="Pagas por lo que usas. Nada más."
            />
            <div className="mt-8 grid gap-4 lg:grid-cols-[1fr_1fr]">
              <RetroWindow as="article" elevation="featured" title={`Plan base · ${BASE_PLAN.name}`}>
                <p className="flex items-baseline gap-1">
                  <span className="font-mono text-5xl font-bold tabular-nums">{formatEuros(BASE_PLAN.monthlyCents)}</span>
                  <span className="text-sm text-muted-foreground">/mes + IVA</span>
                </p>
                <p className="text-sm font-bold">Pago anual: {formatEuros(BASE_PLAN.yearlyCents)} al año.</p>
                <CheckList className="mt-4 space-y-1.5" items={BASE_PLAN.features} />
                <div className="mt-5 flex flex-wrap gap-2">
                  <Link className={buttonVariants({ size: "lg" })} href="/auth/register">Empezar la prueba gratis</Link>
                  <Link className={buttonVariants({ variant: "outline", size: "lg" })} href="/precios">Ver todos los precios</Link>
                </div>
              </RetroWindow>
              <RetroWindow as="article" title="Módulos · al mes, sin permanencia">
                <ul className="divide-y divide-window-shadow rounded-control border border-window-dark-shadow bg-card shadow-sunken">
                  {MODULES.map((manifest) => (
                    <li className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-sm" key={manifest.id}>
                      <span>{manifest.name}</span>
                      <span className="font-mono font-bold tabular-nums">+{formatEuros(MODULE_MONTHLY_CENTS[manifest.id])}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">Durante la prueba tienes todos. <Link className="text-link underline-offset-2 hover:underline" href="/precios#calculadora">Calcula tu precio</Link></p>
              </RetroWindow>
            </div>
          </div>
        </section>

        {/* Preguntas */}
        <section aria-labelledby="preguntas">
          <div className="mx-auto max-w-3xl px-4 py-14 sm:py-16">
            <SectionHeading description={`¿Te queda alguna? Lo más rápido es probarlo: ${TRIAL_DAYS} días gratis, sin tarjeta.`} eyebrow="Preguntas frecuentes" id="preguntas" title="Resolvemos tus dudas" />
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
