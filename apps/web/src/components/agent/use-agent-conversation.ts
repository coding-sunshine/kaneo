import { useState } from "react";
import { useSendMessage } from "@/hooks/mutations/agent/use-agent-mutations";
import { useAgentChat } from "@/hooks/queries/agent/use-agent";
import { toast } from "@/lib/toast";

type Options = {
  workspaceId: string;
  chatId?: string;
  /** Sent with every message, such as the team the question is about. */
  extra?: { projectId?: string };
  onReply: (chatId: string) => void;
};

/** Saved messages plus what is in flight, and the submit that sends a message. */
export function useAgentConversation({
  workspaceId,
  chatId,
  extra,
  onReply,
}: Options) {
  const { data: chat } = useAgentChat(workspaceId, chatId);
  const send = useSendMessage(workspaceId);
  const [pendingText, setPendingText] = useState<string | null>(null);

  const submit = (message: string) => {
    setPendingText(message);
    send.mutate(
      { chatId, message, ...extra },
      {
        onSuccess: (reply) => reply.chatId && onReply(reply.chatId),
        onError: (error) => toast.error(error.message),
        onSettled: () => setPendingText(null),
      },
    );
  };

  const messages = [
    ...(chat?.messages ?? []),
    ...(pendingText ? [{ role: "user" as const, content: pendingText }] : []),
    ...send.live.messages,
    ...(send.live.text
      ? [{ role: "assistant" as const, content: send.live.text }]
      : []),
  ];

  return {
    messages,
    proposals: chat?.proposals,
    isPending: send.isPending,
    pendingText,
    submit,
  };
}
