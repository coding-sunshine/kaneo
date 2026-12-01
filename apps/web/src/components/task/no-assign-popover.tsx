import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/**
 * The assignee of someone whose role cannot assign: a click says why, where
 * a field that does nothing reads as broken.
 */
export function NoAssignPopover({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="w-60 p-3 text-[13px] text-muted-foreground"
        align="start"
      >
        {t("tasks:popover.assignee.notAllowed")}
      </PopoverContent>
    </Popover>
  );
}
