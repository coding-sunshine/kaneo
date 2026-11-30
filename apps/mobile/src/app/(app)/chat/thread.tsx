import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams } from "expo-router";
import { useTranslation } from "react-i18next";
import { FlatList, View } from "react-native";

import { ErrorState, Loading, Screen, TopBar } from "@/components/screen";
import { Txt } from "@/components/text";
import { MessageRow } from "@/features/chat/message-row";
import { userMessage } from "@/lib/api/client";
import { api } from "@/lib/api/endpoints";
import { qk } from "@/lib/query";
import { useRealtime } from "@/lib/realtime";

/** The replies under one message, oldest first. Replying stays on the web. */
export default function ChatThreadScreen() {
  const { t } = useTranslation(["mobile"]);
  const client = useQueryClient();
  const { channelId, workspaceId, messageId } = useLocalSearchParams<{
    channelId: string;
    workspaceId: string;
    messageId: string;
  }>();
  const replies = useQuery({
    queryKey: qk.chatReplies(messageId),
    queryFn: () => api.chatReplies(workspaceId, channelId, messageId),
  });
  useRealtime(`api/ws/chat/${channelId}`, (event) => {
    if (
      event.type === "CHAT_MESSAGE_CREATED" ||
      event.type === "CHAT_MESSAGE_UPDATED"
    )
      void client.invalidateQueries({ queryKey: qk.chatReplies(messageId) });
  });

  return (
    <Screen surface>
      <TopBar>
        <Txt variant="section" numberOfLines={1} style={{ flex: 1 }}>
          {t("mobile:chat.thread")}
        </Txt>
      </TopBar>
      {replies.isLoading ? (
        <Loading />
      ) : replies.error ? (
        <ErrorState
          message={userMessage(replies.error)}
          onRetry={() => void replies.refetch()}
        />
      ) : !replies.data?.length ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <Txt variant="bodySm" tone="muted" center>
            {t("mobile:chat.noReplies")}
          </Txt>
        </View>
      ) : (
        <FlatList
          data={replies.data}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <MessageRow message={item} showAuthor />}
          contentContainerStyle={{ paddingVertical: 12 }}
        />
      )}
    </Screen>
  );
}
