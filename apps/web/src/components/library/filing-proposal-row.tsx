import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  moveDocumentPage,
  updateDocument,
} from "@/fetchers/document/documents";
import { fileDocumentOnTopic } from "@/fetchers/topic/topics";
import { documentsKey } from "@/hooks/queries/document/use-documents";
import { toast } from "@/lib/toast";
import type { Proposed } from "./use-filing-proposals";

type FilingProposalRowProps = Proposed & {
  workspaceId: string;
  onSettled: () => void;
};

/**
 * One page's proposal. The title and the folder are ticked; the topic is
 * not, because filing on a topic moves the page to the topic's place and
 * puts it up for review.
 */
export function FilingProposalRow({
  workspaceId,
  page,
  proposal,
  onSettled,
}: FilingProposalRowProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const id = useId();
  const [picked, setPicked] = useState({
    title: Boolean(proposal.title),
    folder: Boolean(proposal.folder),
    topic: false,
  });
  const key = "navigation:documents.library.filing";
  const apply = useMutation({
    mutationFn: async () => {
      if (picked.title && proposal.title)
        await updateDocument(workspaceId, page.id, { title: proposal.title });
      if (picked.folder && proposal.folder)
        await moveDocumentPage(workspaceId, page.id, proposal.folder.id);
      if (picked.topic && proposal.topic)
        await fileDocumentOnTopic({
          workspaceId,
          id: proposal.topic.id,
          documentId: page.id,
        });
    },
    onSuccess: () => {
      toast.success(t(`${key}.applied`));
      onSettled();
    },
    onError: (error) => toast.error(error.message),
    // A step may have gone through before one failed.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: documentsKey(workspaceId) }),
  });
  const choices = [
    proposal.title && {
      name: "title" as const,
      label: t(`${key}.rename`, { title: proposal.title }),
    },
    proposal.folder && {
      name: "folder" as const,
      label: t(`${key}.move`, { folder: proposal.folder.title }),
    },
    proposal.topic && {
      name: "topic" as const,
      label: t(`${key}.topic`, { topic: proposal.topic.name }),
      hint: t(`${key}.topicHint`),
    },
  ].filter((choice) => !!choice);

  return (
    <li className="flex flex-col gap-2 py-2.5 @2xl:flex-row @2xl:items-start @2xl:gap-4">
      <p className="min-w-0 truncate font-medium @2xl:w-56 @2xl:shrink-0">
        {page.title}
      </p>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {choices.map((choice) => (
          <label
            key={choice.name}
            htmlFor={`${id}-${choice.name}`}
            className="flex items-start gap-2"
          >
            <Checkbox
              id={`${id}-${choice.name}`}
              className="mt-0.5"
              checked={picked[choice.name]}
              onCheckedChange={(checked) =>
                setPicked((current) => ({ ...current, [choice.name]: checked }))
              }
            />
            <span className="min-w-0">
              {choice.label}
              {"hint" in choice && (
                <span className="block text-muted-foreground text-xs">
                  {choice.hint}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      <div className="flex shrink-0 gap-1.5">
        <Button
          size="xs"
          disabled={
            apply.isPending || !(picked.title || picked.folder || picked.topic)
          }
          onClick={() => apply.mutate()}
        >
          {t(`${key}.apply`)}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={apply.isPending}
          onClick={onSettled}
        >
          {t(`${key}.dismiss`)}
        </Button>
      </div>
    </li>
  );
}
