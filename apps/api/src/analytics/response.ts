import { nullableResponseTimestamp, responseTimestamp, z } from "../openapi";

export const projectAnalyticsSchema = z
  .object({
    overdue: z.object({
      count: z.number().int().openapi({
        description:
          "Open issues past their due date, canceled and archived excluded.",
      }),
      tasks: z.array(
        z.object({
          id: z.string(),
          number: z.number().int().nullable(),
          title: z.string(),
          dueDate: nullableResponseTimestamp,
          status: z.string(),
          assigneeId: z.string().nullable(),
        }),
      ),
    }),
    throughput: z.array(
      z.object({
        weekStart: responseTimestamp,
        completed: z.number().int(),
      }),
    ),
    cycleTime: z.object({
      medianHours: z.number().nullable(),
      p75Hours: z.number().nullable(),
      n: z.number().int().openapi({
        description: "Issues completed in the window that had a start time.",
      }),
    }),
    burndown: z
      .object({
        note: z.string(),
        days: z.array(
          z.object({
            date: z.string(),
            remaining: z.number().int(),
            completed: z.number().int(),
          }),
        ),
      })
      .nullable()
      .openapi({ description: "Null unless cycleId is given." }),
  })
  .openapi("ProjectAnalytics");
