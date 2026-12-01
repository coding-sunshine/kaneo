import { LayoutGrid, List } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { useStoredState } from "@/hooks/use-stored-state";

export type LibraryView = "list" | "grid";

const parse = (raw: unknown): LibraryView => (raw === "grid" ? "grid" : "list");

/** The person's choice of list or grid, kept on this device. */
export const useLibraryView = () =>
  useStoredState<LibraryView>("kaneo:library-view", parse, "list");

type ViewToggleProps = {
  view: LibraryView;
  onChange: (view: LibraryView) => void;
};

export function ViewToggle({ view, onChange }: ViewToggleProps) {
  const { t } = useTranslation();
  return (
    <ToggleGroup
      size="sm"
      variant="outline"
      aria-label={t("navigation:documents.library.view.label")}
      value={[view]}
      // One of the two is always on: pressing the current one keeps it.
      onValueChange={([next]) => next && onChange(next as LibraryView)}
    >
      <Toggle
        value="list"
        aria-label={t("navigation:documents.library.view.list")}
      >
        <List aria-hidden />
      </Toggle>
      <Toggle
        value="grid"
        aria-label={t("navigation:documents.library.view.grid")}
      >
        <LayoutGrid aria-hidden />
      </Toggle>
    </ToggleGroup>
  );
}
