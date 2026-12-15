import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";

import { company, expenseIngestionBatch, expenseOcrJob } from "@/db/schema";
import { suggestAccountCodeFromText } from "@/lib/account-aliases";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";
import { EU_COUNTRY_CODES, type SupplierVatTreatment } from "@/lib/fiscal-spain";
import { isValidSpanishTaxId, normalizeSpanishTaxId } from "@/lib/spanish-tax-id";
import { deletePrivateObject, isObjectStorageConfigured, putPrivateObject, readPrivateObject } from "@/server/storage/s3";
import { looksLikeRectification, type SupplierDocumentKind } from "@/server/supplier-invoices/document-rules";

export type ExpenseOcrStatus = "PENDING" | "PROCESSING" | "DONE" | "FAILED";

export type ExpenseOcrDraftLine = {
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  taxDeductiblePct: number;
  retentionRate: number;
  suggestedExpenseAccountCode?: string;
};

export type ExpenseOcrDraft = {
  /** Destinatario de la factura según la lectura con IA (para comprobar que va a nombre de la empresa). */
  customerName?: string;
  customerTaxId?: string;
  supplierName?: string;
  supplierTaxId?: string;
  supplierEmail?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  supplierPostalCode?: string;
  supplierCity?: string;
  supplierProvince?: string;
  supplierCountryCode?: string;
  supplierDocumentNumber?: string;
  currencyCode?: string;
  issueDate?: string;
  dueDate?: string;
  subtotalAmount?: number;
  taxAmount?: number;
  retentionAmount?: number;
  totalAmount?: number;
  /** Tratamiento de IVA propuesto (proveedor UE o factura con inversión del sujeto pasivo). */
  vatTreatment?: SupplierVatTreatment;
  /** RECTIFICATION si el documento es una rectificativa / abono (por su texto o por su total negativo). */
  documentKind?: SupplierDocumentKind;
  /** Datos del libro registro que devuelve la lectura con IA (ver `toExpenseInvoiceAiDraft`). */
  rectifiedDocumentNumber?: string;
  rectifiedIssueDate?: string;
  operationDate?: string;
  isSimplified?: boolean;
  hasSurcharge?: boolean;
  lines: ExpenseOcrDraftLine[];
  confidence: "high" | "medium" | "low";
  warnings: string[];
};

const uploadRoot = process.env.LOCAL_UPLOAD_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "uploads");
const tessdataPath = process.env.TESSDATA_PREFIX || path.join(/* turbopackIgnore: true */ process.cwd(), "public", "ocr", "lang");
const tesseractCachePath = process.env.TESSERACT_CACHE_DIR || path.join(/* turbopackIgnore: true */ process.cwd(), ".data", "tesseract-cache");
const supportedContentTypes = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp"]);
const maxPdfPages = Number(process.env.OCR_MAX_PDF_PAGES ?? 20);
const maxRenderedPixels = Number(process.env.OCR_MAX_RENDERED_PIXELS ?? 24_000_000);
const jobLeaseMs = Number(process.env.OCR_JOB_LEASE_MS ?? 10 * 60 * 1000);
const maxJobAttempts = Number(process.env.OCR_MAX_JOB_ATTEMPTS ?? 5);
const execFileAsync = promisify(execFile);

function persistedSourceText(value: string | undefined) {
  return process.env.OCR_STORE_SOURCE_TEXT === "true" ? value?.slice(0, 250_000) ?? null : null;
}

const importRuntimeModule = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<unknown>;

export function sanitizeFileName(fileName: string) {
  return fileName
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 160) || "expense-document";
}

function normalizeMoney(value: string | null | undefined) {
  if (!value) return undefined;
  const normalized = value
    .replace(/\s/g, "")
    .replace(/[€$]/g, "")
    .replace(/\.(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round((parsed + Number.EPSILON) * 100) / 100 : undefined;
}

const MONTHS: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12,
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

/** Día, mes y año de "24/09/2026", "September 24, 2026" o "24 de septiembre de 2026". */
function dateParts(value: string) {
  const numeric = /(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/.exec(value);
  if (numeric) return { day: Number(numeric[1]), month: Number(numeric[2]), year: numeric[3] };
  const monthFirst = /([a-z]+)[ \t]+(\d{1,2}),?[ \t]+(\d{4})/i.exec(value);
  if (monthFirst && MONTHS[monthFirst[1].toLowerCase()]) return { day: Number(monthFirst[2]), month: MONTHS[monthFirst[1].toLowerCase()], year: monthFirst[3] };
  const dayFirst = /(\d{1,2})[ \t]+(?:de[ \t]+)?([a-z]+)[ \t]+(?:de[ \t]+)?(\d{4})/i.exec(value);
  if (dayFirst && MONTHS[dayFirst[2].toLowerCase()]) return { day: Number(dayFirst[1]), month: MONTHS[dayFirst[2].toLowerCase()], year: dayFirst[3] };
  return undefined;
}

function normalizeDate(value: string | null | undefined) {
  if (!value) return undefined;
  const parts = dateParts(value);
  if (!parts) return undefined;
  const { day, month } = parts;
  const year = Number(parts.year.length === 2 ? `20${parts.year}` : parts.year);
  if (!day || !month || !year) return undefined;
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.toISOString();
}

function assertFileSignature(contentType: string, buffer: Buffer) {
  const isPdf = buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp = buffer.length >= 12 && buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP";
  const valid = contentType === "application/pdf" ? isPdf
    : contentType === "image/png" ? isPng
      : contentType === "image/jpeg" ? isJpeg
        : contentType === "image/webp" ? isWebp
          : false;
  if (!valid) throw new Error("El contenido del archivo no coincide con su formato declarado.");
}

async function scanUploadedFile(filePath: string) {
  if (process.env.OCR_CLAMAV_ENABLED !== "true") return;
  try {
    await execFileAsync("clamdscan", ["--fdpass", "--no-summary", filePath], { timeout: 60_000 });
  } catch (error) {
    const output = error && typeof error === "object" && "stdout" in error ? String(error.stdout) : "";
    if (output.includes("FOUND")) throw new Error("El archivo fue rechazado por el análisis antivirus.");
    throw new Error("No se pudo completar el análisis antivirus del archivo.");
  }
}

function firstMatch(text: string, patterns: RegExp[]) {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match?.[1]) return match[1].trim();
  }
  return undefined;
}

/** Última coincidencia: el total final de la factura suele ir al pie, tras los parciales. */
function lastMatch(text: string, pattern: RegExp) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  let found: string | undefined;
  for (const match of text.matchAll(new RegExp(pattern.source, flags))) {
    if (match[1]) found = match[1].trim();
  }
  return found;
}

