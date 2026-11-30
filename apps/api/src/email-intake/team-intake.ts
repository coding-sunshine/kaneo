import { isSmtpConfigured } from "@kaneo/email";
import { eq } from "drizzle-orm";
import db from "../database";
import { emailIntakeTable, projectTable } from "../database/schema";
import { ApiError } from "../errors/api-error";
import { publishEvent } from "../events";
import { ensureTriageColumn } from "../team-automation/ensure-triage-column";
import { readEmailIntakeConfig, teamIntakeAddress } from "./config";
import { createIntakeToken, hashIntakeToken } from "./intake-token";

export function intakeOff() {
  return new ApiError(409, {
    message:
      "Email intake is not set up on this instance. An administrator must add the intake mailbox settings.",
    code: "EMAIL_INTAKE_NOT_CONFIGURED",
  });
}

/**
 * The team's intake state. The address is known only to the call that just
 * made its token, which passes it in; every other read gets null.
 */
export async function getTeamIntake(
  projectId: string,
  address: string | null = null,
) {
  const config = readEmailIntakeConfig();
  const [intake] = await db
    .select({ projectId: emailIntakeTable.projectId })
    .from(emailIntakeTable)
    .where(eq(emailIntakeTable.projectId, projectId));
  const enabled = Boolean(config && intake);
  return {
    available: Boolean(config),
    repliesAvailable: isSmtpConfigured(),
    enabled,
    address: enabled ? address : null,
  };
}

/**
 * Gives the team an address and the Triage status its mail is filed into.
 * Only the call that makes the address returns it; running it again keeps
 * the address without showing it.
 */
export async function enableTeamIntake(projectId: string) {
  const config = readEmailIntakeConfig();
  if (!config) throw intakeOff();
  const token = createIntakeToken();
  const created = await db.transaction(async (tx) => {
    const [project] = await tx
      .select({ id: projectTable.id })
      .from(projectTable)
      .where(eq(projectTable.id, projectId));
    if (!project)
      throw new ApiError(404, { message: "Team not found", code: "NOT_FOUND" });
    await ensureTriageColumn(tx, projectId);
    const rows = await tx
      .insert(emailIntakeTable)
      .values({ projectId, tokenHash: hashIntakeToken(token) })
      .onConflictDoNothing({ target: emailIntakeTable.projectId })
      .returning({ projectId: emailIntakeTable.projectId });
    return rows.length > 0;
  });
  // The team may have gained a Triage status.
  await publishEvent("project.updated", { projectId });
  return getTeamIntake(
    projectId,
    created ? teamIntakeAddress(config, token) : null,
  );
}

/** Replaces the team's address. Mail to the old one is no longer filed. */
export async function rotateTeamIntake(projectId: string) {
  const config = readEmailIntakeConfig();
  if (!config) throw intakeOff();
  const token = createIntakeToken();
  const [rotated] = await db
    .update(emailIntakeTable)
    .set({ tokenHash: hashIntakeToken(token) })
    .where(eq(emailIntakeTable.projectId, projectId))
    .returning({ projectId: emailIntakeTable.projectId });
  if (!rotated)
    throw new ApiError(409, {
      message: "Email intake is off for this team. Turn it on for an address.",
      code: "EMAIL_INTAKE_OFF",
    });
  return getTeamIntake(projectId, teamIntakeAddress(config, token));
}

/** Mail to the old address is no longer filed; turning intake on again gives a new one. */
export async function disableTeamIntake(projectId: string) {
  await db
    .delete(emailIntakeTable)
    .where(eq(emailIntakeTable.projectId, projectId));
  return getTeamIntake(projectId);
}
