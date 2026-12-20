CREATE TABLE "scheduling"."viva_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"report" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"released_by" uuid,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "viva_feedback_kind" CHECK ("scheduling"."viva_feedback"."kind" IN ('not_selected', 'lapsed')),
	CONSTRAINT "viva_feedback_status" CHECK ("scheduling"."viva_feedback"."status" IN ('draft', 'released')),
	CONSTRAINT "viva_feedback_released_at" CHECK ("scheduling"."viva_feedback"."status" = 'draft' OR "scheduling"."viva_feedback"."released_at" IS NOT NULL),
	CONSTRAINT "viva_feedback_draft_kind" CHECK ("scheduling"."viva_feedback"."kind" = 'not_selected' OR "scheduling"."viva_feedback"."status" = 'released' OR coalesce("scheduling"."viva_feedback"."report"->>'step', '') = 'viva_attendance')
);--> statement-breakpoint
CREATE UNIQUE INDEX "viva_feedback_application_kind_uq" ON "scheduling"."viva_feedback" USING btree ("application_id","kind");
