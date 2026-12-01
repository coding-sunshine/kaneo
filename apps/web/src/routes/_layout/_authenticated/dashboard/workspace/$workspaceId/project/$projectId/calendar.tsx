import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { addMonths, startOfMonth, subMonths } from "date-fns";
import { Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import CalendarToolbar from "@/components/calendar/calendar-toolbar";
import CreateCalendarEventDialog from "@/components/calendar/create-calendar-event-dialog";
import MonthAgenda from "@/components/calendar/month-agenda";
import MonthGrid from "@/components/calendar/month-grid";
import { buildMonthWeeks } from "@/components/calendar/month-grid-model";
import ProjectLayout from "@/components/common/project-layout";
import PageTitle from "@/components/page-title";
import { DisplaySection } from "@/components/project/display/display-section";
import { WeekStartControl } from "@/components/project/display/week-start-control";
import { ActiveFiltersBar } from "@/components/project/task-filters/active-filters-bar";
import { ProjectToolbar } from "@/components/project/toolbar/project-toolbar";
import { TaskCount } from "@/components/project/toolbar/task-count";
import { useProjectTaskView } from "@/components/project/toolbar/use-project-task-view";
import { LayoutSwitch } from "@/components/project/views/layout-switch";
import TaskDetailsSheet from "@/components/task/task-details-sheet";
import { Button } from "@/components/ui/button";
import { useMonthCalendarEvents } from "@/hooks/queries/calendar-sync/use-month-calendar-events";
import { useGetTasks } from "@/hooks/queries/task/use-get-tasks";
import { useIsMobile } from "@/hooks/use-mobile";
import { toCalendarTasks } from "@/lib/calendar-tasks";
import useGetProjectTaskRelations from "@/hooks/queries/task-relation/use-get-project-task-relations";
import { scopeProjectToView } from "@/lib/status-category";
import { useUserPreferencesStore } from "@/store/user-preferences";

type CalendarSearchParams = {
  taskId?: string;
  view?: "active" | "backlog";
};

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/project/$projectId/calendar",
)({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>): CalendarSearchParams => ({
    taskId: typeof search.taskId === "string" ? search.taskId : undefined,
    view:
      search.view === "active" || search.view === "backlog"
        ? search.view
        : undefined,
  }),
});

// Lanes are capped so a busy week cannot push a row taller than the viewport;
// anything past the cap surfaces as a per-day overflow hint. Phones use the
// agenda list instead of the grid.
const MAX_LANES_DESKTOP = 3;
const NO_RELATIONS = [] as const;

