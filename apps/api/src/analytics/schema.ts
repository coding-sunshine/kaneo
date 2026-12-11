import { z } from "../openapi";

export const projectIdParam = z.object({ projectId: z.string() });

export const analyticsQuery = z.object({
  weeks: z.coerce.number().int().min(1).max(26).default(8).openapi({
    description: "How many UTC weeks (Monday start) to cover. Default 8.",
  }),
  cycleId: z.string().max(128).optional().openapi({
    description: "A cycle of this team; adds its daily burndown.",
  }),
});
