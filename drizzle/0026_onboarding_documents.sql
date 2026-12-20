CREATE TABLE "onboarding"."documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"type" text NOT NULL,
	"slot" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"file_id" uuid,
	"file_sha256" text,
	"mime" text NOT NULL,
	"nid_number_enc" text,
	"nid_last4" text,
	"nid_purged_at" timestamp with time zone,
	"claim" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"verifier" text,
	"outcome" text,
	"outcome_reason" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_type" CHECK ("onboarding"."documents"."type" IN ('nid', 'certificate')),
	CONSTRAINT "documents_status" CHECK ("onboarding"."documents"."status" IN ('pending', 'verified', 'needs_review', 'accepted', 'replaced')),
	CONSTRAINT "documents_outcome" CHECK ("onboarding"."documents"."outcome" IS NULL OR "onboarding"."documents"."outcome" IN ('match', 'mismatch', 'unreadable')),
	CONSTRAINT "documents_slot" CHECK (("onboarding"."documents"."type" = 'nid' AND "onboarding"."documents"."slot" = 1) OR ("onboarding"."documents"."type" = 'certificate' AND "onboarding"."documents"."slot" BETWEEN 1 AND 3)),
	CONSTRAINT "documents_nid_number" CHECK ("onboarding"."documents"."type" <> 'nid' OR ("onboarding"."documents"."nid_last4" IS NOT NULL AND ("onboarding"."documents"."nid_number_enc" IS NOT NULL OR "onboarding"."documents"."nid_purged_at" IS NOT NULL OR "onboarding"."documents"."status" = 'replaced'))),
	CONSTRAINT "documents_nid_file" CHECK ("onboarding"."documents"."type" <> 'nid' OR "onboarding"."documents"."file_id" IS NOT NULL OR "onboarding"."documents"."nid_purged_at" IS NOT NULL OR "onboarding"."documents"."status" = 'replaced')
);--> statement-breakpoint
ALTER TABLE "onboarding"."documents" ADD CONSTRAINT "documents_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "onboarding"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_slot_uq" ON "onboarding"."documents" USING btree ("employee_id","type","slot") WHERE "onboarding"."documents"."status" <> 'replaced';
