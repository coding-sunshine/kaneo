CREATE TABLE "file_text" (
	"asset_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"status" text NOT NULL,
	"text" text DEFAULT '' NOT NULL,
	"read_at" timestamp DEFAULT (now() AT TIME ZONE 'utc') NOT NULL
);
--> statement-breakpoint
DROP INDEX "semantic_chunk_document_idx";--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD COLUMN "asset_id" text;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD COLUMN "part" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD COLUMN "text" text;--> statement-breakpoint
ALTER TABLE "file_text" ADD CONSTRAINT "file_text_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_text" ADD CONSTRAINT "file_text_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_text_workspace_idx" ON "file_text" USING btree ("workspace_id","read_at");--> statement-breakpoint
CREATE INDEX "file_text_search_idx" ON "file_text" USING gin (to_tsvector('simple', left(coalesce("text", ''), 100000)));--> statement-breakpoint
ALTER TABLE "semantic_chunk" ADD CONSTRAINT "semantic_chunk_asset_id_asset_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "semantic_chunk_asset_idx" ON "semantic_chunk" USING btree ("asset_id","part");--> statement-breakpoint
CREATE UNIQUE INDEX "semantic_chunk_document_idx" ON "semantic_chunk" USING btree ("document_id","part");--> statement-breakpoint
-- Documents are embedded in parts now: the indexer walks them once more. A short document keeps its hash, so only long ones are sent again.
DELETE FROM "semantic_index_state" WHERE "kind" = 'document';
