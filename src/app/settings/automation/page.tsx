import type { Metadata } from "next";

import { ExternalAiSetting } from "@/components/settings/external-ai-setting";
import { InboundAddressCard } from "@/components/settings/inbound-address-card";
import { MailInboxSettings } from "@/components/settings/mail-inbox-settings";
import { OwnMailboxFallback } from "@/components/settings/own-mailbox-fallback";
import { SettingsPageHeader } from "@/components/settings/settings-page-header";
import { PageSection, PageShell } from "@/components/ui/page";
import { requireContext } from "@/lib/current-context";
import { getInboundAddress } from "@/server/inbound-mail/service";
import { getMailInboxSettings } from "@/server/ocr/mail-inbox";
import { getExpenseOcrSettings } from "@/server/ocr/settings";

export const metadata: Metadata = { title: "Automatización" };

export default async function AutomationSettingsPage() {
  const ctx = await requireContext("settings.manage");
  const [ocr, mailInbox, inboundAddress] = await Promise.all([
    getExpenseOcrSettings(ctx.company.id, Boolean(process.env.OPENAI_API_KEY)),
    getMailInboxSettings(ctx.company.id),
    getInboundAddress(ctx.company.id, "EXPENSES"),
  ]);

  return (
    <PageShell>
      <SettingsPageHeader sectionId="automation" />
      <PageSection className="scroll-mt-24" id="ocr" title="Lectura de facturas con IA" description="Cómo se leen las facturas que subes a la bandeja de gastos.">
        <ExternalAiSetting configured={ocr.externalAiConfigured} initialEnabled={ocr.externalAiEnabled} />
      </PageSection>
      <PageSection className="scroll-mt-24" id="correo" title="Recibir facturas por email" description="Una dirección a la que reenvías las facturas: llegan solas a la bandeja de gastos.">
        <div className="space-y-4">
          <InboundAddressCard initial={inboundAddress} variant="expenses" />
          <OwnMailboxFallback configured={mailInbox.configured} inboundAvailable={inboundAddress.available}>
            <MailInboxSettings initial={mailInbox} suggestedSender={ctx.user.email} />
          </OwnMailboxFallback>
        </div>
      </PageSection>
    </PageShell>
  );
}
