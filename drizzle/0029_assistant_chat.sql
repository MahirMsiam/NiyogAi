CREATE TABLE "assistant"."conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_mode" CHECK ("assistant"."conversations"."mode" IN ('candidate', 'employee'))
);--> statement-breakpoint
CREATE TABLE "assistant"."messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"chunk_ids" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_role" CHECK ("assistant"."messages"."role" IN ('user', 'assistant'))
);--> statement-breakpoint
ALTER TABLE "assistant"."messages" ADD CONSTRAINT "messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "assistant"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_last_at_idx" ON "assistant"."conversations" USING btree ("last_at");--> statement-breakpoint
CREATE INDEX "messages_conversation_idx" ON "assistant"."messages" USING btree ("conversation_id","created_at");
