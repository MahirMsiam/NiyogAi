CREATE TABLE "jobs"."job_config_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"version_no" integer NOT NULL,
	"config" jsonb NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_config_versions_job_posting_id_version_no_unique" UNIQUE("job_posting_id","version_no")
);
--> statement-breakpoint
CREATE TABLE "jobs"."job_postings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"position_id" uuid NOT NULL,
	"title_bn" text NOT NULL,
	"title_en" text NOT NULL,
	"description_bn" text NOT NULL,
	"description_en" text NOT NULL,
	"location" text NOT NULL,
	"vacancies" integer NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"closes_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"current_config_version_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_postings_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "jobs"."positions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title_bn" text NOT NULL,
	"title_en" text NOT NULL,
	"grade" text NOT NULL,
	"access_level" integer NOT NULL,
	"salary_min" integer NOT NULL,
	"salary_max" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jobs"."job_config_versions" ADD CONSTRAINT "job_config_versions_job_posting_id_job_postings_id_fk" FOREIGN KEY ("job_posting_id") REFERENCES "jobs"."job_postings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs"."job_postings" ADD CONSTRAINT "job_postings_position_id_positions_id_fk" FOREIGN KEY ("position_id") REFERENCES "jobs"."positions"("id") ON DELETE no action ON UPDATE no action;