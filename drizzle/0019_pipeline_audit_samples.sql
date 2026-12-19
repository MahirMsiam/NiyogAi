CREATE TABLE "pipeline"."audit_samples" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"decision_id" uuid NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"sample_day" date NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"agree" boolean,
	"reason" text,
	"reinstated" boolean DEFAULT false NOT NULL,
	CONSTRAINT "audit_samples_decision_id_unique" UNIQUE("decision_id"),
	CONSTRAINT "audit_samples_review_complete" CHECK (("pipeline"."audit_samples"."reviewed_at" IS NULL) = ("pipeline"."audit_samples"."reviewed_by" IS NULL) AND ("pipeline"."audit_samples"."reviewed_at" IS NULL) = ("pipeline"."audit_samples"."agree" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "pipeline"."audit_samples" ADD CONSTRAINT "audit_samples_decision_id_decisions_id_fk" FOREIGN KEY ("decision_id") REFERENCES "pipeline"."decisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_samples_job_posting_id_stage_reviewed_at_index" ON "pipeline"."audit_samples" USING btree ("job_posting_id","stage","reviewed_at");