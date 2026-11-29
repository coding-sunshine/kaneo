import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { z } from "zod";
import db from "../../database";
import { chatChannelTable } from "../../database/schema";
import type { updateChannelBody } from "../schema";
import { forgetAiCopies } from "./forget-ai-copies";
import { getChannel } from "./get-channel";
import { loadChannel } from "./load-channel";

export async function updateChannel(
  workspaceId: string,
  channelId: string,
  userId: string,
  { archived, ...fields }: z.infer<typeof updateChannelBody>,
  isWorkspaceAdmin: () => Promise<boolean>,
) {
  // AI on or off is the one change open to members of a direct message.
  const onlyAi =
    archived === undefined &&
    Object.entries(fields).every(
      ([key, value]) => key === "aiDisabled" || value === undefined,
    );
  const channel = await loadChannel(
    workspaceId,
    channelId,
    userId,
    onlyAi ? "ai" : "manage",
  );
  // The owner's rule of 2026-11-29: any member may turn a channel's AI off,
  // but only its creator or a workspace admin turns it back on. A direct
  // message has no creator to defer to, so its members still decide.
  if (fields.aiDisabled === false && channel.aiDisabled && !channel.isDirect) {
    const [row] = await db
      .select({ createdBy: chatChannelTable.createdBy })
      .from(chatChannelTable)
      .where(eq(chatChannelTable.id, channelId));
    if (row?.createdBy !== userId && !(await isWorkspaceAdmin()))
      throw new HTTPException(403, {
        message:
          "Only the channel's creator or a workspace admin can turn AI back on",
      });
  }
  const archivedAt =
    archived === undefined
      ? undefined
      : archived
        ? (channel.archivedAt ?? new Date())
        : null;
  const changes = { ...fields, archivedAt };
  if (Object.values(changes).some((value) => value !== undefined))
    await db
      .update(chatChannelTable)
      .set(changes)
      .where(eq(chatChannelTable.id, channelId));
  if (fields.aiDisabled) await forgetAiCopies(workspaceId, channelId);
  return getChannel(workspaceId, channelId, userId);
}
