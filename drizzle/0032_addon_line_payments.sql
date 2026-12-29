ALTER TABLE "booking_addons" ADD COLUMN "payment_mode_id" uuid;--> statement-breakpoint
ALTER TABLE "booking_addons" ADD COLUMN "amount_paid" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "booking_addons" ADD CONSTRAINT "booking_addons_payment_mode_id_payment_modes_id_fk" FOREIGN KEY ("payment_mode_id") REFERENCES "public"."payment_modes"("id") ON DELETE set null ON UPDATE no action;