// Importe: no puede ir seguido de "%" (sería el tipo, no la cuota).
const AMOUNT = String.raw`([-+]?\d[\d.,]*)(?![\d.,]*\s*%)`;
const DATE = String.raw`(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|[a-z]+[ \t]+\d{1,2},?[ \t]+\d{4}|\d{1,2}[ \t]+(?:de[ \t]+)?[a-z]+[ \t]+(?:de[ \t]+)?\d{4})`;
// Número de documento en la misma línea que su etiqueta y con al menos un dígito
// (evita capturar "Fecha" tras un título "FACTURA" o "simplificada" en "Factura simplificada").
const DOCUMENT_NUMBER = String.raw`[ \t]*:?[ \t]*((?=[A-Z0-9./_-]*\d)[A-Z0-9][A-Z0-9./_-]{2,})`;
const RATE = String.raw`(?:[ \t]*\(?[ \t]*\d{1,2}(?:[,.]\d+)?[ \t]*%[ \t]*\)?)?`;

function inferSupplierName(lines: string[]) {
  const ignored = /factura|invoice|ticket|recibo|fecha|\bdate\b|nif|cif|total|base|iva|^(?:page|p[aá]gina)\b/i;
  return lines.find((line) => line.length >= 3 && line.length <= 80 && !ignored.test(line));
}

/** CIF/NIF comparable: sin separadores ni prefijo de país "ES". */
export function comparableTaxId(value: string | null | undefined) {
  const normalized = normalizeSpanishTaxId(value);
  return normalized.startsWith("ES") && normalized.length > 9 ? normalized.slice(2) : normalized;
}

function findTaxId(text: string, ownTaxIds: ReadonlySet<string>) {
  // El CIF propio aparece en la factura como destinatario: nunca es el del proveedor.
  const isSupplierCandidate = (value: string) => isValidSpanishTaxId(value) && !ownTaxIds.has(value);
  const labeled = [...text.matchAll(/\b(?:cif|nif|nie|vat|tax id|n\.i\.f\.|nif\/cif)[ \t]*:?[ \t]*([A-Z0-9 \t.-]{8,16})/gi)]
    .map((match) => comparableTaxId(match[1]))
    .find(isSupplierCandidate);
  if (labeled) return labeled;

  const matches = text.match(/[A-Z]\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*[0-9A-Z]|\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*\d\s*[-.]?\s*[A-Z]/gi) ?? [];
  return matches.map(normalizeSpanishTaxId).find(isSupplierCandidate);
}

