import { sql } from "drizzle-orm";
import { boolean, check, date, index, integer, jsonb, numeric, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, type AnyPgColumn } from "drizzle-orm/pg-core";

// ACCOUNTANT = gestor/asesor externo; VIEWER = solo lectura (ver `src/lib/rbac.ts`).
export const membershipRoleEnum = pgEnum("membership_role", ["OWNER", "ADMIN", "MEMBER", "ACCOUNTANT", "VIEWER"]);
export const customerStatusEnum = pgEnum("customer_status", ["ACTIVE", "INACTIVE"]);
export const invoiceStatusEnum = pgEnum("invoice_status", ["DRAFT", "SENT", "PAID", "OVERDUE", "VOID"]);
export const partnerTypeEnum = pgEnum("partner_type", ["CUSTOMER", "SUPPLIER", "BOTH"]);
export const documentTypeEnum = pgEnum("document_type", [
  "SALES_QUOTE",
  "SALES_ORDER",
  "DELIVERY_NOTE",
  "SALES_INVOICE",
  "CREDIT_NOTE",
  "PURCHASE_ORDER",
  "GOODS_RECEIPT",
  "SUPPLIER_INVOICE",
  "SUPPLIER_CREDIT_NOTE",
  "PAYMENT",
  "RECEIPT",
]);
export const paymentStatusEnum = pgEnum("payment_status", ["PENDING", "PARTIAL", "PAID", "OVERDUE", "VOID"]);
export const stockMovementTypeEnum = pgEnum("stock_movement_type", ["IN", "OUT", "ADJUSTMENT", "TRANSFER"]);
export const reconciliationStatusEnum = pgEnum("reconciliation_status", ["PENDING", "RECONCILED"]);
export const accountTypeEnum = pgEnum("account_type", ["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE", "MIXED"]);
export const fiscalReportStatusEnum = pgEnum("fiscal_report_status", ["DRAFT", "READY", "FILED"]);
export const paymentMethodTypeEnum = pgEnum("payment_method_type", ["BANK_TRANSFER", "CARD", "CASH", "DIRECT_DEBIT"]);
// REJECTED: presupuesto rechazado por el cliente (solo presupuestos).
export const salesDocumentStatusEnum = pgEnum("sales_document_status", ["DRAFT", "SENT", "CONFIRMED", "DELIVERED", "INVOICED", "PAID", "VOID", "REJECTED"]);

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("emailVerified").notNull().default(false),
  image: text("image"),
  // Administrador de la plataforma (panel interno /plataforma): ver y gestionar todos los espacios.
  platformAdmin: boolean("platformAdmin").notNull().default(false),
  // Usuario bloqueado por la plataforma (abuso): no puede iniciar sesión y sus sesiones dejan de valer.
  disabledAt: timestamp("disabledAt", { withTimezone: true, mode: "date" }),
  // Verificación en dos pasos con app (TOTP, RFC 6238): secreto cifrado, activación, último paso
  // usado (un código no vale dos veces) y códigos de recuperación (SHA-256, de un solo uso).
  totpSecretEncrypted: text("totpSecretEncrypted"),
  totpEnabledAt: timestamp("totpEnabledAt", { withTimezone: true, mode: "date" }),
  totpLastStep: integer("totpLastStep"),
  totpRecoveryHashes: jsonb("totpRecoveryHashes").$type<string[]>().notNull().default([]),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("accountId").notNull(),
    providerId: text("providerId").notNull(),
    userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("accessToken"),
    refreshToken: text("refreshToken"),
    idToken: text("idToken"),
    accessTokenExpiresAt: timestamp("accessTokenExpiresAt", { withTimezone: true, mode: "date" }),
    refreshTokenExpiresAt: timestamp("refreshTokenExpiresAt", { withTimezone: true, mode: "date" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("account_provider_id_account_id_unique").on(table.providerId, table.accountId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("verification_identifier_value_unique").on(table.identifier, table.value)],
);

export const tenant = pgTable("tenant", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  // Restrict: borrar un usuario nunca arrastra el espacio (y los datos de todos sus miembros).
  ownerId: text("ownerId").notNull().references(() => user.id, { onDelete: "restrict" }),
  plan: text("plan").notNull().default("free"),
  // Prueba gratuita: con todo incluido hasta esta fecha (ver src/lib/billing/catalog.ts).
  trialEndsAt: timestamp("trialEndsAt", { withTimezone: true, mode: "date" }).default(sql`now() + interval '14 days'`),
  // Cortesía de la plataforma (cuentas internas, socios): acceso completo sin suscripción.
  billingExempt: boolean("billingExempt").notNull().default(false),
  // Suspendido por la plataforma (abuso, impago grave): no se puede entrar ni usar la API.
  suspendedAt: timestamp("suspendedAt", { withTimezone: true, mode: "date" }),
  suspendedReason: text("suspendedReason"),
  // Baja solicitada por el propietario: se puede anular durante el periodo de gracia; después se
  // purga (conservando lo que la ley obliga a guardar).
  deletionRequestedAt: timestamp("deletionRequestedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const membership = pgTable(
  "membership",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
    tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
    role: membershipRoleEnum("role").notNull().default("MEMBER"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("membership_user_tenant_unique").on(table.userId, table.tenantId), index("membership_tenant_idx").on(table.tenantId)],
);

export const company = pgTable("company", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  legalName: text("legalName"),
  vatNumber: text("vatNumber"),
  fiscalAddress: text("fiscalAddress"),
  fiscalAddressLine2: text("fiscalAddressLine2"),
  postalCode: text("postalCode"),
  city: text("city"),
  province: text("province"),
  email: text("email"),
  phone: text("phone"),
  website: text("website"),
  logoDataUrl: text("logoDataUrl"),
  invoiceFooter: text("invoiceFooter"),
  // Datos de inscripción en el Registro Mercantil (art. 24 del Código de Comercio): «Inscrita en el
  // Registro Mercantil de …, tomo …, folio …, hoja …». Se imprimen en el pie de las facturas.
  registryData: text("registryData"),
  // Identificador de acreedor SEPA (AT-02) para remesas de adeudos directos: ES + control + sufijo + NIF.
  sepaCreditorId: text("sepaCreditorId"),
  countryCode: text("countryCode").notNull().default("ES"),
  timezone: text("timezone").notNull().default("Europe/Madrid"),
  baseCurrencyCode: text("baseCurrencyCode").notNull().default("EUR"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const fiscalYear = pgTable(
  "fiscal_year",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    startsAt: timestamp("startsAt", { withTimezone: true, mode: "date" }).notNull(),
    endsAt: timestamp("endsAt", { withTimezone: true, mode: "date" }).notNull(),
    isClosed: boolean("isClosed").notNull().default(false),
    closedAt: timestamp("closedAt", { withTimezone: true, mode: "date" }),
    // Siguiente número de asiento del ejercicio (numeración AS-<código>/000001 que se reinicia cada ejercicio).
    nextJournalEntryNumber: integer("nextJournalEntryNumber").notNull().default(1),
  },
  (table) => [unique("fiscal_year_company_code_unique").on(table.companyId, table.code), index("fiscal_year_company_dates_idx").on(table.companyId, table.startsAt, table.endsAt)],
);

export const country = pgTable("country", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
});

export const currency = pgTable("currency", {
  code: text("code").primaryKey(),
  name: text("name").notNull(),
  symbol: text("symbol").notNull(),
  decimals: integer("decimals").notNull().default(2),
});

export const exchangeRate = pgTable(
  "exchange_rate",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    fromCurrencyCode: text("fromCurrencyCode").notNull(),
    toCurrencyCode: text("toCurrencyCode").notNull(),
    rate: numeric("rate", { precision: 18, scale: 8 }).notNull(),
    rateDate: timestamp("rateDate", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("exchange_rate_company_date_idx").on(table.companyId, table.rateDate)],
);

export const permission = pgTable("permission", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  key: text("key").notNull().unique(),
  description: text("description").notNull(),
});

export const rolePermission = pgTable(
  "role_permission",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    role: membershipRoleEnum("role").notNull(),
    permissionKey: text("permissionKey").notNull(),
  },
  (table) => [unique("role_permission_unique").on(table.role, table.permissionKey)],
);

export const auditLog = pgTable("audit_log", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull(),
  companyId: text("companyId"),
  actorUserId: text("actorUserId"),
  action: text("action").notNull(),
  entityName: text("entityName").notNull(),
  entityId: text("entityId").notNull(),
  payload: text("payload"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("audit_log_company_created_idx").on(table.companyId, table.createdAt), 
  index("audit_log_tenant_created_idx").on(table.tenantId, table.createdAt.desc()),
  index("audit_log_entity_idx").on(table.entityName, table.entityId),
]);

export const documentSeries = pgTable(
  "document_series",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    fiscalYearId: text("fiscalYearId").notNull().references(() => fiscalYear.id, { onDelete: "cascade" }),
    type: documentTypeEnum("type").notNull(),
    // Código corto de la serie ("GEN", "T", "EXP"…): identifica la misma serie en todos los ejercicios
    // (la numeración es correlativa por tipo + código) y es único por empresa, ejercicio y tipo.
    code: text("code").notNull().default("GEN"),
    // Nombre visible ("General", "Tickets", "Exportación"…).
    name: text("name").notNull().default("General"),
    prefix: text("prefix").notNull(),
    format: text("format").notNull().default("{PREFIX}{NUMBER:6}"),
    nextNumber: integer("nextNumber").notNull().default(1),
    // Serie que se usa si el documento no elige otra. Como mucho una por empresa, ejercicio y tipo.
    // Por defecto true: las altas automáticas (plantillas, onboarding, rectificativas) crean la serie general.
    isDefault: boolean("isDefault").notNull().default(true),
    // Una serie desactivada no se puede elegir ni reservar, pero conserva su numeración.
    isActive: boolean("isActive").notNull().default(true),
  },
  (table) => [
    unique("document_series_company_year_type_code_unique").on(table.companyId, table.fiscalYearId, table.type, table.code),
    uniqueIndex("document_series_one_default_idx")
      .on(table.companyId, table.fiscalYearId, table.type)
      .where(sql`${table.isDefault}`),
    check("document_series_default_active", sql`NOT ${table.isDefault} OR ${table.isActive}`),
  ],
);

export const documentAttachment = pgTable("document_attachment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  documentType: documentTypeEnum("documentType").notNull(),
  documentId: text("documentId").notNull(),
  fileUrl: text("fileUrl").notNull(),
  fileName: text("fileName").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("document_attachment_company_idx").on(table.companyId)]);

export const itemCategory = pgTable("item_category", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("item_category_company_code_unique").on(table.companyId, table.code)]);

export const unitOfMeasure = pgTable("unit_of_measure", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("unit_of_measure_company_code_unique").on(table.companyId, table.code)]);

export const bankAccount = pgTable("bank_account", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // BANK: cuenta bancaria con IBAN. PAYMENT_PROVIDER: pasarela de pago (Stripe, PayPal…) sin IBAN,
  // con su propio saldo: los cobros entran en ella y luego se traspasan al banco.
  kind: text("kind").$type<"BANK" | "PAYMENT_PROVIDER">().notNull().default("BANK"),
  // Obligatorio en las cuentas bancarias; null en las pasarelas.
  iban: text("iban"),
  bankName: text("bankName").notNull(),
  // Subcuenta contable (grupo 57) donde se registran los cobros, pagos y movimientos de esta cuenta.
  // Si es null se usa la cuenta de bancos por defecto de la empresa (572).
  accountId: text("accountId").references((): AnyPgColumn => accountChart.id, { onDelete: "set null" }),
  isActive: boolean("isActive").notNull().default(true),
  archivedAt: timestamp("archivedAt", { withTimezone: true, mode: "date" }),
  // BIC/SWIFT de la entidad (ordenante de las remesas SEPA). Opcional: SEPA permite omitirlo.
  bic: text("bic"),
  // Mapeo de columnas del último extracto CSV/Excel importado en esta cuenta (se propone la próxima vez).
  importMapping: jsonb("importMapping").$type<BankImportMappingSnapshot>(),
}, (table) => [
  unique("bank_account_company_iban_unique").on(table.companyId, table.iban),
  check("bank_account_kind_valid", sql`${table.kind} in ('BANK', 'PAYMENT_PROVIDER')`),
  check("bank_account_bank_has_iban", sql`${table.kind} <> 'BANK' or ${table.iban} is not null`),
]);

/** Columnas (índice base 0) y formatos de un extracto CSV/Excel de un banco concreto. */
export type BankImportMappingSnapshot = {
  headerRow: number;
  dateColumn: number;
  valueDateColumn?: number | null;
  /** Importe con signo en una sola columna… */
  amountColumn?: number | null;
  /** …o cargos y abonos en columnas separadas. */
  debitColumn?: number | null;
  creditColumn?: number | null;
  descriptionColumns: number[];
  balanceColumn?: number | null;
  referenceColumn?: number | null;
  dateFormat: "DMY" | "MDY" | "YMD";
  decimalSeparator: "," | ".";
  /** Algunos bancos exportan los cargos en positivo: invierte el signo del importe. */
  invertSign?: boolean;
  headers?: string[];
};

export const paymentMethod = pgTable("payment_method", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  type: paymentMethodTypeEnum("type").notNull().default("BANK_TRANSFER"),
  bankAccountNumber: text("bankAccountNumber"),
  isDefault: boolean("isDefault").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("payment_method_company_code_unique").on(table.companyId, table.code),
  uniqueIndex("payment_method_company_default_unique").on(table.companyId).where(sql`${table.isDefault} = true`),
  index("payment_method_bank_account_idx").on(table.bankAccountId),
]);

export const taxRetention = pgTable("tax_retention", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("tax_retention_company_idx").on(table.companyId)]);

/**
 * Módulos opcionales por empresa (ver `src/modules/registry.ts`). Solo se guarda lo que la empresa
 * ha decidido: sin fila, manda el valor por defecto del módulo según lo que vende la empresa.
 */
export const companyModule = pgTable(
  "company_module",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    moduleId: text("moduleId").notNull(),
    enabled: boolean("enabled").notNull(),
    updatedByUserId: text("updatedByUserId").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("company_module_company_module_unique").on(table.companyId, table.moduleId)],
);

export const companySettings = pgTable("company_settings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  logoUrl: text("logoUrl"),
  paymentTermsDays: integer("paymentTermsDays").notNull().default(30),
  fiscalRegime: text("fiscalRegime").notNull().default("general"),
  taxPeriodicity: text("taxPeriodicity").notNull().default("quarterly"),
  siiEnabled: boolean("siiEnabled").notNull().default(false),
  verifactuMode: text("verifactuMode").notNull().default("pending"),
  // Fecha desde la que se generan registros VeriFactu (facturas con fecha de expedición >= esta). null = desde la activación.
  verifactuSince: timestamp("verifactuSince", { withTimezone: true, mode: "date" }),
  // Tipo de contribuyente: "company" (sociedad, IS) o "individual" (autónomo en IRPF: modelo 130).
  taxpayerType: text("taxpayerType").notNull().default("company"),
  prorrataPct: numeric("prorrataPct", { precision: 6, scale: 3 }).notNull().default("100"),
  // Cuotas de IVA a compensar que vienen de ejercicios anteriores, por ejercicio: { "2026": "1250.00" }.
  // Es el saldo inicial de la casilla 110 del modelo 303 en el primer periodo de ese ejercicio.
  vatCompensationOpening: jsonb("vatCompensationOpening").$type<Record<string, string>>(),
  // Porcentaje definitivo de prorrata confirmado por ejercicio (art. 105 LIVA): { "2026": "83" }.
  // Con él, el último 303 del año regulariza las deducciones provisionales (casilla 44).
  vatProrataFinal: jsonb("vatProrataFinal").$type<Record<string, string>>(),
  defaultCustomerAccountCode: text("defaultCustomerAccountCode").notNull().default("4300"),
  defaultSupplierAccountCode: text("defaultSupplierAccountCode").notNull().default("4100"),
  defaultSalesAccountCode: text("defaultSalesAccountCode").notNull().default("700"),
  defaultPurchaseAccountCode: text("defaultPurchaseAccountCode").notNull().default("600"),
  defaultBankAccountCode: text("defaultBankAccountCode").notNull().default("572"),
  pdfShowLogo: boolean("pdfShowLogo").notNull().default(true),
  pdfShowEmail: boolean("pdfShowEmail").notNull().default(true),
  pdfShowPhone: boolean("pdfShowPhone").notNull().default(true),
  pdfShowWebsite: boolean("pdfShowWebsite").notNull().default(true),
  pdfShowCustomerNumber: boolean("pdfShowCustomerNumber").notNull().default(true),
  pdfShowPaymentMethod: boolean("pdfShowPaymentMethod").notNull().default(true),
  pdfShowTaxBreakdown: boolean("pdfShowTaxBreakdown").notNull().default(true),
  // Qué vende la empresa: "products", "services" o "both". Adapta navegación y avisos del panel.
  businessType: text("businessType").notNull().default("both"),
  // Límite de la factura simplificada (sin NIF del destinatario), IVA incluido: 400 € con carácter
  // general o 3.000 € en las actividades del art. 4.2 del Reglamento de facturación (comercio al por
  // menor, hostelería, transporte de personas…).
  simplifiedInvoiceLimit: numeric("simplifiedInvoiceLimit", { precision: 10, scale: 2 }).notNull().default("400"),
  // Modelo de cuentas anuales que presenta la empresa: "abbreviated" (PGC abreviado), "pymes"
  // (Plan de PYMES, RD 1515/2007) o "normal" (PGC). Ver `official-statements-model.ts`.
  annualAccountsModel: text("annualAccountsModel").notNull().default("abbreviated"),
  // Tratamientos de IVA que usa en sus ventas (los demás no se ofrecen al facturar). Null = automático
  // según lo que vende (ver `defaultSalesVatTreatments`).
  salesVatTreatments: jsonb("salesVatTreatments").$type<string[]>(),
  // Longitud fija de las subcuentas (donde se apunta): 8 por defecto, de 8 a 12. Solo se puede
  // cambiar mientras la empresa no tenga asientos.
  subaccountLength: integer("subaccountLength").notNull().default(8),
  // Puesta en marcha: completada con el asistente o pospuesta por el usuario (no se vuelve a redirigir).
  onboardingCompletedAt: timestamp("onboardingCompletedAt", { withTimezone: true, mode: "date" }),
  onboardingDismissedAt: timestamp("onboardingDismissedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("company_settings_subaccount_length_valid", sql`${table.subaccountLength} BETWEEN 8 AND 12`),
  check("company_settings_simplified_limit_valid", sql`${table.simplifiedInvoiceLimit} BETWEEN 0 AND 3000`),
]);

