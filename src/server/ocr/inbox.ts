import { findInboxRepeats } from "@/lib/expense-dedup";
import type { ExpenseOcrDraft } from "@/server/ocr/expense-ocr";
import { assessExpenseDuplicate, type ExpenseDuplicateAssessment } from "@/server/supplier-invoices/service";

/**
 * Añade a cada documento analizado su evaluación de duplicados: contra las facturas ya registradas
 * (archivo, número, fecha+importe) y contra los que llegaron antes a la bandeja (mismo archivo o
 * mismo proveedor y número). `jobs` va en orden de llegada.
 */
export async function withDuplicateAssessment<T extends { id: string; fileName: string; extracted: ExpenseOcrDraft | null; documentSha256: string | null }>(
  companyId: string,
  jobs: readonly T[],
): Promise<Array<T & { duplicateAssessment: ExpenseDuplicateAssessment }>> {
  const repeats = findInboxRepeats(jobs);
  return Promise.all(jobs.map(async (job) => {
    const draft = job.extracted;
    const registered: ExpenseDuplicateAssessment = draft
      ? await assessExpenseDuplicate({
          companyId,
          supplierTaxId: draft.supplierTaxId,
          supplierName: draft.supplierName,
          supplierCountryCode: draft.supplierCountryCode,
          supplierDocumentNumber: draft.supplierDocumentNumber,
          issueDate: draft.issueDate ? new Date(draft.issueDate) : undefined,
          totalAmount: draft.totalAmount,
          documentSha256: job.documentSha256 ?? undefined,
        })
      : { level: "none", matches: [] };
    const repeat = repeats.get(job.id);
    // Ya registrada: manda ese aviso. Repetida solo en la bandeja: hay que confirmar o descartarla.
    const duplicateAssessment: ExpenseDuplicateAssessment = repeat && registered.level === "none"
      ? { level: "possible", matches: [{ invoiceId: repeat.earlierId, number: repeat.fileName, reason: "inbox" }] }
      : registered;
    return { ...job, duplicateAssessment };
  }));
}
