import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/cn";

type AiRisk = { level: "low" | "medium" | "high"; reason: string };

const AI_LABEL = {
  low: "workspace:reviews.chips.riskLow",
  medium: "workspace:reviews.chips.riskMedium",
  high: "workspace:reviews.chips.riskHigh",
} as const;

// Linear only flags High (3) and Very high (4); lower scores stay off the row.
// The AI's score, used when no trusted comment scored the commit, shows at every level.
export function ReviewRowRisk({
  level,
  aiRisk,
}: {
  level?: number | null;
  aiRisk?: AiRisk | null;
}) {
  const { t } = useTranslation();
  if (!level && aiRisk) {
    return (
      <span
        title={t("workspace:reviews.chips.riskScoredByAi", {
          reason: aiRisk.reason,
          interpolation: { escapeValue: false },
        })}
        className={cn(
          "inline-flex shrink-0 items-center gap-1 text-xs",
          aiRisk.level === "high" ? "text-orange-500" : "text-muted-foreground",
        )}
      >
        <ShieldAlert aria-hidden className="size-3.5" />
        {t(AI_LABEL[aiRisk.level])}
      </span>
    );
  }
  if (!level || level < 3) return null;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs",
        level === 4 ? "text-due-overdue" : "text-orange-500",
      )}
    >
      <ShieldAlert aria-hidden className="size-3.5" />
      {t(
        level === 4
          ? "workspace:reviews.chips.riskVeryHigh"
          : "workspace:reviews.chips.riskHigh",
      )}
    </span>
  );
}