export const partner = pgTable("partner", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  type: partnerTypeEnum("type").notNull().default("CUSTOMER"),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  taxId: text("taxId"),
  taxIdNormalized: text("taxIdNormalized"),
  address: text("address"),
  addressLine2: text("addressLine2"),
  city: text("city"),
  province: text("province"),
  postalCode: text("postalCode"),
  countryCode: text("countryCode").notNull().default("ES"),
  paymentTermsDays: integer("paymentTermsDays"),
  paymentMethodId: text("paymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
  // Subcuenta contable del tercero (430xxxxx cliente; 400xxxxx/410xxxxx proveedor). La crea y
  // mantiene el sistema: es la que usan todos los asientos automáticos del tercero.
  defaultAccountId: text("defaultAccountId").references(() => accountChart.id, { onDelete: "set null" }),
  // Tipo de proveedor: GOODS (mercaderías → 400) o SERVICES (servicios/acreedores → 410).
  // null = según el tipo de negocio de la empresa.
  supplierKind: text("supplierKind"),
  // Valores por defecto de las facturas recibidas de este proveedor (OCR y alta manual).
  // Cuenta de gasto habitual (grupo 6/2). null = el usuario la elige en cada factura.
  defaultExpenseAccountId: text("defaultExpenseAccountId").references((): AnyPgColumn => accountChart.id, { onDelete: "set null" }),
  // Retención IRPF habitual (%), p. ej. 15 para un profesional o 19 para un alquiler. null = sin retención.
  defaultRetentionRate: numeric("defaultRetentionRate", { precision: 6, scale: 3 }),
  // Porcentaje de IVA deducible habitual (p. ej. 50 para un vehículo de uso mixto). null = 100 %.
  defaultTaxDeductiblePct: numeric("defaultTaxDeductiblePct", { precision: 6, scale: 3 }),
  // Tratamiento de IVA habitual de sus facturas. null = automático según el país.
  defaultVatTreatment: text("defaultVatTreatment"),
  currencyCode: text("currencyCode").notNull().default("EUR"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("partner_supplier_kind_valid", sql`${table.supplierKind} IS NULL OR ${table.supplierKind} IN ('GOODS', 'SERVICES')`),
  check("partner_default_vat_treatment_valid", sql`${table.defaultVatTreatment} IS NULL OR ${table.defaultVatTreatment} IN ('DOMESTIC', 'INTRA_EU', 'REVERSE_CHARGE', 'IMPORT', 'NOT_SUBJECT')`),
  unique("partner_company_number_unique").on(table.companyId, table.number),
  index("partner_company_name_idx").on(table.companyId, table.name),
  index("partner_company_tax_id_idx").on(table.companyId, table.taxId),
  uniqueIndex("partner_company_country_tax_normalized_unique")
    .on(table.companyId, table.countryCode, table.taxIdNormalized)
    .where(sql`${table.taxIdNormalized} IS NOT NULL`),
]);

export const partnerNumberSequence = pgTable("partner_number_sequence", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  nextNumber: integer("nextNumber").notNull().default(1),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const journalEntryNumberSequence = pgTable("journal_entry_number_sequence", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  nextNumber: integer("nextNumber").notNull().default(1),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const customer = pgTable("customer", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  partnerId: text("partnerId").references(() => partner.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  status: customerStatusEnum("status").notNull().default("ACTIVE"),
  // Condiciones de facturación por defecto (los días de pago viven en partner.paymentTermsDays).
  // Retención IRPF habitual (%) que se propone en las líneas nuevas. null = sin retención.
  defaultRetentionRate: numeric("defaultRetentionRate", { precision: 6, scale: 3 }),
  // Tratamiento de IVA habitual. null = automático según el país.
  defaultVatTreatment: text("defaultVatTreatment"),
  // Correo donde el cliente recibe las facturas (si es distinto del de contacto).
  invoiceEmail: text("invoiceEmail"),
  // IBAN del cliente (domiciliaciones). Opcional.
  iban: text("iban"),
  // Cliente en recargo de equivalencia (comerciante minorista).
  equivalenceSurcharge: boolean("equivalenceSurcharge").notNull().default(false),
  // Administración pública: códigos DIR3 que FACe exige en la factura electrónica (Facturae,
  // AdministrativeCentres). Oficina contable (rol 01), órgano gestor (02), unidad tramitadora (03)
  // y, opcional, órgano proponente (04). null = el cliente no es una Administración.
  dir3AccountingOffice: text("dir3AccountingOffice"),
  dir3ManagingBody: text("dir3ManagingBody"),
  dir3ProcessingUnit: text("dir3ProcessingUnit"),
  dir3ProposingBody: text("dir3ProposingBody"),
  // Grupo de clientes (tarifa y descuento habituales). null = sin grupo.
  customerGroupId: text("customerGroupId").references((): AnyPgColumn => customerGroup.id, { onDelete: "set null" }),
  // Tarifa propia del cliente: manda sobre la de su grupo. null = la del grupo o el precio de venta.
  priceListId: text("priceListId").references((): AnyPgColumn => priceList.id, { onDelete: "set null" }),
  // Última comprobación del NIF-IVA en VIES (UE): VALID | INVALID | UNAVAILABLE.
  viesStatus: text("viesStatus"),
  viesName: text("viesName"),
  viesCheckedAt: timestamp("viesCheckedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("customer_company_status_idx").on(table.companyId, table.status),
  index("customer_partner_idx").on(table.partnerId),
  check("customer_default_vat_treatment_valid", sql`${table.defaultVatTreatment} IS NULL OR ${table.defaultVatTreatment} IN ('DOMESTIC', 'INTRA_EU', 'INTRA_EU_SERVICES', 'EXPORT', 'EXEMPT', 'REVERSE_CHARGE', 'NOT_SUBJECT')`),
  check("customer_vies_status_valid", sql`${table.viesStatus} IS NULL OR ${table.viesStatus} IN ('VALID', 'INVALID', 'UNAVAILABLE')`),
]);

export const item = pgTable("item", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  sku: text("sku").notNull(),
  name: text("name").notNull(),
  categoryId: text("categoryId").references(() => itemCategory.id, { onDelete: "set null" }),
  unitOfMeasureId: text("unitOfMeasureId").references(() => unitOfMeasure.id, { onDelete: "set null" }),
  defaultTaxId: text("defaultTaxId").references(() => tax.id, { onDelete: "set null" }),
  defaultRetentionId: text("defaultRetentionId").references(() => taxRetention.id, { onDelete: "set null" }),
  salesAccountId: text("salesAccountId").references(() => accountChart.id, { onDelete: "set null" }),
  purchaseAccountId: text("purchaseAccountId").references(() => accountChart.id, { onDelete: "set null" }),
  isService: boolean("isService").notNull().default(false),
  salePrice: numeric("salePrice", { precision: 12, scale: 2 }).notNull().default("0"),
  costPrice: numeric("costPrice", { precision: 12, scale: 2 }).notNull().default("0"),
  averageCost: numeric("averageCost", { precision: 12, scale: 2 }).notNull().default("0"),
  minimumStock: numeric("minimumStock", { precision: 12, scale: 3 }).notNull().default("0"),
  isActive: boolean("isActive").notNull().default(true),
}, (table) => [unique("item_company_sku_unique").on(table.companyId, table.sku)]);

/**
 * Tarifa de precios de venta ("Mayoristas", "Hostelería"…). Fija un precio propio por artículo y,
 * para los artículos sin precio propio, un ajuste en % sobre su precio de venta (−10 = 10 % menos).
 */
export const priceList = pgTable("price_list", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  adjustmentPct: numeric("adjustmentPct", { precision: 6, scale: 3 }).notNull().default("0"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("price_list_company_code_unique").on(table.companyId, table.code),
  check("price_list_adjustment_valid", sql`${table.adjustmentPct} >= -100 AND ${table.adjustmentPct} <= 1000`),
]);

/** Precio propio de un artículo en una tarifa (sin impuestos, como `item.salePrice`). */
export const priceListItem = pgTable("price_list_item", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  priceListId: text("priceListId").notNull().references(() => priceList.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  price: numeric("price", { precision: 12, scale: 2 }).notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("price_list_item_list_item_unique").on(table.priceListId, table.itemId),
  index("price_list_item_company_item_idx").on(table.companyId, table.itemId),
  check("price_list_item_price_valid", sql`${table.price} >= 0`),
]);

/**
 * Grupo de clientes ("Distribuidores", "Socios"…): tarifa que se aplica a sus clientes y descuento
 * de línea que se propone en sus documentos de venta.
 */
export const customerGroup = pgTable("customer_group", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  priceListId: text("priceListId").references(() => priceList.id, { onDelete: "set null" }),
  discountPct: numeric("discountPct", { precision: 6, scale: 3 }).notNull().default("0"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("customer_group_company_code_unique").on(table.companyId, table.code),
  check("customer_group_discount_valid", sql`${table.discountPct} >= 0 AND ${table.discountPct} <= 100`),
]);

export const warehouse = pgTable("warehouse", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  code: text("code").notNull(),
  isActive: boolean("isActive").notNull().default(true),
}, (table) => [unique("warehouse_company_code_unique").on(table.companyId, table.code)]);

export const stockMovement = pgTable("stock_movement", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "restrict" }),
  warehouseId: text("warehouseId").notNull().references(() => warehouse.id, { onDelete: "restrict" }),
  movementType: stockMovementTypeEnum("movementType").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  movedAt: timestamp("movedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  reason: text("reason").notNull().default("Ajuste operativo"),
  reference: text("reference"),
}, (table) => [unique("stock_movement_idempotency_unique").on(table.companyId, table.itemId, table.warehouseId, table.movementType, table.reference), index("stock_movement_snapshot_idx").on(table.companyId, table.itemId, table.warehouseId), index("stock_movement_company_moved_at_idx").on(table.companyId, table.movedAt)]);

export const stockLocation = pgTable(
  "stock_location",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
    warehouseId: text("warehouseId").notNull().references(() => warehouse.id, { onDelete: "cascade" }),
    currentQuantity: numeric("currentQuantity", { precision: 12, scale: 3 }).notNull().default("0"),
    averageCost: numeric("averageCost", { precision: 12, scale: 2 }).notNull().default("0"),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("stock_location_unique").on(table.companyId, table.itemId, table.warehouseId)],
);

export const itemCostHistory = pgTable("item_cost_history", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  unitCost: numeric("unitCost", { precision: 12, scale: 2 }).notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  movementId: text("movementId").notNull().references(() => stockMovement.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("item_cost_history_company_idx").on(table.companyId)]);

export const invoice = pgTable(
  "invoice",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
    paymentMethodId: text("paymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
    paymentMethodName: text("paymentMethodName"),
    paymentMethodType: text("paymentMethodType"),
    paymentBankAccountNumber: text("paymentBankAccountNumber"),
    number: text("number").notNull(),
    issueDate: timestamp("issueDate", { withTimezone: true, mode: "date" }).notNull(),
    dueDate: timestamp("dueDate", { withTimezone: true, mode: "date" }),
    totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull(),
    status: invoiceStatusEnum("status").notNull().default("DRAFT"),
    paymentStatus: paymentStatusEnum("paymentStatus").notNull().default("PENDING"),
    // Tratamiento IVA para modelos 303/390. null = automático según el país del cliente.
    vatTreatment: text("vatTreatment"),
    // Fecha de la operación si es distinta de la de expedición (art. 6.1.i RD 1619/2012; FechaOperacion en VERI*FACTU).
    operationDate: timestamp("operationDate", { withTimezone: true, mode: "date" }),
    // Causa de exención (E1–E6) o de no sujeción (N1, N2) que se comunica a VERI*FACTU; null = la habitual del tratamiento.
    vatExemptionCode: text("vatExemptionCode"),
    notes: text("notes"),
    // INVOICE (ordinaria) o CREDIT_NOTE (factura rectificativa, art. 15 RD 1619/2012).
    invoiceType: text("invoiceType").notNull().default("INVOICE"),
    // Momento de emisión: fija número definitivo, snapshot fiscal y asiento. null = borrador.
    issuedAt: timestamp("issuedAt", { withTimezone: true, mode: "date" }),
    // Rectificativas: factura original, causa (R1–R5), tipo (diferencias/sustitución) y motivo.
    rectifiedInvoiceId: text("rectifiedInvoiceId").references((): AnyPgColumn => invoice.id, { onDelete: "restrict" }),
    rectificationReason: text("rectificationReason"),
    rectificationType: text("rectificationType"),
    rectificationDescription: text("rectificationDescription"),
    // Datos fiscales de emisor y receptor congelados al emitir (el PDF se genera desde aquí).
    issuerSnapshot: jsonb("issuerSnapshot").$type<InvoicePartySnapshot>(),
    customerSnapshot: jsonb("customerSnapshot").$type<InvoicePartySnapshot>(),
    // Serie de numeración elegida (null = la serie por defecto del tipo). Al emitir se usa la serie con
    // el mismo código en el ejercicio de la fecha de emisión.
    seriesId: text("seriesId").references((): AnyPgColumn => documentSeries.id, { onDelete: "set null" }),
    // Documento comercial de origen (presupuesto, pedido o albarán), si la factura se generó desde él.
    salesQuoteId: text("salesQuoteId").references((): AnyPgColumn => salesQuote.id, { onDelete: "set null" }),
    salesOrderId: text("salesOrderId").references((): AnyPgColumn => salesOrder.id, { onDelete: "set null" }),
    deliveryNoteId: text("deliveryNoteId").references((): AnyPgColumn => deliveryNote.id, { onDelete: "set null" }),
    // PDF guardado al emitir (copia conservada con su número definitivo): se sirve, se envía por
    // email y se exporta tal cual. Solo se regenera si cambian las formas de pago (salen impresas).
    pdfStorageKey: text("pdfStorageKey"),
    pdfFileName: text("pdfFileName"),
    pdfSha256: text("pdfSha256"),
    pdfGeneratedAt: timestamp("pdfGeneratedAt", { withTimezone: true, mode: "date" }),
    // Clase de documento (arts. 4, 6 y 7 RD 1619/2012): FULL (completa), SIMPLIFIED (simplificada,
    // art. 7.1) o SIMPLIFIED_QUALIFIED (simplificada con los datos del destinatario, arts. 7.2 y 7.3).
    // Se fija al emitir. null = se deduce como siempre: con NIF del cliente completa, sin NIF simplificada.
    documentClass: text("documentClass"),
    // Factura expedida en sustitución de facturas simplificadas (canje, art. 7.2 / tipo F3 de
    // VERI*FACTU): no vuelve a contabilizar la venta ni cuenta en los modelos (ya lo hicieron las
    // simplificadas que sustituye, cuyos ids van en `substitutesInvoiceIds`).
    isSubstitutive: boolean("isSubstitutive").notNull().default(false),
    substitutesInvoiceIds: jsonb("substitutesInvoiceIds").$type<string[]>(),
    // Rectificativas: motivo comercial que decide la cuenta del abono. RETURN (devolución de
    // mercancía → 708), DISCOUNT (descuento o rappel posterior → 709) o ERROR / null (corrige la
    // cuenta de ventas, comportamiento de siempre).
    commercialReason: text("commercialReason"),
    // Menciones legales propias de la factura (art. 6.1.j-p RD 1619/2012): se imprimen en el PDF y
    // quedan congeladas al emitir.
    legalMentions: text("legalMentions"),
    // Descuento global de la factura (también el de pronto pago), concedido antes o a la vez que la
    // operación: minora la base imponible (art. 78.Tres.2.º de la Ley 37/1992). Porcentaje o importe
    // fijo (manda el porcentaje). Se materializa en líneas `isGlobalDiscount` de `invoice_line`.
    globalDiscountPct: numeric("globalDiscountPct", { precision: 6, scale: 3 }).notNull().default("0"),
    globalDiscountAmount: numeric("globalDiscountAmount", { precision: 12, scale: 2 }).notNull().default("0"),
    // Factura de anticipo: documenta un pago anterior a la operación, que devenga el IVA por el
    // importe cobrado (art. 75.Dos de la Ley 37/1992). Su base se abona en la (438) «Anticipos de
    // clientes» y no en ventas; la factura final la descuenta con líneas `advanceInvoiceId`.
    isAdvance: boolean("isAdvance").notNull().default(false),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("invoice_global_discount_valid", sql`${table.globalDiscountPct} >= 0 AND ${table.globalDiscountPct} <= 100 AND ${table.globalDiscountAmount} >= 0`),
    check("invoice_document_class_valid", sql`${table.documentClass} IS NULL OR ${table.documentClass} IN ('FULL', 'SIMPLIFIED', 'SIMPLIFIED_QUALIFIED')`),
    check("invoice_commercial_reason_valid", sql`${table.commercialReason} IS NULL OR ${table.commercialReason} IN ('RETURN', 'DISCOUNT', 'ERROR')`),
    unique("invoice_company_number_unique").on(table.companyId, table.number),
    index("invoice_company_customer_idx").on(table.companyId, table.customerId),
    // Listas por fecha, rangos de fechas, panel (ventas por mes) y modelos fiscales.
    index("invoice_company_issue_date_idx").on(table.companyId, table.issueDate),
    // Filtro de estado de cobro y cartera pendiente del panel.
    index("invoice_company_payment_status_idx").on(table.companyId, table.paymentStatus),
    index("invoice_rectified_invoice_idx").on(table.rectifiedInvoiceId),
    index("invoice_delivery_note_idx").on(table.deliveryNoteId),
    check("invoice_vat_treatment_valid", sql`${table.vatTreatment} IS NULL OR ${table.vatTreatment} IN ('DOMESTIC', 'INTRA_EU', 'INTRA_EU_SERVICES', 'EXPORT', 'EXEMPT', 'REVERSE_CHARGE', 'NOT_SUBJECT')`),
    check("invoice_type_valid", sql`${table.invoiceType} IN ('INVOICE', 'CREDIT_NOTE')`),
    check("invoice_credit_note_link", sql`${table.invoiceType} = 'INVOICE' OR ${table.rectifiedInvoiceId} IS NOT NULL`),
    check("invoice_negative_only_credit_note", sql`${table.invoiceType} = 'CREDIT_NOTE' OR ${table.totalAmount} >= 0`),
    check("invoice_rectification_reason_valid", sql`${table.rectificationReason} IS NULL OR ${table.rectificationReason} IN ('R1', 'R2', 'R3', 'R4', 'R5')`),
    check("invoice_rectification_type_valid", sql`${table.rectificationType} IS NULL OR ${table.rectificationType} IN ('DIFFERENCES', 'SUBSTITUTION')`),
  ],
);

/** Datos fiscales congelados de una parte de la factura (emisor o cliente) en el momento de emitirla. */
export type InvoicePartySnapshot = {
  name: string;
  legalName?: string | null;
  taxId: string | null;
  address: string | null;
  addressLine2: string | null;
  postalCode: string | null;
  city: string | null;
  province: string | null;
  countryCode: string | null;
  number?: string | null;
  email?: string | null;
  phone?: string | null;
  website?: string | null;
  /** Solo en el emisor: datos de inscripción en el Registro Mercantil (art. 24 del Código de Comercio). */
  registryData?: string | null;
};

export const invoicePaymentMethod = pgTable("invoice_payment_method", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  paymentMethodId: text("paymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  type: paymentMethodTypeEnum("type").notNull(),
  bankAccountNumber: text("bankAccountNumber"),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("invoice_payment_method_invoice_position_unique").on(table.invoiceId, table.position),
  unique("invoice_payment_method_invoice_method_unique").on(table.invoiceId, table.paymentMethodId),
  index("invoice_payment_method_invoice_idx").on(table.invoiceId),
  index("invoice_payment_method_method_idx").on(table.paymentMethodId),
]);

export const invoiceLine = pgTable("invoice_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  discountPct: numeric("discountPct", { precision: 6, scale: 3 }).notNull().default("0"),
  taxRate: numeric("taxRate", { precision: 6, scale: 3 }).notNull().default("0"),
  retentionRate: numeric("retentionRate", { precision: 6, scale: 3 }).notNull().default("0"),
  lineTotal: numeric("lineTotal", { precision: 12, scale: 2 }).notNull(),
  // Suplido (art. 78.Tres.3.º de la Ley 37/1992): pago hecho en nombre y por cuenta del cliente. No
  // es base imponible, no lleva impuestos ni retención y no entra en el registro VERI*FACTU; solo se
  // suma al total a pagar. Su importe es cantidad × precio (está también en `lineTotal`) y se guarda
  // con `discountPct` = 100 para que cualquier lectura que calcule la base como
  // cantidad × precio × (1 − dto.) obtenga 0 aunque no conozca esta columna.
  isDisbursement: boolean("isDisbursement").notNull().default(false),
  // Línea generada por el descuento global de la factura (`invoice.globalDiscountPct/Amount`):
  // negativa, una por combinación de impuestos. Se regenera al guardar el borrador.
  isGlobalDiscount: boolean("isGlobalDiscount").notNull().default(false),
  // Línea (negativa) que descuenta en la factura final un anticipo ya facturado: la factura de anticipo.
  advanceInvoiceId: text("advanceInvoiceId").references((): AnyPgColumn => invoice.id, { onDelete: "restrict" }),
}, (table) => [
  // Postgres no indexa las FK: sin esto, leer las líneas de una factura (o agregar ventas por periodo) recorre toda la tabla.
  index("invoice_line_invoice_idx").on(table.invoiceId),
  // Cuánto se ha descontado ya de un anticipo.
  index("invoice_line_advance_invoice_idx").on(table.advanceInvoiceId),
]);

export const invoiceLineTax = pgTable("invoice_line_tax", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  invoiceLineId: text("invoiceLineId").notNull().references(() => invoiceLine.id, { onDelete: "cascade" }),
  taxId: text("taxId").references(() => tax.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  kind: text("kind").notNull(),
  operation: text("operation").notNull(),
  baseAmount: numeric("baseAmount", { precision: 12, scale: 2 }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("invoice_line_tax_line_idx").on(table.invoiceLineId),
  index("invoice_line_tax_tax_idx").on(table.taxId),
  check("invoice_line_tax_rate_nonnegative", sql`${table.rate} >= 0`),
  check("invoice_line_tax_operation_valid", sql`${table.operation} IN ('ADD', 'SUBTRACT')`),
]);

/**
 * Ficheros de factura electrónica generados para una factura emitida (Facturae 3.2.2, firmado o
 * no; UBL 2.1 del núcleo EN 16931 y UBL 2.5 con el perfil de la solución pública de la AEAT). Se
 * conserva el fichero entregado (almacenamiento privado) con su huella: lo que se descargó o envió
 * debe poder recuperarse tal cual. Una fila por factura, formato y firma; al regenerar se sustituye,
 * salvo que ya se haya remitido a FACe (entonces queda congelada).
 */
export const einvoiceDocument = pgTable("einvoice_document", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  // FACTURAE, UBL (núcleo EN 16931:2017) o UBL_AEAT (perfil de la solución pública de la AEAT).
  format: text("format").notNull(),
  // Versión del formato: «3.2.2» (Facturae), «2.1 · urn:cen.eu:en16931:2017» (UBL) o «2.5 · …spfe…» (UBL_AEAT).
  formatVersion: text("formatVersion").notNull(),
  // Firmado con XAdES-EPES (solo Facturae).
  signed: boolean("signed").notNull().default(false),
  // Titular del certificado con el que se firmó.
  signerSubject: text("signerSubject"),
  sha256: text("sha256").notNull(),
  storageKey: text("storageKey").notNull(),
  fileName: text("fileName").notNull(),
  // GENERATED (generado y descargable), SENT (remitido a FACe) o FAILED (FACe lo rechazó al remitirlo).
  status: text("status").notNull().default("GENERATED"),
  // Datos de encaminamiento y cobro tomados de la ficha del cliente AL GENERAR (no forman parte de
  // la instantánea fiscal de la factura): DIR3 de la Administración y IBAN de domiciliación.
  dir3Codes: jsonb("dir3Codes").$type<{ accountingOffice?: string | null; managingBody?: string | null; processingUnit?: string | null; proposingBody?: string | null }>(),
  customerIban: text("customerIban"),
  // Remisión a FACe por servicio web (solo el Facturae firmado). El entorno se guarda en cada envío.
  faceEnvironment: text("faceEnvironment"),
  faceRegistryNumber: text("faceRegistryNumber"),
  faceContactEmail: text("faceContactEmail"),
  faceSubmittedAt: timestamp("faceSubmittedAt", { withTimezone: true, mode: "date" }),
  // Último estado de tramitación y de anulación devuelto por FACe (código, descripción y motivo).
  faceProcessingCode: text("faceProcessingCode"),
  faceProcessingDescription: text("faceProcessingDescription"),
  faceProcessingReason: text("faceProcessingReason"),
  faceCancellationCode: text("faceCancellationCode"),
  faceCancellationDescription: text("faceCancellationDescription"),
  faceCancellationReason: text("faceCancellationReason"),
  faceCheckedAt: timestamp("faceCheckedAt", { withTimezone: true, mode: "date" }),
  // Último error de FACe (código y descripción) si la remisión o la consulta no fue bien.
  faceLastError: text("faceLastError"),
  generatedByUserId: text("generatedByUserId").references(() => user.id, { onDelete: "set null" }),
  generatedAt: timestamp("generatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("einvoice_document_invoice_format_signed_unique").on(table.invoiceId, table.format, table.signed),
  index("einvoice_document_company_idx").on(table.companyId, table.generatedAt),
  check("einvoice_document_format_valid", sql`${table.format} IN ('FACTURAE', 'UBL', 'UBL_AEAT')`),
  check("einvoice_document_status_valid", sql`${table.status} IN ('GENERATED', 'SENT', 'FAILED')`),
  check("einvoice_document_face_environment_valid", sql`${table.faceEnvironment} IS NULL OR ${table.faceEnvironment} IN ('production', 'staging')`),
  uniqueIndex("einvoice_document_face_registry_unique").on(table.faceEnvironment, table.faceRegistryNumber),
]);

/**
 * Estados de la factura electrónica que la norma obliga a comunicar (art. 10 RD 238/2026):
 * aceptación o rechazo comercial y pago efectivo completo, con sus fechas; además, envío y
 * recepción. Historial inmutable: cada anotación es una fila.
 */
export const einvoiceStatusEvent = pgTable("einvoice_status_event", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  // SENT, RECEIVED, ACCEPTED, REJECTED o PAID.
  status: text("status").notNull(),
  // Día en que se produjo el estado (AAAA-MM-DD).
  effectiveDate: text("effectiveDate").notNull(),
  // Rechazo: tipo (lista L1 del anexo II de la Orden HAC/1028/2026: 01 comercial, 02 consumo particular) y motivo.
  rejectionCode: text("rejectionCode"),
  reason: text("reason"),
  // MANUAL (anotado por un usuario) o FACE (remisión o estado devuelto por FACe). Reservado para la
  // solución pública y las plataformas privadas.
  source: text("source").notNull().default("MANUAL"),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("einvoice_status_event_invoice_idx").on(table.invoiceId, table.createdAt),
  index("einvoice_status_event_company_idx").on(table.companyId, table.createdAt),
  check("einvoice_status_event_status_valid", sql`${table.status} IN ('SENT', 'RECEIVED', 'ACCEPTED', 'REJECTED', 'PAID')`),
]);

export const salesQuote = pgTable("sales_quote", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
  number: text("number").notNull(),
  issueDate: timestamp("issueDate", { withTimezone: true, mode: "date" }).notNull(),
  validUntil: timestamp("validUntil", { withTimezone: true, mode: "date" }),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
  taxAmount: numeric("taxAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  retentionAmount: numeric("retentionAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  status: salesDocumentStatusEnum("status").notNull().default("DRAFT"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("sales_quote_company_number_unique").on(table.companyId, table.number)]);

export const salesQuoteLine = pgTable("sales_quote_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  salesQuoteId: text("salesQuoteId").notNull().references(() => salesQuote.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  discountPct: numeric("discountPct", { precision: 6, scale: 3 }).notNull().default("0"),
  taxRate: numeric("taxRate", { precision: 6, scale: 3 }).notNull().default("0"),
  retentionRate: numeric("retentionRate", { precision: 6, scale: 3 }).notNull().default("0"),
  lineTotal: numeric("lineTotal", { precision: 12, scale: 2 }).notNull().default("0"),
});

