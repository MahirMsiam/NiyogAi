ALTER TABLE "jobs"."job_postings" ADD COLUMN "rules_locked_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "jobs"."job_postings" SET "rules_locked_at" = now()
WHERE "id" IN (SELECT "job_posting_id" FROM "pipeline"."applications");