/** NIF-IVA de otro país de la UE junto a su etiqueta ("IE VAT IE4276970QH", "VAT: DE123456789"). */
function findForeignEuVatId(text: string) {
  for (const match of text.matchAll(/\b(?:vat|iva|nif-iva|tva|ust-?id(?:nr)?)\b[ \t.:#-]*(?:n(?:o|º|°|umber)\.?[ \t:]*)?([A-Z]{2})[ \t]?([0-9A-Z]{8,12})\b/gi)) {
    const prefix = match[1].toUpperCase();
    const countryCode = prefix === "EL" ? "GR" : prefix;
    if (countryCode !== "ES" && EU_COUNTRY_CODES.has(countryCode) && /\d/.test(match[2])) {
      return { taxId: `${prefix}${match[2].toUpperCase()}`, countryCode };
    }
  }
  return undefined;
}

// Factura sin IVA en la que el destinatario declara el impuesto (ISP / adquisición intracomunitaria).
const REVERSE_CHARGE_TEXT = /reverse[ \t-]+charge|autoliquidaci[oó]n|inversi[oó]n[ \t]+del[ \t]+sujeto[ \t]+pasivo|art(?:icle|[ií]culo|\.)?[ \t]*196\b|steuerschuldnerschaft|autoliquidation/i;

function findEmail(text: string) {
  return text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];
}

function findPhone(text: string) {
  return firstMatch(text, [
    /(?:tel[eé]fono|tel\.?|phone)\s*:?\s*([+()0-9\s.-]{9,})/i,
  ]);
}

/** CIF/NIF de la propia empresa: en una factura recibida es el del destinatario, no el del proveedor. */
export async function companyOwnTaxIds(companyId: string) {
  return (await companyOwnIdentity(companyId)).taxIds;
}

/** NIF y nombres (comercial y legal) de la empresa: para no tomarlos por el proveedor y comprobar el destinatario. */
export async function companyOwnIdentity(companyId: string) {
  const [owner] = await db
    .select({ vatNumber: company.vatNumber, name: company.name, legalName: company.legalName })
    .from(company)
    .where(eq(company.id, companyId))
    .limit(1);
  return {
    taxIds: owner?.vatNumber ? [owner.vatNumber] : [],
    names: [owner?.name, owner?.legalName].filter((value): value is string => Boolean(value?.trim())),
  };
}

export function parseExpenseOcrText(text: string, options: { ownTaxIds?: readonly (string | null | undefined)[] } = {}): ExpenseOcrDraft {
  const cleanText = text.replace(/\u00a0/g, " ");
  const lines = cleanText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const supplierName = firstMatch(cleanText, [
    /(?:proveedor|emisor|supplier|vendor)\s*:?\s*([^\n]+)/i,
    /(?:raz[oó]n social)\s*:?\s*([^\n]+)/i,
  ]) ?? inferSupplierName(lines);
  const ownTaxIds = new Set((options.ownTaxIds ?? []).map(comparableTaxId).filter(Boolean));
  const spanishTaxId = findTaxId(cleanText, ownTaxIds);
  const foreignVat = spanishTaxId ? undefined : findForeignEuVatId(cleanText);
  const supplierTaxId = spanishTaxId ?? foreignVat?.taxId;
  const supplierCountryCode = spanishTaxId ? "ES" : foreignVat?.countryCode;
  // Proveedor de otro país de la UE o mención expresa de ISP: el proveedor no cobra IVA y la
  // empresa lo autorepercute (devengado y soportado). Lo pagadero es la base.
  const reverseChargeMentioned = REVERSE_CHARGE_TEXT.test(cleanText);
  const vatTreatment: SupplierVatTreatment | undefined = foreignVat ? "INTRA_EU" : reverseChargeMentioned ? "REVERSE_CHARGE" : undefined;
  const supplierEmail = findEmail(cleanText);
  const supplierPhone = findPhone(cleanText);
  const supplierAddress = firstMatch(cleanText, [/(?:direcci[oó]n|domicilio|address)\s*:?\s*([^\n]+)/i]);
  const supplierPostalCode = firstMatch(cleanText, [/\b(0[1-9]\d{3}|[1-4]\d{4}|5[0-2]\d{3})\b/]);
  const supplierCity = firstMatch(cleanText, [/(?:poblaci[oó]n|ciudad|city)\s*:?\s*([^\n]+)/i]);
  const supplierProvince = firstMatch(cleanText, [/(?:provincia|province)\s*:?\s*([^\n]+)/i]);
  const supplierDocumentNumber = firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:n[úu]mero de factura|n[ºo°]\.?[ \t]*(?:de[ \t]+)?factura|invoice[ \t]+(?:no\.?|number|#))${DOCUMENT_NUMBER}`, "i"),
    new RegExp(String.raw`\b(?:factura|invoice)\b[ \t]*(?:n[úu]mero|num\.?|n[ºo°]\.?|#)?${DOCUMENT_NUMBER}`, "i"),
    new RegExp(String.raw`(?:\bn[úu]mero|\bnum\.?|\bn[º°])${DOCUMENT_NUMBER}`, "i"),
  ]);
  // "Fecha:" a secas es la etiqueta más habitual; "Fecha vencimiento" / "Due date" no son la de emisión.
  const issueDate = normalizeDate(firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:fecha(?:[ \t]+de)?[ \t]+(?:factura|emisi[oó]n|expedici[oó]n)|issue date|invoice date|date of issue)\s*:?\s*${DATE}`, "i"),
    new RegExp(String.raw`\b(?:fecha|(?<!due[ \t])date)\s*:?\s*${DATE}`, "i"),
  ]));
  const dueDate = normalizeDate(firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:fecha(?:[ \t]+de)?[ \t]+vencimiento|vencimiento|due date|date due)\s*:?\s*${DATE}`, "i"),
  ]));
  const subtotalAmount = normalizeMoney(firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:base imponible|subtotal|base)\b${RATE}\s*:?\s*(?:\(?(?:eur|€)\)?)?\s*${AMOUNT}`, "i"),
  ]));
  const taxAmount = normalizeMoney(firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:iva|vat)\b${RATE}\s*:?\s*${AMOUNT}`, "i"),
  ]));
  const retentionAmount = normalizeMoney(firstMatch(cleanText, [
    new RegExp(String.raw`\b(?:retenci[oó]n|irpf|withholding)\b${RATE}\s*:?\s*${AMOUNT}`, "i"),
  ])) ?? 0;
  // "Subtotal" o "Total IVA" no son el total; si hay varios "Total", el último (pie de factura).
  const totalAmount = normalizeMoney(
    firstMatch(cleanText, [new RegExp(String.raw`\b(?:total factura|importe total|total a pagar)\b\s*(?:\(?(?:eur|€)\)?)?\s*:?\s*${AMOUNT}`, "i")])
    ?? lastMatch(cleanText, new RegExp(String.raw`\btotal\b(?![ \t]*(?:iva|vat|impuestos|base|bruto|retenci))\s*(?:\(?(?:eur|€)\)?)?\s*:?\s*${AMOUNT}`, "i")),
  );
  // En autorepercusión la factura trae 0 %: el tipo de la línea es el español que se autorepercute.
  const detectedTaxRate = vatTreatment ? undefined : firstMatch(cleanText, [/\b(?:iva|vat)\b[ \t]*\(?[ \t]*(\d{1,2}(?:[,.]\d+)?)[ \t]*%/i]);
  const taxRate = Number(detectedTaxRate?.replace(",", ".") ?? 21);
  const retentionRate = Number(firstMatch(cleanText, [/\b(?:retenci[oó]n|irpf)\b[ \t]*\(?[ \t]*(\d{1,2}(?:[,.]\d+)?)[ \t]*%/i])?.replace(",", ".") ?? 0);
  const computedSubtotal = subtotalAmount ?? (totalAmount !== undefined && taxAmount !== undefined ? totalAmount - taxAmount + retentionAmount : undefined);
  const warnings: string[] = [];
  if (totalAmount !== undefined && computedSubtotal !== undefined && taxAmount !== undefined) {
    const expected = Math.round((computedSubtotal + taxAmount - retentionAmount + Number.EPSILON) * 100) / 100;
    if (Math.abs(expected - totalAmount) > 0.03) warnings.push("Los totales OCR no cuadran exactamente; revisa base, IVA y retencion.");
  }
  if (!supplierName && !supplierTaxId) warnings.push("No se pudo identificar el proveedor con confianza.");
  if (!supplierTaxId) warnings.push("No se pudo identificar el CIF/NIF del proveedor con confianza.");
  if (!supplierDocumentNumber) warnings.push("No se pudo identificar el numero de factura proveedor.");
  if (!issueDate) warnings.push("No se pudo leer la fecha de factura: indícala antes de registrar.");
  if (!totalAmount) warnings.push("No se pudo identificar el total con confianza.");
  // Rectificativa / abono: por su título o porque el total viene en negativo. El signo no se
  // cambia solo (hay abonos impresos en positivo): se pide revisarlo antes de registrar.
  const negativeTotal = (totalAmount ?? computedSubtotal ?? 0) < 0;
  const documentKind: SupplierDocumentKind | undefined = negativeTotal || looksLikeRectification(cleanText) ? "RECTIFICATION" : undefined;
  if (documentKind) {
    warnings.push(negativeTotal
      ? "Bloqueo: el documento es un abono (importes en negativo). Se registrará como rectificativa: indica la factura que rectifica."
      : "Bloqueo: parece una factura rectificativa o un abono. Comprueba la clase de documento y pon en negativo los importes que el proveedor te devuelve.");
  }

  const readingConfidence = warnings.length === 0 ? "high" : warnings.length <= 2 ? "medium" : "low";
  // Cuenta e IVA supuestos (no leídos) nunca dan confianza alta: la factura se revisa antes
  // de poder registrarse en bloque.
  const suggestedExpenseAccountCode = suggestAccountCodeFromText(cleanText);
  const taxRateAssumed = !detectedTaxRate || !Number.isFinite(taxRate);
  if (vatTreatment) warnings.push("Factura sin IVA (inversión del sujeto pasivo): se autorepercute al 21 % y se paga solo la base. Comprueba el tipo.");
  else if (taxRateAssumed) warnings.push("No se ha leído el tipo de IVA: se ha supuesto el 21 %. Compruébalo.");
  if (!suggestedExpenseAccountCode) warnings.push("No se ha podido deducir la cuenta de gasto: elígela antes de registrar.");
  const confidence = readingConfidence === "high" && (taxRateAssumed || !suggestedExpenseAccountCode) ? "medium" : readingConfidence;
  return {
    supplierName,
    supplierTaxId,
    supplierEmail,
    supplierPhone,
    supplierAddress,
    supplierPostalCode,
    supplierCity,
    supplierProvince,
    supplierCountryCode,
    supplierDocumentNumber,
    currencyCode: "EUR",
    issueDate,
    dueDate,
    subtotalAmount: computedSubtotal,
    taxAmount,
    retentionAmount,
    totalAmount,
    vatTreatment,
    documentKind,
    lines: [
      {
        description: supplierDocumentNumber ? `Factura ${supplierDocumentNumber}` : "Gasto OCR",
        quantity: 1,
        unitPrice: computedSubtotal ?? totalAmount ?? 0,
        taxRate: Number.isFinite(taxRate) ? taxRate : 21,
        taxDeductiblePct: 100,
        retentionRate: Number.isFinite(retentionRate) ? retentionRate : 0,
        suggestedExpenseAccountCode,
      },
    ],
    confidence,
    warnings,
  };
}

async function extractPdfText(filePath: string) {
  const workerPath = pathToFileURL(path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules", "pdfjs-dist", "legacy", "build", "pdf.worker.mjs")).href;
  await importRuntimeModule(workerPath);
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const data = new Uint8Array(await readFile(/* turbopackIgnore: true */ filePath));
  const pdf = await pdfjs.getDocument({ data, useWorkerFetch: false, disableFontFace: true }).promise;
  if (pdf.numPages > maxPdfPages) throw new Error(`El PDF supera el máximo de ${maxPdfPages} páginas.`);
  const chunks: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    let previousY: number | null = null;
    const pageLines: string[] = [];
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const y = "transform" in item && Array.isArray(item.transform) ? Number(item.transform[5]) : null;
      if (previousY !== null && y !== null && Math.abs(y - previousY) > 2) pageLines.push("\n");
      pageLines.push(item.str, " ");
      if (y !== null) previousY = y;
    }
    chunks.push(pageLines.join("").replace(/ +\n/g, "\n"));
  }
  const embeddedText = chunks.join("\n").trim();
  if (embeddedText.length >= 30) return embeddedText;

  const imageChunks: string[] = [];
  const importCanvas = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<typeof import("@napi-rs/canvas")>;
  const { createCanvas } = await importCanvas("@napi-rs/canvas");
  const worker = await createOcrWorker();
  try {
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 2 });
      if (viewport.width * viewport.height > maxRenderedPixels) throw new Error("Una página del PDF supera el límite seguro de resolución.");
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const context = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, canvasContext: context, viewport }).promise;
      const pngPath = `${filePath}.page-${pageNumber}.png`;
      await writeFile(pngPath, canvas.toBuffer("image/png"));
      try {
        const result = await worker.recognize(pngPath);
        imageChunks.push(result.data.text.trim());
      } finally {
        await rm(pngPath, { force: true });
      }
    }
  } finally {
    await worker.terminate();
  }
  return imageChunks.join("\n").trim();
}

