CREATE TYPE "public"."payment_bucket" AS ENUM('package', 'addons');--> statement-breakpoint
CREATE TABLE "booking_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"bucket" "payment_bucket" NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"payment_mode_id" uuid,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_payment_mode_id_payment_modes_id_fk" FOREIGN KEY ("payment_mode_id") REFERENCES "public"."payment_modes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_payments" ADD CONSTRAINT "booking_payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_payments_booking_id_idx" ON "booking_payments" USING btree ("booking_id");--> statement-breakpoint
CREATE INDEX "booking_payments_paid_at_idx" ON "booking_payments" USING btree ("paid_at");--> statement-breakpoint
-- Backfill existing bookings. Before this table, payments were only kept as
-- running totals on the booking, so each bucket becomes one row dated when
-- the booking was created. That keeps every existing day's figures exactly as
-- they were; payments recorded from now on are dated when they're collected.
INSERT INTO "booking_payments" ("booking_id", "bucket", "amount", "payment_mode_id", "paid_at", "recorded_by")
SELECT b."id", 'package', b."amount_paid" - b."addons_amount_paid", b."payment_mode_id", b."created_at", b."created_by"
FROM "bookings" b
WHERE b."amount_paid" - b."addons_amount_paid" <> 0;--> statement-breakpoint
INSERT INTO "booking_payments" ("booking_id", "bucket", "amount", "payment_mode_id", "paid_at", "recorded_by")
SELECT b."id", 'addons', b."addons_amount_paid", b."addons_payment_mode_id", b."created_at", b."created_by"
FROM "bookings" b
WHERE b."addons_amount_paid" <> 0;
