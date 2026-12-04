import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { LEGAL_DOCUMENTS } from "@/components/legal/documents";
import { SiteFooter, SiteHeader } from "@/components/marketing/site-chrome";
import { LEGAL_DOCS, LEGAL_UPDATED_AT, getLegalOwner, type LegalSlug } from "@/lib/legal/owner";

function findDoc(slug: string) {
  return LEGAL_DOCS.find((doc) => doc.slug === slug);
}

export function generateStaticParams() {
  return LEGAL_DOCS.map((doc) => ({ slug: doc.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const doc = findDoc((await params).slug);
  return doc ? { title: { absolute: `${doc.title} · Norpie` }, description: `${doc.title} de Norpie.` } : {};
}

export default async function LegalPage({ params }: { params: Promise<{ slug: string }> }) {
  const doc = findDoc((await params).slug);
  if (!doc) notFound();
  // Los datos del titular salen del entorno del servidor, no del momento de compilar.
  await connection();
  const owner = getLegalOwner();
  const Body = LEGAL_DOCUMENTS[doc.slug as LegalSlug];

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <a className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-window-surface focus:p-2" href="#contenido">Saltar al contenido</a>
      <SiteHeader />
      <main className="flex-1" id="contenido">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 lg:grid-cols-[14rem_1fr]">
          <nav aria-label="Textos legales" className="lg:sticky lg:top-16 lg:self-start">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.06em] text-muted-foreground">Legal</p>
            <ul className="mt-2 flex flex-wrap gap-1 lg:flex-col">
              {LEGAL_DOCS.map((entry) => (
                <li key={entry.slug}>
                  <Link
                    aria-current={entry.slug === doc.slug ? "page" : undefined}
                    className={`inline-flex min-h-9 items-center rounded-control px-2 text-sm underline-offset-2 hover:underline ${entry.slug === doc.slug ? "bg-window-highlight font-bold" : "text-link"}`}
                    href={`/legal/${entry.slug}`}
                  >
                    {entry.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <article className="min-w-0 max-w-3xl" data-testid="legal-document">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.06em] text-link">[ Legal ]</p>
            <h1 className="mt-2 font-mono text-3xl font-bold leading-tight text-balance sm:text-4xl">{doc.title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">Última actualización: {LEGAL_UPDATED_AT}</p>
            <Body owner={owner} />
          </article>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
