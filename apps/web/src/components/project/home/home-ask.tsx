import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentComposer } from "@/components/agent/agent-composer";
import { AgentTranscript } from "@/components/agent/agent-transcript";
import { useAgentConversation } from "@/components/agent/use-agent-conversation";
import { Spinner } from "@/components/ui/spinner";
import { useHasAgent } from "@/hooks/queries/agent/use-agent";

const STARTERS = ["starterAttention", "starterRecent"] as const;

type HomeAskProps = { workspaceId: string; projectId: string };

/** Ask the agent about this team without leaving the team home. */
export function HomeAsk({ workspaceId, projectId }: HomeAskProps) {
  const hasAgent = useHasAgent();
  if (!hasAgent) return null;
  return <AskBox workspaceId={workspaceId} projectId={projectId} />;
}

function AskBox({ workspaceId, projectId }: HomeAskProps) {
  const { t } = useTranslation();
  const [chatId, setChatId] = useState<string>();
  const { messages, proposals, isPending, pendingText, submit } =
    useAgentConversation({
      workspaceId,
      chatId,
      extra: { projectId },
      onReply: setChatId,
    });
  const started = Boolean(chatId) || pendingText !== null;

  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {t("navigation:teamHome.ask.title")}
      </h2>
      <AgentComposer
        placeholder={t("navigation:teamHome.ask.placeholder")}
        pending={isPending}
        onSubmit={submit}
      />
      {started ? (
        <>
          <div className="max-h-[420px] overflow-auto">
            <AgentTranscript
              workspaceId={workspaceId}
              chatId={chatId}
              proposals={proposals}
              messages={messages}
            />
            {isPending ? (
              <p className="mt-3 flex items-center gap-2 text-muted-foreground text-xs">
                <Spinner className="size-3" />
                {t("navigation:agent.thinking")}
              </p>
            ) : null}
          </div>
          {chatId ? (
            <Link
              to="/dashboard/workspace/$workspaceId/agent"
              params={{ workspaceId }}
              search={{ chat: chatId }}
              className="self-start text-xs text-muted-foreground hover:text-foreground"
            >
              {t("navigation:teamHome.ask.openInAgent")}
            </Link>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap gap-2">
          {STARTERS.map((key) => (
            <button
              key={key}
              type="button"
              className="rounded-md border px-2.5 py-1 text-[13px] hover:bg-accent/50"
              onClick={() => submit(t(`navigation:teamHome.ask.${key}`))}
            >
              {t(`navigation:teamHome.ask.${key}`)}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
