CREATE TABLE "assistant"."practice_answers" (
	"session_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"transcript" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_answers_session_id_question_id_pk" PRIMARY KEY("session_id","question_id")
);--> statement-breakpoint
CREATE TABLE "assistant"."practice_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family" text NOT NULL,
	"lang" text NOT NULL,
	"text" text NOT NULL,
	"rubric" jsonb NOT NULL,
	CONSTRAINT "practice_questions_lang" CHECK ("assistant"."practice_questions"."lang" IN ('bn', 'en'))
);--> statement-breakpoint
CREATE TABLE "assistant"."practice_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"family" text NOT NULL,
	"question_ids" uuid[] NOT NULL,
	"retried" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"answering_until" timestamp with time zone,
	"ratings" jsonb,
	"feedback" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_sessions_status" CHECK ("assistant"."practice_sessions"."status" IN ('active', 'scored', 'unavailable'))
);--> statement-breakpoint
ALTER TABLE "assistant"."practice_answers" ADD CONSTRAINT "practice_answers_session_id_practice_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "assistant"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_answers_created_idx" ON "assistant"."practice_answers" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "practice_questions_family_idx" ON "assistant"."practice_questions" USING btree ("family","lang");--> statement-breakpoint
CREATE INDEX "practice_sessions_created_idx" ON "assistant"."practice_sessions" USING btree ("created_at");
