import { useState } from "react";
import { type FilingProposal, proposeFiling } from "@/fetchers/library/library";

export type Proposed = {
  page: { id: string; title: string };
  proposal: FilingProposal;
};

/**
 * What the model proposes for pages just added: a title, a folder, a topic.
 * A proposal changes nothing until the person applies it. A page with nothing
 * to propose, or a workspace with no model, shows nothing.
 */
export function useFilingProposals(workspaceId: string) {
  const [proposals, setProposals] = useState<Proposed[]>([]);

  const propose = async (pages: Proposed["page"][]) => {
    for (const page of pages) {
      const proposal = await proposeFiling(workspaceId, page.id).catch(
        () => null,
      );
      if (!proposal) return;
      if (proposal.title || proposal.folder || proposal.topic)
        setProposals((current) => [...current, { page, proposal }]);
    }
  };
  const settle = (id: string) =>
    setProposals((current) => current.filter((item) => item.page.id !== id));

  return { proposals, propose, settle };
}
