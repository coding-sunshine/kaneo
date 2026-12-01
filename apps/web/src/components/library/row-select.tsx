import { useTranslation } from "react-i18next";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/cn";

type RowSelectProps = {
  title: string;
  checked: boolean;
  className?: string;
  onChange: (checked: boolean) => void;
};

/**
 * Picks a row for Move or Delete. It sits above the row's link, and its
 * touch area reaches past the box.
 */
export function RowSelect({
  title,
  checked,
  className,
  onChange,
}: RowSelectProps) {
  const { t } = useTranslation();
  return (
    <Checkbox
      checked={checked}
      onCheckedChange={(next) => onChange(Boolean(next))}
      aria-label={t("navigation:documents.library.select", { title })}
      className={cn("z-10 after:absolute after:-inset-3", className)}
    />
  );
}