async function createOcrWorker() {
  const { createWorker } = await import("tesseract.js");
  await mkdir(tesseractCachePath, { recursive: true });
  return createWorker("spa+eng", 1, {
    langPath: tessdataPath,
    cachePath: tesseractCachePath,
    gzip: true,
  });
}

async function extractImageText(filePath: string) {
  const importCanvas = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<typeof import("@napi-rs/canvas")>;
  const { loadImage } = await importCanvas("@napi-rs/canvas");
  const image = await loadImage(filePath);
  if (image.width * image.height > maxRenderedPixels) throw new Error("La imagen supera el límite seguro de resolución.");
  const worker = await createOcrWorker();
  try {
    const result = await worker.recognize(filePath);
    return result.data.text.trim();
  } finally {
    await worker.terminate();
  }
}

export async function createExpenseOcrJob(input: {
  tenantId: string;
  companyId: string;
  actorUserId: string;
  fileName: string;
  contentType: string;
  buffer: Buffer;
  /** DONE = solo almacenar (adjunto de una factura manual): no se analiza. */
  initialStatus?: "PENDING" | "PROCESSING" | "DONE";
  batchId?: string;
  extractionProvider?: string;
  extractionModel?: string;
  /** Documento llegado por correo: remitente, asunto e identificador del mensaje. */
  source?: { type: "email"; from?: string | null; subject?: string | null; messageId?: string | null };
}) {
  if (!supportedContentTypes.has(input.contentType)) throw new Error("Formato no soportado. Usa PDF, PNG, JPG o WEBP.");
  assertFileSignature(input.contentType, input.buffer);
  if (input.batchId) {
    const [[ownedBatch], [jobCount]] = await Promise.all([
      db.select({ id: expenseIngestionBatch.id, expectedFiles: expenseIngestionBatch.expectedFiles })
        .from(expenseIngestionBatch)
        .where(and(eq(expenseIngestionBatch.id, input.batchId), eq(expenseIngestionBatch.companyId, input.companyId)))
        .limit(1),
      db.select({ count: sql<number>`count(*)::int` })
        .from(expenseOcrJob)
        .where(and(eq(expenseOcrJob.batchId, input.batchId), eq(expenseOcrJob.companyId, input.companyId))),
    ]);
    if (!ownedBatch) throw new Error("El lote OCR no pertenece a la empresa activa.");
    if (Number(jobCount?.count ?? 0) >= ownedBatch.expectedFiles) throw new Error("El lote ya alcanzó el número de archivos previsto.");
  }
  // Créditos de lectura con IA: sin saldo, una subida se rechaza (402) y un correo se guarda como
  // fallido con el aviso, para leerlo después de recargar.
  const willAnalyze = (input.initialStatus ?? "PENDING") !== "DONE" && input.extractionProvider !== "tesseract";
  let noCreditsMessage: string | null = null;
  if (willAnalyze) {
    const { assertOcrCreditsAvailable } = await import("@/server/billing/credits");
    try {
      await assertOcrCreditsAvailable(input.tenantId);
    } catch (error) {
      if (input.source?.type !== "email" || !(error instanceof Error)) throw error;
      noCreditsMessage = error.message;
    }
  }
  const documentSha256 = createHash("sha256").update(input.buffer).digest("hex");
  const [created] = await db
    .insert(expenseOcrJob)
    .values({
      tenantId: input.tenantId,
      companyId: input.companyId,
      actorUserId: input.actorUserId,
      batchId: input.batchId ?? null,
      status: noCreditsMessage ? "FAILED" : input.initialStatus ?? "PENDING",
      ...(noCreditsMessage ? { errorMessage: noCreditsMessage } : {}),
      fileName: sanitizeFileName(input.fileName),
      filePath: "pending",
      contentType: input.contentType,
      sizeBytes: input.buffer.byteLength,
      documentSha256,
      attempts: input.initialStatus === "PROCESSING" ? 1 : 0,
      startedAt: input.initialStatus === "PROCESSING" ? new Date() : null,
      finishedAt: input.initialStatus === "DONE" ? new Date() : null,
      leaseExpiresAt: input.initialStatus === "PROCESSING" ? new Date(Date.now() + jobLeaseMs) : null,
      extractionProvider: input.extractionProvider ?? null,
      extractionModel: input.extractionModel ?? null,
      source: input.source?.type ?? "upload",
      sourceFrom: input.source?.from?.slice(0, 320) ?? null,
      sourceSubject: input.source?.subject?.slice(0, 500) ?? null,
      sourceMessageId: input.source?.messageId?.slice(0, 500) ?? null,
    })
    .returning({ id: expenseOcrJob.id });
  const dir = path.join(uploadRoot, input.companyId, "expense-ocr");
  const filePath = path.join(dir, `${created.id}-${sanitizeFileName(input.fileName)}`);
  const fileUrl = `/api/expenses/ocr/${created.id}/file`;
  const objectKey = `${input.tenantId}/${input.companyId}/expense-ocr/${created.id}-${sanitizeFileName(input.fileName)}`;
  let storageKey = `local:${objectKey}`;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(filePath, input.buffer);
    await scanUploadedFile(filePath);
    if (isObjectStorageConfigured()) {
      await putPrivateObject(objectKey, input.contentType, input.buffer);
      storageKey = `s3:${objectKey}`;
      await rm(filePath, { force: true });
    }
  } catch (error) {
    await rm(filePath, { force: true }).catch(() => undefined);
    await db.delete(expenseOcrJob).where(eq(expenseOcrJob.id, created.id));
    throw error;
  }
  const [updated] = await db
    .update(expenseOcrJob)
    .set({ filePath, fileUrl, storageKey })
    .where(and(eq(expenseOcrJob.companyId, input.companyId), eq(expenseOcrJob.id, created.id)))
    .returning();
  return updated;
}