export const salesOrder = pgTable("sales_order", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
  salesQuoteId: text("salesQuoteId").references(() => salesQuote.id, { onDelete: "set null" }),
  number: text("number").notNull(),
  issueDate: timestamp("issueDate", { withTimezone: true, mode: "date" }).notNull(),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
  taxAmount: numeric("taxAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  retentionAmount: numeric("retentionAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  status: salesDocumentStatusEnum("status").notNull().default("DRAFT"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("sales_order_company_number_unique").on(table.companyId, table.number)]);

export const salesOrderLine = pgTable("sales_order_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  salesOrderId: text("salesOrderId").notNull().references(() => salesOrder.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  discountPct: numeric("discountPct", { precision: 6, scale: 3 }).notNull().default("0"),
  taxRate: numeric("taxRate", { precision: 6, scale: 3 }).notNull().default("0"),
  retentionRate: numeric("retentionRate", { precision: 6, scale: 3 }).notNull().default("0"),
  lineTotal: numeric("lineTotal", { precision: 12, scale: 2 }).notNull().default("0"),
});

export const deliveryNote = pgTable("delivery_note", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
  salesOrderId: text("salesOrderId").references(() => salesOrder.id, { onDelete: "set null" }),
  warehouseId: text("warehouseId").references(() => warehouse.id, { onDelete: "restrict" }),
  number: text("number").notNull(),
  issuedAt: timestamp("issuedAt", { withTimezone: true, mode: "date" }).notNull(),
  status: salesDocumentStatusEnum("status").notNull().default("DRAFT"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("delivery_note_company_number_unique").on(table.companyId, table.number)]);

