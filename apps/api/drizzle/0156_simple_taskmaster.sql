ALTER TABLE "document" ADD COLUMN "is_folder" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_folder_plain" CHECK (NOT "document"."is_folder" OR (
        "document"."content" = '' AND "document"."topic_id" IS NULL
        AND "document"."status" = 'draft' AND "document"."task_id" IS NULL
      ));