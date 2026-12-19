CREATE TABLE "scheduling"."viva_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"location" text NOT NULL,
	"room" text NOT NULL,
	"panel_user_ids" uuid[] NOT NULL,
	"chair_user_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "viva_slots_chair_in_panel" CHECK ("scheduling"."viva_slots"."chair_user_id" = ANY("scheduling"."viva_slots"."panel_user_ids")),
	CONSTRAINT "viva_slots_range" CHECK ("scheduling"."viva_slots"."ends_at" > "scheduling"."viva_slots"."starts_at")
);--> statement-breakpoint
CREATE TABLE "scheduling"."bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"reschedule_count" integer DEFAULT 0 NOT NULL,
	"booked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	CONSTRAINT "bookings_status" CHECK ("scheduling"."bookings"."status" IN ('active', 'cancelled', 'no_show', 'completed'))
);--> statement-breakpoint
CREATE TABLE "scheduling"."panel_scores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"ratings" jsonb NOT NULL,
	"comment" text,
	"recommendation" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "panel_scores_recommendation" CHECK ("scheduling"."panel_scores"."recommendation" IN ('advance', 'hold', 'not_advance'))
);--> statement-breakpoint
ALTER TABLE "scheduling"."bookings" ADD CONSTRAINT "bookings_slot_id_viva_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "scheduling"."viva_slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduling"."panel_scores" ADD CONSTRAINT "panel_scores_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "scheduling"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "viva_slots_job_start_idx" ON "scheduling"."viva_slots" USING btree ("job_posting_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_slot_active_uq" ON "scheduling"."bookings" USING btree ("slot_id") WHERE "scheduling"."bookings"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "bookings_application_active_uq" ON "scheduling"."bookings" USING btree ("application_id") WHERE "scheduling"."bookings"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "panel_scores_booking_member_uq" ON "scheduling"."panel_scores" USING btree ("booking_id","member_id");--> statement-breakpoint
REVOKE UPDATE, DELETE ON scheduling.panel_scores FROM niyog_app;
