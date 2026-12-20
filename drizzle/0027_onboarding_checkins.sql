ALTER TABLE "onboarding"."employees" ADD COLUMN "check_ins_scheduled_at" timestamp with time zone;--> statement-breakpoint
CREATE TABLE "onboarding"."check_ins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"day" integer NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"answers" jsonb,
	"score" numeric(3, 2),
	"band" text,
	"rules_version" text,
	"notice_version" text,
	"answered_at" timestamp with time zone,
	"alert_sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "check_ins_day" CHECK ("onboarding"."check_ins"."day" IN (7, 30, 60, 90)),
	CONSTRAINT "check_ins_status" CHECK ("onboarding"."check_ins"."status" IN ('open', 'answered', 'missed')),
	CONSTRAINT "check_ins_band" CHECK ("onboarding"."check_ins"."band" IS NULL OR "onboarding"."check_ins"."band" IN ('low', 'medium', 'high')),
	CONSTRAINT "check_ins_answered" CHECK ("onboarding"."check_ins"."status" <> 'answered' OR ("onboarding"."check_ins"."answers" IS NOT NULL AND "onboarding"."check_ins"."score" IS NOT NULL AND "onboarding"."check_ins"."band" IS NOT NULL AND "onboarding"."check_ins"."rules_version" IS NOT NULL AND "onboarding"."check_ins"."answered_at" IS NOT NULL)),
	CONSTRAINT "check_ins_unanswered_empty" CHECK ("onboarding"."check_ins"."status" = 'answered' OR ("onboarding"."check_ins"."answers" IS NULL AND "onboarding"."check_ins"."score" IS NULL AND "onboarding"."check_ins"."band" IS NULL))
);--> statement-breakpoint
ALTER TABLE "onboarding"."check_ins" ADD CONSTRAINT "check_ins_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "onboarding"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "check_ins_employee_day_uq" ON "onboarding"."check_ins" USING btree ("employee_id","day");