export const deliveryNoteLine = pgTable("delivery_note_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  deliveryNoteId: text("deliveryNoteId").notNull().references(() => deliveryNote.id, { onDelete: "cascade" }),
  salesOrderLineId: text("salesOrderLineId").references(() => salesOrderLine.id, { onDelete: "restrict" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
});

export const invoicePayment = pgTable("invoice_payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  paymentId: text("paymentId").notNull().references(() => payment.id, { onDelete: "cascade" }),
  amountApplied: numeric("amountApplied", { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("invoice_payment_company_invoice_idx").on(table.companyId, table.invoiceId), check("invoice_payment_amount_positive", sql`${table.amountApplied} > 0`)]);

export const purchaseOrder = pgTable("purchase_order", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  supplierPartnerId: text("supplierPartnerId").notNull().references(() => partner.id, { onDelete: "restrict" }),
  number: text("number").notNull(),
  status: text("status").notNull().default("DRAFT"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("purchase_order_company_number_unique").on(table.companyId, table.number)]);

export const purchaseOrderLine = pgTable("purchase_order_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  purchaseOrderId: text("purchaseOrderId").notNull().references(() => purchaseOrder.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric("lineTotal", { precision: 12, scale: 2 }).notNull(),
});

export const goodsReceipt = pgTable("goods_receipt", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  purchaseOrderId: text("purchaseOrderId").notNull().references(() => purchaseOrder.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  warehouseId: text("warehouseId").references(() => warehouse.id, { onDelete: "restrict" }),
  supplierDocumentNumber: text("supplierDocumentNumber"),
  notes: text("notes"),
  receivedAt: timestamp("receivedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("goods_receipt_company_number_unique").on(table.companyId, table.number),
  index("goods_receipt_company_date_idx").on(table.companyId, table.receivedAt),
]);

export const goodsReceiptLine = pgTable("goods_receipt_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  goodsReceiptId: text("goodsReceiptId").notNull().references(() => goodsReceipt.id, { onDelete: "cascade" }),
  purchaseOrderLineId: text("purchaseOrderLineId").references(() => purchaseOrderLine.id, { onDelete: "restrict" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
});

export const supplierInvoice = pgTable("supplier_invoice", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  supplierPartnerId: text("supplierPartnerId").notNull().references(() => partner.id, { onDelete: "restrict" }),
  purchaseOrderId: text("purchaseOrderId").references(() => purchaseOrder.id, { onDelete: "set null" }),
  goodsReceiptId: text("goodsReceiptId").references(() => goodsReceipt.id, { onDelete: "set null" }),
  origin: text("origin").notNull().default("PURCHASE"),
  number: text("number").notNull(),
  supplierDocumentNumber: text("supplierDocumentNumber"),
  supplierDocumentNumberNormalized: text("supplierDocumentNumberNormalized"),
  supplierIdentityKey: text("supplierIdentityKey"),
  documentSha256: text("documentSha256"),
  idempotencyKey: text("idempotencyKey"),
  currencyCode: text("currencyCode").notNull().default("EUR"),
  issueDate: timestamp("issueDate", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  // Fecha de registro (contabilización y periodo de IVA): por defecto la de la factura; una factura
  // recibida tarde se deduce en el periodo en que se registra (art. 99 LIVA, plazo de 4 años).
  accountingDate: timestamp("accountingDate", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  dueDate: timestamp("dueDate", { withTimezone: true, mode: "date" }),
  status: text("status").notNull().default("POSTED"),
  paymentStatus: paymentStatusEnum("paymentStatus").notNull().default("PENDING"),
  subtotalAmount: numeric("subtotalAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  taxAmount: numeric("taxAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  retentionAmount: numeric("retentionAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull(),
  // Tratamiento IVA: DOMESTIC, INTRA_EU (adquisición intracomunitaria), REVERSE_CHARGE (ISP),
  // IMPORT, NOT_SUBJECT. null = automático según el país del proveedor.
  vatTreatment: text("vatTreatment"),
  // Prorrata aplicada al contabilizar: el 303 y los libros usan esta, no la vigente hoy.
  prorrataPct: numeric("prorrataPct", { precision: 6, scale: 3 }).notNull().default("100"),
  // Fecha del asiento de anulación: la factura sigue en su periodo y la anulación resta en este.
  voidedAt: timestamp("voidedAt", { withTimezone: true, mode: "date" }),
  // Clase de documento: INVOICE (factura) o RECTIFICATION (rectificativa / abono del proveedor).
  // Solo una rectificativa admite importes negativos.
  documentKind: text("documentKind").notNull().default("INVOICE"),
  // Factura que se rectifica: la registrada en el sistema y/o el número y la fecha que figuran en
  // la rectificativa del proveedor (art. 15 RD 1619/2012).
  rectifiedInvoiceId: text("rectifiedInvoiceId").references((): AnyPgColumn => supplierInvoice.id, { onDelete: "set null" }),
  rectifiedDocumentNumber: text("rectifiedDocumentNumber"),
  rectifiedIssueDate: timestamp("rectifiedIssueDate", { withTimezone: true, mode: "date" }),
  rectificationReason: text("rectificationReason"),
  // Fecha de realización de la operación cuando es distinta de la de expedición (art. 64 RIVA).
  operationDate: timestamp("operationDate", { withTimezone: true, mode: "date" }),
  // Recargo de equivalencia soportado (empresa en recargo): no deducible, mayor coste.
  surchargeAmount: numeric("surchargeAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Factura simplificada o ticket sin NIF del destinatario/proveedor identificado.
  isSimplified: boolean("isSimplified").notNull().default(false),
  // Importaciones: número y fecha del DUA (documento aduanero) que se anota en el libro registro.
  importDuaNumber: text("importDuaNumber"),
  importDuaDate: timestamp("importDuaDate", { withTimezone: true, mode: "date" }),
  // Proveedor acogido al régimen especial del criterio de caja (art. 163 terdecies LIVA): el IVA
  // soportado se deduce al pagar (o el 31/12 del año siguiente), no al recibir la factura.
  supplierCashAccounting: boolean("supplierCashAccounting").notNull().default(false),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("supplier_invoice_company_number_unique").on(table.companyId, table.number),
  check("supplier_invoice_document_kind_valid", sql`${table.documentKind} IN ('INVOICE', 'RECTIFICATION')`),
  index("supplier_invoice_rectified_invoice_idx").on(table.rectifiedInvoiceId),
  check("supplier_invoice_vat_treatment_valid", sql`${table.vatTreatment} IS NULL OR ${table.vatTreatment} IN ('DOMESTIC', 'INTRA_EU', 'REVERSE_CHARGE', 'IMPORT', 'NOT_SUBJECT')`),
  uniqueIndex("supplier_invoice_supplier_document_canonical_unique")
    .on(table.companyId, table.supplierIdentityKey, table.supplierDocumentNumberNormalized)
    .where(sql`${table.supplierIdentityKey} IS NOT NULL AND ${table.supplierDocumentNumberNormalized} IS NOT NULL AND ${table.status} <> 'VOID'`),
  uniqueIndex("supplier_invoice_document_sha_unique")
    .on(table.companyId, table.documentSha256)
    .where(sql`${table.documentSha256} IS NOT NULL AND ${table.status} <> 'VOID'`),
  uniqueIndex("supplier_invoice_idempotency_unique")
    .on(table.companyId, table.idempotencyKey)
    .where(sql`${table.idempotencyKey} IS NOT NULL`),
  index("supplier_invoice_company_supplier_idx").on(table.companyId, table.supplierPartnerId),
  index("supplier_invoice_company_issue_date_idx").on(table.companyId, table.issueDate),
  index("supplier_invoice_company_payment_status_idx").on(table.companyId, table.paymentStatus),
]);

export const supplierInvoiceLine = pgTable("supplier_invoice_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  supplierInvoiceId: text("supplierInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  expenseAccountId: text("expenseAccountId").references(() => accountChart.id, { onDelete: "set null" }),
  // Trazabilidad compra → recepción → factura por línea (no por artículo): permite facturar
  // varias recepciones y repetir un artículo en varias líneas del pedido.
  purchaseOrderLineId: text("purchaseOrderLineId").references(() => purchaseOrderLine.id, { onDelete: "set null" }),
  goodsReceiptLineId: text("goodsReceiptLineId").references(() => goodsReceiptLine.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  taxRate: numeric("taxRate", { precision: 6, scale: 3 }).notNull().default("21"),
  taxDeductiblePct: numeric("taxDeductiblePct", { precision: 6, scale: 3 }).notNull().default("100"),
  retentionRate: numeric("retentionRate", { precision: 6, scale: 3 }).notNull().default("0"),
  subtotalAmount: numeric("subtotalAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  taxAmount: numeric("taxAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  retentionAmount: numeric("retentionAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Recargo de equivalencia soportado de la línea (tipo y cuota).
  surchargeRate: numeric("surchargeRate", { precision: 6, scale: 3 }).notNull().default("0"),
  surchargeAmount: numeric("surchargeAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Bien de inversión (arts. 108 LIVA y 65 RIVA): marca explícita, no deducida de la cuenta.
  isInvestmentGood: boolean("isInvestmentGood").notNull().default(false),
  lineTotal: numeric("lineTotal", { precision: 12, scale: 2 }).notNull(),
}, (table) => [
  index("supplier_invoice_line_invoice_idx").on(table.supplierInvoiceId),
  index("supplier_invoice_line_po_line_idx").on(table.purchaseOrderLineId),
  index("supplier_invoice_line_receipt_line_idx").on(table.goodsReceiptLineId),
]);

// Recepciones cubiertas por una factura de proveedor (una factura puede agrupar varias
// entregas del mismo pedido). `supplier_invoice.goodsReceiptId` conserva la primera por compatibilidad.
export const supplierInvoiceGoodsReceipt = pgTable("supplier_invoice_goods_receipt", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  supplierInvoiceId: text("supplierInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "cascade" }),
  goodsReceiptId: text("goodsReceiptId").notNull().references(() => goodsReceipt.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("supplier_invoice_goods_receipt_unique").on(table.supplierInvoiceId, table.goodsReceiptId),
  index("supplier_invoice_goods_receipt_receipt_idx").on(table.companyId, table.goodsReceiptId),
]);

export const supplierInvoiceAttachment = pgTable("supplier_invoice_attachment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  supplierInvoiceId: text("supplierInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "cascade" }),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  fileName: text("fileName").notNull(),
  fileUrl: text("fileUrl").notNull(),
  storageKey: text("storageKey"),
  contentType: text("contentType"),
  sizeBytes: integer("sizeBytes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("supplier_invoice_attachment_company_idx").on(table.companyId)]);

export const expenseIngestionBatch = pgTable("expense_ingestion_batch", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  actorUserId: text("actorUserId").notNull().references(() => user.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("OPEN"),
  expectedFiles: integer("expectedFiles").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("expense_ingestion_batch_company_created_idx").on(table.companyId, table.createdAt)]);

export const expenseOcrJob = pgTable("expense_ocr_job", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  actorUserId: text("actorUserId").notNull().references(() => user.id, { onDelete: "cascade" }),
  batchId: text("batchId").references(() => expenseIngestionBatch.id, { onDelete: "set null" }),
  supplierInvoiceId: text("supplierInvoiceId").references(() => supplierInvoice.id, { onDelete: "set null" }),
  status: text("status").notNull().default("PENDING"),
  fileName: text("fileName").notNull(),
  filePath: text("filePath").notNull(),
  fileUrl: text("fileUrl"),
  storageKey: text("storageKey"),
  contentType: text("contentType").notNull(),
  sizeBytes: integer("sizeBytes"),
  documentSha256: text("documentSha256"),
  attempts: integer("attempts").notNull().default(0),
  leaseExpiresAt: timestamp("leaseExpiresAt", { withTimezone: true, mode: "date" }),
  extractionProvider: text("extractionProvider"),
  extractionModel: text("extractionModel"),
  extractionSchemaVersion: integer("extractionSchemaVersion").notNull().default(1),
  sourceText: text("sourceText"),
  extractedJson: text("extractedJson"),
  errorMessage: text("errorMessage"),
  // Origen del documento: "upload" (subido en la bandeja) o "email" (adjunto de un correo recibido).
  source: text("source").notNull().default("upload"),
  sourceFrom: text("sourceFrom"),
  sourceSubject: text("sourceSubject"),
  sourceMessageId: text("sourceMessageId"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  startedAt: timestamp("startedAt", { withTimezone: true, mode: "date" }),
  finishedAt: timestamp("finishedAt", { withTimezone: true, mode: "date" }),
}, (table) => [
  index("expense_ocr_job_company_status_idx").on(table.companyId, table.status),
  index("expense_ocr_job_source_message_idx").on(table.companyId, table.sourceMessageId),
  index("expense_ocr_job_actor_created_idx").on(table.actorUserId, table.createdAt),
  index("expense_ocr_job_batch_idx").on(table.batchId, table.createdAt),
  index("expense_ocr_job_lease_idx").on(table.status, table.leaseExpiresAt),
]);

/**
 * Buzón de correo (IMAP) que revisa el worker. Hay uno por empresa y tipo:
 * - EXPENSES: facturas reenviadas; cada PDF o imagen de un remitente permitido entra en la bandeja
 *   de gastos y se lee con OpenAI.
 * - BANK_STATEMENTS: extractos Norma 43 que el banco envía por correo; se importan en la cuenta
 *   bancaria cuyo IBAN coincide.
 */
export const expenseMailInbox = pgTable("expense_mail_inbox", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("EXPENSES"),
  // Usuario que lo configuró: figura como autor de los documentos importados.
  configuredByUserId: text("configuredByUserId").notNull().references(() => user.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  host: text("host").notNull(),
  port: integer("port").notNull().default(993),
  secure: boolean("secure").notNull().default(true),
  username: text("username").notNull(),
  // Contraseña cifrada (AES-256-GCM); nunca se devuelve al navegador.
  passwordEncrypted: text("passwordEncrypted").notNull(),
  mailbox: text("mailbox").notNull().default("INBOX"),
  // Carpeta a la que se mueven los correos ya procesados (opcional; si no, solo se marcan como leídos).
  processedMailbox: text("processedMailbox"),
  // Remitentes permitidos: direcciones o dominios (@empresa.com), separados por comas o líneas.
  allowedSenders: text("allowedSenders").notNull().default(""),
  // Punto de lectura: solo se procesan correos con UID mayor (y de la misma UIDVALIDITY).
  uidValidity: text("uidValidity"),
  lastUid: integer("lastUid"),
  lastCheckedAt: timestamp("lastCheckedAt", { withTimezone: true, mode: "date" }),
  lastSuccessAt: timestamp("lastSuccessAt", { withTimezone: true, mode: "date" }),
  lastError: text("lastError"),
  lastImportedCount: integer("lastImportedCount").notNull().default(0),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("expense_mail_inbox_company_kind_unique").on(table.companyId, table.kind),
  check("expense_mail_inbox_kind_valid", sql`${table.kind} IN ('EXPENSES', 'BANK_STATEMENTS')`),
]);

/**
 * Dirección de correo propia de la plataforma para cada empresa y tipo (facturas de gasto o
 * extractos Norma 43), p. ej. `gastos-<token>@in.norpie.com`: alternativa sin configurar un buzón IMAP.
 * La recibe el servicio SMTP de `scripts/inbound-mail-server.ts` y la procesa la app.
 */
export const inboundMailAddress = pgTable("inbound_mail_address", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  // Parte aleatoria de la dirección: cambiarla deja inservible la anterior.
  token: text("token").notNull().unique(),
  // Usuario que la creó: figura como autor de los documentos importados.
  createdByUserId: text("createdByUserId").notNull().references(() => user.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(true),
  // Remitentes permitidos (direcciones o @dominios). Vacío: cualquiera que conozca la dirección.
  allowedSenders: text("allowedSenders").notNull().default(""),
  receivedCount: integer("receivedCount").notNull().default(0),
  lastReceivedAt: timestamp("lastReceivedAt", { withTimezone: true, mode: "date" }),
  lastImportedCount: integer("lastImportedCount").notNull().default(0),
  lastError: text("lastError"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("inbound_mail_address_company_kind_unique").on(table.companyId, table.kind),
  check("inbound_mail_address_kind_valid", sql`${table.kind} IN ('EXPENSES', 'BANK_STATEMENTS')`),
]);

// Preferencias de lectura automática de facturas por empresa. Sin fila = valores por defecto
// (análisis externo permitido si el servidor tiene OPENAI_API_KEY).
export const expenseOcrSetting = pgTable("expense_ocr_setting", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  // false = nunca se envían documentos a proveedores externos de IA (solo OCR local).
  externalAiEnabled: boolean("externalAiEnabled").notNull().default(true),
  updatedByUserId: text("updatedByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const journal = pgTable("journal", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
}, (table) => [unique("journal_company_code_unique").on(table.companyId, table.code)]);

export const accountChart = pgTable(
  "account_chart",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    name: text("name").notNull(),
    type: accountTypeEnum("type").notNull(),
    parentCode: text("parentCode"),
    level: integer("level").notNull().default(3),
    // Solo las subcuentas (código de la longitud de la empresa) admiten apuntes; el resto son de grupo.
    isPostable: boolean("isPostable").notNull().default(true),
    isActive: boolean("isActive").notNull().default(false),
    source: text("source").notNull().default("manual"),
    templateVersion: text("templateVersion"),
    // Naturaleza del saldo: DEBIT (deudora), CREDIT (acreedora) o MIXED. null = según el tipo.
    nature: text("nature"),
    // Cuenta bloqueada: no admite apuntes manuales nuevos.
    isBlocked: boolean("isBlocked").notNull().default(false),
    // Tercero dueño de la subcuenta (430xxxxx, 400xxxxx, 410xxxxx).
    partnerId: text("partnerId").references((): AnyPgColumn => partner.id, { onDelete: "set null" }),
  },
  (table) => [
    unique("account_chart_company_code_unique").on(table.companyId, table.code),
    index("account_chart_company_active_idx").on(table.companyId, table.isActive),
    index("account_chart_company_postable_idx").on(table.companyId, table.isPostable),
    index("account_chart_partner_idx").on(table.partnerId),
    check("account_chart_nature_valid", sql`${table.nature} IS NULL OR ${table.nature} IN ('DEBIT', 'CREDIT', 'MIXED')`),
  ],
);

export const journalEntry = pgTable("journal_entry", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  journalId: text("journalId").notNull().references(() => journal.id, { onDelete: "restrict" }),
  // Ejercicio del asiento (por fecha). null = asientos sin ejercicio (datos antiguos fuera de rango).
  fiscalYearId: text("fiscalYearId").references(() => fiscalYear.id, { onDelete: "set null" }),
  postedAt: timestamp("postedAt", { withTimezone: true, mode: "date" }).notNull(),
  reference: text("reference"),
  sourceType: text("sourceType"),
  sourceId: text("sourceId"),
  isAutomatic: boolean("isAutomatic").notNull().default(false),
  reversedAt: timestamp("reversedAt", { withTimezone: true, mode: "date" }),
  reversesEntryId: text("reversesEntryId"),
}, (table) => [
  unique("journal_entry_company_number_unique").on(table.companyId, table.number),
  // Numeración por ejercicio (AS-2026/000001). Los números antiguos (AS000001) son únicos por empresa,
  // así que también cumplen esta restricción.
  unique("journal_entry_company_year_number_unique").on(table.companyId, table.fiscalYearId, table.number),
  index("journal_entry_company_date_idx").on(table.companyId, table.postedAt),
  index("journal_entry_fiscal_year_idx").on(table.companyId, table.fiscalYearId),
  index("journal_entry_source_idx").on(table.companyId, table.sourceType, table.sourceId),
  // Idempotencia del ciclo de ejercicio: un único asiento vigente de regularización, cierre y apertura por ejercicio.
  uniqueIndex("journal_entry_fiscal_year_lifecycle_unique")
    .on(table.companyId, table.sourceType, table.sourceId)
    .where(sql`${table.sourceType} IN ('fiscalYearRegularization', 'fiscalYearClosing', 'fiscalYearOpening') AND ${table.reversesEntryId} IS NULL AND ${table.reversedAt} IS NULL`),
]);

export const journalLine = pgTable("journal_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  journalEntryId: text("journalEntryId").notNull().references(() => journalEntry.id, { onDelete: "cascade" }),
  accountId: text("accountId").notNull().references(() => accountChart.id, { onDelete: "restrict" }),
  debit: numeric("debit", { precision: 12, scale: 2 }).notNull().default("0"),
  credit: numeric("credit", { precision: 12, scale: 2 }).notNull().default("0"),
  // Orden de la línea dentro del asiento (1, 2, 3…).
  lineNumber: integer("lineNumber"),
  // Concepto del apunte («Fra. FA-2026/000049 · Pérez S.L.»).
  concept: text("concept"),
  // Tercero y documento de origen del apunte.
  partnerId: text("partnerId").references((): AnyPgColumn => partner.id, { onDelete: "set null" }),
  // invoice | supplierInvoice | payment | supplierPayment | bankTransaction | fiscalYear…
  documentType: text("documentType"),
  documentNumber: text("documentNumber"),
  documentId: text("documentId"),
  // Vencimiento (apuntes de clientes y proveedores).
  dueDate: date("dueDate", { mode: "date" }),
  // Punteo (fase 3): cuándo y en qué punteo se marcó el apunte.
  reconciledAt: timestamp("reconciledAt", { withTimezone: true, mode: "date" }),
  reconciliationId: text("reconciliationId"),
  // Casación (fase 3): apuntes de cargo y abono de un mismo documento.
  matchingId: text("matchingId"),
  // Centro de coste (analítica, fase 6).
  costCenterId: text("costCenterId"),
}, (table) => [
  index("journal_line_entry_idx").on(table.journalEntryId),
  index("journal_line_account_idx").on(table.accountId),
  index("journal_line_account_entry_idx").on(table.accountId, table.journalEntryId),
  index("journal_line_partner_idx").on(table.partnerId),
  index("journal_line_matching_idx").on(table.matchingId),
  check("journal_line_valid_amounts", sql`${table.debit} >= 0 AND ${table.credit} >= 0 AND ((${table.debit} > 0 AND ${table.credit} = 0) OR (${table.credit} > 0 AND ${table.debit} = 0))`),
]);

// --- Inmovilizado y amortizaciones (src/server/fixed-assets) ---

/**
 * Memoria de las cuentas anuales de un ejercicio: textos redactados por la empresa (por apartado) y
 * los datos que no salen de la contabilidad (plantilla media, ajustes de la base imponible).
 */
export const annualAccountsNotes = pgTable("annual_accounts_notes", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  fiscalYearId: text("fiscalYearId").notNull().references(() => fiscalYear.id, { onDelete: "cascade" }),
  // Texto de cada apartado: { "1": "La sociedad se dedica a…", "2": "…" }.
  sections: jsonb("sections").$type<Record<string, string>>().notNull().default({}),
  // Número medio de personas empleadas en el ejercicio (nota «Otra información» y límites de tamaño).
  averageEmployees: numeric("averageEmployees", { precision: 8, scale: 2 }),
  // Conciliación del resultado contable con la base imponible: { permanentDifferences, temporaryDifferences, lossCarryforward }.
  taxData: jsonb("taxData").$type<Record<string, string>>(),
  updatedByUserId: text("updatedByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("annual_accounts_notes_company_year_unique").on(table.companyId, table.fiscalYearId)]);

/**
 * Libros oficiales generados para su legalización en el Registro Mercantil (arts. 25 y ss. del
 * Código de Comercio; Instrucción de la DGRN de 12-02-2015). Cada fila es un juego de ficheros con
 * sus huellas SHA-256; al presentarlo se anotan la fecha y los datos de la presentación.
 */
export const officialBookSubmission = pgTable("official_book_submission", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  fiscalYearId: text("fiscalYearId").notNull().references(() => fiscalYear.id, { onDelete: "cascade" }),
  // generated (ficheros generados, aún sin presentar) | submitted (presentados en el Registro).
  status: text("status").notNull().default("generated"),
  // Ficheros del juego: nombre, tipo de libro, tamaño y huella SHA-256 en hexadecimal y en base64.
  files: jsonb("files").$type<Array<{ name: string; book: string; bytes: number; sha256Hex: string; sha256Base64: string }>>().notNull(),
  // Huella del contenido contable del ejercicio al generarlos: si cambia, el ejercicio se ha modificado.
  ledgerFingerprint: text("ledgerFingerprint").notNull(),
  entryCount: integer("entryCount").notNull().default(0),
  generatedAt: timestamp("generatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  generatedByUserId: text("generatedByUserId").references(() => user.id, { onDelete: "set null" }),
  // Presentación: fecha, Registro Mercantil y número de entrada o referencia del acuse.
  submittedAt: date("submittedAt", { mode: "string" }),
  registryName: text("registryName"),
  submissionReference: text("submissionReference"),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("official_book_submission_company_year_idx").on(table.companyId, table.fiscalYearId, table.status)]);

/** Bien de inmovilizado (grupos 20, 21 y 22) con sus cuentas y su plan de amortización lineal. */
export const fixedAsset = pgTable("fixed_asset", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // Código correlativo por empresa (BI-0001).
  code: text("code").notNull(),
  description: text("description").notNull(),
  notes: text("notes"),
  // Subcuentas: inmovilizado (20/21/22), amortización acumulada (280/281/282) y dotación (680/681/682).
  // Las dos últimas son null en los bienes no amortizables (terrenos).
  assetAccountId: text("assetAccountId").notNull().references(() => accountChart.id, { onDelete: "restrict" }),
  accumulatedAccountId: text("accumulatedAccountId").references(() => accountChart.id, { onDelete: "restrict" }),
  expenseAccountId: text("expenseAccountId").references(() => accountChart.id, { onDelete: "restrict" }),
  acquisitionDate: date("acquisitionDate", { mode: "string" }).notNull(),
  inServiceDate: date("inServiceDate", { mode: "string" }).notNull(),
  acquisitionCost: numeric("acquisitionCost", { precision: 12, scale: 2 }).notNull(),
  residualValue: numeric("residualValue", { precision: 12, scale: 2 }).notNull().default("0"),
  isDepreciable: boolean("isDepreciable").notNull().default(true),
  // Lineal por porcentaje anual ("percent") o por años de vida útil ("years").
  method: text("method").notNull().default("percent"),
  annualPct: numeric("annualPct", { precision: 7, scale: 4 }),
  usefulLifeYears: numeric("usefulLifeYears", { precision: 6, scale: 2 }),
  // Tipo de elemento de la tabla del art. 12.1.a) de la Ley 27/2014 elegido como referencia.
  taxCoefficientKey: text("taxCoefficientKey"),
  // Bienes que ya venían amortizándose: desde qué fecha amortiza el programa y cuánto llevaban amortizado.
  depreciationStartDate: date("depreciationStartDate", { mode: "string" }),
  priorAccumulated: numeric("priorAccumulated", { precision: 12, scale: 2 }).notNull().default("0"),
  // Factura de proveedor de origen (enlace opcional).
  supplierInvoiceId: text("supplierInvoiceId").references((): AnyPgColumn => supplierInvoice.id, { onDelete: "set null" }),
  // active (en uso) | fully_depreciated (totalmente amortizado) | disposed (baja o venta).
  status: text("status").notNull().default("active"),
  disposalDate: date("disposalDate", { mode: "string" }),
  // sale (venta) | retirement (baja sin contraprestación).
  disposalType: text("disposalType"),
  disposalProceeds: numeric("disposalProceeds", { precision: 12, scale: 2 }),
  disposalAccountId: text("disposalAccountId").references(() => accountChart.id, { onDelete: "restrict" }),
  disposalNotes: text("disposalNotes"),
  // Factura de venta emitida con la que se vendió el bien (lleva el cliente y el IVA repercutido).
  disposalInvoiceId: text("disposalInvoiceId").references((): AnyPgColumn => invoice.id, { onDelete: "set null" }),
  // Centro de coste al que se imputan las dotaciones del bien (analítica).
  costCenterId: text("costCenterId").references((): AnyPgColumn => costCenter.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("fixed_asset_company_code_unique").on(table.companyId, table.code),
  index("fixed_asset_company_status_idx").on(table.companyId, table.status),
  index("fixed_asset_supplier_invoice_idx").on(table.supplierInvoiceId),
  check("fixed_asset_status_valid", sql`${table.status} IN ('active', 'fully_depreciated', 'disposed')`),
  check("fixed_asset_method_valid", sql`${table.method} IN ('percent', 'years')`),
  check("fixed_asset_amounts_valid", sql`${table.acquisitionCost} > 0 AND ${table.residualValue} >= 0 AND ${table.residualValue} <= ${table.acquisitionCost} AND ${table.priorAccumulated} >= 0`),
]);

/**
 * Dotación contabilizada: qué periodo de qué bien está amortizado y con qué asiento. El asiento
 * lleva `sourceType = 'fixedAssetDepreciation'` y `sourceId` = id de esta fila.
 */
export const fixedAssetDepreciation = pgTable("fixed_asset_depreciation", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  assetId: text("assetId").notNull().references(() => fixedAsset.id, { onDelete: "cascade" }),
  periodStart: date("periodStart", { mode: "string" }).notNull(),
  periodEnd: date("periodEnd", { mode: "string" }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  journalEntryId: text("journalEntryId").notNull().references(() => journalEntry.id, { onDelete: "cascade" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  // Idempotencia: un periodo de un bien solo se contabiliza una vez.
  unique("fixed_asset_depreciation_asset_period_unique").on(table.assetId, table.periodEnd),
  index("fixed_asset_depreciation_company_period_idx").on(table.companyId, table.periodEnd),
  index("fixed_asset_depreciation_entry_idx").on(table.journalEntryId),
  check("fixed_asset_depreciation_amount_valid", sql`${table.amount} > 0 AND ${table.periodStart} <= ${table.periodEnd}`),
]);

/** Ajustes de inmovilizado de la empresa: dotaciones mensuales o anuales. */
export const fixedAssetSettings = pgTable("fixed_asset_settings", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  depreciationFrequency: text("depreciationFrequency").notNull().default("annual"),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("fixed_asset_settings_frequency_valid", sql`${table.depreciationFrequency} IN ('monthly', 'annual')`),
]);

/**
 * Centros de coste (analítica): maestro al que apunta `journal_line.costCenterId`. Un centro con
 * apuntes no se borra: se desactiva.
 */
export const costCenter = pgTable("cost_center", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("cost_center_company_code_unique").on(table.companyId, table.code),
]);

// ---------------------------------------------------------------------------------------------
// Nóminas y retenciones (modelos 111, 190, 180, 123 y 193)
// ---------------------------------------------------------------------------------------------

/**
 * Perceptor de rendimientos del trabajo: empleado (clave A del 190) o administrador (clave E).
 * Los profesionales (claves G y H) no se dan de alta aquí: salen de las facturas recibidas.
 */
export const payrollEmployee = pgTable("payroll_employee", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  taxId: text("taxId"),
  // Número de afiliación a la Seguridad Social (NAF).
  socialSecurityNumber: text("socialSecurityNumber"),
  startDate: date("startDate", { mode: "string" }),
  endDate: date("endDate", { mode: "string" }),
  // employee (clave A) | director (administrador o consejero, clave E).
  recipientKind: text("recipientKind").notNull().default("employee"),
  // Subclave del 190: null en la clave A; 01 a 04 en la clave E.
  subkey190: text("subkey190"),
  // Tipo de retención de IRPF (%) que comunica la gestoría: sirve para proponer la retención.
  withholdingRate: numeric("withholdingRate", { precision: 6, scale: 3 }).notNull().default("0"),
  // Datos mínimos del 190 para la clave A (todos opcionales).
  birthYear: integer("birthYear"),
  // 1, 2 o 3 (situación familiar del diseño de registro del 190).
  familySituation: integer("familySituation"),
  // 0 a 3 (discapacidad).
  disability: integer("disability"),
  // 1 a 4 (contrato o relación).
  contractType: integer("contractType"),
  spouseTaxId: text("spouseTaxId"),
  // Datos adicionales opcionales de la clave A del 190, por ejercicio («2026» → datos; ver `Modelo190ExtraData`).
  model190Extra: jsonb("model190Extra").$type<Record<string, Record<string, unknown>>>().notNull().default({}),
  notes: text("notes"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("payroll_employee_company_name_idx").on(table.companyId, table.name),
  check("payroll_employee_kind_valid", sql`${table.recipientKind} IN ('employee', 'director')`),
  check("payroll_employee_rate_valid", sql`${table.withholdingRate} >= 0 AND ${table.withholdingRate} <= 100`),
]);

/**
 * Pago de nóminas (465 a banco) o de seguros sociales (476 a banco) de un mes. El asiento lleva
 * `sourceType = 'payrollPayment'` y `sourceId` = id de esta fila.
 */
export const payrollPayment = pgTable("payroll_payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // salaries (líquido de las nóminas) | socialSecurity (seguros sociales).
  kind: text("kind").notNull(),
  // Mes de las nóminas que se pagan (AAAA-MM).
  period: text("period").notNull(),
  paymentDate: date("paymentDate", { mode: "string" }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  journalEntryId: text("journalEntryId").references((): AnyPgColumn => journalEntry.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("payroll_payment_company_period_idx").on(table.companyId, table.period),
  check("payroll_payment_kind_valid", sql`${table.kind} IN ('salaries', 'socialSecurity')`),
  check("payroll_payment_amount_valid", sql`${table.amount} > 0`),
]);

/**
 * Nómina de un trabajador y un mes, con los importes que da la gestoría. El asiento lleva
 * `sourceType = 'payrollSlip'` y `sourceId` = id de esta fila.
 */
export const payrollSlip = pgTable("payroll_slip", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  employeeId: text("employeeId").notNull().references(() => payrollEmployee.id, { onDelete: "restrict" }),
  // Mes de devengo (AAAA-MM) y concepto: permite una paga extra además de la nómina del mes.
  period: text("period").notNull(),
  concept: text("concept").notNull().default("Nómina"),
  // Fecha del asiento y del devengo (por defecto, el último día del mes).
  accrualDate: date("accrualDate", { mode: "string" }).notNull(),
  // Devengos brutos dinerarios.
  grossAmount: numeric("grossAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Retribución en especie (valoración) y su ingreso a cuenta, que se descuenta al trabajador.
  inKindAmount: numeric("inKindAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  inKindWithholdingAmount: numeric("inKindWithholdingAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // IRPF retenido sobre las percepciones dinerarias.
  withholdingAmount: numeric("withholdingAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  employeeSocialSecurity: numeric("employeeSocialSecurity", { precision: 12, scale: 2 }).notNull().default("0"),
  employerSocialSecurity: numeric("employerSocialSecurity", { precision: 12, scale: 2 }).notNull().default("0"),
  // Anticipos ya entregados que se descuentan en esta nómina (cuenta 460).
  advancesAmount: numeric("advancesAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Líquido a percibir.
  netAmount: numeric("netAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // monthly (nómina) | extra (paga extraordinaria) | settlement (finiquito).
  slipType: text("slipType").notNull().default("monthly"),
  // Parte del bruto que es indemnización (cuenta 641) y, de ella, la exenta (190, clave L.05).
  severanceAmount: numeric("severanceAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  severanceExemptAmount: numeric("severanceExemptAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Otras deducciones del trabajador (embargos, cuotas sindicales, préstamos): importe y cuenta.
  otherDeductions: jsonb("otherDeductions").$type<Array<{ kind: "garnishment" | "union" | "loan" | "other"; concept: string; amountCents: number; accountCode: string }>>().notNull().default([]),
  // Retribución en especie contabilizada en la nómina (64x contra cuenta puente); null = no se contabiliza.
  inKindPosting: jsonb("inKindPosting").$type<{ expenseAccount: string; counterAccount: string }>(),
  // draft (sin asiento) | posted (contabilizada).
  status: text("status").notNull().default("draft"),
  journalEntryId: text("journalEntryId").references((): AnyPgColumn => journalEntry.id, { onDelete: "set null" }),
  // Pago del líquido: fecha y pago en el que se incluyó.
  paymentDate: date("paymentDate", { mode: "string" }),
  paymentId: text("paymentId").references(() => payrollPayment.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("payroll_slip_employee_period_concept_unique").on(table.employeeId, table.period, table.concept),
  index("payroll_slip_company_period_idx").on(table.companyId, table.period),
  index("payroll_slip_company_accrual_idx").on(table.companyId, table.accrualDate),
  index("payroll_slip_payment_idx").on(table.paymentId),
  check("payroll_slip_status_valid", sql`${table.status} IN ('draft', 'posted')`),
  check("payroll_slip_period_valid", sql`${table.period} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  check("payroll_slip_amounts_valid", sql`${table.grossAmount} >= 0 AND ${table.inKindAmount} >= 0 AND ${table.inKindWithholdingAmount} >= 0 AND ${table.withholdingAmount} >= 0 AND ${table.employeeSocialSecurity} >= 0 AND ${table.employerSocialSecurity} >= 0 AND ${table.advancesAmount} >= 0 AND ${table.netAmount} >= 0`),
  check("payroll_slip_type_valid", sql`${table.slipType} IN ('monthly', 'extra', 'settlement')`),
  check("payroll_slip_severance_valid", sql`${table.severanceAmount} >= 0 AND ${table.severanceExemptAmount} >= 0 AND ${table.severanceExemptAmount} <= ${table.severanceAmount}`),
]);

/**
 * Rendimiento del capital mobiliario pagado por la empresa (dividendo a un socio, interés de un
 * préstamo): alimenta los modelos 123 y 193. El asiento lleva `sourceType = 'capitalIncomePayment'`.
 */
export const capitalIncomePayment = pgTable("capital_income_payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  recipientName: text("recipientName").notNull(),
  recipientTaxId: text("recipientTaxId"),
  // dividend (clave A del 193) | interest (clave B).
  kind: text("kind").notNull(),
  // Fecha de pago o de exigibilidad: la que decide el periodo del 123 (art. 94 RIRPF).
  paymentDate: date("paymentDate", { mode: "string" }).notNull(),
  grossAmount: numeric("grossAmount", { precision: 12, scale: 2 }).notNull(),
  withholdingRate: numeric("withholdingRate", { precision: 6, scale: 3 }).notNull().default("19"),
  withholdingAmount: numeric("withholdingAmount", { precision: 12, scale: 2 }).notNull(),
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  journalEntryId: text("journalEntryId").references((): AnyPgColumn => journalEntry.id, { onDelete: "set null" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("capital_income_payment_company_date_idx").on(table.companyId, table.paymentDate),
  check("capital_income_payment_kind_valid", sql`${table.kind} IN ('dividend', 'interest')`),
  check("capital_income_payment_amounts_valid", sql`${table.grossAmount} > 0 AND ${table.withholdingAmount} >= 0 AND ${table.withholdingAmount} <= ${table.grossAmount}`),
]);

/** Inmueble alquilado a un arrendador (proveedor): referencia catastral y situación para el modelo 180. */
export const rentalProperty = pgTable("rental_property", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  supplierPartnerId: text("supplierPartnerId").notNull().references(() => partner.id, { onDelete: "cascade" }),
  // Situación del inmueble del diseño del 180: 1 a 4.
  situation: text("situation").notNull().default("1"),
  cadastralReference: text("cadastralReference"),
  address: text("address"),
  postalCode: text("postalCode"),
  city: text("city"),
  province: text("province"),
  // Regla para asociar las facturas del alquiler a este inmueble (modelo 180): subcuenta de gasto
  // exacta de la línea y/o texto que aparece en la descripción de la línea o en el número de factura
  // del proveedor. Sin regla, las facturas del arrendador van a su primer inmueble.
  matchAccountCode: text("matchAccountCode"),
  matchText: text("matchText"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("rental_property_company_supplier_idx").on(table.companyId, table.supplierPartnerId),
  check("rental_property_situation_valid", sql`${table.situation} IN ('1', '2', '3', '4')`),
]);

/** Ajustes de nóminas y retenciones de la empresa. Sin fila = valores por defecto (comportamiento histórico). */
export const payrollSettings = pgTable("payroll_settings", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  // Facturas con retención: registration (fecha de registro, por defecto) | payment (fecha de pago, art. 78 RIRPF).
  invoiceWithholdingBasis: text("invoiceWithholdingBasis").notNull().default("registration"),
  // Nóminas: accrual (devengo mensual, por defecto) | payment (fecha de pago del líquido).
  payrollWithholdingBasis: text("payrollWithholdingBasis").notNull().default("accrual"),
  // Modelos que el usuario quiere ver en el calendario aunque no haya datos (190, 180, 123, 193).
  enabledModels: jsonb("enabledModels").$type<string[]>().notNull().default([]),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("payroll_settings_invoice_basis_valid", sql`${table.invoiceWithholdingBasis} IN ('registration', 'payment')`),
  check("payroll_settings_payroll_basis_valid", sql`${table.payrollWithholdingBasis} IN ('accrual', 'payment')`),
]);

export const bankTransaction = pgTable("bank_transaction", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // no action (comprobado al final de la sentencia): una cuenta con movimientos no se puede borrar
  // sola (se archiva), pero el borrado en cascada de la empresa completa sigue funcionando.
  bankAccountId: text("bankAccountId").notNull().references(() => bankAccount.id, { onDelete: "no action" }),
  postedAt: timestamp("postedAt", { withTimezone: true, mode: "date" }).notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  description: text("description").notNull(),
  reconciliationStatus: reconciliationStatusEnum("reconciliationStatus").notNull().default("PENDING"),
  matchedInvoicePaymentId: text("matchedInvoicePaymentId").references(() => invoicePayment.id, { onDelete: "set null" }),
  matchedSupplierPaymentId: text("matchedSupplierPaymentId").references(() => supplierInvoicePayment.id, { onDelete: "set null" }),
  reconciledAt: timestamp("reconciledAt", { withTimezone: true, mode: "date" }),
  // Datos del extracto (importación CSV/Excel/Norma 43): fecha valor, saldo tras el movimiento y referencia.
  valueDate: timestamp("valueDate", { withTimezone: true, mode: "date" }),
  balanceAfter: numeric("balanceAfter", { precision: 14, scale: 2 }),
  reference: text("reference"),
  // MANUAL | CSV | XLSX | NORMA43 | PSD2 (null = registros anteriores a la importación con asistente).
  // Con PSD2 `reference` guarda el transactionId del banco (clave de deduplicación).
  importSource: text("importSource"),
  // Cómo se resolvió al conciliar: PAYMENT (cobros/pagos), ACCOUNT (asignado a cuenta) o MIXED.
  resolution: text("resolution"),
}, (table) => [
  index("bank_transaction_account_date_idx").on(table.bankAccountId, table.postedAt),
  // Movimientos pendientes de conciliar (panel "Qué hacer hoy", filtro de la lista, auto-conciliación).
  index("bank_transaction_account_status_idx").on(table.bankAccountId, table.reconciliationStatus),
  check("bank_transaction_resolution_valid", sql`${table.resolution} IS NULL OR ${table.resolution} IN ('PAYMENT', 'ACCOUNT', 'MIXED')`),
  check("bank_transaction_import_source_valid", sql`${table.importSource} IS NULL OR ${table.importSource} IN ('MANUAL', 'CSV', 'XLSX', 'NORMA43', 'PSD2')`),
]);

export const tax = pgTable("tax", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  rate: numeric("rate", { precision: 6, scale: 3 }).notNull(),
  kind: text("kind").notNull().default("VAT"),
  operation: text("operation").notNull().default("ADD"),
  isDefault: boolean("isDefault").notNull().default(false),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("tax_company_name_unique").on(table.companyId, table.name),
  index("tax_company_active_idx").on(table.companyId, table.isActive),
  check("tax_rate_nonnegative", sql`${table.rate} >= 0`),
  check("tax_kind_valid", sql`${table.kind} IN ('VAT', 'SURCHARGE', 'WITHHOLDING', 'OTHER')`),
  check("tax_operation_valid", sql`${table.operation} IN ('ADD', 'SUBTRACT')`),
]);

/** Foto de un modelo presentado; `summary` es el resumen calculado en ese momento (ver `@/server/fiscal/snapshot`). */
export type FiscalReportSnapshot = {
  version: number;
  takenAt: string;
  summary: Record<string, unknown>;
};

export const fiscalReport = pgTable(
  "fiscal_report",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    period: text("period").notNull(),
    status: fiscalReportStatusEnum("status").notNull().default("DRAFT"),
    filedAt: timestamp("filedAt", { withTimezone: true, mode: "date" }),
    // Presentación en la sede de la AEAT: número de justificante (13 dígitos) y, si hubo pago, NRC del banco.
    filingReceiptNumber: text("filingReceiptNumber"),
    paymentNrc: text("paymentNrc"),
    // Foto de lo presentado (casillas, totales y terceros) tomada al marcar el modelo como presentado.
    // La vista de un modelo presentado enseña esta foto, no el cálculo en vivo. null = sin foto
    // (borradores y presentaciones anteriores a esta columna).
    filedSnapshot: jsonb("filedSnapshot").$type<FiscalReportSnapshot>(),
    filedSnapshotAt: timestamp("filedSnapshotAt", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("fiscal_report_company_code_period_unique").on(table.companyId, table.code, table.period)],
);

/**
 * Impuesto sobre Sociedades (Ley 27/2014). Lo que decide el usuario en la liquidación de un
 * ejercicio; los saldos contables se leen del libro en cada cálculo. Importes en céntimos.
 */
export type CorporateTaxReturnInputs = {
  /** general | micro | reduced | newCompany | custom (ver `@/server/corporate-tax/rates`). */
  regime: string;
  customRatePct: number | null;
  /** Cifra de negocios del periodo anterior indicada a mano; null = la del libro. */
  priorYearRevenueCents: number | null;
  adjustments: Array<{ id: string; kind: string; concept: string; sign: "increase" | "decrease"; amountCents: number; nature: "permanent" | "temporaryOrigin" | "temporaryReversal" }>;
  capitalizationReserveCents: number;
  /** null = compensar el máximo de bases negativas que permita la ley. */
  lossCompensationCents: number | null;
  levelingReductionCents: number;
  levelingAdditionCents: number;
  credits: Array<{ id: string; concept: string; amountCents: number }>;
  /** null = saldo de la cuenta 473 y pagos fraccionados registrados en el programa. */
  withholdingsOverrideCents: number | null;
  installmentsOverrideCents: number | null;
  /** Registrar el crédito fiscal por bases negativas (4745) en el asiento del impuesto. Ausente = no. */
  recognizeLossCredit?: boolean;
};

/** Liquidación del modelo 200 de un ejercicio: datos, asiento del impuesto y foto de lo presentado. */
export const corporateTaxReturn = pgTable("corporate_tax_return", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  fiscalYearId: text("fiscalYearId").notNull().references(() => fiscalYear.id, { onDelete: "cascade" }),
  inputs: jsonb("inputs").$type<CorporateTaxReturnInputs>().notNull(),
  // draft | filed (presentado en Sociedades WEB; el programa no presenta).
  status: text("status").notNull().default("draft"),
  filedAt: timestamp("filedAt", { withTimezone: true, mode: "date" }),
  filingReceiptNumber: text("filingReceiptNumber"),
  // Liquidación completa en el momento de marcarla como presentada (de ahí salen las bases negativas a compensar).
  filedSnapshot: jsonb("filedSnapshot").$type<Record<string, unknown>>(),
  // Asiento del impuesto en vigor (null = sin contabilizar) y los importes con los que se hizo.
  journalEntryId: text("journalEntryId").references(() => journalEntry.id, { onDelete: "set null" }),
  postedAt: timestamp("postedAt", { withTimezone: true, mode: "date" }),
  postedSnapshot: jsonb("postedSnapshot").$type<Record<string, number>>(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("corporate_tax_return_company_year_unique").on(table.companyId, table.fiscalYearId),
  index("corporate_tax_return_entry_idx").on(table.journalEntryId),
  check("corporate_tax_return_status_valid", sql`${table.status} IN ('draft', 'filed')`),
]);

/** Bases imponibles negativas anteriores al uso del programa, por ejercicio de origen (art. 26). */
export const corporateTaxLoss = pgTable("corporate_tax_loss", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  originYear: integer("originYear").notNull(),
  // Importe pendiente de compensar al empezar a usar el programa.
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("corporate_tax_loss_company_year_unique").on(table.companyId, table.originYear),
  check("corporate_tax_loss_valid", sql`${table.amount} > 0 AND ${table.originYear} BETWEEN 1990 AND 2100`),
]);

/** Pago fraccionado (modelo 202) de un ejercicio: periodo 1P, 2P o 3P, modalidad, importe y asiento del pago. */
export const corporateTaxInstallment = pgTable("corporate_tax_installment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // Ejercicio a cuenta del cual se ingresa.
  fiscalYearId: text("fiscalYearId").notNull().references(() => fiscalYear.id, { onDelete: "cascade" }),
  period: text("period").notNull(),
  // quota (art. 40.2) | base (art. 40.3).
  method: text("method").notNull().default("quota"),
  // Datos introducidos por el usuario (ajustes del periodo, bonificaciones, base indicada a mano…), en céntimos.
  inputs: jsonb("inputs").$type<Record<string, number | null>>().notNull(),
  // Importe a ingresar según el último cálculo guardado, y su desglose.
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull().default("0"),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>(),
  status: text("status").notNull().default("draft"),
  filedAt: timestamp("filedAt", { withTimezone: true, mode: "date" }),
  filingReceiptNumber: text("filingReceiptNumber"),
  // Pago contabilizado: (473) a banco.
  paidAt: date("paidAt", { mode: "string" }),
  paidAmount: numeric("paidAmount", { precision: 14, scale: 2 }),
  journalEntryId: text("journalEntryId").references(() => journalEntry.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("corporate_tax_installment_company_year_period_unique").on(table.companyId, table.fiscalYearId, table.period),
  index("corporate_tax_installment_entry_idx").on(table.journalEntryId),
  check("corporate_tax_installment_period_valid", sql`${table.period} IN ('1P', '2P', '3P')`),
  check("corporate_tax_installment_method_valid", sql`${table.method} IN ('quota', 'base')`),
  check("corporate_tax_installment_status_valid", sql`${table.status} IN ('draft', 'filed')`),
  check("corporate_tax_installment_amount_valid", sql`${table.amount} >= 0`),
]);

/** Recordatorios informativos de la sociedad en el calendario fiscal (modelo 232, libros y cuentas anuales). */
export const corporateTaxSettings = pgTable("corporate_tax_settings", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  remindRelatedParties: boolean("remindRelatedParties").notNull().default(false),
  remindBooks: boolean("remindBooks").notNull().default(true),
  remindAnnualAccounts: boolean("remindAnnualAccounts").notNull().default(true),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const kpiSnapshot = pgTable("kpi_snapshot", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  metricKey: text("metricKey").notNull(),
  metricValue: numeric("metricValue", { precision: 18, scale: 4 }).notNull(),
  capturedAt: timestamp("capturedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("kpi_snapshot_company_idx").on(table.companyId)]);

export const subscription = pgTable(
  "subscription",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
    plan: text("plan").notNull(),
    status: text("status").notNull().default("ACTIVE"),
    currentPeriodEndsAt: timestamp("currentPeriodEndsAt", { withTimezone: true, mode: "date" }),
    stripeCustomerId: text("stripeCustomerId"),
    stripeSubscriptionId: text("stripeSubscriptionId").unique(),
    cancelAtPeriodEnd: boolean("cancelAtPeriodEnd").notNull().default(false),
    /** `created` del último evento de Stripe aplicado; descarta eventos que llegan desordenados. */
    lastStripeEventAt: timestamp("lastStripeEventAt", { withTimezone: true, mode: "date" }),
    /** Módulos contratados además del plan base (ids de `src/modules/registry.ts`). */
    addons: jsonb("addons").$type<string[]>().notNull().default([]),
    /** Desde cuándo está impagada: pasado el periodo de gracia, la cuenta queda en solo lectura. */
    pastDueSince: timestamp("pastDueSince", { withTimezone: true, mode: "date" }),
    /**
     * Suscripción mensual de los módulos. El plan base es anual y Stripe no mezcla periodos en una
     * suscripción, así que los módulos van en otra. null en las suscripciones antiguas (plan y
     * módulos mensuales en la misma) o sin módulos.
     */
    stripeModulesSubscriptionId: text("stripeModulesSubscriptionId").unique(),
    /** Estado de Stripe de la suscripción de módulos (ACTIVE, INCOMPLETE, PAST_DUE…). */
    modulesStatus: text("modulesStatus"),
    /** `created` del último evento de la suscripción de módulos (orden independiente del plan). */
    modulesLastStripeEventAt: timestamp("modulesLastStripeEventAt", { withTimezone: true, mode: "date" }),
  },
  (table) => [unique("subscription_tenant_unique").on(table.tenantId), index("subscription_customer_idx").on(table.stripeCustomerId)],
);

/**
 * Plan personalizado de un espacio, pactado con la plataforma: un precio cerrado (al mes o al año)
 * que incluye el plan base y los módulos elegidos. Sustituye al plan base y a los módulos sueltos.
 * - billing «stripe»: se cobra con una suscripción de Stripe con un precio propio del espacio
 *   (código `custom:<tenantId>`); los módulos de la suscripción salen de aquí.
 * - billing «manual»: se cobra fuera (transferencia); la cuenta está activa hasta `paidUntil`, que
 *   la plataforma alarga al registrar cada pago.
 */
export const customPlan = pgTable("custom_plan", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }).unique(),
  name: text("name").notNull(),
  /** Importe por periodo, en céntimos, IVA no incluido. */
  amountCents: integer("amountCents").notNull(),
  /** month | year */
  interval: text("interval").notNull(),
  /** Módulos opcionales incluidos (ids de `src/modules/registry.ts`). */
  modules: jsonb("modules").$type<string[]>().notNull().default([]),
  /** stripe | manual */
  billing: text("billing").notNull(),
  /** Cobro manual: activo hasta esta fecha. */
  paidUntil: timestamp("paidUntil", { withTimezone: true, mode: "date" }),
  /** Nota interna de la plataforma (no la ve el cliente). */
  internalNotes: text("internalNotes"),
  /** Importe y periodo del precio de Stripe que lleva ahora su suscripción (lo apunta el webhook). */
  appliedAmountCents: integer("appliedAmountCents"),
  appliedInterval: text("appliedInterval"),
  createdByUserId: text("createdByUserId"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/**
 * Productos y precios de Stripe creados por la aplicación a partir del catálogo en código
 * (`src/lib/billing/catalog.ts`): un precio por concepto e importe. Si cambia el importe se crea
 * otro precio; las suscripciones antiguas conservan el suyo hasta que se cambien.
 */
export const billingPrice = pgTable("billing_price", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  /** «base», «module:pos», «ocr:100»… */
  code: text("code").notNull(),
  amountCents: integer("amountCents").notNull(),
  currency: text("currency").notNull().default("eur"),
  /** month para suscripciones; null para pagos únicos (packs de créditos). */
  interval: text("interval"),
  stripeProductId: text("stripeProductId").notNull(),
  stripePriceId: text("stripePriceId").notNull().unique(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("billing_price_code_amount_unique").on(table.code, table.amountCents, table.currency, table.interval)]);

/**
 * Créditos de lectura de facturas con IA (OCR): libro de movimientos por espacio. El saldo es la
 * suma de `delta`. Compras de packs y créditos de prueba suman; cada lectura resta según su coste
 * real en la API (tokens de entrada y salida), que queda guardado para ajustar los precios.
 */
export const ocrCreditLedger = pgTable("ocr_credit_ledger", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  companyId: text("companyId").references(() => company.id, { onDelete: "set null" }),
  /** TRIAL | PURCHASE | USAGE | ADJUSTMENT | REFUND */
  kind: text("kind").notNull(),
  delta: integer("delta").notNull(),
  description: text("description").notNull(),
  ocrJobId: text("ocrJobId"),
  /** Compra: sesión de pago de Stripe (idempotencia del webhook). */
  stripeCheckoutSessionId: text("stripeCheckoutSessionId").unique(),
  model: text("model"),
  inputTokens: integer("inputTokens"),
  cachedInputTokens: integer("cachedInputTokens"),
  outputTokens: integer("outputTokens"),
  /** Coste real en la API, en millonésimas de dólar. */
  costMicroUsd: integer("costMicroUsd"),
  actorUserId: text("actorUserId"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("ocr_credit_ledger_tenant_idx").on(table.tenantId, table.createdAt),
  unique("ocr_credit_ledger_job_usage_unique").on(table.ocrJobId, table.kind),
]);

/** Idempotencia del webhook de Stripe: un evento (`evt_…`) se procesa una sola vez. */
export const processedStripeEvent = pgTable("processed_stripe_event", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  stripeCreatedAt: timestamp("stripeCreatedAt", { withTimezone: true, mode: "date" }).notNull(),
  processedAt: timestamp("processedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const tenantSecurityPolicy = pgTable(
  "tenant_security_policy",
  {
    id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
    tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
    sessionTimeoutMinutes: integer("sessionTimeoutMinutes"),
    requireTwoFactor: boolean("requireTwoFactor"),
    apiKeyRotationDays: integer("apiKeyRotationDays"),
    allowedDomains: text("allowedDomains"),
    allowedIpNotes: text("allowedIpNotes"),
    createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [unique("tenant_security_policy_tenant_unique").on(table.tenantId), index("tenant_security_policy_tenant_idx").on(table.tenantId)],
);

export const apiKey = pgTable("api_key", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  companyId: text("companyId").references(() => company.id, { onDelete: "cascade" }),
  keyPrefix: text("keyPrefix"),
  keyHash: text("keyHash").notNull(),
  name: text("name").notNull(),
  scopes: text("scopes").notNull().default('["customer.read","supplier.read","invoice.read"]'),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  revokedAt: timestamp("revokedAt", { withTimezone: true, mode: "date" }),
  lastUsedAt: timestamp("lastUsedAt", { withTimezone: true, mode: "date" }),
  // Quién la creó: si deja el equipo, sus claves se revocan.
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
}, (table) => [unique("api_key_prefix_unique").on(table.keyPrefix), index("api_key_tenant_idx").on(table.tenantId)]);

export const invitation = pgTable("invitation", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: membershipRoleEnum("role").notNull().default("MEMBER"),
  token: text("token").notNull().unique(),
  // Quién invitó (se muestra en el email y en la página de aceptación).
  invitedByUserId: text("invitedByUserId").references(() => user.id, { onDelete: "set null" }),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  acceptedAt: timestamp("acceptedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const plan = pgTable("plan", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  stripePriceId: text("stripePriceId"),
  limits: text("limits"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export const payment = pgTable("payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  paymentMethodId: text("paymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  postedAt: timestamp("postedAt", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("payment_company_number_unique").on(table.companyId, table.number), index("payment_company_invoice_date_idx").on(table.companyId, table.invoiceId, table.postedAt), check("payment_amount_positive", sql`${table.amount} > 0`)]);

export const supplierPayment = pgTable("supplier_payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  number: text("number").notNull(),
  supplierPartnerId: text("supplierPartnerId").notNull().references(() => partner.id, { onDelete: "restrict" }),
  supplierInvoiceId: text("supplierInvoiceId").references(() => supplierInvoice.id, { onDelete: "set null" }),
  paymentMethodId: text("paymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  reference: text("reference"),
  notes: text("notes"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  postedAt: timestamp("postedAt", { withTimezone: true, mode: "date" }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("supplier_payment_company_number_unique").on(table.companyId, table.number),
  index("supplier_payment_company_supplier_date_idx").on(table.companyId, table.supplierPartnerId, table.postedAt),
  index("supplier_payment_company_invoice_date_idx").on(table.companyId, table.supplierInvoiceId, table.postedAt),
  check("supplier_payment_amount_positive", sql`${table.amount} > 0`),
]);

export const supplierInvoicePayment = pgTable("supplier_invoice_payment", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  supplierInvoiceId: text("supplierInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "cascade" }),
  supplierPaymentId: text("supplierPaymentId").notNull().references(() => supplierPayment.id, { onDelete: "cascade" }),
  amountApplied: numeric("amountApplied", { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("supplier_invoice_payment_invoice_idx").on(table.companyId, table.supplierInvoiceId), check("supplier_invoice_payment_amount_positive", sql`${table.amountApplied} > 0`)]);

/**
 * Aplicación de un abono de proveedor (rectificativa de total negativo):
 * - con `supplierInvoiceId`: compensa esa factura (lo pendiente = total − pagos − abonos aplicados).
 *   No genera asiento: los dos documentos ya están en la subcuenta 400/410 del proveedor.
 * - sin `supplierInvoiceId`: el proveedor devolvió el dinero por banco (asiento banco a 400/410 con
 *   `sourceType = 'supplierCreditRefund'` y `sourceId` = id de esta fila).
 * Lo que queda sin aplicar del abono es el saldo a favor frente al proveedor.
 */
export const supplierCreditApplication = pgTable("supplier_credit_application", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  creditInvoiceId: text("creditInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "cascade" }),
  supplierInvoiceId: text("supplierInvoiceId").references(() => supplierInvoice.id, { onDelete: "cascade" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  appliedAt: timestamp("appliedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  // Solo en devoluciones por banco.
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  reference: text("reference"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("supplier_credit_application_credit_idx").on(table.companyId, table.creditInvoiceId),
  index("supplier_credit_application_invoice_idx").on(table.supplierInvoiceId),
  check("supplier_credit_application_amount_positive", sql`${table.amount} > 0`),
  check("supplier_credit_application_distinct", sql`${table.supplierInvoiceId} IS NULL OR ${table.supplierInvoiceId} <> ${table.creditInvoiceId}`),
]);

/**
 * VeriFactu (RD 1007/2023 y Orden HAC/1177/2024): registros de facturación de alta y anulación.
 * Cadena de huellas por empresa emisora, estrictamente secuencial (`sequence`) y sin bifurcaciones
 * (único por registro anterior). Los campos que intervienen en la huella son inmutables: lo
 * garantiza el trigger `verifactu_record_immutable` (ver `src/server/verifactu/sql.ts`).
 */
export const verifactuRecord = pgTable("verifactu_record", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "restrict" }),
  // ALTA (registro de facturación de alta) o ANULACION.
  recordType: text("recordType").notNull(),
  // VERIFACTU (remisión a la AEAT) o NO_VERIFACTU (conservación local).
  mode: text("mode").notNull(),
  // Entorno de la AEAT en el que nace el registro ('production' | 'test'). Forma parte de su
  // identidad: de él salen el punto de acceso del envío y la URL del QR, y cada entorno tiene su cadena.
  environment: text("environment").notNull(),
  sequence: integer("sequence").notNull(),
  issuerTaxId: text("issuerTaxId").notNull(),
  issuerName: text("issuerName").notNull(),
  invoiceNumber: text("invoiceNumber").notNull(),
  // Fecha de expedición en formato AEAT dd-mm-aaaa (tal y como entra en la huella).
  invoiceIssueDate: text("invoiceIssueDate").notNull(),
  // F1, F2, R1–R5 (solo altas).
  invoiceTypeCode: text("invoiceTypeCode"),
  // S (sustitución) o I (diferencias), solo rectificativas.
  rectificationKind: text("rectificationKind"),
  rectifiedInvoices: jsonb("rectifiedInvoices").$type<Array<{ issuerTaxId: string; invoiceNumber: string; invoiceIssueDate: string }>>(),
  // FacturasSustituidas: simplificadas a las que sustituye una F3 (canje).
  substitutedInvoices: jsonb("substitutedInvoices").$type<Array<{ issuerTaxId: string; invoiceNumber: string; invoiceIssueDate: string }>>(),
  // FacturaSimplificadaArt7273: "S" si es una simplificada que identifica al destinatario; null si no.
  simplifiedArt7273: text("simplifiedArt7273"),
  // Subsanación de un registro anterior de la misma factura: "S" o null (alta normal).
  subsanacion: text("subsanacion"),
  // "X" (el alta anterior fue rechazada: la factura no consta en la AEAT), "S" (la subsanación anterior fue rechazada) o null.
  rechazoPrevio: text("rechazoPrevio"),
  // FechaOperacion (dd-mm-aaaa) si es distinta de la de expedición.
  operationDate: text("operationDate"),
  description: text("description"),
  recipient: jsonb("recipient").$type<{ name: string; taxId: string | null; countryCode: string | null; idType: string | null } | null>(),
  breakdown: jsonb("breakdown").$type<Array<Record<string, string>>>(),
  // CuotaTotal e ImporteTotal con 2 decimales y punto (texto exacto usado en la huella).
  taxAmount: text("taxAmount"),
  totalAmount: text("totalAmount"),
  previousRecordId: text("previousRecordId").references((): AnyPgColumn => verifactuRecord.id, { onDelete: "restrict" }),
  previousIssuerTaxId: text("previousIssuerTaxId"),
  previousInvoiceNumber: text("previousInvoiceNumber"),
  previousInvoiceIssueDate: text("previousInvoiceIssueDate"),
  previousHash: text("previousHash"),
  hash: text("hash").notNull(),
  // FechaHoraHusoGenRegistro exacta (ISO 8601 con huso) usada en la huella.
  generatedAtText: text("generatedAtText").notNull(),
  generatedAt: timestamp("generatedAt", { withTimezone: true, mode: "date" }).notNull(),
  systemInfo: jsonb("systemInfo").$type<Record<string, string>>().notNull(),
  // PENDING_SEND, SENT, ACCEPTED, ACCEPTED_WITH_ERRORS, REJECTED, NOT_REQUIRED.
  status: text("status").notNull(),
  sendAttempts: integer("sendAttempts").notNull().default(0),
  nextAttemptAt: timestamp("nextAttemptAt", { withTimezone: true, mode: "date" }),
  lastAttemptAt: timestamp("lastAttemptAt", { withTimezone: true, mode: "date" }),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "date" }),
  aeatCsv: text("aeatCsv"),
  aeatErrorCode: text("aeatErrorCode"),
  aeatErrorMessage: text("aeatErrorMessage"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("verifactu_record_company_env_sequence_unique").on(table.companyId, table.environment, table.sequence),
  // Sin bifurcaciones: cada registro solo puede tener un sucesor y solo hay un primer registro por entorno.
  uniqueIndex("verifactu_record_company_previous_unique").on(table.companyId, table.previousRecordId).where(sql`${table.previousRecordId} IS NOT NULL`),
  uniqueIndex("verifactu_record_company_env_first_unique").on(table.companyId, table.environment).where(sql`${table.previousRecordId} IS NULL`),
  index("verifactu_record_invoice_idx").on(table.invoiceId),
  index("verifactu_record_status_idx").on(table.status, table.nextAttemptAt),
  check("verifactu_record_type_valid", sql`${table.recordType} IN ('ALTA', 'ANULACION')`),
  check("verifactu_record_mode_valid", sql`${table.mode} IN ('VERIFACTU', 'NO_VERIFACTU')`),
  check("verifactu_record_environment_valid", sql`${table.environment} IN ('production', 'test')`),
  check("verifactu_record_status_valid", sql`${table.status} IN ('PENDING_SEND', 'SENT', 'ACCEPTED', 'ACCEPTED_WITH_ERRORS', 'REJECTED', 'NOT_REQUIRED')`),
  check("verifactu_record_hash_format", sql`${table.hash} ~ '^[0-9A-F]{64}$'`),
  check("verifactu_record_subsanacion_valid", sql`${table.subsanacion} IS NULL OR ${table.subsanacion} = 'S'`),
  check("verifactu_record_rechazo_valid", sql`${table.rechazoPrevio} IS NULL OR ${table.rechazoPrevio} IN ('S', 'X')`),
  check("verifactu_record_chain_link", sql`(${table.sequence} = 1 AND ${table.previousRecordId} IS NULL AND ${table.previousHash} IS NULL) OR (${table.sequence} > 1 AND ${table.previousRecordId} IS NOT NULL AND ${table.previousHash} IS NOT NULL)`),
]);

/**
 * Certificado electrónico (.p12/.pfx) con el que una empresa remite sus registros a la AEAT.
 * El fichero y su contraseña van cifrados (AES-256-GCM, `secret-box`). Sin certificado propio se
 * usa el del sistema (colaboración social o apoderamiento), si está configurado.
 */
export const verifactuCertificate = pgTable("verifactu_certificate", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  pfxEncrypted: text("pfxEncrypted").notNull(),
  passphraseEncrypted: text("passphraseEncrypted").notNull(),
  fileName: text("fileName"),
  subject: text("subject"),
  validTo: timestamp("validTo", { withTimezone: true, mode: "date" }),
  // Certificado de sello electrónico: la AEAT tiene para ellos un punto de acceso propio (www10 / prewww10).
  isSeal: boolean("isSeal").notNull().default(false),
  uploadedByUserId: text("uploadedByUserId"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/**
 * Histórico de declaraciones responsables del productor (art. 15 Orden HAC/1177/2024), una por
 * versión del sistema: la primera vez que se muestra una versión nueva se guarda el texto emitido
 * y su fecha. Es del sistema, no de cada empresa: la declaración es la misma para todas.
 */
export const verifactuDeclaration = pgTable("verifactu_declaration", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  // Identificador completo de la versión (letra c de la declaración).
  version: text("version").notNull(),
  title: text("title").notNull(),
  // Apartados a) … l) tal como se emitieron: texto que describe el dato y dato.
  rows: jsonb("rows").$type<Array<{ label: string; value: string }>>().notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("verifactu_declaration_version_unique").on(table.version),
]);

/**
 * Cabeza de la cadena VeriFactu de cada empresa y entorno (producción y pruebas nunca comparten
 * cadena): se bloquea (FOR UPDATE) para encadenar sin bifurcaciones. Guarda también el control de
 * flujo de la AEAT (art. 16.2 de la Orden HAC/1177/2024): cuándo fue el último envío y cuántos
 * segundos pidió esperar antes del siguiente.
 */
export const verifactuChainHead = pgTable("verifactu_chain_head", {
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  environment: text("environment").notNull(),
  lastRecordId: text("lastRecordId").references((): AnyPgColumn => verifactuRecord.id, { onDelete: "restrict" }),
  lastSequence: integer("lastSequence").notNull().default(0),
  lastHash: text("lastHash"),
  lastEventSequence: integer("lastEventSequence").notNull().default(0),
  lastEventHash: text("lastEventHash"),
  lastSubmissionAt: timestamp("lastSubmissionAt", { withTimezone: true, mode: "date" }),
  waitSeconds: integer("waitSeconds"),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  primaryKey({ columns: [table.companyId, table.environment] }),
  check("verifactu_chain_head_environment_valid", sql`${table.environment} IN ('production', 'test')`),
]);

/** Registro de eventos del sistema informático de facturación (arranque, anomalías, exportaciones…), encadenado. */
export const verifactuEvent = pgTable("verifactu_event", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // El registro de eventos va con la cadena: uno por empresa y entorno.
  environment: text("environment").notNull(),
  sequence: integer("sequence").notNull(),
  eventType: text("eventType").notNull(),
  description: text("description").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>(),
  actorUserId: text("actorUserId"),
  previousHash: text("previousHash"),
  hash: text("hash").notNull(),
  generatedAtText: text("generatedAtText").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("verifactu_event_company_env_sequence_unique").on(table.companyId, table.environment, table.sequence),
  check("verifactu_event_environment_valid", sql`${table.environment} IN ('production', 'test')`),
  index("verifactu_event_company_created_idx").on(table.companyId, table.createdAt),
  check("verifactu_event_hash_format", sql`${table.hash} ~ '^[0-9A-F]{64}$'`),
]);

/**
 * SII (Suministro Inmediato de Información, art. 62.6 RIVA): ajustes por empresa. Solo tiene fila
 * la empresa con `company_settings.siiEnabled` que ya ha pasado por la bandeja de salida.
 */
export const siiSettings = pgTable("sii_settings", {
  companyId: text("companyId").primaryKey().references(() => company.id, { onDelete: "cascade" }),
  // Se suministran las facturas expedidas con fecha de expedición >= esta y las recibidas con fecha
  // de registro >= esta. Por defecto, el 1 de enero del año en que se activa.
  since: timestamp("since", { withTimezone: true, mode: "date" }).notNull(),
  lastDetectionAt: timestamp("lastDetectionAt", { withTimezone: true, mode: "date" }),
  // Régimen especial del criterio de caja: las operaciones desde esta fecha llevan la clave 07.
  // null si la empresa no está en el régimen (o aún no ha pasado por la bandeja estando en él).
  cashAccountingSince: timestamp("cashAccountingSince", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/**
 * Bandeja de salida del SII: un registro por cada comunicación a la AEAT (alta A0, modificación A1
 * o baja). El historial se conserva: el registro vigente de un origen es el último. `sourceId` va
 * sin clave ajena a propósito, para no condicionar el borrado en los módulos de origen. Según el
 * libro es: el id de la factura emitida (`invoice`, ISSUED) o recibida (`supplier_invoice`,
 * RECEIVED); el id de la aplicación del cobro (`invoice_payment`, ISSUED_COLLECTIONS) o del pago
 * (`supplier_invoice_payment`, RECEIVED_PAYMENTS), o «<factura>:abono|propio|limite» en los
 * movimientos que no son un cobro o pago; y «<línea de la factura recibida>:<ejercicio>» en el
 * libro de bienes de inversión (INVESTMENT_GOODS).
 */
export const siiRecord = pgTable("sii_record", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // ISSUED (facturas expedidas), RECEIVED (recibidas), ISSUED_COLLECTIONS (cobros del criterio de
  // caja), RECEIVED_PAYMENTS (pagos del criterio de caja) o INVESTMENT_GOODS (bienes de inversión).
  book: text("book").notNull(),
  sourceId: text("sourceId").notNull(),
  // A0 (alta), A1 (modificación) o BAJA.
  operation: text("operation").notNull(),
  // Entorno de la AEAT en el que nace el registro: decide el punto de acceso y no se mezcla con el otro.
  environment: text("environment").notNull(),
  // PENDING, SENT (enviado sin respuesta concluyente), ACCEPTED, ACCEPTED_WITH_ERRORS, REJECTED.
  status: text("status").notNull().default("PENDING"),
  fiscalYear: text("fiscalYear").notNull(),
  period: text("period").notNull(),
  invoiceNumber: text("invoiceNumber").notNull(),
  // Fecha de expedición en formato AEAT dd-mm-aaaa.
  invoiceDate: text("invoiceDate").notNull(),
  invoiceTypeCode: text("invoiceTypeCode"),
  counterpartyName: text("counterpartyName"),
  totalAmount: text("totalAmount"),
  // Contenido suministrado (campos del esquema del SII) y su huella, para detectar modificaciones.
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  contentHash: text("contentHash").notNull(),
  // Último día del plazo legal (AAAA-MM-DD, fecha civil); null en modificaciones y bajas.
  dueDate: text("dueDate"),
  // Motivo por el que no se puede enviar todavía (falta el NIF, el DUA…); null = se puede enviar.
  blockedReason: text("blockedReason"),
  attempts: integer("attempts").notNull().default(0),
  nextAttemptAt: timestamp("nextAttemptAt", { withTimezone: true, mode: "date" }),
  lastAttemptAt: timestamp("lastAttemptAt", { withTimezone: true, mode: "date" }),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "date" }),
  aeatCsv: text("aeatCsv"),
  aeatErrorCode: text("aeatErrorCode"),
  aeatErrorMessage: text("aeatErrorMessage"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  // Una factura solo puede tener una comunicación pendiente a la vez (por entorno).
  uniqueIndex("sii_record_pending_unique").on(table.companyId, table.environment, table.book, table.sourceId).where(sql`${table.status} = 'PENDING'`),
  index("sii_record_source_idx").on(table.companyId, table.book, table.sourceId, table.createdAt),
  index("sii_record_status_idx").on(table.status, table.nextAttemptAt),
  index("sii_record_company_created_idx").on(table.companyId, table.createdAt),
  check("sii_record_book_valid", sql`${table.book} IN ('ISSUED', 'RECEIVED', 'ISSUED_COLLECTIONS', 'RECEIVED_PAYMENTS', 'INVESTMENT_GOODS')`),
  check("sii_record_operation_valid", sql`${table.operation} IN ('A0', 'A1', 'BAJA')`),
  check("sii_record_environment_valid", sql`${table.environment} IN ('production', 'test')`),
  check("sii_record_status_valid", sql`${table.status} IN ('PENDING', 'SENT', 'ACCEPTED', 'ACCEPTED_WITH_ERRORS', 'REJECTED')`),
]);

/**
 * Tesorería · conciliación: cómo se ha aplicado un movimiento bancario. Un movimiento puede
 * repartirse entre varios cobros/pagos (existentes o creados desde la mesa de conciliación) y
 * cuentas contables ("Asignar a cuenta"). `amount` va en el sentido del movimiento: positivo
 * suma al movimiento; negativo resta (p. ej. una comisión descontada de un cobro).
 */
export const bankTransactionAllocation = pgTable("bank_transaction_allocation", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  bankTransactionId: text("bankTransactionId").notNull().references(() => bankTransaction.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  invoicePaymentId: text("invoicePaymentId").references(() => invoicePayment.id, { onDelete: "set null" }),
  paymentId: text("paymentId").references(() => payment.id, { onDelete: "set null" }),
  supplierInvoicePaymentId: text("supplierInvoicePaymentId").references(() => supplierInvoicePayment.id, { onDelete: "set null" }),
  supplierPaymentId: text("supplierPaymentId").references(() => supplierPayment.id, { onDelete: "set null" }),
  accountId: text("accountId").references(() => accountChart.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  // El cobro/pago se creó al conciliar: deshacer lo elimina (si no, solo se desvincula).
  createdPayment: boolean("createdPayment").notNull().default(false),
  ruleId: text("ruleId").references((): AnyPgColumn => bankReconciliationRule.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("bank_transaction_allocation_transaction_idx").on(table.bankTransactionId),
  index("bank_transaction_allocation_invoice_payment_idx").on(table.companyId, table.invoicePaymentId),
  index("bank_transaction_allocation_supplier_payment_idx").on(table.companyId, table.supplierInvoicePaymentId),
  check("bank_transaction_allocation_kind_valid", sql`${table.kind} IN ('CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'ACCOUNT')`),
  check("bank_transaction_allocation_amount_nonzero", sql`${table.amount} <> 0`),
]);

/** Reglas de conciliación: "concepto contiene X [e importe entre A y B] → cuenta / contrapartida". */
export const bankReconciliationRule = pgTable("bank_reconciliation_rule", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  conceptContains: text("conceptContains").notNull(),
  // ANY | IN (solo ingresos) | OUT (solo cargos).
  direction: text("direction").notNull().default("ANY"),
  minAmount: numeric("minAmount", { precision: 12, scale: 2 }),
  maxAmount: numeric("maxAmount", { precision: 12, scale: 2 }),
  accountId: text("accountId").references(() => accountChart.id, { onDelete: "cascade" }),
  partnerId: text("partnerId").references(() => partner.id, { onDelete: "cascade" }),
  // Aplicar sin preguntar al importar extractos (solo reglas de cuenta).
  autoApply: boolean("autoApply").notNull().default(false),
  isActive: boolean("isActive").notNull().default(true),
  timesApplied: integer("timesApplied").notNull().default(0),
  lastAppliedAt: timestamp("lastAppliedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("bank_reconciliation_rule_company_idx").on(table.companyId, table.isActive),
  check("bank_reconciliation_rule_direction_valid", sql`${table.direction} IN ('ANY', 'IN', 'OUT')`),
  check("bank_reconciliation_rule_target", sql`${table.accountId} IS NOT NULL OR ${table.partnerId} IS NOT NULL`),
]);

/** Cuentas bancarias de clientes/proveedores (IBAN del beneficiario de las remesas SEPA). */
export const partnerBankAccount = pgTable("partner_bank_account", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  partnerId: text("partnerId").notNull().references(() => partner.id, { onDelete: "cascade" }),
  iban: text("iban").notNull(),
  bic: text("bic"),
  isDefault: boolean("isDefault").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("partner_bank_account_company_partner_iban_unique").on(table.companyId, table.partnerId, table.iban),
  index("partner_bank_account_partner_idx").on(table.companyId, table.partnerId),
]);

/** Remesa SEPA de transferencias (pain.001.001.03) para pagar varias facturas de proveedor. */
export const sepaRemittance = pgTable("sepa_remittance", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  bankAccountId: text("bankAccountId").notNull().references(() => bankAccount.id, { onDelete: "restrict" }),
  // Identificador del mensaje (MsgId, máx. 35 caracteres).
  number: text("number").notNull(),
  // GENERATED (fichero creado) | CONFIRMED (enviada/cargada: pagos registrados) | CANCELLED.
  status: text("status").notNull().default("GENERATED"),
  executionDate: timestamp("executionDate", { withTimezone: true, mode: "date" }).notNull(),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull(),
  itemCount: integer("itemCount").notNull(),
  xml: text("xml").notNull(),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  confirmedAt: timestamp("confirmedAt", { withTimezone: true, mode: "date" }),
  cancelledAt: timestamp("cancelledAt", { withTimezone: true, mode: "date" }),
}, (table) => [
  unique("sepa_remittance_company_number_unique").on(table.companyId, table.number),
  index("sepa_remittance_company_status_idx").on(table.companyId, table.status),
  check("sepa_remittance_status_valid", sql`${table.status} IN ('GENERATED', 'CONFIRMED', 'CANCELLED')`),
]);

export const sepaRemittanceItem = pgTable("sepa_remittance_item", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  remittanceId: text("remittanceId").notNull().references(() => sepaRemittance.id, { onDelete: "cascade" }),
  supplierInvoiceId: text("supplierInvoiceId").notNull().references(() => supplierInvoice.id, { onDelete: "restrict" }),
  supplierPartnerId: text("supplierPartnerId").notNull().references(() => partner.id, { onDelete: "restrict" }),
  creditorName: text("creditorName").notNull(),
  creditorIban: text("creditorIban").notNull(),
  creditorBic: text("creditorBic"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  endToEndId: text("endToEndId").notNull(),
  remittanceInformation: text("remittanceInformation").notNull(),
  supplierPaymentId: text("supplierPaymentId").references(() => supplierPayment.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("sepa_remittance_item_remittance_idx").on(table.remittanceId),
  index("sepa_remittance_item_invoice_idx").on(table.companyId, table.supplierInvoiceId),
  check("sepa_remittance_item_amount_positive", sql`${table.amount} > 0`),
]);

/**
 * Mandato SEPA de adeudo directo (esquema CORE) firmado por un cliente. La secuencia del
 * siguiente adeudo se deduce de su historial: FRST (primer adeudo de un mandato recurrente),
 * RCUR (siguientes), OOFF (mandato de un solo uso) y FNAL (último adeudo, si se marca).
 */
export const sepaMandate = pgTable("sepa_mandate", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "cascade" }),
  // Referencia única del mandato (MndtId, máx. 35 caracteres).
  mandateReference: text("mandateReference").notNull(),
  signatureDate: timestamp("signatureDate", { withTimezone: true, mode: "date" }).notNull(),
  iban: text("iban").notNull(),
  bic: text("bic"),
  // RECURRENT (varios adeudos) | ONE_OFF (un único adeudo).
  mandateType: text("mandateType").notNull().default("RECURRENT"),
  // ACTIVE | REVOKED (revocado por el cliente, sustituido o ya usado si era de un solo uso).
  status: text("status").notNull().default("ACTIVE"),
  // Adeudos cobrados con este mandato (0 = el siguiente es FRST).
  collectionCount: integer("collectionCount").notNull().default(0),
  firstCollectionAt: timestamp("firstCollectionAt", { withTimezone: true, mode: "date" }),
  lastCollectionAt: timestamp("lastCollectionAt", { withTimezone: true, mode: "date" }),
  revokedAt: timestamp("revokedAt", { withTimezone: true, mode: "date" }),
  notes: text("notes"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("sepa_mandate_company_reference_unique").on(table.companyId, table.mandateReference),
  index("sepa_mandate_company_customer_idx").on(table.companyId, table.customerId, table.status),
  check("sepa_mandate_type_valid", sql`${table.mandateType} IN ('RECURRENT', 'ONE_OFF')`),
  check("sepa_mandate_status_valid", sql`${table.status} IN ('ACTIVE', 'REVOKED')`),
]);

/** Remesa SEPA de adeudos directos (pain.008.001.02, CORE) para cobrar facturas de clientes. */
export const sepaDirectDebitRemittance = pgTable("sepa_direct_debit_remittance", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // Cuenta de abono (la del acreedor).
  bankAccountId: text("bankAccountId").notNull().references(() => bankAccount.id, { onDelete: "restrict" }),
  number: text("number").notNull(),
  // GENERATED (fichero creado) | COLLECTED (cobrada: cobros registrados) | CANCELLED.
  status: text("status").notNull().default("GENERATED"),
  collectionDate: timestamp("collectionDate", { withTimezone: true, mode: "date" }).notNull(),
  creditorId: text("creditorId").notNull(),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull(),
  itemCount: integer("itemCount").notNull(),
  xml: text("xml").notNull(),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  collectedAt: timestamp("collectedAt", { withTimezone: true, mode: "date" }),
  cancelledAt: timestamp("cancelledAt", { withTimezone: true, mode: "date" }),
}, (table) => [
  unique("sepa_dd_remittance_company_number_unique").on(table.companyId, table.number),
  index("sepa_dd_remittance_company_status_idx").on(table.companyId, table.status),
  check("sepa_dd_remittance_status_valid", sql`${table.status} IN ('GENERATED', 'COLLECTED', 'CANCELLED')`),
]);

export const sepaDirectDebitItem = pgTable("sepa_direct_debit_item", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  remittanceId: text("remittanceId").notNull().references(() => sepaDirectDebitRemittance.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "restrict" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
  mandateId: text("mandateId").notNull().references(() => sepaMandate.id, { onDelete: "restrict" }),
  debtorName: text("debtorName").notNull(),
  debtorIban: text("debtorIban").notNull(),
  debtorBic: text("debtorBic"),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  endToEndId: text("endToEndId").notNull(),
  // FRST | RCUR | OOFF | FNAL
  sequenceType: text("sequenceType").notNull(),
  remittanceInformation: text("remittanceInformation").notNull(),
  // PENDING (en el fichero) | COLLECTED (cobro registrado) | RETURNED (devuelto por el banco del cliente).
  status: text("status").notNull().default("PENDING"),
  paymentId: text("paymentId").references(() => payment.id, { onDelete: "set null" }),
  returnedAt: timestamp("returnedAt", { withTimezone: true, mode: "date" }),
  returnReason: text("returnReason"),
  // Cargo del extracto con la devolución (y la comisión, si la hay) y la parte de comisión.
  returnBankTransactionId: text("returnBankTransactionId").references(() => bankTransaction.id, { onDelete: "set null" }),
  returnFeeAmount: numeric("returnFeeAmount", { precision: 12, scale: 2 }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("sepa_dd_item_remittance_idx").on(table.remittanceId),
  index("sepa_dd_item_invoice_idx").on(table.companyId, table.invoiceId),
  index("sepa_dd_item_payment_idx").on(table.paymentId),
  check("sepa_dd_item_amount_positive", sql`${table.amount} > 0`),
  check("sepa_dd_item_sequence_valid", sql`${table.sequenceType} IN ('FRST', 'RCUR', 'OOFF', 'FNAL')`),
  check("sepa_dd_item_status_valid", sql`${table.status} IN ('PENDING', 'COLLECTED', 'RETURNED')`),
]);

/**
 * Conexión PSD2 con un banco a través de un agregador: GOCARDLESS (Bank Account Data, antes
 * Nordigen) o ENABLE_BANKING. Los identificadores del proveedor (en Enable Banking, la sesión va en
 * `requisitionIdEncrypted`) se guardan cifrados (AES-256-GCM) y nunca llegan al cliente.
 */
export const bankConnection = pgTable("bank_connection", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  provider: text("provider").notNull().default("GOCARDLESS"),
  institutionId: text("institutionId").notNull(),
  institutionName: text("institutionName").notNull(),
  institutionLogo: text("institutionLogo"),
  // Enable Banking: tipo de titular con el que se da el permiso (business | personal).
  psuType: text("psuType"),
  requisitionIdEncrypted: text("requisitionIdEncrypted"),
  agreementIdEncrypted: text("agreementIdEncrypted"),
  // PENDING (esperando el consentimiento en el banco) | LINKED | EXPIRED | REVOKED | ERROR
  status: text("status").notNull().default("PENDING"),
  accessValidForDays: integer("accessValidForDays").notNull().default(90),
  historyDays: integer("historyDays").notNull().default(90),
  consentGrantedAt: timestamp("consentGrantedAt", { withTimezone: true, mode: "date" }),
  consentExpiresAt: timestamp("consentExpiresAt", { withTimezone: true, mode: "date" }),
  lastSyncedAt: timestamp("lastSyncedAt", { withTimezone: true, mode: "date" }),
  lastSyncError: text("lastSyncError"),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("bank_connection_company_status_idx").on(table.companyId, table.status),
  check("bank_connection_status_valid", sql`${table.status} IN ('PENDING', 'LINKED', 'EXPIRED', 'REVOKED', 'ERROR')`),
  check("bank_connection_provider_valid", sql`${table.provider} IN ('GOCARDLESS', 'ENABLE_BANKING')`),
]);

/** Cuenta devuelta por el banco en una conexión PSD2 y la cuenta bancaria del ERP a la que se vuelca. */
export const bankConnectionAccount = pgTable("bank_connection_account", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  connectionId: text("connectionId").notNull().references(() => bankConnection.id, { onDelete: "cascade" }),
  externalAccountIdEncrypted: text("externalAccountIdEncrypted").notNull(),
  iban: text("iban"),
  name: text("name"),
  currency: text("currency"),
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  lastSyncedAt: timestamp("lastSyncedAt", { withTimezone: true, mode: "date" }),
  lastBookingDate: timestamp("lastBookingDate", { withTimezone: true, mode: "date" }),
  lastSyncError: text("lastSyncError"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("bank_connection_account_connection_idx").on(table.connectionId),
  index("bank_connection_account_bank_account_idx").on(table.companyId, table.bankAccountId),
]);

// ─── Envío de facturas por email, recordatorios de cobro y documentos recurrentes ───

/** Cada envío de una factura (o recordatorio de cobro) por email, con su resultado. */
export const invoiceEmailLog = pgTable("invoice_email_log", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "cascade" }),
  // INVOICE = envío de la factura; REMINDER = recordatorio de cobro (reminderLevel 1–3).
  kind: text("kind").notNull().default("INVOICE"),
  reminderLevel: integer("reminderLevel"),
  // Destinatarios separados por comas.
  toEmails: text("toEmails").notNull(),
  ccEmails: text("ccEmails"),
  subject: text("subject").notNull(),
  // SENT | FAILED
  status: text("status").notNull(),
  messageId: text("messageId"),
  error: text("error"),
  // MANUAL (desde la aplicación) | AUTOMATIC (worker: recurrencias o recordatorios programados).
  trigger: text("trigger").notNull().default("MANUAL"),
  userId: text("userId").references(() => user.id, { onDelete: "set null" }),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("invoice_email_log_company_invoice_idx").on(table.companyId, table.invoiceId, table.sentAt),
  check("invoice_email_log_kind_valid", sql`${table.kind} IN ('INVOICE', 'REMINDER')`),
  check("invoice_email_log_status_valid", sql`${table.status} IN ('SENT', 'FAILED')`),
  check("invoice_email_log_trigger_valid", sql`${table.trigger} IN ('MANUAL', 'AUTOMATIC')`),
  check("invoice_email_log_reminder_level_valid", sql`${table.reminderLevel} IS NULL OR ${table.reminderLevel} BETWEEN 1 AND 3`),
]);

/**
 * Plantillas de email de facturas y recordatorios, y calendario automático de recordatorios.
 * Sin fila (o campo null) = plantillas por defecto de `src/server/invoice-email/templates.ts`.
 */
export const invoiceEmailSetting = pgTable("invoice_email_setting", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  invoiceSubject: text("invoiceSubject"),
  invoiceBody: text("invoiceBody"),
  reminder1Subject: text("reminder1Subject"),
  reminder1Body: text("reminder1Body"),
  reminder2Subject: text("reminder2Subject"),
  reminder2Body: text("reminder2Body"),
  reminder3Subject: text("reminder3Subject"),
  reminder3Body: text("reminder3Body"),
  // Propone "enviarme una copia" marcado por defecto.
  copyToSelfDefault: boolean("copyToSelfDefault").notNull().default(false),
  // Recordatorios automáticos: el primero N días después del vencimiento, luego cada M días, máximo K.
  dunningEnabled: boolean("dunningEnabled").notNull().default(false),
  dunningFirstDelayDays: integer("dunningFirstDelayDays").notNull().default(3),
  dunningIntervalDays: integer("dunningIntervalDays").notNull().default(7),
  dunningMaxReminders: integer("dunningMaxReminders").notNull().default(3),
  updatedByUserId: text("updatedByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("invoice_email_setting_dunning_first_delay_valid", sql`${table.dunningFirstDelayDays} BETWEEN 0 AND 365`),
  check("invoice_email_setting_dunning_interval_valid", sql`${table.dunningIntervalDays} BETWEEN 1 AND 365`),
  check("invoice_email_setting_dunning_max_valid", sql`${table.dunningMaxReminders} BETWEEN 1 AND 3`),
]);

/** Clientes a los que nunca se envían recordatorios de cobro (ni en bloque ni automáticos). */
export const dunningCustomerOptOut = pgTable("dunning_customer_opt_out", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "cascade" }),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("dunning_customer_opt_out_company_customer_unique").on(table.companyId, table.customerId)]);

/** Impuesto congelado de una línea de plantilla recurrente (misma forma que `invoice_line_tax`). */
export type RecurringTemplateLineTax = {
  taxId: string | null;
  name: string;
  rate: number;
  kind: string;
  operation: "ADD" | "SUBTRACT";
};

/** Línea de una plantilla recurrente. Las descripciones admiten variables ({mes}, {trimestre}…). */
export type RecurringTemplateLine = {
  itemId?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct?: number;
  taxRate: number;
  retentionRate: number;
  /**
   * Solo facturas: impuestos exactos de la línea (IVA, recargo de equivalencia, retenciones u otros),
   * copiados de la factura de origen. Si faltan, se derivan de `taxRate` y `retentionRate`.
   */
  taxes?: RecurringTemplateLineTax[] | null;
  /** Solo gastos: cuenta de gasto y % de IVA deducible. */
  expenseAccountId?: string | null;
  taxDeductiblePct?: number;
};

/** Plantilla de documento recurrente: factura de venta o gasto (factura de proveedor). */
export const recurringTemplate = pgTable("recurring_template", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // SALES_INVOICE | EXPENSE
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  // ACTIVE | PAUSED | FINISHED
  status: text("status").notNull().default("ACTIVE"),
  customerId: text("customerId").references(() => customer.id, { onDelete: "restrict" }),
  supplierPartnerId: text("supplierPartnerId").references(() => partner.id, { onDelete: "restrict" }),
  // MONTHLY | QUARTERLY | YEARLY | EVERY_N_MONTHS (intervalMonths guarda los meses efectivos).
  frequency: text("frequency").notNull(),
  intervalMonths: integer("intervalMonths").notNull().default(1),
  // Fechas de calendario (YYYY-MM-DD, zona de la empresa). dayOfMonth 29–31 se ajusta al último día del mes.
  startDate: text("startDate").notNull(),
  endDate: text("endDate"),
  dayOfMonth: integer("dayOfMonth").notNull(),
  maxOccurrences: integer("maxOccurrences"),
  // Facturas: DRAFT | ISSUE | ISSUE_AND_EMAIL. Gastos: DRAFT (pendiente de revisar) | POST (registrar).
  issueMode: text("issueMode").notNull().default("DRAFT"),
  lines: jsonb("lines").$type<RecurringTemplateLine[]>().notNull(),
  notes: text("notes"),
  vatTreatment: text("vatTreatment"),
  // Facturas: serie de numeración (null = la serie por defecto). Se resuelve por código en cada ejercicio.
  seriesId: text("seriesId").references(() => documentSeries.id, { onDelete: "set null" }),
  sourceInvoiceId: text("sourceInvoiceId").references(() => invoice.id, { onDelete: "set null" }),
  // Próxima fecha a generar (null = terminada). occurrencesGenerated cuenta los periodos ya generados.
  nextRunDate: text("nextRunDate"),
  occurrencesGenerated: integer("occurrencesGenerated").notNull().default(0),
  lastRunAt: timestamp("lastRunAt", { withTimezone: true, mode: "date" }),
  lastError: text("lastError"),
  // Usuario en cuyo nombre actúa el worker (auditoría, series y contabilidad).
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("recurring_template_company_kind_idx").on(table.companyId, table.kind),
  index("recurring_template_due_idx").on(table.status, table.nextRunDate),
  check("recurring_template_kind_valid", sql`${table.kind} IN ('SALES_INVOICE', 'EXPENSE')`),
  check("recurring_template_status_valid", sql`${table.status} IN ('ACTIVE', 'PAUSED', 'FINISHED')`),
  check("recurring_template_frequency_valid", sql`${table.frequency} IN ('MONTHLY', 'QUARTERLY', 'YEARLY', 'EVERY_N_MONTHS')`),
  check("recurring_template_interval_valid", sql`${table.intervalMonths} BETWEEN 1 AND 60`),
  check("recurring_template_day_valid", sql`${table.dayOfMonth} BETWEEN 1 AND 31`),
  check("recurring_template_issue_mode_valid", sql`${table.issueMode} IN ('DRAFT', 'ISSUE', 'ISSUE_AND_EMAIL', 'POST')`),
  check("recurring_template_party_valid", sql`(${table.kind} = 'SALES_INVOICE' AND ${table.customerId} IS NOT NULL) OR (${table.kind} = 'EXPENSE' AND ${table.supplierPartnerId} IS NOT NULL)`),
]);

/** Cada periodo generado por una plantilla. Único por plantilla + periodo: el worker es idempotente. */
export const recurringRun = pgTable("recurring_run", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  templateId: text("templateId").notNull().references(() => recurringTemplate.id, { onDelete: "cascade" }),
  // Fecha programada del periodo (YYYY-MM-DD); es también la clave de idempotencia.
  periodDate: text("periodDate").notNull(),
  // GENERATED | PENDING_REVIEW (gasto a confirmar) | DISCARDED
  status: text("status").notNull(),
  invoiceId: text("invoiceId").references(() => invoice.id, { onDelete: "set null" }),
  supplierInvoiceId: text("supplierInvoiceId").references(() => supplierInvoice.id, { onDelete: "set null" }),
  // Gastos pendientes de revisar: líneas ya renderizadas para registrarlas al confirmar.
  payload: jsonb("payload").$type<{ lines: RecurringTemplateLine[]; notes: string | null }>(),
  // Aviso no bloqueante (p. ej. "no se pudo emitir: queda en borrador" o fallo del email).
  message: text("message"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("recurring_run_template_period_unique").on(table.templateId, table.periodDate),
  index("recurring_run_company_status_idx").on(table.companyId, table.status),
  check("recurring_run_status_valid", sql`${table.status} IN ('GENERATED', 'PENDING_REVIEW', 'DISCARDED')`),
]);

// ---------------------------------------------------------------------------------------------
// Módulo CRM: etapas del embudo, oportunidades y actividades.
// ---------------------------------------------------------------------------------------------

/** Etapa del embudo de ventas. OPEN = en curso; WON/LOST = cierre (ganada o perdida). */
export const crmStage = pgTable("crm_stage", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull(),
  // Probabilidad de cierre (0–100) para la previsión ponderada.
  probability: integer("probability").notNull().default(0),
  kind: text("kind").notNull().default("OPEN"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("crm_stage_company_name_unique").on(table.companyId, table.name),
  index("crm_stage_company_position_idx").on(table.companyId, table.position),
  check("crm_stage_kind_valid", sql`${table.kind} IN ('OPEN', 'WON', 'LOST')`),
  check("crm_stage_probability_valid", sql`${table.probability} BETWEEN 0 AND 100`),
]);

/** Oportunidad de venta: un cliente (o un contacto aún sin ficha) y un importe esperado. */
export const crmOpportunity = pgTable("crm_opportunity", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  customerId: text("customerId").references(() => customer.id, { onDelete: "set null" }),
  // Contacto sin ficha de cliente (prospecto): se puede convertir en cliente después.
  contactName: text("contactName"),
  contactEmail: text("contactEmail"),
  contactPhone: text("contactPhone"),
  stageId: text("stageId").notNull().references(() => crmStage.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull().default("0"),
  expectedCloseDate: timestamp("expectedCloseDate", { withTimezone: true, mode: "date" }),
  ownerUserId: text("ownerUserId").references(() => user.id, { onDelete: "set null" }),
  source: text("source"),
  notes: text("notes"),
  // OPEN | WON | LOST (sigue a la etapa: se guarda para filtrar e informar sin unir con la etapa).
  status: text("status").notNull().default("OPEN"),
  lostReason: text("lostReason"),
  closedAt: timestamp("closedAt", { withTimezone: true, mode: "date" }),
  salesQuoteId: text("salesQuoteId").references(() => salesQuote.id, { onDelete: "set null" }),
  // Orden dentro de la columna del embudo.
  position: integer("position").notNull().default(0),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("crm_opportunity_company_stage_idx").on(table.companyId, table.stageId, table.position),
  index("crm_opportunity_company_status_idx").on(table.companyId, table.status),
  index("crm_opportunity_customer_idx").on(table.customerId),
  check("crm_opportunity_status_valid", sql`${table.status} IN ('OPEN', 'WON', 'LOST')`),
  check("crm_opportunity_amount_valid", sql`${table.amount} >= 0`),
]);

/** Llamada, email, reunión, tarea o nota sobre una oportunidad o un cliente. */
export const crmActivity = pgTable("crm_activity", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  opportunityId: text("opportunityId").references(() => crmOpportunity.id, { onDelete: "cascade" }),
  customerId: text("customerId").references(() => customer.id, { onDelete: "set null" }),
  type: text("type").notNull(),
  subject: text("subject").notNull(),
  notes: text("notes"),
  dueAt: timestamp("dueAt", { withTimezone: true, mode: "date" }),
  completedAt: timestamp("completedAt", { withTimezone: true, mode: "date" }),
  assignedUserId: text("assignedUserId").references(() => user.id, { onDelete: "set null" }),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("crm_activity_company_pending_idx").on(table.companyId, table.completedAt, table.dueAt),
  index("crm_activity_opportunity_idx").on(table.opportunityId),
  index("crm_activity_customer_idx").on(table.customerId),
  check("crm_activity_type_valid", sql`${table.type} IN ('CALL', 'EMAIL', 'MEETING', 'TASK', 'NOTE')`),
]);

// ---------------------------------------------------------------------------------------------
// Módulo TPV: cajas, sesiones de caja (apertura → cierre), tickets y movimientos de efectivo.
// ---------------------------------------------------------------------------------------------

/** Caja (punto de venta): serie de tickets, almacén del que sale el stock y formas de cobro. */
export const posRegister = pgTable("pos_register", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Serie de facturas de venta para sus tickets (código y prefijo; se crea en cada ejercicio).
  seriesCode: text("seriesCode").notNull().default("T"),
  seriesPrefix: text("seriesPrefix").notNull().default("T"),
  warehouseId: text("warehouseId").references(() => warehouse.id, { onDelete: "set null" }),
  // Cliente genérico ("Clientes varios") de los tickets sin datos de cliente: factura simplificada (F2).
  customerId: text("customerId").notNull().references(() => customer.id, { onDelete: "restrict" }),
  cashPaymentMethodId: text("cashPaymentMethodId").notNull().references(() => paymentMethod.id, { onDelete: "restrict" }),
  cardPaymentMethodId: text("cardPaymentMethodId").references(() => paymentMethod.id, { onDelete: "set null" }),
  // Límite de la factura simplificada (400 € en general, 3.000 € en comercio minorista; art. 4 RD 1619/2012).
  simplifiedLimit: numeric("simplifiedLimit", { precision: 12, scale: 2 }).notNull().default("400"),
  // COUNTER (mostrador: se cobra cada ticket) o TABLES (hostelería: mesas con cuenta abierta).
  mode: text("mode").notNull().default("COUNTER"),
  isActive: boolean("isActive").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("pos_register_company_name_unique").on(table.companyId, table.name)]);

/** Turno de caja: fondo inicial, ventas, entradas/salidas de efectivo y arqueo al cerrar. */
export const posSession = pgTable("pos_session", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  registerId: text("registerId").notNull().references(() => posRegister.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("OPEN"),
  openedByUserId: text("openedByUserId").references(() => user.id, { onDelete: "set null" }),
  openedAt: timestamp("openedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  openingCash: numeric("openingCash", { precision: 12, scale: 2 }).notNull().default("0"),
  closedByUserId: text("closedByUserId").references(() => user.id, { onDelete: "set null" }),
  closedAt: timestamp("closedAt", { withTimezone: true, mode: "date" }),
  // Arqueo: efectivo esperado (fondo + cobros − devoluciones ± movimientos), contado y diferencia.
  expectedCash: numeric("expectedCash", { precision: 12, scale: 2 }),
  countedCash: numeric("countedCash", { precision: 12, scale: 2 }),
  difference: numeric("difference", { precision: 12, scale: 2 }),
  closingNotes: text("closingNotes"),
  // Informe de cierre (Z) congelado al cerrar.
  closingReport: jsonb("closingReport").$type<Record<string, unknown>>(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  // Una sola sesión abierta por caja.
  uniqueIndex("pos_session_register_open_unique").on(table.registerId).where(sql`${table.status} = 'OPEN'`),
  index("pos_session_company_opened_idx").on(table.companyId, table.openedAt),
  check("pos_session_status_valid", sql`${table.status} IN ('OPEN', 'CLOSED')`),
]);

/** Ticket (venta) o devolución hecho en una sesión: enlaza la factura y cómo se cobró. */
export const posTicket = pgTable("pos_ticket", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull().references(() => posSession.id, { onDelete: "restrict" }),
  // SALE (venta) o REFUND (devolución: rectificativa de un ticket).
  kind: text("kind").notNull().default("SALE"),
  invoiceId: text("invoiceId").notNull().references(() => invoice.id, { onDelete: "restrict" }),
  // Devolución: ticket original.
  refundOfTicketId: text("refundOfTicketId").references((): AnyPgColumn => posTicket.id, { onDelete: "restrict" }),
  totalAmount: numeric("totalAmount", { precision: 12, scale: 2 }).notNull(),
  cashAmount: numeric("cashAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  cardAmount: numeric("cardAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  cashReceived: numeric("cashReceived", { precision: 12, scale: 2 }),
  changeGiven: numeric("changeGiven", { precision: 12, scale: 2 }),
  // Identificador de la petición del TPV: un doble clic o un reintento de red no cobra dos veces.
  clientRequestId: text("clientRequestId"),
  // Devolución: líneas de la factura original y unidades devueltas (permite devolver por partes).
  returnedLines: jsonb("returnedLines").$type<Array<{ lineId: string; quantity: number }>>(),
  // Hostelería: cuenta (mesa) que se cobra con este ticket (una cuenta dividida tiene varios).
  orderId: text("orderId"),
  // Propina cobrada con tarjeta (no es venta ni lleva IVA: se debe al personal, 465).
  tipAmount: numeric("tipAmount", { precision: 12, scale: 2 }).notNull().default("0"),
  // Camarero que atendió (atribución con PIN en dispositivos compartidos).
  waiterUserId: text("waiterUserId").references(() => user.id, { onDelete: "set null" }),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("pos_ticket_invoice_unique").on(table.invoiceId),
  unique("pos_ticket_client_request_unique").on(table.companyId, table.clientRequestId),
  index("pos_ticket_session_idx").on(table.sessionId),
  index("pos_ticket_refund_of_idx").on(table.refundOfTicketId),
  check("pos_ticket_kind_valid", sql`${table.kind} IN ('SALE', 'REFUND')`),
]);

/** Entrada o salida de efectivo del cajón (cambio, retirada al banco…): cuenta en el arqueo. */
export const posCashMovement = pgTable("pos_cash_movement", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  sessionId: text("sessionId").notNull().references(() => posSession.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reason: text("reason").notNull(),
  // Traspaso con un banco (ingreso del efectivo o cambio retirado): se contabiliza 570 ↔ 572.
  // null = solo cuenta en el arqueo (sin asiento).
  bankAccountId: text("bankAccountId").references(() => bankAccount.id, { onDelete: "set null" }),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("pos_cash_movement_company_idx").on(table.companyId), 
  index("pos_cash_movement_session_idx").on(table.sessionId),
  check("pos_cash_movement_type_valid", sql`${table.type} IN ('IN', 'OUT')`),
  check("pos_cash_movement_amount_positive", sql`${table.amount} > 0`),
]);

// ---------------------------------------------------------------------------------------------
// Módulo Hostelería (sobre el TPV): salas, mesas, cuentas abiertas, comandas y camareros.
// ---------------------------------------------------------------------------------------------

/** Sala o zona del local (Salón, Terraza, Barra…). */
export const posArea = pgTable("pos_area", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  position: integer("position").notNull().default(0),
  // Se puede reservar en esta sala desde el formulario público.
  bookable: boolean("bookable").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("pos_area_company_name_unique").on(table.companyId, table.name)]);

export const posTable = pgTable("pos_table", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  areaId: text("areaId").notNull().references(() => posArea.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  seats: integer("seats").notNull().default(4),
  position: integer("position").notNull().default(0),
  isActive: boolean("isActive").notNull().default(true),
  // Plano: forma (SQUARE, ROUND, RECT) y posición/tamaño en celdas de la cuadrícula de la sala.
  shape: text("shape").notNull().default("SQUARE"),
  posX: integer("posX"),
  posY: integer("posY"),
  width: integer("width").notNull().default(2),
  height: integer("height").notNull().default(2),
  // Se ofrece en las reservas online (algunas mesas se guardan para clientes sin reserva).
  bookable: boolean("bookable").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("pos_table_area_name_unique").on(table.areaId, table.name),
  index("pos_table_company_idx").on(table.companyId),
]);

/**
 * Cuenta abierta de una mesa (o de barra/para llevar sin mesa). No es factura: el ticket (factura
 * simplificada con VeriFactu) se emite al cobrar; una cuenta dividida genera varios tickets.
 */
export const posOrder = pgTable("pos_order", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  registerId: text("registerId").notNull().references(() => posRegister.id, { onDelete: "restrict" }),
  tableId: text("tableId").references(() => posTable.id, { onDelete: "set null" }),
  // Nombre libre para cuentas sin mesa ("Barra · Juan", "Para llevar 12").
  label: text("label"),
  // OPEN | BILL_REQUESTED (pidió la cuenta) | PAID | CANCELLED
  status: text("status").notNull().default("OPEN"),
  guests: integer("guests").notNull().default(1),
  // División a partes iguales en curso: { parts, paid } (cada parte es un ticket).
  equalSplit: jsonb("equalSplit").$type<{ parts: number; paid: number } | null>(),
  // Último tiempo «marchado» en cocina (los posteriores esperan a que el camarero los pida).
  firedCourse: integer("firedCourse").notNull().default(1),
  waiterUserId: text("waiterUserId").references(() => user.id, { onDelete: "set null" }),
  openedByUserId: text("openedByUserId").references(() => user.id, { onDelete: "set null" }),
  openedAt: timestamp("openedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  closedAt: timestamp("closedAt", { withTimezone: true, mode: "date" }),
  cancelReason: text("cancelReason"),
  // Modo formación: cuenta de práctica (no va a cocina, no emite tickets ni mueve stock).
  training: boolean("training").notNull().default(false),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  // Una sola cuenta abierta por mesa (las de práctica van aparte).
  uniqueIndex("pos_order_table_open_unique").on(table.tableId, table.training).where(sql`${table.status} IN ('OPEN', 'BILL_REQUESTED') AND ${table.tableId} IS NOT NULL`),
  index("pos_order_company_status_idx").on(table.companyId, table.status),
  check("pos_order_status_valid", sql`${table.status} IN ('OPEN', 'BILL_REQUESTED', 'PAID', 'CANCELLED')`),
  check("pos_order_guests_valid", sql`${table.guests} BETWEEN 1 AND 200`),
]);

/** Línea de una cuenta: producto, unidades, nota para cocina y su estado en cocina/barra. */
export const posOrderLine = pgTable("pos_order_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  orderId: text("orderId").notNull().references(() => posOrder.id, { onDelete: "cascade" }),
  itemId: text("itemId").references(() => item.id, { onDelete: "set null" }),
  description: text("description").notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  // Precio sin IVA (2 decimales) y su IVA, como en la factura.
  unitPrice: numeric("unitPrice", { precision: 12, scale: 2 }).notNull(),
  taxRate: numeric("taxRate", { precision: 6, scale: 3 }).notNull(),
  taxId: text("taxId").references(() => tax.id, { onDelete: "set null" }),
  note: text("note"),
  // KITCHEN | BAR | NONE: a qué estación va la comanda (según la categoría del producto).
  station: text("station").notNull().default("NONE"),
  // PENDING (sin enviar) | SENT | READY | SERVED | CANCELLED
  status: text("status").notNull().default("PENDING"),
  sentAt: timestamp("sentAt", { withTimezone: true, mode: "date" }),
  kitchenBatchId: text("kitchenBatchId"),
  // Unidades ya cobradas (cobro por productos).
  paidQuantity: numeric("paidQuantity", { precision: 12, scale: 3 }).notNull().default("0"),
  // Tiempo del servicio: 0 = sin tiempo (bebidas, pan), 1 = primeros, 2 = segundos, 3 = terceros, 4 = postres.
  course: integer("course").notNull().default(0),
  // Cuándo se «marchó» en cocina (null con estado SENT = enviado pero en espera de su tiempo).
  firedAt: timestamp("firedAt", { withTimezone: true, mode: "date" }),
  // Plato de un menú (precio 0): cuelga de la línea del menú, que es la que lleva el precio.
  parentLineId: text("parentLineId").references((): AnyPgColumn => posOrderLine.id, { onDelete: "cascade" }),
  // Modificadores elegidos (punto, extras…), con su precio con IVA: [{ group, name, price }].
  modifiers: jsonb("modifiers").$type<Array<{ group: string; name: string; price: number }>>().notNull().default([]),
  cancelReason: text("cancelReason"),
  // Anulación de algo ya enviado: camarero que la pidió y encargado que la autorizó con su PIN.
  cancelledByUserId: text("cancelledByUserId").references(() => user.id, { onDelete: "set null" }),
  approvedByUserId: text("approvedByUserId").references(() => user.id, { onDelete: "set null" }),
  addedByUserId: text("addedByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("pos_order_line_order_idx").on(table.orderId),
  index("pos_order_line_station_status_idx").on(table.station, table.status),
  check("pos_order_line_status_valid", sql`${table.status} IN ('PENDING', 'SENT', 'READY', 'SERVED', 'CANCELLED')`),
  check("pos_order_line_station_valid", sql`${table.station} IN ('KITCHEN', 'BAR', 'NONE')`),
  check("pos_order_line_quantity_positive", sql`${table.quantity} > 0`),
]);

/** Comanda enviada a una estación (cocina o barra): lo que se imprime o aparece en su pantalla. */
export const posKitchenBatch = pgTable("pos_kitchen_batch", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  orderId: text("orderId").notNull().references(() => posOrder.id, { onDelete: "cascade" }),
  station: text("station").notNull(),
  sentByUserId: text("sentByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("pos_kitchen_batch_company_idx").on(table.companyId), index("pos_kitchen_batch_order_idx").on(table.orderId)]);

/** A qué estación van los productos de cada categoría (lo demás no genera comanda). */
export const posCategoryStation = pgTable("pos_category_station", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  categoryId: text("categoryId").notNull().references(() => itemCategory.id, { onDelete: "cascade" }),
  station: text("station").notNull(),
}, (table) => [
  unique("pos_category_station_unique").on(table.companyId, table.categoryId),
  check("pos_category_station_valid", sql`${table.station} IN ('KITCHEN', 'BAR', 'NONE')`),
]);

/**
 * Registro de jornada (art. 34.9 ET): cada fichaje es una marca inalterable. Las correcciones añaden
 * una marca nueva y anulan la errónea con motivo (la anulada se conserva). Se guarda 4 años.
 */
export const timeEntry = pgTable("time_entry", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().references(() => user.id, { onDelete: "restrict" }),
  // IN | BREAK_START | BREAK_END | OUT
  kind: text("kind").notNull(),
  at: timestamp("at", { withTimezone: true, mode: "date" }).notNull(),
  // APP (desde su sesión) | KIOSK (tablet con PIN) | CORRECTION (añadida por un responsable)
  source: text("source").notNull().default("APP"),
  note: text("note"),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  voidedAt: timestamp("voidedAt", { withTimezone: true, mode: "date" }),
  voidedByUserId: text("voidedByUserId").references(() => user.id, { onDelete: "set null" }),
  voidReason: text("voidReason"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("time_entry_company_user_at_idx").on(table.companyId, table.userId, table.at),
  check("time_entry_kind_valid", sql`${table.kind} IN ('IN', 'BREAK_START', 'BREAK_END', 'OUT')`),
  check("time_entry_source_valid", sql`${table.source} IN ('APP', 'KIOSK', 'CORRECTION')`),
]);

/** Lista de espera: clientes online de un día completo o grupos esperando en la puerta. */
export const posWaitlist = pgTable("pos_waitlist", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  date: text("date").notNull(),
  // Hora preferida (HH:MM) o null si les vale cualquiera.
  preferredTime: text("preferredTime"),
  partySize: integer("partySize").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  notes: text("notes"),
  // WEB (formulario) | WALK_IN (en la puerta)
  source: text("source").notNull().default("WEB"),
  // WAITING | NOTIFIED (avisado de que hay mesa) | BOOKED (reservó o se sentó) | CANCELLED
  status: text("status").notNull().default("WAITING"),
  manageTokenHash: text("manageTokenHash"),
  consentAt: timestamp("consentAt", { withTimezone: true, mode: "date" }),
  whatsappOptIn: boolean("whatsappOptIn").notNull().default(false),
  notifiedAt: timestamp("notifiedAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("pos_waitlist_company_date_idx").on(table.companyId, table.date),
  index("pos_waitlist_token_idx").on(table.manageTokenHash),
  check("pos_waitlist_status_valid", sql`${table.status} IN ('WAITING', 'NOTIFIED', 'BOOKED', 'CANCELLED')`),
  check("pos_waitlist_party_valid", sql`${table.partySize} BETWEEN 1 AND 500`),
]);

/**
 * Integraciones de cada empresa con servicios externos: Stripe y Redsys (cobros online) y WhatsApp
 * (Cloud API de Meta). Lo no secreto va en `config`; claves y tokens, cifrados en `secretEncrypted`.
 */
export const companyIntegration = pgTable("company_integration", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // STRIPE | REDSYS | WHATSAPP
  provider: text("provider").notNull(),
  enabled: boolean("enabled").notNull().default(false),
  config: jsonb("config").$type<Record<string, string>>().notNull().default({}),
  secretEncrypted: text("secretEncrypted"),
  lastTestAt: timestamp("lastTestAt", { withTimezone: true, mode: "date" }),
  lastTestOk: boolean("lastTestOk"),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("company_integration_unique").on(table.companyId, table.provider),
  check("company_integration_provider_valid", sql`${table.provider} IN ('STRIPE', 'REDSYS', 'WHATSAPP')`),
]);

/** Peticiones del TPV ya aplicadas (reenvíos tras un corte de conexión no se duplican). */
export const posRequestKey = pgTable("pos_request_key", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("pos_request_key_unique").on(table.companyId, table.key), index("pos_request_key_created_idx").on(table.createdAt)]);

/** Escandallo: ingredientes (en su unidad) que lleva una ración de un plato o bebida. */
export const itemRecipeLine = pgTable("item_recipe_line", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  ingredientItemId: text("ingredientItemId").notNull().references(() => item.id, { onDelete: "restrict" }),
  quantity: numeric("quantity", { precision: 12, scale: 4 }).notNull(),
  position: integer("position").notNull().default(0),
}, (table) => [
  unique("item_recipe_line_unique").on(table.itemId, table.ingredientItemId),
  index("item_recipe_line_company_idx").on(table.companyId),
  check("item_recipe_line_not_self", sql`${table.itemId} <> ${table.ingredientItemId}`),
  check("item_recipe_line_quantity_positive", sql`${table.quantity} > 0`),
]);

/** Grupo de modificadores (Punto de la carne, Guarnición, Extras…) con cuántas opciones se eligen. */
export const posModifierGroup = pgTable("pos_modifier_group", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // minSelect ≥ 1 = obligatorio; maxSelect = cuántas como mucho.
  minSelect: integer("minSelect").notNull().default(0),
  maxSelect: integer("maxSelect").notNull().default(1),
  position: integer("position").notNull().default(0),
}, (table) => [
  index("pos_modifier_group_company_idx").on(table.companyId),
  check("pos_modifier_group_select_valid", sql`${table.minSelect} >= 0 AND ${table.maxSelect} >= 1 AND ${table.minSelect} <= ${table.maxSelect}`),
]);

/** Opción de un grupo, con su suplemento (PVP con IVA; 0 si no cambia el precio). */
export const posModifierOption = pgTable("pos_modifier_option", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  groupId: text("groupId").notNull().references(() => posModifierGroup.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
  position: integer("position").notNull().default(0),
}, (table) => [index("pos_modifier_option_company_idx").on(table.companyId), index("pos_modifier_option_group_idx").on(table.groupId)]);

/** Qué grupos de modificadores pide cada artículo. */
export const posItemModifierGroup = pgTable("pos_item_modifier_group", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  groupId: text("groupId").notNull().references(() => posModifierGroup.id, { onDelete: "cascade" }),
  position: integer("position").notNull().default(0),
}, (table) => [index("pos_item_modifier_group_company_idx").on(table.companyId), unique("pos_item_modifier_group_unique").on(table.itemId, table.groupId)]);

/** Tiempos de un menú de precio cerrado (Primero, Segundo, Postre, Bebida…). */
export const posSetMenuCourse = pgTable("pos_set_menu_course", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // El artículo «Menú del día» que se cobra.
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // Tiempo en cocina (0 = sin tiempo, 1–4).
  course: integer("course").notNull().default(1),
  position: integer("position").notNull().default(0),
}, (table) => [index("pos_set_menu_course_company_idx").on(table.companyId), index("pos_set_menu_course_item_idx").on(table.itemId)]);

/** Platos que se pueden elegir en un tiempo del menú, con suplemento opcional (PVP con IVA). */
export const posSetMenuChoice = pgTable("pos_set_menu_choice", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  courseId: text("courseId").notNull().references(() => posSetMenuCourse.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }),
  supplement: numeric("supplement", { precision: 12, scale: 2 }).notNull().default("0"),
  position: integer("position").notNull().default(0),
}, (table) => [index("pos_set_menu_choice_company_idx").on(table.companyId), unique("pos_set_menu_choice_unique").on(table.courseId, table.itemId)]);

/** PIN rápido de camarero para identificarse en una tablet compartida (solo atribución). */
export const posStaffPin = pgTable("pos_staff_pin", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  userId: text("userId").notNull().references(() => user.id, { onDelete: "cascade" }),
  pinHash: text("pinHash").notNull(),
  // Encargado: su PIN autoriza anulaciones de lo ya enviado y cerrar mesas sin cobrar.
  isManager: boolean("isManager").notNull().default(false),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [unique("pos_staff_pin_company_user_unique").on(table.companyId, table.userId)]);

/** Reglas de la sala (Hostelería) de la empresa. */
export const posHospitalitySettings = pgTable("pos_hospitality_settings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  // Anular lo ya enviado a cocina o cerrar una mesa sin cobrar pide el PIN de un encargado.
  managerApproval: boolean("managerApproval").notNull().default(false),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

// ---------------------------------------------------------------------------------------------
// Reservas de mesa (módulo Hostelería): reglas, horarios, cierres y reservas.
// ---------------------------------------------------------------------------------------------

/** Reglas de las reservas online de la empresa. */
export const posBookingSettings = pgTable("pos_booking_settings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  enabled: boolean("enabled").notNull().default(false),
  // Dirección pública del formulario: /reservar/<slug>.
  slug: text("slug").notNull().unique(),
  // Caja (y por tanto el plano) en la que se sientan las reservas.
  registerId: text("registerId").references(() => posRegister.id, { onDelete: "set null" }),
  slotMinutes: integer("slotMinutes").notNull().default(30),
  durationMinutes: integer("durationMinutes").notNull().default(90),
  minPartySize: integer("minPartySize").notNull().default(1),
  maxPartySize: integer("maxPartySize").notNull().default(8),
  // Antelación mínima (minutos) y máxima (días) para reservar online.
  leadMinutes: integer("leadMinutes").notNull().default(60),
  maxDaysAhead: integer("maxDaysAhead").notNull().default(60),
  // Confirmación automática o revisión por el restaurante.
  autoConfirm: boolean("autoConfirm").notNull().default(true),
  // El cliente puede cancelar online hasta X horas antes.
  cancellationHours: integer("cancellationHours").notNull().default(2),
  // Se permite juntar dos mesas de la misma sala para grupos grandes.
  allowCombining: boolean("allowCombining").notNull().default(true),
  // Mensaje que ve el cliente (normas, alérgenos, fianza…) y email donde avisar de reservas nuevas.
  welcomeMessage: text("welcomeMessage"),
  notifyEmail: text("notifyEmail"),
  sendReminders: boolean("sendReminders").notNull().default(true),
  // Fianza: importe por persona (con IVA) desde cierto número de comensales, cobrada con Stripe o Redsys.
  depositEnabled: boolean("depositEnabled").notNull().default(false),
  depositProvider: text("depositProvider"),
  depositPerPerson: numeric("depositPerPerson", { precision: 12, scale: 2 }).notNull().default("0"),
  depositMinParty: integer("depositMinParty").notNull().default(1),
  // Se devuelve si el cliente cancela dentro del plazo; si no viene, se queda.
  depositRefundable: boolean("depositRefundable").notNull().default(true),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  check("pos_booking_settings_slot_valid", sql`${table.slotMinutes} BETWEEN 5 AND 120`),
  check("pos_booking_settings_duration_valid", sql`${table.durationMinutes} BETWEEN 15 AND 600`),
]);

/** Horario de reservas por día de la semana (0 = domingo) y turno (13:00–16:00, 20:00–23:30…). */
export const posBookingHours = pgTable("pos_booking_hours", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  weekday: integer("weekday").notNull(),
  // "HH:MM" en la zona horaria de la empresa; la última reserva empieza como tarde a «lastStart».
  opensAt: text("opensAt").notNull(),
  lastStart: text("lastStart").notNull(),
}, (table) => [
  index("pos_booking_hours_company_idx").on(table.companyId, table.weekday),
  check("pos_booking_hours_weekday_valid", sql`${table.weekday} BETWEEN 0 AND 6`),
]);