export async function createExpenseOcrBatch(input: {
  tenantId: string;
  companyId: string;
  actorUserId: string;
  expectedFiles: number;
}) {
  const expectedFiles = Math.min(Math.max(Math.trunc(input.expectedFiles), 1), 50);
  const [batch] = await db
    .insert(expenseIngestionBatch)
    .values({ ...input, expectedFiles, status: "OPEN" })
    .returning();
  return batch;
}

export async function readExpenseOcrFile(job: { filePath: string; storageKey: string | null }) {
  try {
    return await readFile(/* turbopackIgnore: true */ job.filePath);
  } catch (error) {
    if (job.storageKey?.startsWith("s3:")) return readPrivateObject(job.storageKey.slice(3));
    throw error;
  }
}

export async function completeExpenseOcrJob(
  jobId: string,
  draft: ExpenseOcrDraft,
  sourceText?: string,
  extraction?: { provider?: string; model?: string },
) {
  const [updated] = await db
    .update(expenseOcrJob)
    .set({
      status: "DONE",
      extractedJson: JSON.stringify(draft),
      sourceText: persistedSourceText(sourceText),
      extractionProvider: extraction?.provider ?? null,
      extractionModel: extraction?.model ?? null,
      errorMessage: null,
      leaseExpiresAt: null,
      finishedAt: new Date(),
    })
    .where(eq(expenseOcrJob.id, jobId))
    .returning();
  return updated ?? null;
}

export async function failExpenseOcrJob(jobId: string, error: unknown) {
  const message = error instanceof Error ? error.message : "Error inesperado procesando OCR.";
  const [updated] = await db
    .update(expenseOcrJob)
    .set({ status: "FAILED", errorMessage: message.slice(0, 2_000), leaseExpiresAt: null, finishedAt: new Date() })
    .where(eq(expenseOcrJob.id, jobId))
    .returning();
  return updated ?? null;
}

/**
 * OCR local (Tesseract) solo si se activa expresamente: la lectura con OpenAI es mucho más fiable y
 * es la única que se ofrece por defecto. OCR_LOCAL_ENABLED=true lo vuelve a habilitar.
 */
export function isLocalOcrEnabled() {
  return process.env.OCR_LOCAL_ENABLED === "true";
}

/** Lee el documento con OpenAI (subidas en segundo plano, correo, reintentos). */
async function analyzeJobWithOpenAI(job: typeof expenseOcrJob.$inferSelect) {
  const [{ analyzeExpenseInvoiceWithOpenAI }, { getExpenseOcrSettings }] = await Promise.all([
    import("@/server/ai/expense-invoice-analysis"),
    import("@/server/ocr/settings"),
  ]);
  const settings = await getExpenseOcrSettings(job.companyId, Boolean(process.env.OPENAI_API_KEY));
  if (!settings.externalAiConfigured) throw new Error("La lectura de facturas necesita OPENAI_API_KEY configurada en el servidor.");
  if (!settings.externalAiEnabled) throw new Error("La lectura con IA está desactivada para esta empresa (Configuración → Automatización).");
  const buffer = await readExpenseOcrFile(job);
  const result = await analyzeExpenseInvoiceWithOpenAI({
    fileName: job.fileName,
    contentType: job.contentType,
    buffer,
    ...await companyOwnIdentity(job.companyId).then((own) => ({ ownTaxIds: own.taxIds, ownNames: own.names })),
  });
  const [updated] = await db
    .update(expenseOcrJob)
    .set({
      status: "DONE",
      extractedJson: JSON.stringify(result.draft),
      sourceText: persistedSourceText(JSON.stringify(result.analysis)),
      extractionProvider: "openai",
      extractionModel: result.model,
      errorMessage: null,
      leaseExpiresAt: null,
      finishedAt: new Date(),
    })
    .where(eq(expenseOcrJob.id, job.id))
    .returning();
  // Coste real de la lectura en créditos (una vez por documento, aunque se reintente).
  const { chargeOcrUsage } = await import("@/server/billing/credits");
  await chargeOcrUsage({ tenantId: job.tenantId, companyId: job.companyId, ocrJobId: job.id, fileName: job.fileName, usage: result.usage }).catch((error) => {
    logger.error({ err: error, jobId: job.id }, "expense_ocr.charge_failed");
  });
  return updated;
}

