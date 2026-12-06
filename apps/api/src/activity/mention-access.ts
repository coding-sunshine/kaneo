import { canReceiveResourceNotification } from "../notification/resource-access";

// Only people who can open the task may be named, labelled or subscribed.
export async function usersWhoCanOpenTask(taskId: string, userIds: string[]) {
  const checked = await Promise.all(
    [...new Set(userIds)].map(async (id) =>
      (await canReceiveResourceNotification(id, taskId, "task")) ? id : null,
    ),
  );
  return checked.filter((id): id is string => id !== null);
}
