CREATE TABLE "ai"."ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" text NOT NULL,
	"provider" text,
	"model" text,
	"prompt_version" text NOT NULL,
	"input_hash" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"latency_ms" integer NOT NULL,
	"outcome" text NOT NULL,
	"job_id" text,
	"correlation_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai"."quota_usage" (
	"provider_id" text NOT NULL,
	"day" date NOT NULL,
	"budget_class" text NOT NULL,
	"requests" integer NOT NULL,
	"tokens" bigint NOT NULL,
	CONSTRAINT "quota_usage_provider_id_day_budget_class_pk" PRIMARY KEY("provider_id","day","budget_class")
);
--> statement-breakpoint
CREATE INDEX "ai_calls_created_at_index" ON "ai"."ai_calls" USING btree ("created_at");