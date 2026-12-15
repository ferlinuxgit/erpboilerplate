import { InboundAddressCard } from "@/components/settings/inbound-address-card";
import { MailInboxSettings } from "@/components/settings/mail-inbox-settings";
import { OwnMailboxFallback } from "@/components/settings/own-mailbox-fallback";
import { BankConnectionsManager } from "@/components/treasury/bank-connections-manager";
import { EmptyState, InlineAlert, PageHeader, PageSection, PageShell } from "@/components/ui/page";
import { bankProviderLabel, getBankConnectionsConfig, isBankConnectionsEnabledFor } from "@/lib/bank-connections-config";
import { requireContext } from "@/lib/current-context";
import { can } from "@/lib/rbac";
import { listBankConnections } from "@/server/bank-connections/service";
import { getInboundAddress } from "@/server/inbound-mail/service";
import { getMailInboxSettings } from "@/server/ocr/mail-inbox";
import { listBankAccounts } from "@/server/treasury/service";

const resultMessages: Record<string, { tone: "success" | "warning" | "danger"; text: string }> = {
  linked: { tone: "success", text: "Banco conectado. Revisa a qué cuenta va cada una y pulsa «Sincronizar ahora» para traer los movimientos." },
  "not-linked": { tone: "warning", text: "El banco no confirmó el permiso (lo cancelaste o caducó el enlace). Puedes intentarlo de nuevo." },
  error: { tone: "danger", text: "No pudimos completar la conexión con el banco. Inténtalo de nuevo en unos minutos." },
  missing: { tone: "warning", text: "Volviste del banco sin la referencia de la conexión. Inténtalo de nuevo." },
};

export default async function BankConnectionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ctx = await requireContext("treasury.read");
  const params = await searchParams;
  const result = typeof params.result === "string" ? resultMessages[params.result] : undefined;
  const config = getBankConnectionsConfig();
  const enabled = config !== null && isBankConnectionsEnabledFor(ctx.user.email);
  const canManageInbox = can(ctx.membership.role, "settings.manage");
  const [connections, accounts, statementInbox, inboundAddress] = await Promise.all([
    enabled ? listBankConnections(ctx.company.id) : Promise.resolve([]),
    enabled ? listBankAccounts(ctx.company.id) : Promise.resolve([]),
    getMailInboxSettings(ctx.company.id, "BANK_STATEMENTS"),
    getInboundAddress(ctx.company.id, "BANK_STATEMENTS"),
  ]);
  return (
    <PageShell>
      <PageHeader
        eyebrow="Tesorería"
        title="Conexión con el banco (PSD2)"
        description="Recibe los movimientos de tus cuentas automáticamente: por PSD2 o con los extractos Norma 43 que tu banco envía por correo."
        backHref="/treasury"
        backLabel="Volver al resumen"
      />
      {result ? <InlineAlert tone={result.tone}>{result.text}</InlineAlert> : null}
      <PageSection title="Cómo funciona y qué datos vemos" description="Tu banco, tu permiso.">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>La conexión usa la normativa europea PSD2 a través de {config ? bankProviderLabel(config.defaultProvider) : "un agregador"}, entidad autorizada para acceder a información de cuentas.</li>
          <li>Das el permiso en la web de tu banco con tus claves habituales: nunca las vemos ni las guardamos.</li>
          <li>Es de solo lectura: saldos, datos de la cuenta y movimientos. No se puede mover dinero.</li>
          <li>El permiso dura un tiempo limitado (entre 90 y 180 días, según el banco); te avisaremos antes para renovarlo. Puedes retirarlo cuando quieras aquí o en tu banco.</li>
          <li>Los movimientos se sincronizan cada {config?.syncIntervalHours ?? 6} horas y cuando pulses «Sincronizar ahora»; entran como en la importación de extractos, sin duplicados, y quedan pendientes de conciliar.</li>
        </ul>
      </PageSection>
      {!enabled ? (
        <EmptyState
          title="Conexión automática no disponible"
          description={config
            ? "La conexión automática con el banco estará disponible próximamente. Mientras tanto puedes recibir los extractos Norma 43 por correo (abajo) o importarlos desde «Importar extracto»."
            : "El administrador del servidor debe configurar las credenciales de Enable Banking (ENABLE_BANKING_APPLICATION_ID y ENABLE_BANKING_PRIVATE_KEY). Mientras tanto puedes recibir los extractos Norma 43 por correo (abajo) o importarlos desde «Importar extracto»."}
        />
      ) : (
        <PageSection title="Bancos conectados" description="Estado del permiso, última sincronización y cuenta de destino de cada cuenta del banco.">
          <BankConnectionsManager
            accounts={accounts.flatMap((account) => (account.isActive && account.iban ? [{ id: account.id, bankName: account.bankName, iban: account.iban }] : []))}
            canWrite={can(ctx.membership.role, "treasury.write")}
            connections={connections}
          />
        </PageSection>
      )}
      <PageSection
        className="scroll-mt-24"
        description="Para cualquier banco, sin agregadores: tu banco envía el extracto cada día a una dirección de correo y se importa solo."
        id="extractos-correo"
        title="Extractos Norma 43 por correo"
      >
        {canManageInbox ? (
          <div className="space-y-4">
            <InboundAddressCard initial={inboundAddress} variant="statements" />
            <OwnMailboxFallback configured={statementInbox.configured} inboundAvailable={inboundAddress.available}>
              <MailInboxSettings initial={statementInbox} variant="statements" />
            </OwnMailboxFallback>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {inboundAddress.address && inboundAddress.enabled
              ? `Los extractos se reciben en ${inboundAddress.address}.`
              : statementInbox.configured && statementInbox.enabled ? "El buzón de extractos está activo." : "Pide a un administrador que configure la recepción de extractos."}
          </p>
        )}
      </PageSection>
    </PageShell>
  );
}