/** Días sin reservas (cierre, vacaciones, evento privado). */
export const posBookingClosure = pgTable("pos_booking_closure", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  date: text("date").notNull(),
  reason: text("reason"),
}, (table) => [unique("pos_booking_closure_company_date_unique").on(table.companyId, table.date)]);

/** Reserva de mesa. */
export const posBooking = pgTable("pos_booking", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // Localizador corto que ve el cliente (p. ej. "R7K2QF").
  code: text("code").notNull(),
  // PENDING | CONFIRMED | SEATED | COMPLETED | NO_SHOW | CANCELLED
  status: text("status").notNull().default("CONFIRMED"),
  startsAt: timestamp("startsAt", { withTimezone: true, mode: "date" }).notNull(),
  endsAt: timestamp("endsAt", { withTimezone: true, mode: "date" }).notNull(),
  partySize: integer("partySize").notNull(),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  notes: text("notes"),
  // Mesas asignadas (una o dos juntas).
  tableIds: jsonb("tableIds").$type<string[]>().notNull().default([]),
  // WEB (formulario público) | PHONE | WALK_IN | STAFF
  source: text("source").notNull().default("WEB"),
  // Cuenta abierta al sentarlos.
  orderId: text("orderId").references(() => posOrder.id, { onDelete: "set null" }),
  // Hash del enlace privado del cliente para ver o cancelar su reserva.
  manageTokenHash: text("manageTokenHash"),
  consentAt: timestamp("consentAt", { withTimezone: true, mode: "date" }),
  reminderSentAt: timestamp("reminderSentAt", { withTimezone: true, mode: "date" }),
  cancelledAt: timestamp("cancelledAt", { withTimezone: true, mode: "date" }),
  cancelReason: text("cancelReason"),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  // Avisos por WhatsApp aceptados por el cliente.
  whatsappOptIn: boolean("whatsappOptIn").notNull().default(false),
  // Fianza: NONE | PENDING (esperando pago) | PAID | REFUNDED | KEPT (no vino)
  depositStatus: text("depositStatus").notNull().default("NONE"),
  depositAmount: numeric("depositAmount", { precision: 12, scale: 2 }),
  depositProvider: text("depositProvider"),
  // Referencia del cobro: sesión/pago de Stripe o número de pedido de Redsys.
  depositReference: text("depositReference"),
  depositPaymentId: text("depositPaymentId"),
  depositPaidAt: timestamp("depositPaidAt", { withTimezone: true, mode: "date" }),
  // Mesa retenida mientras se paga la fianza.
  holdExpiresAt: timestamp("holdExpiresAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("pos_booking_company_code_unique").on(table.companyId, table.code),
  index("pos_booking_company_starts_idx").on(table.companyId, table.startsAt),
  index("pos_booking_token_idx").on(table.manageTokenHash),
  check("pos_booking_status_valid", sql`${table.status} IN ('AWAITING_PAYMENT', 'PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'NO_SHOW', 'CANCELLED')`),
  check("pos_booking_deposit_status_valid", sql`${table.depositStatus} IN ('NONE', 'PENDING', 'PAID', 'REFUNDED', 'KEPT')`),
  index("pos_booking_deposit_reference_idx").on(table.depositReference),
  check("pos_booking_party_valid", sql`${table.partySize} BETWEEN 1 AND 500`),
]);

