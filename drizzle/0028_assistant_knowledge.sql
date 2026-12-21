CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TABLE "assistant"."chunks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"document_version" integer NOT NULL,
	"min_access_level" integer NOT NULL,
	"lang" text NOT NULL,
	"content" text NOT NULL,
	"tsv" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chunks_level" CHECK ("assistant"."chunks"."min_access_level" BETWEEN 0 AND 5)
);--> statement-breakpoint
CREATE TABLE "assistant"."knowledge_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"lang" text NOT NULL,
	"body" text NOT NULL,
	"min_access_level" integer NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"published_by" uuid,
	"published_at" timestamp with time zone,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_documents_level" CHECK ("assistant"."knowledge_documents"."min_access_level" BETWEEN 0 AND 5),
	CONSTRAINT "knowledge_documents_lang" CHECK ("assistant"."knowledge_documents"."lang" IN ('bn', 'en')),
	CONSTRAINT "knowledge_documents_status" CHECK ("assistant"."knowledge_documents"."status" IN ('draft', 'published'))
);--> statement-breakpoint
CREATE TABLE "assistant"."usage_counters" (
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"day" date NOT NULL,
	"kind" text NOT NULL,
	"n" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_counters_scope_key_day_kind_pk" PRIMARY KEY("scope","key","day","kind"),
	CONSTRAINT "usage_counters_scope" CHECK ("assistant"."usage_counters"."scope" IN ('user', 'ip', 'public', 'global')),
	CONSTRAINT "usage_counters_kind" CHECK ("assistant"."usage_counters"."kind" IN ('chat', 'practice'))
);--> statement-breakpoint
ALTER TABLE "assistant"."chunks" ADD CONSTRAINT "chunks_document_id_knowledge_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "assistant"."knowledge_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chunks_level_idx" ON "assistant"."chunks" USING btree ("min_access_level");--> statement-breakpoint
CREATE INDEX "chunks_tsv_idx" ON "assistant"."chunks" USING gin ("tsv");--> statement-breakpoint
CREATE INDEX "chunks_content_trgm_idx" ON "assistant"."chunks" USING gin ("content" gin_trgm_ops);