function RouteComponent() {
  const { t } = useTranslation();
  const { projectId, workspaceId } = Route.useParams();
  const { taskId, view: presetView } = Route.useSearch();
  const navigate = useNavigate();
  const { data: fullProject, isLoading, isError } = useGetTasks(projectId);
  const {
    data: relationData,
    isLoading: relationsLoading,
    isError: relationsError,
  } = useGetProjectTaskRelations(projectId);
  const relations = relationsError
    ? NO_RELATIONS
    : (relationData ?? NO_RELATIONS);
  const project = useMemo(
    () =>
      fullProject && presetView
        ? scopeProjectToView(fullProject, presetView)
        : fullProject,
    [fullProject, presetView],
  );
  const weekStartsOn = useUserPreferencesStore((state) => state.weekStartsOn);
  const isMobile = useIsMobile();
  const view = useProjectTaskView({
    project,
    projectId,
    workspaceId,
    scope: "schedule",
  });
  const [visibleMonth, setVisibleMonth] = useState(() =>
    startOfMonth(new Date()),
  );

  const allScheduledTasks = useMemo(
    () => toCalendarTasks(project, relations),
    [project, relations],
  );
  const scheduledTasks = useMemo(
    () => toCalendarTasks(project, relations, view.filters.filteredProject),
    [project, view.filters.filteredProject, relations],
  );

  const weeks = useMemo(
    () => buildMonthWeeks(visibleMonth, weekStartsOn),
    [visibleMonth, weekStartsOn],
  );

  const calendar = useMonthCalendarEvents(weeks);
  const [creatingEvent, setCreatingEvent] = useState(false);

  const handlePreviousMonth = useCallback(() => {
    setVisibleMonth((current) => subMonths(current, 1));
  }, []);

  const handleNextMonth = useCallback(() => {
    setVisibleMonth((current) => addMonths(current, 1));
  }, []);

  const handleToday = useCallback(() => {
    setVisibleMonth(startOfMonth(new Date()));
  }, []);

  const handleOpenTask = useCallback(
    (nextTaskId: string) => {
      navigate({ to: ".", search: { taskId: nextTaskId }, replace: true });
    },
    [navigate],
  );

  const handleCloseTaskSheet = useCallback(() => {
    navigate({ to: ".", search: {}, replace: true });
  }, [navigate]);

  return (
    <ProjectLayout
      projectId={projectId}
      workspaceId={workspaceId}
      activeView="calendar"
      toolbar={
        <ProjectToolbar
          view={view}
          display={
            <>
              <DisplaySection>
                <LayoutSwitch
                  workspaceId={workspaceId}
                  projectId={projectId}
                  currentRoute="calendar"
                  currentView="calendar"
                />
              </DisplaySection>
              <DisplaySection>
                <WeekStartControl />
              </DisplaySection>
            </>
          }
        />
      }
      summary={
        <TaskCount
          shown={scheduledTasks.length}
          total={allScheduledTasks.length}
        />
      }
      filterBar={
        <ActiveFiltersBar
          subjects={view.subjects}
          onClear={view.filters.clearFilters}
          matchAny={view.filters.filters.matchAny}
          onMatchAnyChange={view.filters.setMatchAny}
          customFieldValues={view.filters.customFieldValues}
        />
      }
    >
      <PageTitle
        title={
          project
            ? t("tasks:calendar.pageTitle", { name: project.name })
            : undefined
        }
      />
      <div className="flex h-full min-h-0 flex-col bg-background">
        <CalendarToolbar
          visibleMonth={visibleMonth}
          onPreviousMonth={handlePreviousMonth}
          onNextMonth={handleNextMonth}
          onToday={handleToday}
          actions={
            calendar.connected.length > 0 && (
              <Button
                variant="outline"
                size="xs"
                className="min-h-11 touch-manipulation sm:min-h-0"
                onClick={() => setCreatingEvent(true)}
              >
                <Plus />
                {t("tasks:calendar.newEvent")}
              </Button>
            )
          }
        />

        {calendar.unavailable.length > 0 && (
          <div className="border-b border-border/80 px-4 py-2 text-center">
            <p role="status" className="text-xs text-muted-foreground">
              {t("tasks:calendar.eventsUnavailable")}
            </p>
          </div>
        )}

        {isLoading || relationsLoading ? (
          <div className="border-b border-border/80 px-4 py-3 text-center">
            <p className="text-sm text-muted-foreground">
              {t("common:empty.loading")}
            </p>
          </div>
        ) : isError ? (
          <div className="border-b border-border/80 px-4 py-3 text-center">
            <p className="text-sm font-semibold text-destructive">
              {t("tasks:calendar.loadError")}
            </p>
          </div>
        ) : allScheduledTasks.length === 0 ? (
          <div className="border-b border-border/80 px-4 py-3 text-center">
            <p className="text-sm font-semibold text-foreground">
              {t("tasks:calendar.noTasks")}
            </p>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {t("tasks:calendar.noTasksSubtitle")}
            </p>
          </div>
        ) : scheduledTasks.length === 0 ? (
          <div className="border-b border-border/80 px-4 py-3 text-center">
            <p className="text-sm text-muted-foreground">
              {t("tasks:filterBar.noMatches")}
            </p>
          </div>
        ) : null}

        {!isLoading &&
          !relationsLoading &&
          !isError &&
          (isMobile ? (
            (scheduledTasks.length > 0 || calendar.eventsByDay.size > 0) && (
              <MonthAgenda
                tasks={scheduledTasks}
                eventsByDay={calendar.eventsByDay}
                visibleMonth={visibleMonth}
                projectSlug={project?.slug}
                onOpenTask={handleOpenTask}
              />
            )
          ) : (
            <MonthGrid
              weeks={weeks}
              tasks={scheduledTasks}
              visibleMonth={visibleMonth}
              maxLanes={MAX_LANES_DESKTOP}
              eventsByDay={calendar.eventsByDay}
              projectSlug={project?.slug}
              onOpenTask={handleOpenTask}
            />
          ))}

        {calendar.connected.length > 0 && (
          <CreateCalendarEventDialog
            open={creatingEvent}
            onOpenChange={setCreatingEvent}
            providers={calendar.connected}
          />
        )}

        <TaskDetailsSheet
          taskId={taskId}
          projectId={projectId}
          workspaceId={workspaceId}
          onClose={handleCloseTaskSheet}
        />
      </div>
    </ProjectLayout>
  );
}
