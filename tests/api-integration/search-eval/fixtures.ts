import { randomUUID } from "node:crypto";
import { vi } from "vite-plus/test";
import db from "../../../apps/api/src/database";
import * as schema from "../../../apps/api/src/database/schema";
import { indexSemanticChunks } from "../../../apps/api/src/semantic-search/index-chunks";
import { saveSemanticSearchSwitch } from "../../../apps/api/src/semantic-search/workspace-setting";
import { restrictToProjects } from "../helpers/project-access/restrict-to-projects";
import {
  createProjectFixture,
  createWorkspaceMember,
} from "../helpers/fixtures";

type Member = Awaited<ReturnType<typeof createWorkspaceMember>>;

// Words of one concept share a dimension, so a query and a text with different
// words but one idea are close. Nothing is sent to a real embedding service.
const CONCEPTS = [
  ["outage", "downtime", "crashed", "broke", "went", "down"],
  ["invoice", "billing", "payment", "charge", "charged"],
  ["pizza", "lunch"],
  ["hiring", "recruiting", "candidates", "interview"],
];
export const fakeEmbedding = (text: string) =>
  CONCEPTS.map(
    (words) =>
      (text.toLowerCase().match(/[a-z]+/g) ?? []).filter((w) =>
        words.includes(w),
      ).length,
  );

export const EMBEDDING_URL = "https://embeddings.example.test/v1";

/** Routes the embedding endpoint to the concept vectors; other fetches pass through. */
export function stubEmbeddings() {
  const realFetch = globalThis.fetch;
  process.env.EMBEDDING_API_KEY = "test-embedding-key";
  process.env.EMBEDDING_API_URL = EMBEDDING_URL;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      if (String(url) !== EMBEDDING_URL) return realFetch(url, init);
      const { input } = JSON.parse(String(init?.body)) as { input: string[] };
      return new Response(
        JSON.stringify({
          data: input.map((text, index) => ({
            index,
            embedding: fakeEmbedding(text),
          })),
        }),
      );
    }),
  );
}

type TaskSpec = {
  key: string;
  title: string;
  description?: string;
  status?: string;
  priority?: string;
  assigned?: boolean;
  private?: boolean;
};

const TASKS: TaskSpec[] = [
  {
    key: "invoiceExport",
    title: "Invoice export to CSV",
    description: "Finance needs the monthly export",
  },
  { key: "checkoutBug", title: "Checkout page crashes on submit" },
  {
    key: "checkoutRedesign",
    title: "Checkout redesign",
    description: "New layout for the cart step",
  },
  {
    key: "deployPipeline",
    title: "Deployment pipeline cleanup",
    description: "It deploys the pipeline stages in order",
  },
  { key: "contractReview", title: "Review vendor contract" },
  {
    key: "outageReport",
    title: "Release follow-up report",
    description: "Downtime after the release, customers saw errors",
  },
  { key: "loginColors", title: "Login page colors" },
  {
    key: "migrationPlan",
    title: "Database migration plan",
    description: "Migrating tables to the new schema",
  },
  { key: "searchRanking", title: "Search ranking tweaks" },
  { key: "onboardingChecklist", title: "Onboarding checklist for new hires" },
  {
    key: "billingIssue",
    title: "Annual plan failed",
    description: "The customer was charged twice for billing",
  },
  {
    key: "mobileCrash",
    title: "Mobile app crash on launch",
    status: "in-progress",
    priority: "urgent",
    assigned: true,
  },
  { key: "mobileSplash", title: "Mobile app splash screen", status: "done" },
  { key: "paymentsClient", title: "Refactor payments client" },
  { key: "loggingUpgrade", title: "Upgrade logging library" },
  { key: "publicRoadmap", title: "Roadmap planning for the website" },
  { key: "secretRoadmap", title: "Secret roadmap planning", private: true },
  {
    key: "acquisition",
    title: "Acquisition notes",
    description: "Confidential offer terms",
    private: true,
  },
];
const FILLER_TASKS = 42;

