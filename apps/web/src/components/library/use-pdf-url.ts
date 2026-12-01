import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

/**
 * A PDF as a local address the browser's viewer can open. The API sends
 * every PDF as a download, so the page fetches the bytes with the person's
 * session and shows them itself. The type is fixed here, never taken from
 * the stored file.
 */
export function usePdfUrl(url: string | null) {
  const query = useQuery({
    queryKey: ["library-pdf", url],
    enabled: Boolean(url),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    queryFn: async () => {
      const response = await fetch(String(url), { credentials: "include" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = await response.arrayBuffer();
      return URL.createObjectURL(
        new Blob([bytes], { type: "application/pdf" }),
      );
    },
  });
  const local = query.data;
  useEffect(
    () => () => {
      if (local) URL.revokeObjectURL(local);
    },
    [local],
  );
  return query;
}
