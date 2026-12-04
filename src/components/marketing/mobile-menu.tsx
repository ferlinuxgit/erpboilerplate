"use client";

import Link from "next/link";
import { useRef } from "react";

import { buttonVariants } from "@/components/ui/button";

/** Menú plegable de la web pública en pantallas estrechas; se cierra al elegir un enlace. */
export function MobileMenu({ links }: { links: readonly { href: string; label: string }[] }) {
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details className="group relative lg:hidden" ref={ref}>
      <summary aria-label="Menú" className={buttonVariants({ variant: "outline", className: "list-none [&::-webkit-details-marker]:hidden" })}>
        <span aria-hidden="true" className="font-mono">≡</span>
      </summary>
      <ul className="absolute right-0 top-full mt-1 w-56 rounded-surface border border-window-dark-shadow bg-window-surface p-1 text-window-text shadow-window">
        {links.map((link) => (
          <li key={link.href}>
            <Link className="flex min-h-11 items-center px-2 font-mono text-sm font-bold hover:bg-window-highlight" href={link.href} onClick={() => ref.current?.removeAttribute("open")}>{link.label}</Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
