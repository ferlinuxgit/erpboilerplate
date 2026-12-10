import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { selectStatementAttachments } from "@/lib/bank-import/statement-mail";

const fixture = readFileSync(join(__dirname, "__fixtures__", "extracto-norma43.txt"));

describe("selectStatementAttachments", () => {
  it("accepts Norma 43 files whatever their extension or declared type", () => {
    const { accepted, skipped } = selectStatementAttachments([
      { filename: "extracto.n43", contentType: "application/octet-stream", content: fixture },
      { filename: "CUADERNO43", contentType: "text/plain; charset=iso-8859-1", content: fixture },
    ]);
    expect(accepted.map((file) => file.fileName)).toEqual(["extracto.n43", "CUADERNO43"]);
    expect(accepted[0].text.startsWith("11")).toBe(true);
    expect(skipped).toEqual([]);
  });

  it("skips PDFs, images, other text files and oversized attachments, explaining why", () => {
    const { accepted, skipped } = selectStatementAttachments([
      { filename: "extracto.pdf", contentType: "application/pdf", content: Buffer.from("%PDF-1.7") },
      { filename: "logo.png", contentType: "image/png", content: Buffer.from([0x89, 0x50]) },
      { filename: "nota.txt", contentType: "text/plain", content: Buffer.from("Hola, te adjunto el extracto") },
      { filename: "enorme.n43", contentType: "text/plain", size: 6 * 1024 * 1024, content: fixture },
    ]);
    expect(accepted).toEqual([]);
    expect(skipped.map((entry) => entry.reason)).toEqual(["no es un fichero de texto", "no es un fichero de texto", "no es un extracto Norma 43", "supera 5 MB"]);
  });
});
