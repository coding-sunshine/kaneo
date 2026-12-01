/** An issue's key as people write it, e.g. ENG-97. */
export const issueKey = (task: {
  projectSlug: string;
  number: number | null;
}) =>
  `${task.projectSlug.toUpperCase()}${task.number == null ? "" : `-${task.number}`}`;
