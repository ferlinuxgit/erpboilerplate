import type { ReactNode } from "react";

/**
 * Con dirección propia de la plataforma disponible, el buzón IMAP pasa a ser la alternativa
 * («usa tu propio buzón») plegada; abierta si ya lo tenían configurado. Sin ella, se muestra tal cual.
 */
export function OwnMailboxFallback({ children, configured, inboundAvailable }: { children: ReactNode; configured: boolean; inboundAvailable: boolean }) {
  if (!inboundAvailable) return <>{children}</>;
  return (
    <details className="text-sm" open={configured}>
      <summary className="cursor-pointer font-mono text-xs font-bold text-muted-foreground">O usa tu propio buzón de correo (IMAP)</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
