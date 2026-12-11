import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { QueryChip } from "@/components/search-page/query-chips";

/** The operators the server read from the query, each one removable from the box. */
export function QueryChipsBar({
  chips,
  onRemove,
}: {
  chips: QueryChip[];
  onRemove: (chip: QueryChip) => void;
}) {
  const { t } = useTranslation();
  if (chips.length === 0) return null;
  const label = (chip: QueryChip) => {
    switch (chip.kind) {
      case "status":
      case "label":
        return `${chip.kind}:${chip.value}`;
      case "assignee":
        return `@${chip.value}`;
      case "phrase":
        return `"${chip.value}"`;
      case "ticket":
        return chip.value;
      default:
        return t(`workspace:search.chips.${chip.kind}`, { value: chip.value });
    }
  };

  return (
    <ul
      aria-label={t("workspace:search.chips.title")}
      className="mt-2 flex flex-wrap gap-1.5"
    >
      {chips.map((chip) => (
        <li
          key={chip.id}
          className="inline-flex items-center gap-1 rounded-md border border-border/70 bg-muted/30 px-1.5 py-0.5 text-xs"
        >
          <span>{label(chip)}</span>
          {chip.removable && (
            <button
              type="button"
              aria-label={t("workspace:search.chips.remove", {
                value: label(chip),
              })}
              onClick={() => onRemove(chip)}
              className="rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
