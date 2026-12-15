-- Safety net: makes sure the customer-account schema exists even if the production
-- database was restored to a point before 20261205180602_add_customer_accounts.
-- Every statement is idempotent, so this is a no-op when the schema is already in place.
CREATE TABLE IF NOT EXISTS "customer_accounts" (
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
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "account_id" text;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN IF NOT EXISTS "account_email" text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "appointments_account_idx" ON "appointments" ("account_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "customer_accounts_identity_uq" ON "customer_accounts" ("identity_id");--> statement-breakpoint
DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_constraint WHERE conname = 'customer_accounts_customer_id_customers_id_fkey'
	) THEN
		ALTER TABLE "customer_accounts" ADD CONSTRAINT "customer_accounts_customer_id_customers_id_fkey"
			FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL;
	END IF;
END $$;
