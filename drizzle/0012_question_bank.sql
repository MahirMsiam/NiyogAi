CREATE TABLE "evaluation"."assessment_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"stage" integer NOT NULL,
	"status" text DEFAULT 'in_progress' NOT NULL,
	"question_ids" jsonb NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"integrity" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"score" integer,
	"score_meta" jsonb,
	CONSTRAINT "assessment_attempts_application_id_stage_unique" UNIQUE("application_id","stage")
);
--> statement-breakpoint
CREATE TABLE "evaluation"."assessment_results" (
	"application_id" uuid PRIMARY KEY NOT NULL,
	"combined" integer,
	"ai_band" text,
	"band" text,
	"review_reason" text,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "evaluation"."responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"choice" integer,
	"answer_text" text,
	"audio_file_id" uuid,
	"transcript" text,
	"status" text DEFAULT 'saved' NOT NULL,
	"evidence" jsonb,
	CONSTRAINT "responses_attempt_id_question_id_unique" UNIQUE("attempt_id","question_id")
);
--> statement-breakpoint
CREATE TABLE "jobs"."questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"text_bn" text NOT NULL,
	"text_en" text NOT NULL,
	"topic" text,
	"options_bn" jsonb,
	"options_en" jsonb,
	"correct" integer,
	"rubric" jsonb,
	"position" integer,
	"retired" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "evaluation"."responses" ADD CONSTRAINT "responses_attempt_id_assessment_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "evaluation"."assessment_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs"."questions" ADD CONSTRAINT "questions_job_posting_id_job_postings_id_fk" FOREIGN KEY ("job_posting_id") REFERENCES "jobs"."job_postings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "questions_job_posting_id_kind_index" ON "jobs"."questions" USING btree ("job_posting_id","kind");