CREATE TABLE "monthly_opening_cash" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" date NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"notes" text,
	"set_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monthly_opening_cash_month_unique" UNIQUE("month")
);
--> statement-breakpoint
ALTER TABLE "monthly_opening_cash" ADD CONSTRAINT "monthly_opening_cash_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;