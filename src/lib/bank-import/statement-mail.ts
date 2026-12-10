import { decodeText } from "@/lib/bank-import/tabular";
import { looksLikeNorma43 } from "@/lib/bank-import/norma43";

/**
 * Adjuntos de un correo que son extractos Norma 43 (sin red ni base de datos). Los bancos los
 * mandan con extensiones muy distintas (.n43, .q43, .aeb, .txt, .dat o sin extensión), así que se
 * decide por el contenido: cualquier adjunto de texto de hasta 5 MB que tenga la forma de la norma.
 */

export const STATEMENT_MAIL_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const STATEMENT_MAIL_MAX_ATTACHMENTS_PER_MESSAGE = 10;

const BINARY_TYPES = /^(image|audio|video)\/|^application\/(pdf|zip|x-zip|gzip|vnd\.|msword|octet-stream-binary)/;

export type StatementMailAttachment = { filename?: string | null; contentType?: string | null; size?: number; content: Buffer };
export type StatementCandidate = { fileName: string; text: string };

export function selectStatementAttachments(attachments: readonly StatementMailAttachment[]) {
  const accepted: StatementCandidate[] = [];
  const skipped: Array<{ fileName: string; reason: string }> = [];
  attachments.forEach((attachment, index) => {
    const fileName = attachment.filename?.trim() || `adjunto-${index + 1}`;
    const contentType = attachment.contentType?.toLowerCase().split(";")[0]?.trim() ?? "";
    const size = attachment.size ?? attachment.content.byteLength;
    if (BINARY_TYPES.test(contentType)) {
      skipped.push({ fileName, reason: "no es un fichero de texto" });
      return;
    }
    if (size > STATEMENT_MAIL_MAX_ATTACHMENT_BYTES) {
      skipped.push({ fileName, reason: "supera 5 MB" });
      return;
    }
    const text = decodeText(new Uint8Array(attachment.content));
    if (!looksLikeNorma43(text)) {
      skipped.push({ fileName, reason: "no es un extracto Norma 43" });
      return;
    }
    if (accepted.length >= STATEMENT_MAIL_MAX_ATTACHMENTS_PER_MESSAGE) {
      skipped.push({ fileName, reason: "más de 10 extractos en el correo" });
      return;
    }
    accepted.push({ fileName, text });
  });
  return { accepted, skipped };
}
