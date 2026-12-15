CREATE TABLE "customer_accounts" (
	"id" serial PRIMARY KEY,
	"identity_id" text NOT NULL,
	"email" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"phone" text DEFAULT '' NOT NULL,
	"customer_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "account_id" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "account_email" text;--> statement-breakpoint
CREATE INDEX "appointments_account_idx" ON "appointments" ("account_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_accounts_identity_uq" ON "customer_accounts" ("identity_id");--> statement-breakpoint
ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_customer_id_customers_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;