/** Carta digital pública (/carta/<slug>): ajustes por empresa. */
export const posMenuSettings = pgTable("pos_menu_settings", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }).unique(),
  enabled: boolean("enabled").notNull().default(false),
  slug: text("slug").notNull().unique(),
  // Texto de bienvenida en español e inglés (horario de cocina, wifi, alérgenos…).
  intro: text("intro"),
  introEn: text("introEn"),
  showBookingLink: boolean("showBookingLink").notNull().default(true),
  // Desde la mesa (QR de mesa): llamar al camarero / pedir la cuenta, y pedir platos.
  tableService: boolean("tableService").notNull().default(false),
  tableOrdering: boolean("tableOrdering").notNull().default(false),
  // Sin confirmación del camarero: el pedido entra en la cuenta y va directo a cocina.
  directToKitchen: boolean("directToKitchen").notNull().default(false),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

/** Petición desde una mesa (QR): un pedido, llamar al camarero o pedir la cuenta. */
export const posTableRequest = pgTable("pos_table_request", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  tableId: text("tableId").notNull().references(() => posTable.id, { onDelete: "cascade" }),
  // ORDER | CALL | BILL
  kind: text("kind").notNull(),
  // Pedido: [{ itemId, name, quantity, note, price }] (precio con IVA en el momento de pedir).
  items: jsonb("items").$type<Array<{ itemId: string; name: string; quantity: number; note: string | null; price: number }>>().notNull().default([]),
  note: text("note"),
  // PENDING | ACCEPTED | REJECTED | DONE
  status: text("status").notNull().default("PENDING"),
  // Para que el cliente vea en qué queda su pedido sin cuenta.
  tokenHash: text("tokenHash").notNull(),
  orderId: text("orderId").references(() => posOrder.id, { onDelete: "set null" }),
  handledByUserId: text("handledByUserId").references(() => user.id, { onDelete: "set null" }),
  handledAt: timestamp("handledAt", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  index("pos_table_request_company_status_idx").on(table.companyId, table.status),
  check("pos_table_request_kind_valid", sql`${table.kind} IN ('ORDER', 'CALL', 'BILL')`),
  check("pos_table_request_status_valid", sql`${table.status} IN ('PENDING', 'ACCEPTED', 'REJECTED', 'DONE')`),
]);

