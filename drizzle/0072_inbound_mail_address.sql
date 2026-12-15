CREATE TABLE "inbound_mail_address" (
	"id" text PRIMARY KEY NOT NULL,
	"companyId" text NOT NULL,
	"tenantId" text NOT NULL,
	"kind" text NOT NULL,
	"token" text NOT NULL,
	"createdByUserId" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"allowedSenders" text DEFAULT '' NOT NULL,
	"receivedCount" integer DEFAULT 0 NOT NULL,
	"lastReceivedAt" timestamp with time zone,
	"lastImportedCount" integer DEFAULT 0 NOT NULL,
	"lastError" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_mail_address_token_unique" UNIQUE("token"),
	CONSTRAINT "inbound_mail_address_company_kind_unique" UNIQUE("companyId","kind"),
	CONSTRAINT "inbound_mail_address_kind_valid" CHECK ("inbound_mail_address"."kind" IN ('EXPENSES', 'BANK_STATEMENTS'))
);
--> statement-breakpoint
ALTER TABLE "inbound_mail_address" ADD CONSTRAINT "inbound_mail_address_companyId_company_id_fk" FOREIGN KEY ("companyId") REFERENCES "public"."company"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_mail_address" ADD CONSTRAINT "inbound_mail_address_tenantId_tenant_id_fk" FOREIGN KEY ("tenantId") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_mail_address" ADD CONSTRAINT "inbound_mail_address_createdByUserId_user_id_fk" FOREIGN KEY ("createdByUserId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;