function claimValues(now: Date) {
  return {
    status: "PROCESSING",
    startedAt: now,
    finishedAt: null,
    errorMessage: null,
    leaseExpiresAt: new Date(now.getTime() + jobLeaseMs),
    attempts: sql`${expenseOcrJob.attempts} + 1`,
  };
}

/** Reserva un documento concreto para leerlo (si nadie lo está leyendo ya). */
async function claimExpenseOcrJob(jobId: string) {
  const now = new Date();
  const [job] = await db
    .update(expenseOcrJob)
    .set(claimValues(now))
    .where(and(
      eq(expenseOcrJob.id, jobId),
      or(
        and(inArray(expenseOcrJob.status, ["PENDING", "FAILED"]), lt(expenseOcrJob.attempts, maxJobAttempts)),
        and(eq(expenseOcrJob.status, "PROCESSING"), sql`${expenseOcrJob.attempts} < ${maxJobAttempts}`, or(isNull(expenseOcrJob.leaseExpiresAt), lt(expenseOcrJob.leaseExpiresAt, now))),
      ),
    ))
    .returning();
  return job ?? null;
}

/** Reserva el documento más antiguo de la cola (SKIP LOCKED: dos procesos nunca cogen el mismo). */
async function claimNextQueuedExpenseOcrJob() {
  const [job] = await db
    .update(expenseOcrJob)
    .set(claimValues(new Date()))
    .where(and(
      eq(expenseOcrJob.status, "PENDING"),
      // Turno justo entre empresas: primero la que menos lecturas tiene en curso; dentro de ella, el
      // documento más antiguo. Quien sube mil facturas de golpe no deja esperando a los demás.
      eq(expenseOcrJob.id, sql`(select "j"."id" from "expense_ocr_job" "j" where "j"."status" = 'PENDING' and "j"."attempts" < ${maxJobAttempts} order by (select count(*) from "expense_ocr_job" "p" where "p"."companyId" = "j"."companyId" and "p"."status" = 'PROCESSING'), "j"."createdAt", "j"."id" limit 1 for update of "j" skip locked)`),
    ))
    .returning();
  return job ?? null;
}

export async function processExpenseOcrJob(jobId: string) {
  const job = await claimExpenseOcrJob(jobId);
  if (!job) return null;
  return runClaimedExpenseOcrJob(job);
}

// Lecturas simultáneas como máximo en este proceso: con cientos de documentos subidos a la vez,
// el resto espera en cola (PENDING) en lugar de lanzar cientos de llamadas a OpenAI de golpe.
const maxConcurrentReadings = Math.max(Number(process.env.OCR_MAX_CONCURRENT ?? 3) || 3, 1);
let activeReadings = 0;

/**
 * Lee documentos de la cola hasta llenar los huecos libres; cada lectura que termina pide la
 * siguiente. Si el servidor se reinicia, el worker de OCR sigue vaciando la cola.
 */
export async function drainExpenseOcrQueue() {
  while (activeReadings < maxConcurrentReadings) {
    activeReadings += 1;
    let job: typeof expenseOcrJob.$inferSelect | null = null;
    try {
      job = await claimNextQueuedExpenseOcrJob();
    } catch (error) {
      logger.error({ error: error instanceof Error ? error.message : String(error) }, "expense_ocr.queue_claim_failed");
    }
    if (!job) {
      activeReadings -= 1;
      return;
    }
    void runClaimedExpenseOcrJob(job)
      .catch(() => undefined)
      .finally(() => {
        activeReadings -= 1;
        void drainExpenseOcrQueue();
      });
  }
}

