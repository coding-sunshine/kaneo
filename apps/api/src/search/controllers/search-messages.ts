import { and, desc, eq, ilike, notInArray, type SQL, sql } from "drizzle-orm";
import db from "../../database";
import {
  chatChannelTable,
  chatMessageTable,
  userTable,
} from "../../database/schema";
import { aiAllowedChannel } from "../../assist/ai-allowed-channel";
import { getCatchUpPreference } from "../../catch-up/preference";
import { readableChannel } from "../../chat/readable-channel";
import { isWorkspaceGuest } from "../../guest/is-workspace-guest";
import {
  anyWordMatch,
  bodyVector,
  type FtsQuery,
  fillWithAnyWord,
  ftsMatch,
} from "../fts";
import { createdInRange, type SearchFilters } from "../filters";
import { escapeLikePattern } from "../like-pattern";
import type { SearchResult } from "../search-result";

// Chat messages from channels and direct messages the searcher can read in
// one workspace. Archived channels stay readable, so their messages count.
export async function searchMessages(params: {
  query: string;
  fts: FtsQuery | null;
  userId: string;
  workspaceId: string;
  limit: number;
  /**
   * An AI reads the results: channels marked no AI are left out, and direct
   * messages too unless the searcher opted them in.
   */
  forAi?: boolean;
  filters?: SearchFilters;
}): Promise<SearchResult[]> {
  const {
    query,
    fts,
    userId,
    workspaceId,
    limit,
    forAi,
    filters = {},
  } = params;
  const bodyFts = fts ? ftsMatch(bodyVector(chatMessageTable.body), fts) : null;
  const score = bodyFts ? bodyFts.score(2) : sql<number>`2`;
  const guest = await isWorkspaceGuest(workspaceId, userId);
  const aiFilter = forAi
    ? aiAllowedChannel(
        (await getCatchUpPreference({ workspaceId, userId }))
          .includeDirectMessages,
      )
    : undefined;

  const selectRows = (
    relevance: SQL<number>,
    match: SQL | undefined,
    order: SQL[],
    room: number,
  ) =>
    db
      .select({
        id: chatMessageTable.id,
        body: chatMessageTable.body,
        channelId: chatChannelTable.id,
        channelName: chatChannelTable.name,
        isDirect: sql<boolean>`${chatChannelTable.directKey} is not null`,
        userId: chatMessageTable.userId,
        userName: userTable.name,
        createdAt: chatMessageTable.createdAt,
        relevanceScore: relevance.as("relevanceScore"),
      })
      .from(chatMessageTable)
      .innerJoin(
        chatChannelTable,
        eq(chatChannelTable.id, chatMessageTable.channelId),
      )
      .leftJoin(userTable, eq(userTable.id, chatMessageTable.userId))
      .where(
        and(
          eq(chatChannelTable.workspaceId, workspaceId),
          readableChannel(userId, workspaceId, guest),
          aiFilter,
          createdInRange(chatMessageTable.createdAt, filters),
          match,
        ),
      )
      .orderBy(...order, desc(chatMessageTable.createdAt))
      .limit(room);

  const rows = await fillWithAnyWord(
    await selectRows(
      score,
      bodyFts?.match ??
        ilike(chatMessageTable.body, `%${escapeLikePattern(query)}%`),
      [desc(score)],
      limit,
    ),
    limit,
    fts,
    (any, exclude, room) => {
      const m = anyWordMatch(bodyVector(chatMessageTable.body), any);
      return selectRows(
        m.score,
        and(m.match, notInArray(chatMessageTable.id, exclude)),
        m.order,
        room,
      );
    },
  );

  return rows.map((row) => ({
    id: row.id,
    type: "message",
    // A direct message has no name; the client titles it after its people.
    title: row.isDirect ? "" : row.channelName,
    content: row.body,
    channelId: row.channelId,
    isDirect: row.isDirect,
    workspaceId,
    userId: row.userId ?? undefined,
    userName: row.userName ?? undefined,
    createdAt: row.createdAt,
    relevanceScore: row.relevanceScore,
  }));
}
