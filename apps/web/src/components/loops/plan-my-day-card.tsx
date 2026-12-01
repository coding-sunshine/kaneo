import { Sunrise } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CopyValueButton } from "@/components/project/code-hosting/copy-value-button";
import { getApiUrl } from "@/fetchers/get-api-url";

/** How to connect Claude to this instance and ask it for a plan of the day. */
export function PlanMyDayCard() {
  const { t } = useTranslation();
  const address = getApiUrl("mcp");
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card p-3">
      <Sunrise className="size-3.5 text-amber-500" aria-hidden="true" />
      <h2 className="font-medium text-[13px]">
        {t("navigation:loops.planDay.title")}
      </h2>
      <p className="text-muted-foreground text-xs">
        {t("navigation:loops.planDay.description")}
      </p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-md border border-border/70 bg-muted/40 px-2 py-1.5 text-xs">
          {address}
        </code>
        <CopyValueButton
          value={address}
          label={t("navigation:loops.planDay.copyAddress")}
        />
      </div>
      <p className="text-muted-foreground text-xs">
        {t("navigation:loops.planDay.ask")}
      </p>
    </section>
  );
}