/** Secciones de la carta (Entrantes, Bebidas, Menú del día…), con horario opcional y precio cerrado. */
export const posMenuSection = pgTable("pos_menu_section", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  nameEn: text("nameEn"),
  description: text("description"),
  descriptionEn: text("descriptionEn"),
  position: integer("position").notNull().default(0),
  // Días (0 = domingo) y franja en que se sirve; vacío = siempre.
  weekdays: jsonb("weekdays").$type<number[]>().notNull().default([]),
  fromTime: text("fromTime"),
  toTime: text("toTime"),
  // Menú de precio cerrado (menú del día): los platos se muestran sin precio.
  fixedPrice: numeric("fixedPrice", { precision: 12, scale: 2 }),
  isActive: boolean("isActive").notNull().default(true),
}, (table) => [index("pos_menu_section_company_idx").on(table.companyId, table.position)]);

/** Ficha de carta de un artículo: sección, textos, alérgenos, etiquetas, foto y agotado. */
export const posMenuItem = pgTable("pos_menu_item", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  itemId: text("itemId").notNull().references(() => item.id, { onDelete: "cascade" }).unique(),
  sectionId: text("sectionId").references(() => posMenuSection.id, { onDelete: "set null" }),
  visible: boolean("visible").notNull().default(true),
  position: integer("position").notNull().default(0),
  // Nombre para la carta (si no, el del artículo) y traducción.
  displayName: text("displayName"),
  nameEn: text("nameEn"),
  description: text("description"),
  descriptionEn: text("descriptionEn"),
  // Los 14 alérgenos del Reglamento (UE) 1169/2011 y etiquetas (vegano, picante…).
  allergens: jsonb("allergens").$type<string[]>().notNull().default([]),
  // «Puede contener trazas de…» (contaminación cruzada).
  traces: jsonb("traces").$type<string[]>().notNull().default([]),
  // Cuándo se revisaron los alérgenos (null = sin revisar: la carta pide consultar al personal).
  allergensReviewedAt: timestamp("allergensReviewedAt", { withTimezone: true, mode: "date" }),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  // Foto comprimida (JPEG/WebP en data URL); se sirve por /api/public/menu/image/<id>.
  image: text("image"),
  imageVersion: integer("imageVersion").notNull().default(0),
  // Agotado el día indicado (fecha local de la empresa).
  soldOutDate: text("soldOutDate"),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("pos_menu_item_company_idx").on(table.companyId, table.sectionId)]);