async function runClaimedExpenseOcrJob(job: typeof expenseOcrJob.$inferSelect) {
  const jobId = job.id;
  logger.info({ jobId: job.id, attempt: job.attempts, batchId: job.batchId }, "expense_ocr.processing_started");

  let processingPath = job.filePath;
  let temporaryDirectory: string | null = null;
  try {
    // OpenAI salvo que el trabajo sea expresamente de OCR local y este siga habilitado.
    if (job.extractionProvider !== "tesseract" || !isLocalOcrEnabled()) {
      return await analyzeJobWithOpenAI(job);
    }
    try {
      await readFile(/* turbopackIgnore: true */ processingPath);
    } catch {
      const data = await readExpenseOcrFile(job);
      temporaryDirectory = await mkdtemp(path.join(os.tmpdir(), "expense-ocr-"));
      processingPath = path.join(temporaryDirectory, sanitizeFileName(job.fileName));
      await writeFile(processingPath, data);
    }
    const sourceText = job.contentType === "application/pdf"
      ? await extractPdfText(processingPath)
      : await extractImageText(processingPath);
    if (!sourceText || sourceText.length < 10) {
      throw new Error(job.contentType === "application/pdf"
        ? "No se ha extraido texto del PDF. Si es un PDF escaneado, sube la pagina como imagen o instala renderizado PDF OCR en el worker."
        : "No se ha extraido texto suficiente de la imagen.");
    }
    const draft = parseExpenseOcrText(sourceText, { ownTaxIds: await companyOwnTaxIds(job.companyId) });
    const [updated] = await db
      .update(expenseOcrJob)
      .set({
        status: "DONE",
        sourceText: persistedSourceText(sourceText),
        extractedJson: JSON.stringify(draft),
        extractionProvider: "tesseract",
        extractionModel: "spa+eng",
        leaseExpiresAt: null,
        finishedAt: new Date(),
      })
      .where(eq(expenseOcrJob.id, jobId))
      .returning();
    return updated;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error inesperado procesando OCR.";
    logger.error({ jobId: job.id, attempt: job.attempts, error: message }, "expense_ocr.processing_failed");
    const [updated] = await db
      .update(expenseOcrJob)
      .set({ status: "FAILED", errorMessage: message.slice(0, 2_000), leaseExpiresAt: null, finishedAt: new Date() })
      .where(eq(expenseOcrJob.id, jobId))
      .returning();
    return updated;
  } finally {
    if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function getExpenseOcrJob(companyId: string, id: string) {
  const [job] = await db.select().from(expenseOcrJob).where(and(eq(expenseOcrJob.companyId, companyId), eq(expenseOcrJob.id, id))).limit(1);
  if (!job) return null;
  return {
    ...job,
    extracted: job.extractedJson ? JSON.parse(job.extractedJson) as ExpenseOcrDraft : null,
  };
}

/** Una lectura que lleva más de esto en marcha se da por interrumpida (reinicio del servidor). */
const STUCK_PROCESSING_MS = 3 * 60 * 1000;

/** Vuelve a poner en cola un documento fallido o cuya lectura se quedó colgada. */
export async function retryExpenseOcrJob(companyId: string, id: string) {
  const stuckBefore = new Date(Date.now() - STUCK_PROCESSING_MS);
  const [job] = await db
    .update(expenseOcrJob)
    .set({ status: "PENDING", attempts: 0, startedAt: null, finishedAt: null, leaseExpiresAt: null, errorMessage: null })
    .where(and(
      eq(expenseOcrJob.companyId, companyId),
      eq(expenseOcrJob.id, id),
      or(
        eq(expenseOcrJob.status, "FAILED"),
        and(eq(expenseOcrJob.status, "PROCESSING"), or(isNull(expenseOcrJob.startedAt), lt(expenseOcrJob.startedAt, stuckBefore))),
      ),
    ))
    .returning();
  return job ?? null;
}

export async function listRecentExpenseOcrJobs(companyId: string) {
  return db
    .select({
      id: expenseOcrJob.id,
      status: expenseOcrJob.status,
      fileName: expenseOcrJob.fileName,
      createdAt: expenseOcrJob.createdAt,
      finishedAt: expenseOcrJob.finishedAt,
      errorMessage: expenseOcrJob.errorMessage,
      batchId: expenseOcrJob.batchId,
      supplierInvoiceId: expenseOcrJob.supplierInvoiceId,
    })
    .from(expenseOcrJob)
    .where(eq(expenseOcrJob.companyId, companyId))
    .orderBy(desc(expenseOcrJob.createdAt))
    .limit(10);
}

export async function processPendingExpenseOcrJobs(limit = 3) {
  const now = new Date();
  await db
    .update(expenseOcrJob)
    .set({ status: "FAILED", leaseExpiresAt: null, finishedAt: now, errorMessage: "El OCR agotó el máximo de reintentos automáticos." })
    .where(and(eq(expenseOcrJob.status, "PROCESSING"), lt(expenseOcrJob.leaseExpiresAt, now), sql`${expenseOcrJob.attempts} >= ${maxJobAttempts}`));
  const jobs = await db
    .select({ id: expenseOcrJob.id })
    .from(expenseOcrJob)
    .where(or(
      and(eq(expenseOcrJob.status, "PENDING"), lt(expenseOcrJob.attempts, maxJobAttempts)),
      and(eq(expenseOcrJob.status, "PROCESSING"), sql`${expenseOcrJob.attempts} < ${maxJobAttempts}`, or(isNull(expenseOcrJob.leaseExpiresAt), lt(expenseOcrJob.leaseExpiresAt, now))),
    ))
    .orderBy(asc(expenseOcrJob.createdAt))
    .limit(limit);
  for (const job of jobs) {
    await processExpenseOcrJob(job.id);
  }
  return jobs.length;
}

export async function cleanupExpiredExpenseOcrJobs(retentionDays = Number(process.env.OCR_ORPHAN_RETENTION_DAYS ?? 30)) {
  const cutoff = new Date(Date.now() - Math.max(retentionDays, 1) * 24 * 60 * 60 * 1000);
  const jobs = await db
    .select({ id: expenseOcrJob.id, filePath: expenseOcrJob.filePath, storageKey: expenseOcrJob.storageKey })
    .from(expenseOcrJob)
    .where(and(
      isNull(expenseOcrJob.supplierInvoiceId),
      lt(expenseOcrJob.createdAt, cutoff),
      inArray(expenseOcrJob.status, ["DONE", "FAILED"]),
    ))
    .limit(100);
  for (const job of jobs) {
    await rm(job.filePath, { force: true }).catch(() => undefined);
    if (job.storageKey?.startsWith("s3:")) await deletePrivateObject(job.storageKey.slice(3)).catch(() => undefined);
    await db.delete(expenseOcrJob).where(and(eq(expenseOcrJob.id, job.id), isNull(expenseOcrJob.supplierInvoiceId)));
  }
  if (jobs.length > 0) logger.info({ count: jobs.length }, "expense_ocr.orphans_cleaned");
  return jobs.length;
}

export async function getExpenseOcrBatch(companyId: string, batchId: string) {
  const [batch] = await db
    .select()
    .from(expenseIngestionBatch)
    .where(and(eq(expenseIngestionBatch.companyId, companyId), eq(expenseIngestionBatch.id, batchId)))
    .limit(1);
  if (!batch) return null;
  const jobs = await db
    .select()
    .from(expenseOcrJob)
    .where(and(eq(expenseOcrJob.companyId, companyId), eq(expenseOcrJob.batchId, batchId)))
    .orderBy(asc(expenseOcrJob.createdAt));
  const completed = jobs.filter((job) => job.status === "DONE" || job.status === "FAILED").length;
  const posted = jobs.filter((job) => Boolean(job.supplierInvoiceId)).length;
  const status = jobs.length >= batch.expectedFiles && posted === jobs.length
    ? "COMPLETED"
    : jobs.length >= batch.expectedFiles && completed === jobs.length
      ? "READY"
      : "PROCESSING";
  if (status !== batch.status) {
    await db.update(expenseIngestionBatch).set({ status, updatedAt: new Date() }).where(eq(expenseIngestionBatch.id, batch.id));
  }
  return {
    ...batch,
    status,
    counts: { uploaded: jobs.length, completed, posted, failed: jobs.filter((job) => job.status === "FAILED").length },
    jobs: jobs.map((job) => ({
      ...job,
      sourceText: undefined,
      extractedJson: undefined,
      extracted: job.extractedJson ? JSON.parse(job.extractedJson) as ExpenseOcrDraft : null,
    })),
  };
}

/** Proveedor de extracción de los ficheros subidos solo como adjunto (no forman parte de la bandeja). */
export const ATTACHMENT_ONLY_PROVIDER = "attachment";
const INBOX_RETENTION_DAYS = 30;

export type ExpenseInboxJob = {
  id: string;
  batchId: string | null;
  status: string;
  fileName: string;
  fileUrl: string | null;
  contentType: string;
  sizeBytes: number | null;
  documentSha256: string | null;
  extractionProvider: string | null;
  errorMessage: string | null;
  createdAt: Date;
  extracted: ExpenseOcrDraft | null;
  /** "upload" o "email" (con remitente y asunto). */
  source: string;
  sourceFrom: string | null;
  sourceSubject: string | null;
};

/**
 * Bandeja pendiente: documentos analizados (o en análisis) que todavía no se han registrado
 * como factura. Sobrevive a cerrar la página: el usuario retoma la revisión cuando quiera.
 */
export async function listExpenseInbox(companyId: string, limit = 100): Promise<ExpenseInboxJob[]> {
  const since = new Date(Date.now() - INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({
      id: expenseOcrJob.id,
      batchId: expenseOcrJob.batchId,
      status: expenseOcrJob.status,
      fileName: expenseOcrJob.fileName,
      fileUrl: expenseOcrJob.fileUrl,
      contentType: expenseOcrJob.contentType,
      sizeBytes: expenseOcrJob.sizeBytes,
      documentSha256: expenseOcrJob.documentSha256,
      extractionProvider: expenseOcrJob.extractionProvider,
      errorMessage: expenseOcrJob.errorMessage,
      createdAt: expenseOcrJob.createdAt,
      extractedJson: expenseOcrJob.extractedJson,
      source: expenseOcrJob.source,
      sourceFrom: expenseOcrJob.sourceFrom,
      sourceSubject: expenseOcrJob.sourceSubject,
    })
    .from(expenseOcrJob)
    .where(and(
      eq(expenseOcrJob.companyId, companyId),
      isNull(expenseOcrJob.supplierInvoiceId),
      gte(expenseOcrJob.createdAt, since),
      or(isNull(expenseOcrJob.extractionProvider), ne(expenseOcrJob.extractionProvider, ATTACHMENT_ONLY_PROVIDER)),
    ))
    .orderBy(asc(expenseOcrJob.createdAt), asc(expenseOcrJob.id))
    .limit(limit);
  return rows.map(({ extractedJson, ...row }) => ({
    ...row,
    extracted: extractedJson ? JSON.parse(extractedJson) as ExpenseOcrDraft : null,
  }));
}

/** Lotes recientes con su progreso, para "Bandeja pendiente". */
export async function listExpenseOcrBatches(companyId: string, limit = 20) {
  const batches = await db
    .select({ id: expenseIngestionBatch.id, status: expenseIngestionBatch.status, expectedFiles: expenseIngestionBatch.expectedFiles, createdAt: expenseIngestionBatch.createdAt })
    .from(expenseIngestionBatch)
    .where(eq(expenseIngestionBatch.companyId, companyId))
    .orderBy(desc(expenseIngestionBatch.createdAt))
    .limit(limit);
  if (batches.length === 0) return [];
  const counts = await db
    .select({
      batchId: expenseOcrJob.batchId,
      uploaded: sql<number>`count(*)::int`,
      posted: sql<number>`count(${expenseOcrJob.supplierInvoiceId})::int`,
      failed: sql<number>`count(*) filter (where ${expenseOcrJob.status} = 'FAILED')::int`,
      processing: sql<number>`count(*) filter (where ${expenseOcrJob.status} in ('PENDING', 'PROCESSING'))::int`,
    })
    .from(expenseOcrJob)
    .where(and(eq(expenseOcrJob.companyId, companyId), inArray(expenseOcrJob.batchId, batches.map((batch) => batch.id))))
    .groupBy(expenseOcrJob.batchId);
  const byBatch = new Map(counts.map((row) => [row.batchId, row]));
  return batches.map((batch) => {
    const row = byBatch.get(batch.id);
    const uploaded = Number(row?.uploaded ?? 0);
    const posted = Number(row?.posted ?? 0);
    return {
      ...batch,
      counts: { uploaded, posted, failed: Number(row?.failed ?? 0), processing: Number(row?.processing ?? 0), pending: Math.max(uploaded - posted, 0) },
    };
  });
}

/** Descarta de la bandeja un documento no registrado (borra también el archivo). */
export async function discardExpenseOcrJob(companyId: string, id: string) {
  const [job] = await db
    .select({ id: expenseOcrJob.id, filePath: expenseOcrJob.filePath, storageKey: expenseOcrJob.storageKey, supplierInvoiceId: expenseOcrJob.supplierInvoiceId })
    .from(expenseOcrJob)
    .where(and(eq(expenseOcrJob.companyId, companyId), eq(expenseOcrJob.id, id)))
    .limit(1);
  if (!job) return null;
  if (job.supplierInvoiceId) throw new Error("El documento ya está registrado como factura; anúlala desde su ficha si es necesario.");
  const [deleted] = await db
    .delete(expenseOcrJob)
    .where(and(eq(expenseOcrJob.companyId, companyId), eq(expenseOcrJob.id, id), isNull(expenseOcrJob.supplierInvoiceId)))
    .returning({ id: expenseOcrJob.id, fileName: expenseOcrJob.fileName });
  if (!deleted) return null;
  await rm(job.filePath, { force: true }).catch(() => undefined);
  if (job.storageKey?.startsWith("s3:")) await deletePrivateObject(job.storageKey.slice(3)).catch(() => undefined);
  return deleted;
}

/** Número de documentos de la bandeja pendiente (para avisos y accesos directos). */
export async function countExpenseInbox(companyId: string) {
  const since = new Date(Date.now() - INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(expenseOcrJob)
    .where(and(
      eq(expenseOcrJob.companyId, companyId),
      isNull(expenseOcrJob.supplierInvoiceId),
      gte(expenseOcrJob.createdAt, since),
      or(isNull(expenseOcrJob.extractionProvider), ne(expenseOcrJob.extractionProvider, ATTACHMENT_ONLY_PROVIDER)),
    ));
  return Number(row?.count ?? 0);
}
