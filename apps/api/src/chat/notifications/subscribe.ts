import { subscribeToEvent } from "../../events";
import { notifyChatEdit } from "./notify-edit";
import { notifyChatMessage } from "./notify-message";

subscribeToEvent<Parameters<typeof notifyChatMessage>[0]>(
  "chat.message_created",
  notifyChatMessage,
);
// Its own event: chat.message_updated also fires for reactions, pins and
// link previews, some without a message id.
subscribeToEvent<Parameters<typeof notifyChatEdit>[0]>(
  "chat.message_edited",
  notifyChatEdit,
);
