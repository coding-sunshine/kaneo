import { useQuery } from "@tanstack/react-query";
import { getBilling } from "@/fetchers/billing/get-billing";

export function useGetBilling(workspaceId: string | undefined) {
  return useQuery({
    queryKey: ["billing", workspaceId],
    queryFn: () => getBilling(workspaceId as string),
    enabled: Boolean(workspaceId),
    // Home asks with the route's id before the sidebar knows the workspace;
    // the sidebar's later key must reuse that answer, not fetch it again.
    staleTime: 30_000,
  });
}
