ALTER TABLE "cash_reports" ADD COLUMN "original_amount" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "cash_reports" ADD COLUMN "edited_by" uuid;--> statement-breakpoint
ALTER TABLE "cash_reports" ADD COLUMN "edited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cash_reports" ADD COLUMN "edit_reason" text;--> statement-breakpoint
ALTER TABLE "cash_reports" ADD CONSTRAINT "cash_reports_edited_by_users_id_fk" FOREIGN KEY ("edited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;