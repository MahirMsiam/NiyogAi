ALTER TABLE "pipeline"."applications" ADD COLUMN "assessment_invited_at" timestamp with time zone;--> statement-breakpoint
UPDATE "pipeline"."applications" SET "assessment_invited_at" = "status_changed_at" WHERE "status" = 'assessment_invited';
