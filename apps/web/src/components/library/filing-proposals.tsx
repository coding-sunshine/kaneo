import { useTranslation } from "react-i18next";
import { FilingProposalRow } from "./filing-proposal-row";
import type { Proposed } from "./use-filing-proposals";

type FilingProposalsProps = {
  workspaceId: string;
  proposals: Proposed[];
  onSettled: (pageId: string) => void;
};

/** Where the files just added could go. Nothing moves until it is applied. */
export function FilingProposals({
  workspaceId,
  proposals,
  onSettled,
}: FilingProposalsProps) {
  const { t } = useTranslation();
  if (!proposals.length) return null;
  const key = "navigation:documents.library.filing";
  return (
    <section
      aria-label={t(`${key}.title`)}
      className="mt-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-[13px]"
    >
      <h3 className="font-medium text-muted-foreground text-xs">
        {t(`${key}.title`)}
      </h3>
      <p className="text-muted-foreground text-xs">{t(`${key}.hint`)}</p>
      <ul className="mt-1 divide-y divide-border">
        {proposals.map((item) => (
          <FilingProposalRow
            key={item.page.id}
            workspaceId={workspaceId}
            {...item}
            onSettled={() => onSettled(item.page.id)}
          />
        ))}
      </ul>
    </section>
  );
}