/**
 * Acceso del asesor (gestoría) a una empresa: credenciales propias (email + contraseña), sin cuenta
 * de usuario ni asiento en el equipo. Solo entra en el portal `/asesor`, en lectura y descarga, y
 * solo a las secciones de `scopes`. Revocar o cambiar la contraseña invalida sus sesiones.
 */
export const advisorAccess = pgTable("advisor_access", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tenantId: text("tenantId").notNull().references(() => tenant.id, { onDelete: "cascade" }),
  companyId: text("companyId").notNull().references(() => company.id, { onDelete: "cascade" }),
  // Persona de contacto y despacho (gestoría).
  name: text("name").notNull(),
  firm: text("firm"),
  // Email de acceso, en minúsculas. Una gestoría puede tener acceso a varias empresas con el mismo email.
  email: text("email").notNull(),
  passwordHash: text("passwordHash").notNull(),
  // Secciones visibles (ver `src/lib/advisor-scopes.ts`).
  scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
  // Las sesiones anteriores a esta fecha dejan de valer (cambio de contraseña o de secciones).
  credentialsChangedAt: timestamp("credentialsChangedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }),
  revokedAt: timestamp("revokedAt", { withTimezone: true, mode: "date" }),
  lastLoginAt: timestamp("lastLoginAt", { withTimezone: true, mode: "date" }),
  lastLoginIp: text("lastLoginIp"),
  createdByUserId: text("createdByUserId").references(() => user.id, { onDelete: "set null" }),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  updatedAt: timestamp("updatedAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [
  unique("advisor_access_company_email_unique").on(table.companyId, table.email),
  index("advisor_access_email_idx").on(table.email),
]);

/**
 * Sesión del portal del asesor (cookie propia, distinta de la del ERP). `accessIds` son los accesos
 * cuya contraseña coincidió al entrar (una gestoría con varias empresas); `activeAccessId`, la empresa
 * que está viendo.
 */
export const advisorSession = pgTable("advisor_session", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  tokenHash: text("tokenHash").notNull().unique(),
  email: text("email").notNull(),
  accessIds: jsonb("accessIds").$type<string[]>().notNull(),
  activeAccessId: text("activeAccessId").notNull().references(() => advisorAccess.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expiresAt", { withTimezone: true, mode: "date" }).notNull(),
  ipAddress: text("ipAddress"),
  userAgent: text("userAgent"),
  createdAt: timestamp("createdAt", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, (table) => [index("advisor_session_expires_idx").on(table.expiresAt)]);
