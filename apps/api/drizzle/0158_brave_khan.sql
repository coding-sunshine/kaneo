ALTER TABLE "ai_feature_setting" ADD COLUMN "search_rerank" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_feature_setting" ADD COLUMN "search_answer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD COLUMN "activity_id" text;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD COLUMN "document_comment_id" text;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD CONSTRAINT "semantic_chunk_activity_id_activity_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD CONSTRAINT "semantic_chunk_document_comment_id_document_comment_id_fk" FOREIGN KEY ("document_comment_id") REFERENCES "public"."document_comment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_comment_search_en_idx" ON "activity" USING gin (to_tsvector('english', left(coalesce("content", ''), 100000))) WHERE "activity"."type" = 'comment';--> statement-breakpoint
CREATE INDEX "document_comment_search_en_idx" ON "document_comment" USING gin (to_tsvector('english', left(coalesce("content", ''), 100000)));--> statement-breakpoint
CREATE INDEX "document_search_en_idx" ON "document" USING gin ((setweight(to_tsvector('english', left(coalesce("title", ''), 100000)), 'A') || setweight(to_tsvector('english', left(coalesce("content", ''), 100000)), 'B')));--> statement-breakpoint
CREATE UNIQUE INDEX "semantic_chunk_activity_idx" ON "semantic_chunk" USING btree ("activity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "semantic_chunk_document_comment_idx" ON "semantic_chunk" USING btree ("document_comment_id");--> statement-breakpoint
CREATE INDEX "task_search_en_idx" ON "task" USING gin ((setweight(to_tsvector('english', left(coalesce("title", ''), 100000)), 'A') || setweight(to_tsvector('english', left(coalesce("description", ''), 100000)), 'B')));--> statement-breakpoint
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS pg_trgm;
  EXCEPTION WHEN insufficient_privilege OR feature_not_supported OR undefined_file THEN
    RAISE NOTICE 'pg_trgm not available (%), typo matching in search stays off', SQLERRM;
  END;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS "task_title_trgm_idx" ON "task" USING gin ("title" gin_trgm_ops);
  END IF;
END
$$;
