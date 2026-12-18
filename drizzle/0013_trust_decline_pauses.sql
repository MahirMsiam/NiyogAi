CREATE TABLE "trust"."decline_pauses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_posting_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"reason" text NOT NULL,
	"metric" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lifted_at" timestamp with time zone,
	"lifted_by" uuid,
	"lift_reason" text,
	CONSTRAINT "decline_pauses_stage" CHECK ("trust"."decline_pauses"."stage" IN ('screening', 'assessment')),
	CONSTRAINT "decline_pauses_reason" CHECK ("trust"."decline_pauses"."reason" IN ('audit_agreement', 'adverse_impact')),
	CONSTRAINT "decline_pauses_lift_complete" CHECK (("trust"."decline_pauses"."lifted_at" IS NULL) = ("trust"."decline_pauses"."lifted_by" IS NULL) AND ("trust"."decline_pauses"."lifted_at" IS NULL) = ("trust"."decline_pauses"."lift_reason" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "decline_pauses_active_uq" ON "trust"."decline_pauses" USING btree ("job_posting_id","stage") WHERE "trust"."decline_pauses"."lifted_at" IS NULL;