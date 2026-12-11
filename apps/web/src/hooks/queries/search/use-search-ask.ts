import { useMutation } from "@tanstack/react-query";
import { searchAsk } from "@/fetchers/search/ask";

/** Runs the ask endpoint on demand; it spends AI budget, so never on a keystroke. */
function useSearchAsk(workspaceId: string) {
  return useMutation({
    mutationFn: (question: string) => searchAsk(workspaceId, question),
  });
}

export default useSearchAsk;
