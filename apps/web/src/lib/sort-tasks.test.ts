import { describe, expect, it } from "vite-plus/test";
import type Task from "@/types/task";
import { sortTasks } from "./sort-tasks";

const task = (number: number, fields: Partial<Task> = {}) =>
  ({
    id: `t${number}`,
    number,
    title: `Task ${number}`,
    priority: null,
    dueDate: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    ...fields,
  }) as Task;

const numbers = (tasks: Task[]) => tasks.map((item) => item.number);

describe("sortTasks", () => {
  it("keeps the given order for manual sort", () => {
    const tasks = [task(3), task(9), task(1)];
    expect(sortTasks(tasks, { field: "position", direction: "asc" })).toBe(
      tasks,
    );
  });

  it("orders equal priorities by issue number, newest first", () => {
    const tasks = [
      task(208),
      task(170),
      task(164, { priority: "high" }),
      task(192),
      task(194, { priority: "high" }),
    ];
    expect(
      numbers(sortTasks(tasks, { field: "priority", direction: "desc" })),
    ).toEqual([194, 164, 208, 192, 170]);
  });

  it("keeps newest first among ties when the direction is ascending", () => {
    const tasks = [task(1), task(3, { priority: "low" }), task(2)];
    expect(
      numbers(sortTasks(tasks, { field: "priority", direction: "asc" })),
    ).toEqual([2, 1, 3]);
  });

  it("orders tasks without a due date by issue number after dated ones", () => {
    const tasks = [task(5), task(7), task(6, { dueDate: "2026-12-01" })];
    expect(
      numbers(sortTasks(tasks, { field: "dueDate", direction: "asc" })),
    ).toEqual([6, 7, 5]);
  });
});
