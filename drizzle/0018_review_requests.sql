CREATE TABLE "pipeline"."review_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"message" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_reason" text,
	CONSTRAINT "review_requests_application_id_stage_unique" UNIQUE("application_id","stage"),
	CONSTRAINT "review_requests_stage" CHECK ("pipeline"."review_requests"."stage" IN ('screening', 'assessment')),
	CONSTRAINT "review_requests_status" CHECK ("pipeline"."review_requests"."status" IN ('open', 'upheld', 'overturned'))
);
--> statement-breakpoint
ALTER TABLE "pipeline"."review_requests" ADD CONSTRAINT "review_requests_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "pipeline"."applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "review_requests_status_requested_at_index" ON "pipeline"."review_requests" USING btree ("status","requested_at");