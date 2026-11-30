CREATE TABLE "pull_request_risk" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"url" text NOT NULL,
	"head_sha" text NOT NULL,
	"level" text,
	"reason" text,
	"created_at" timestamp DEFAULT (now() AT TIME ZONE 'utc') NOT NULL,
	CONSTRAINT "pull_request_risk_workspace_url_sha_unique" UNIQUE("workspace_id","url","head_sha")
);
--> statement-breakpoint
ALTER TABLE "pull_request_risk" ADD CONSTRAINT "pull_request_risk_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE cascade;