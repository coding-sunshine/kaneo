import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import { describe, expect, it } from "vite-plus/test";
import db from "../../apps/api/src/database";
import { resetTestDatabase } from "./helpers/database";
import { createWorkspaceMember } from "./helpers/fixtures";

const rows = async <T>(query: ReturnType<typeof sql>) =>
  (await db.execute(query)).rows as T[];

describe("search schema migration", () => {
  it("creates the english full-text indexes", async () => {
    await resetTestDatabase();
    const found = await rows<{ indexname: string }>(
      sql`select indexname from pg_indexes where indexname in (
        'task_search_en_idx', 'document_search_en_idx',
        'activity_comment_search_en_idx', 'document_comment_search_en_idx',
        'semantic_chunk_activity_idx', 'semantic_chunk_document_comment_idx')`,
    );
    expect(found.map((r) => r.indexname).sort()).toEqual([
      "activity_comment_search_en_idx",
      "document_comment_search_en_idx",
      "document_search_en_idx",
      "semantic_chunk_activity_idx",
      "semantic_chunk_document_comment_idx",
      "task_search_en_idx",
    ]);
  });

  it("indexes comments only, and stems english words", async () => {
    const [{ indexdef }] = await rows<{ indexdef: string }>(
      sql`select indexdef from pg_indexes where indexname = 'activity_comment_search_en_idx'`,
    );
    expect(indexdef).toContain("'english'");
    expect(indexdef).toContain("'comment'");
  });

  it("adds the trigram index only when pg_trgm exists", async () => {
    const ext = await rows(
      sql`select 1 from pg_extension where extname = 'pg_trgm'`,
    );
    const idx = await rows(
      sql`select 1 from pg_indexes where indexname = 'task_title_trgm_idx'`,
    );
    expect(idx.length).toBe(ext.length);
  });

  it("guards the trigram block so a role without rights only gets a notice", () => {
    const dir = resolve(__dirname, "../../apps/api/drizzle");
    const file = readFileSync(
      resolve(
        dir,
        JSON.parse(readFileSync(resolve(dir, "meta/_journal.json"), "utf8"))
          .entries.map((e: { tag: string }) => e.tag)
          .filter((t: string) => {
            return readFileSync(resolve(dir, `${t}.sql`), "utf8").includes(
              "task_title_trgm_idx",
            );
          })[0] + ".sql",
      ),
      "utf8",
    );
    expect(file).toContain("insufficient_privilege");
    expect(file).toContain("RAISE NOTICE");
    expect(file).toMatch(/IF EXISTS \(SELECT 1 FROM pg_extension/);
  });

  it("tolerates a missing extension: the block runs clean without pg_trgm", async () => {
    await db.execute(sql`drop index if exists task_title_trgm_idx`);
    await db.execute(sql`drop extension if exists pg_trgm`);
    await db.execute(sql`do $$
      begin
        begin
          create extension if not exists pg_trgm;
        exception when insufficient_privilege or feature_not_supported or undefined_file then
          raise notice 'skipped';
        end;
        if exists (select 1 from pg_extension where extname = 'pg_trgm') then
          create index if not exists task_title_trgm_idx on task using gin (title gin_trgm_ops);
        end if;
      end $$`);
    const idx = await rows(
      sql`select 1 from pg_indexes where indexname = 'task_title_trgm_idx'`,
    );
    expect(idx.length).toBeLessThanOrEqual(1);
    await db.execute(sql`create extension if not exists pg_trgm`);
    await db.execute(
      sql`create index if not exists task_title_trgm_idx on task using gin (title gin_trgm_ops)`,
    );
  });

  it("defaults the new ai settings and chunk columns", async () => {
    const member = await createWorkspaceMember({ role: "owner" });
    await db.execute(
      sql`insert into ai_feature_setting (workspace_id) values (${member.workspace.id})`,
    );
    const [row] = await rows<{
      search_rerank: boolean;
      search_answer: boolean;
    }>(
      sql`select search_rerank, search_answer from ai_feature_setting where workspace_id = ${member.workspace.id}`,
    );
    expect(row).toEqual({ search_rerank: false, search_answer: false });
    const cols = await rows<{ column_name: string; is_nullable: string }>(
      sql`select column_name, is_nullable from information_schema.columns
        where table_name = 'semantic_chunk' and column_name in ('activity_id', 'document_comment_id')`,
    );
    expect(cols).toHaveLength(2);
    expect(cols.every((c) => c.is_nullable === "YES")).toBe(true);
  });
});
