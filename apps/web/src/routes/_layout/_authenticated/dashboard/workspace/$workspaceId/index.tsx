import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TrialExpiredCallout } from "@/components/billing/trial-expired-callout";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { ActivityFeed } from "@/components/home/activity-feed";
import { CatchUpDialog } from "@/components/home/catch-up/catch-up-dialog";
import { getDayPart } from "@/components/home/day-part";
import { DoneThisWeek } from "@/components/home/done-this-week";
import { HomeProjects } from "@/components/home/home-projects";
import { StandupDraftDialog } from "@/components/home/standup/standup-draft-dialog";
import { UpNext } from "@/components/home/up-next";
import { WeekStrip } from "@/components/home/week-strip";
import { OnboardingChecklist } from "@/components/onboarding-checklist/onboarding-checklist";
import PageTitle from "@/components/page-title";
import CreateProjectModal from "@/components/shared/modals/create-project-modal";
import CreateTaskModal from "@/components/shared/modals/create-task-modal";
import { Button } from "@/components/ui/button";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useGetAssignedTasks from "@/hooks/queries/task/use-get-assigned-tasks";
import { useLocalDay } from "@/hooks/use-local-day";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDate } from "@/lib/format";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const day = useLocalDay();
  const { workspaceId } = Route.useParams();
  const {
    data: assigned,
    isLoading,
    isError,
  } = useGetAssignedTasks(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId }, true);
  const { canCreateTasks, canCreateProjects } = useWorkspacePermission();
  const [isCreateTaskOpen, setIsCreateTaskOpen] = useState(false);
  const [isCreateProjectOpen, setIsCreateProjectOpen] = useState(false);
  const needsProjectFirst = projects?.length === 0 && canCreateProjects();
  const openCreateProject = canCreateProjects()
    ? () => setIsCreateProjectOpen(true)
    : undefined;

  const greetings = {
    morning: t("workspace:home.greeting.morning"),
    afternoon: t("workspace:home.greeting.afternoon"),
    evening: t("workspace:home.greeting.evening"),
  };

  return (
    <>
      <PageTitle title={t("workspace:home.pageTitle")} />
      <WorkspaceLayout title={t("workspace:home.pageTitle")}>
        <div className="h-full overflow-y-auto">
          <TrialExpiredCallout workspaceId={workspaceId} className="m-4" />
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-9 px-4 py-6 sm:px-6 sm:py-10 lg:px-10">
            <header className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
              <div className="flex flex-col gap-1.5">
                <p className="font-medium text-[13px] text-muted-foreground">
                  {formatDate(new Date(day), {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </p>
                <h1 className="font-semibold text-3xl text-foreground tracking-tight">
                  {greetings[getDayPart()]}
                </h1>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <CatchUpDialog workspaceId={workspaceId} />
                <StandupDraftDialog workspaceId={workspaceId} />
                {canCreateTasks() && (
                  <Button
                    size="sm"
                    onClick={() =>
                      needsProjectFirst
                        ? setIsCreateProjectOpen(true)
                        : setIsCreateTaskOpen(true)
                    }
                  >
                    <Plus />
                    {t("workspace:home.newTask")}
                  </Button>
                )}
              </div>
            </header>

            <OnboardingChecklist />

            <WeekStrip
              tasks={assigned?.tasks ?? []}
              workspaceId={workspaceId}
            />

            {assigned && assigned.total > assigned.tasks.length && (
              <p className="text-muted-foreground text-xs">
                {t("workspace:home.week.truncated", {
                  shown: assigned.tasks.length,
                  total: assigned.total,
                })}
              </p>
            )}

            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_20rem]">
              <div className="flex min-w-0 flex-col gap-9">
                <UpNext
                  tasks={assigned?.tasks}
                  total={assigned?.total ?? 0}
                  isLoading={isLoading}
                  isError={isError}
                  workspaceId={workspaceId}
                />
                <DoneThisWeek workspaceId={workspaceId} day={day} />
                <HomeProjects
                  workspaceId={workspaceId}
                  onCreateProject={openCreateProject}
                />
              </div>
              <ActivityFeed workspaceId={workspaceId} />
            </div>
          </div>
        </div>
      </WorkspaceLayout>

      <CreateTaskModal
        open={isCreateTaskOpen}
        onClose={() => setIsCreateTaskOpen(false)}
      />
      <CreateProjectModal
        open={isCreateProjectOpen}
        onClose={() => setIsCreateProjectOpen(false)}
      />
    </>
  );
}
