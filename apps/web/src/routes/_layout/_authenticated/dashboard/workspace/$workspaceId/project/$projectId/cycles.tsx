import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import ProjectLayout from "@/components/common/project-layout";
import { CycleList } from "@/components/cycle/cycle-list";
import PageTitle from "@/components/page-title";
import { teamPageTitle } from "@/lib/team-page-title";
import useGetProject from "@/hooks/queries/project/use-get-project";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/cycles",
)({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { workspaceId, projectId } = Route.useParams();
  const { data: project } = useGetProject({ id: projectId, workspaceId });

  return (
    <>
      <PageTitle
        title={teamPageTitle(project?.name, t("workspace:cycles.pageTitle"))}
      />
      <ProjectLayout
        projectId={projectId}
        workspaceId={workspaceId}
        showViewSwitcher={false}
        crumb={t("navigation:sidebar.cycles")}
      >
        <CycleList workspaceId={workspaceId} projectId={projectId} />
      </ProjectLayout>
    </>
  );
}
