import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SettingsCard } from "@/components/settings/settings-card";
import { SettingsRow } from "@/components/settings/settings-row";
import { Button } from "@/components/ui/button";
import rotateEmailIntake from "@/fetchers/email-intake/rotate-email-intake";
import setEmailIntake from "@/fetchers/email-intake/set-email-intake";
import { useEmailIntake } from "@/hooks/queries/email-intake/use-email-intake";

/** The team's intake address: mail sent to it becomes a Triage ticket. */
export function EmailIntakeCard({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Only people who can change the team may see its intake.
  const { data, isError } = useEmailIntake(projectId);
  // The API returns the address only to the call that created it, so it is
  // kept here, with its team: a refetch would answer null.
  const [revealed, setRevealed] = useState<{
    projectId: string;
    address: string | null;
  } | null>(null);
  const onChanged = (team: string, next: NonNullable<typeof data>) => {
    setRevealed({ projectId: team, address: next.address });
    queryClient.setQueryData(["email-intake", team], next);
  };
  const failed = () =>
    toast.error(t("settings:projectTriage.emailIntake.failed"));
  const toggle = useMutation({
    mutationFn: (change: { projectId: string; enabled: boolean }) =>
      setEmailIntake(change.projectId, change.enabled),
    onSuccess: async (next, change) => {
      onChanged(change.projectId, next);
      // Turning intake on can add the Triage status.
      await Promise.all(
        [["projects"], ["tasks", change.projectId]].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: failed,
  });
  const rotate = useMutation({
    mutationFn: (team: string) => rotateEmailIntake(team),
    onSuccess: (next, team) => onChanged(team, next),
    onError: failed,
  });

  const enabled = data?.enabled ?? false;
  const address =
    enabled && revealed?.projectId === projectId ? revealed.address : null;
  const copy = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      toast.success(t("settings:projectTriage.emailIntake.copied"));
    } catch {
      toast.error(t("settings:projectTriage.emailIntake.copyFailed"));
    }
  };

  if (isError) return null;

  return (
    <SettingsCard>
      <SettingsRow
        title={t("settings:projectTriage.emailIntake.title")}
        description={t("settings:projectTriage.emailIntake.description")}
        stack
      >
        {data?.available && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate({ projectId, enabled: !enabled })}
          >
            {enabled
              ? t("settings:projectTriage.emailIntake.disable")
              : t("settings:projectTriage.emailIntake.enable")}
          </Button>
        )}
      </SettingsRow>
      {data && !data.available && (
        <p role="status" className="px-4 pb-3.5 text-muted-foreground text-sm">
          {t("settings:projectTriage.emailIntake.off")}
        </p>
      )}
      {enabled && (
        <div className="flex flex-col gap-2 px-4 pb-3.5">
          {address ? (
            <>
              <div className="flex items-center gap-2">
                <span className="text-muted-foreground text-sm">
                  {t("settings:projectTriage.emailIntake.address")}
                </span>
                <code className="min-w-0 truncate rounded bg-muted px-1.5 py-0.5 text-sm">
                  {address}
                </code>
                <Button type="button" variant="ghost" size="sm" onClick={copy}>
                  {t("settings:projectTriage.emailIntake.copy")}
                </Button>
              </div>
              <p className="text-muted-foreground text-sm">
                {t("settings:projectTriage.emailIntake.shownOnce")}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground text-sm">
              {t("settings:projectTriage.emailIntake.hidden")}
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={rotate.isPending}
            onClick={() => rotate.mutate(projectId)}
          >
            {t("settings:projectTriage.emailIntake.rotate")}
          </Button>
          {!data?.repliesAvailable && (
            <p role="status" className="text-muted-foreground text-sm">
              {t("settings:projectTriage.emailIntake.repliesOff")}
            </p>
          )}
        </div>
      )}
    </SettingsCard>
  );
}
