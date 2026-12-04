-- Plan personalizado por espacio (precio pactado, cobro por Stripe o manual).
CREATE TABLE "custom_plan" (
	"id" text PRIMARY KEY NOT NULL,
	"tenantId" text NOT NULL,
	"name" text NOT NULL,
	"amountCents" integer NOT NULL,
	"interval" text NOT NULL,
	"modules" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"billing" text NOT NULL,
	"paidUntil" timestamp with time zone,
	"internalNotes" text,
	"appliedAmountCents" integer,
	"appliedInterval" text,
	"createdByUserId" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "custom_plan_tenantId_unique" UNIQUE("tenantId")
);
--> statement-breakpoint
ALTER TABLE "custom_plan" ADD CONSTRAINT "custom_plan_tenantId_tenant_id_fk" FOREIGN KEY ("tenantId") REFERENCES "public"."tenant"("id") ON DELETE cascade ON UPDATE no action;