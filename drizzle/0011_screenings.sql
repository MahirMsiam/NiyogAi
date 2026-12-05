CREATE TABLE "evaluation"."screenings" (
	"application_id" uuid PRIMARY KEY NOT NULL,
	"redacted_text" text,
	"profile" jsonb,
	"eligibility" jsonb,
	"fit_score" integer,
	"reasons" jsonb,
	"ai_band" text,
	"band" text,
	"review_reason" text,
	"injection_flag" boolean DEFAULT false NOT NULL,
	"model" text,
	"provider" text,
	"prompt_version" text,
	"input_hash" text,
	"ai_call_id" uuid,
	"completed_at" timestamp with time zone
);
