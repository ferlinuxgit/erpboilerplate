import { and, eq, isNotNull } from "drizzle-orm";

import { bankAccount } from "@/db/schema";
import { matchesSpanishIban, parseNorma43 } from "@/lib/bank-import/norma43";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { recordAudit } from "@/server/audit";
import { currentFiscalYearId, importMovements } from "@/server/treasury/import";
import { autoApplyRules } from "@/server/treasury/workbench";

/*
 * Extractos Norma 43 recibidos por correo (buzón de tipo BANK_STATEMENTS): cada cuenta del fichero
 * se importa en la cuenta bancaria activa de la empresa con el mismo IBAN, con la misma
 * deduplicación que la importación manual (un extracto repetido o solapado no duplica nada) y las
 * reglas automáticas. Las cuentas del fichero que no son de la empresa se ignoran y se informan.
 */

type Actor = { tenantId: string; companyId: string; actorUserId: string };

export type StatementMailImport = { imported: number; duplicates: number; skipped: number; unmatchedAccounts: string[] };

export async function importNorma43FromMail(actor: Actor, file: { fileName: string; text: string }, source: { from: string | null; subject: string | null }, now = new Date()): Promise<StatementMailImport> {
  const parsed = parseNorma43(file.text);
  const ownAccounts = await db
    .select({ id: bankAccount.id, iban: bankAccount.iban })
    .from(bankAccount)
    .where(and(eq(bankAccount.companyId, actor.companyId), eq(bankAccount.isActive, true), isNotNull(bankAccount.iban)));
  const result: StatementMailImport = { imported: 0, duplicates: 0, skipped: parsed.skipped.length, unmatchedAccounts: [] };
  const importedIds: string[] = [];
  for (const account of parsed.accounts) {
    const label = `${account.bankCode} ${account.branchCode} ${account.accountNumber}`;
    const own = ownAccounts.find((candidate) => matchesSpanishIban(account, candidate.iban ?? ""));
    if (!own) {
      result.unmatchedAccounts.push(label);
      continue;
    }
    if (account.movements.length === 0) continue;
    const imported = await importMovements(actor, own.id, account.movements, "NORMA43");
    importedIds.push(...imported.importedIds);
    result.imported += imported.importedIds.length;
    result.duplicates += imported.duplicates.length;
    result.skipped += imported.locked.length;
    await recordAudit({
      tenantId: actor.tenantId,
      companyId: actor.companyId,
      actorUserId: actor.actorUserId,
      action: "treasury.import",
      entityName: "bankAccount",
      entityId: own.id,
      payload: { fileName: file.fileName, format: "NORMA43", origin: "email", from: source.from, subject: source.subject, imported: imported.importedIds.length, duplicates: imported.duplicates.length, skipped: imported.locked.length },
    });
  }
  if (importedIds.length > 0) {
    await autoApplyRules({ ...actor, activeFiscalYearId: await currentFiscalYearId(actor.companyId, now) }, importedIds);
  }
  if (result.unmatchedAccounts.length > 0) {
    logger.info({ companyId: actor.companyId, fileName: file.fileName, unmatched: result.unmatchedAccounts.length }, "statement_mail.unmatched_accounts");
  }
  return result;
}
