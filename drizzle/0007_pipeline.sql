CREATE TABLE "pipeline"."applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"job_config_version_id" uuid NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"education_level" text NOT NULL,
	"subject" text NOT NULL,
	"passing_year" integer NOT NULL,
	"experience_years" real NOT NULL,
	"cv_file_id" uuid,
	"consent_version" text NOT NULL,
	"consented_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"status_changed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "applications_candidate_id_job_posting_id_unique" UNIQUE("candidate_id","job_posting_id")
);
--> statement-breakpoint
CREATE TABLE "pipeline"."candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"district" text NOT NULL,
	"gender" text,
	"university" text NOT NULL,
	"date_of_birth" date,
	"preferred_locale" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidates_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "pipeline"."decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"outcome" text NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"reason" text,
	"ai_band" text,
	"is_override" boolean NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "decisions_human_final" CHECK ("pipeline"."decisions"."actor_type" = 'human' OR "pipeline"."decisions"."outcome" IN ('advance', 'borderline', 'decline'))
);
--> statement-breakpoint
CREATE TABLE "platform"."idempotency_keys" (
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"status" integer NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "storage"."files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_module" text NOT NULL,
	"mime" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_size_max" CHECK ("storage"."files"."size" <= 5242880 AND "storage"."files"."size" = octet_length("storage"."files"."bytes"))
);
--> statement-breakpoint
ALTER TABLE "pipeline"."applications" ADD CONSTRAINT "applications_candidate_id_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "pipeline"."candidates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pipeline"."decisions" ADD CONSTRAINT "decisions_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "pipeline"."applications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "applications_job_posting_id_status_index" ON "pipeline"."applications" USING btree ("job_posting_id","status");--> statement-breakpoint
CREATE INDEX "applications_status_status_changed_at_index" ON "pipeline"."applications" USING btree ("status","status_changed_at");--> statement-breakpoint
CREATE INDEX "decisions_application_id_index" ON "pipeline"."decisions" USING btree ("application_id");