export type EvalWorld = {
  workspaceId: string;
  owner: Member;
  restricted: Member;
  /** Fixture key for a result id, undefined for rows that are not fixtures. */
  keyOf: (id: string) => string | undefined;
  idOf: (key: string) => string;
};

/**
 * One workspace: a public team and a private team, about 60 tasks, 10
 * documents (one private, one on the private team), task and document
 * comments, chat messages (one channel with AI off), pull request links with
 * branches, and one attachment with read file text. `restricted` can open the
 * public team only.
 */
export async function seedEvalWorld(): Promise<EvalWorld> {
  const owner = await createWorkspaceMember({
    role: "owner",
    userName: "Olive Owner",
  });
  const workspaceId = owner.workspace.id;
  const restricted = await createWorkspaceMember({
    userName: "Rory Restricted",
  });
  await db.insert(schema.workspaceUserTable).values({
    workspaceId,
    userId: restricted.user.id,
    role: "member",
    joinedAt: new Date(),
  });

  const open = await createProjectFixture({
    workspaceId,
    name: "Engineering",
    slug: "eng",
  });
  const secret = await createProjectFixture({
    workspaceId,
    name: "Leadership",
    slug: "lead",
  });
  await restrictToProjects(workspaceId, restricted.user.id, [open.project.id]);

  const ids = new Map<string, string>();
  const keys = new Map<string, string>();
  const remember = (key: string, id: string) => {
    ids.set(key, id);
    keys.set(id, key);
    return id;
  };
  const columnSlugs = (fixture: typeof open) => ({
    "to-do": fixture.columns.todo.id,
    "in-progress": fixture.columns.inProgress.id,
    done: fixture.columns.done.id,
  });

  let number = 0;
  const addTask = async (spec: TaskSpec) => {
    const fixture = spec.private ? secret : open;
    const status = spec.status ?? "to-do";
    const [row] = await db
      .insert(schema.taskTable)
      .values({
        projectId: fixture.project.id,
        title: spec.title,
        description: spec.description,
        number: ++number,
        status,
        priority: spec.priority,
        userId: spec.assigned ? owner.user.id : undefined,
        columnId: columnSlugs(fixture)[status as "to-do"],
      })
      .returning();
    return remember(spec.key, row.id);
  };
  for (const spec of TASKS) await addTask(spec);
  for (let i = 1; i <= FILLER_TASKS; i++)
    await addTask({
      key: `filler${i}`,
      title: `Housekeeping ticket ${i}`,
      description: `Routine upkeep item ${i}`,
    });

  // Task comments are activity rows of type "comment".
  const comment = async (key: string, taskKey: string, content: string) => {
    const [row] = await db
      .insert(schema.activityTable)
      .values({
        taskId: ids.get(taskKey) as string,
        userId: owner.user.id,
        type: "comment",
        content,
      })
      .returning();
    remember(key, row.id);
  };
  await comment(
    "commentRollback",
    "checkoutBug",
    "We should prepare a rollback plan before shipping the fix",
  );
  await comment(
    "commentLatency",
    "searchRanking",
    "Latency regression after the index change",
  );
  await comment(
    "commentWentDown",
    "checkoutRedesign",
    "The site went down for an hour last night",
  );
  await comment(
    "commentSecret",
    "secretRoadmap",
    "Confidential layoff numbers are in the sheet",
  );

  // Documents.
  const doc = async (
    key: string,
    title: string,
    content: string,
    scope: "private" | "workspace" | "team" = "workspace",
    projectId?: string,
  ) => {
    const [row] = await db
      .insert(schema.documentTable)
      .values({
        workspaceId,
        title,
        content,
        scope,
        projectId,
        creatorId: owner.user.id,
      })
      .returning();
    return remember(key, row.id);
  };
  await doc(
    "docOnboarding",
    "Onboarding handbook",
    "<p>Everything a new hire needs in the first week</p>",
  );
  const runbook = await doc(
    "docRunbook",
    "Incident runbook",
    "<p>Pager rotation and escalation steps</p>",
  );
  await doc(
    "docPostmortem",
    "Postmortem for the checkout incident",
    "<p>Downtime lasted two hours after the deploy</p>",
  );
  await doc(
    "docPrivate",
    "Private salary notes",
    "<p>Compensation review for the secret roadmap team</p>",
    "private",
  );
  await doc(
    "docTeamSecret",
    "Secret roadmap memo",
    "<p>Board-only roadmap planning</p>",
    "team",
    secret.project.id,
  );
  await doc(
    "docRecruiting",
    "Hiring plan",
    "<p>Recruiting candidates for the interview loop</p>",
  );
  for (let i = 1; i <= 4; i++)
    await doc(
      `docNotes${i}`,
      `Meeting notes ${i}`,
      `<p>Weekly sync summary ${i}</p>`,
    );

  // Document comments.
  const [docComment] = await db
    .insert(schema.documentCommentTable)
    .values({
      documentId: runbook,
      userId: owner.user.id,
      content: "This needs a rollback checklist",
    })
    .returning();
  remember("docCommentRollback", docComment.id);

  // Chat: a normal channel and one with AI off, both readable by the owner.
  const channel = async (
    name: string,
    aiDisabled: boolean,
    members: Member[],
  ) => {
    const [row] = await db
      .insert(schema.chatChannelTable)
      .values({ workspaceId, name, aiDisabled, createdBy: owner.user.id })
      .returning();
    await db
      .insert(schema.chatChannelMemberTable)
      .values(members.map((m) => ({ channelId: row.id, userId: m.user.id })));
    return row.id;
  };
  const message = async (key: string, channelId: string, body: string) => {
    const [row] = await db
      .insert(schema.chatMessageTable)
      .values({ channelId, userId: owner.user.id, body })
      .returning();
    remember(key, row.id);
  };
  const general = await channel("general", false, [owner, restricted]);
  const noAi = await channel("legal-no-ai", true, [owner]);
  await message("msgStandup", general, "Standup moved to ten thirty tomorrow");
  await message("msgLunch", general, "Lunch order is pizza on Friday");
  await message(
    "msgNoAi",
    noAi,
    "Contract renewal negotiation notes for the vendor",
  );

  // Pull requests linked to tasks, with the branch in metadata.
  const pullRequest = async (
    key: string,
    taskKey: string,
    title: string,
    branch: string,
    n: number,
  ) => {
    const [row] = await db
      .insert(schema.externalLinkTable)
      .values({
        taskId: ids.get(taskKey) as string,
        resourceType: "pull_request",
        externalId: String(n),
        url: `https://git.example.test/acme/app/pull/${n}`,
        title,
        metadata: JSON.stringify({ branch }),
      })
      .returning();
    remember(key, row.id);
  };
  await pullRequest(
    "prPayments",
    "paymentsClient",
    "Retry failed payments",
    "feat/payments-retry",
    41,
  );
  await pullRequest(
    "prLogging",
    "loggingUpgrade",
    "Bump pino to the latest major",
    "chore/bump-pino",
    42,
  );
  await pullRequest(
    "prCheckout",
    "checkoutBug",
    "Guard the submit handler",
    "fix/checkout-submit-guard",
    43,
  );

  // One attachment whose words were read.
  const [asset] = await db
    .insert(schema.assetTable)
    .values({
      workspaceId,
      projectId: open.project.id,
      taskId: ids.get("contractReview") as string,
      objectKey: `eval/${randomUUID()}`,
      filename: "vendor-contract.pdf",
      mimeType: "application/pdf",
      size: 1024,
      kind: "file",
      surface: "attachment",
      createdBy: owner.user.id,
    })
    .returning();
  await db.insert(schema.fileTextTable).values({
    assetId: asset.id,
    workspaceId,
    status: "read",
    text: "The warranty clause covers defects for twelve months after delivery",
  });

  return {
    workspaceId,
    owner,
    restricted,
    keyOf: (id) => keys.get(id),
    idOf: (key) => ids.get(key) as string,
  };
}

/** Turns search by meaning on for the workspace and embeds every source. */
export async function indexMeaning(world: EvalWorld) {
  await saveSemanticSearchSwitch(world.workspaceId, world.owner.user.id, true);
  await indexSemanticChunks();
}
