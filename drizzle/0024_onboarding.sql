CREATE TABLE "onboarding"."employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"offer_id" uuid NOT NULL,
	"position_title" text NOT NULL,
	"access_level" integer NOT NULL,
	"joining_date" date NOT NULL,
	"location" text NOT NULL,
	"reporting_manager_name" text NOT NULL,
	"reporting_manager_email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employees_access_level" CHECK ("onboarding"."employees"."access_level" BETWEEN 2 AND 5)
);--> statement-breakpoint
CREATE TABLE "onboarding"."offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"salary" integer NOT NULL,
	"joining_date" date NOT NULL,
	"location" text NOT NULL,
	"reporting_manager_name" text NOT NULL,
	"reporting_manager_email" text NOT NULL,
	"drafted_by" uuid NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"letter_version" text,
	"letter_sha256" text,
	"accepted_at" timestamp with time zone,
	"accept_name" text,
	"accept_ip" text,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"closed_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offers_status" CHECK ("onboarding"."offers"."status" IN ('draft', 'approved', 'accepted', 'declined', 'expired', 'withdrawn')),
	CONSTRAINT "offers_approver_differs" CHECK ("onboarding"."offers"."approved_by" IS NULL OR "onboarding"."offers"."approved_by" <> "onboarding"."offers"."drafted_by"),
	CONSTRAINT "offers_approved_has_approver" CHECK ("onboarding"."offers"."status" NOT IN ('approved', 'accepted') OR "onboarding"."offers"."approved_by" IS NOT NULL),
	CONSTRAINT "offers_approved_has_letter" CHECK ("onboarding"."offers"."status" <> 'approved' OR ("onboarding"."offers"."letter_sha256" IS NOT NULL AND "onboarding"."offers"."expires_at" IS NOT NULL)),
	CONSTRAINT "offers_accepted_has_name" CHECK ("onboarding"."offers"."status" <> 'accepted' OR ("onboarding"."offers"."accept_name" IS NOT NULL AND "onboarding"."offers"."accepted_at" IS NOT NULL)),
	CONSTRAINT "offers_salary_positive" CHECK ("onboarding"."offers"."salary" > 0)
);--> statement-breakpoint
ALTER TABLE "onboarding"."employees" ADD CONSTRAINT "employees_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "onboarding"."offers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "employees_user_uq" ON "onboarding"."employees" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_application_uq" ON "onboarding"."employees" USING btree ("application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_offer_uq" ON "onboarding"."employees" USING btree ("offer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "offers_application_open_uq" ON "onboarding"."offers" USING btree ("application_id") WHERE "onboarding"."offers"."status" <> 'withdrawn';