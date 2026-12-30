ALTER TABLE "bookings" ADD COLUMN "rebooked_from_status" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "package_credit" numeric(10, 2) DEFAULT '0' NOT NULL;