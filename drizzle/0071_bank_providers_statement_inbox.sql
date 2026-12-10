-- Conexión bancaria con varios agregadores (GoCardless y Enable Banking) y buzón de extractos
-- Norma 43 por correo (expense_mail_inbox pasa a tener un tipo: facturas o extractos).
ALTER TABLE "expense_mail_inbox" DROP CONSTRAINT "expense_mail_inbox_company_unique";--> statement-breakpoint
ALTER TABLE "bank_connection" ADD COLUMN "psuType" text;--> statement-breakpoint
ALTER TABLE "expense_mail_inbox" ADD COLUMN "kind" text DEFAULT 'EXPENSES' NOT NULL;--> statement-breakpoint
ALTER TABLE "expense_mail_inbox" ADD CONSTRAINT "expense_mail_inbox_company_kind_unique" UNIQUE("companyId","kind");--> statement-breakpoint
ALTER TABLE "bank_connection" ADD CONSTRAINT "bank_connection_provider_valid" CHECK ("bank_connection"."provider" IN ('GOCARDLESS', 'ENABLE_BANKING'));--> statement-breakpoint
ALTER TABLE "expense_mail_inbox" ADD CONSTRAINT "expense_mail_inbox_kind_valid" CHECK ("expense_mail_inbox"."kind" IN ('EXPENSES', 'BANK_STATEMENTS'));