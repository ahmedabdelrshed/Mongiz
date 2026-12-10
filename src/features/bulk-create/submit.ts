import { ApiError } from "../../shared/api/azure";
import {
  fields,
  isIterationCurrent,
  type Metadata,
  type Patch,
  type Repository,
  type WorkItem,
} from "../../shared/api/types";
import {
  draftSchema,
  taskSchema,
  effectiveAssignee,
  effectiveHours,
  effectiveTitle,
  type Draft,
  type Results,
  type TaskDraft,
} from "./model";
export function resolveIteration(draft: Draft, meta: Metadata) {
  if (draft.destination === "backlog") return meta.backlogPath;
  if (draft.destination === "current") {
    const current = meta.iterations.filter((iteration) =>
      isIterationCurrent(iteration),
    );
    if (current.length !== 1)
      throw new Error(
        "Choose a specific sprint or Backlog: the team has no single active sprint.",
      );
    return current[0].path;
  }
  const selected = meta.iterations.find((i) => i.id === draft.iterationId);
  if (!selected) throw new Error("Choose a sprint.");
  return selected.path;
}
const html = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\n/g, "<br>");
export function createPatch(
  title: string,
  assignee: string,
  iteration: string,
  area: string,
  parentUrl: string,
): Patch {
  return [
    { op: "add", path: "/fields/System.Title", value: title.trim() },
    { op: "add", path: "/fields/System.IterationPath", value: iteration },
    { op: "add", path: "/fields/System.AreaPath", value: area },
    ...(assignee
      ? [
          {
            op: "add" as const,
            path: "/fields/System.AssignedTo",
            value: assignee,
          },
        ]
      : []),
    {
      op: "add",
      path: "/relations/-",
      value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: parentUrl },
    },
  ];
}
/** Persist intent before POST, IDs immediately afterwards. Uncertain POSTs are never blindly retried. */
export async function submitBatch(
  draft: Draft,
  meta: Metadata,
  repo: Repository,
  previous: Results,
  onChange: (results: Results) => void,
): Promise<Results> {
  draftSchema.parse(draft);
  const iteration = resolveIteration(draft, meta);
  if (
    !meta.features.some(
      (f) => f.id === draft.featureId && f.parentId === draft.epicId,
    )
  )
    throw new Error("Select a feature belonging to the selected Epic.");
  const { create, getResults } = resultCreator(
    draft.batchId,
    repo,
    previous,
    onChange,
  );
  for (const story of draft.stories) {
    const patch = createPatch(
      story.title,
      draft.assignee,
      iteration,
      meta.areaPath,
      repo.parentUrl(Number(draft.featureId)),
    );
    if (story.storyPoints !== undefined && meta.storyPointField)
      patch.push({
        op: "add",
        path: `/fields/${meta.storyPointField}`,
        value: story.storyPoints,
      });
    if (story.criteria.trim())
      patch.push({
        op: "add",
        path: "/fields/System.Description",
        value: html(story.criteria),
      });
    const storyId = await create(story.id, meta.storyType, patch);
    if (!storyId) continue;
    for (const task of story.tasks) {
      const taskPatch = createTaskPatch(
        task,
        draft,
        iteration,
        meta.areaPath,
        repo.parentUrl(storyId),
        meta.taskFields,
      );
      await create(task.id, meta.taskType, taskPatch);
    }
  }
  return getResults();
}

function resultCreator(
  batchId: string,
  repo: Repository,
  previous: Results,
  onChange: (results: Results) => void,
) {
  let results: Results = { ...previous };
  const save = (id: string, value: Results[string]) => {
    results = { ...results, [id]: value };
    onChange(results);
  };
  async function create(
    id: string,
    type: string,
    patch: Patch,
  ): Promise<number | undefined> {
    if (results[id]?.status === "success") return results[id].azureId;
    const marker = `tf-${batchId}-${id}`;
    // New items have no tags. Query only when resuming an uncertain result
    // to preserve recovery for batches created by older versions.
    if (results[id]?.status === "uncertain")
      try {
        const existing = await repo.findByMarker(marker);
        if (existing) {
          save(id, { status: "success", azureId: existing.id });
          return existing.id;
        }
      } catch (e) {
        save(id, {
          status: results[id]?.status === "uncertain" ? "uncertain" : "failed",
          message: `Could not reconcile: ${e instanceof Error ? e.message : "Unknown error"}`,
        });
        return;
      }
    if (results[id]?.status === "uncertain") {
      save(id, {
        status: "uncertain",
        message:
          "Creation was interrupted. New items have no recovery tag. Check Azure manually before marking this item safe to retry.",
      });
      return;
    }
    save(id, { status: "uncertain", message: "Creating…" });
    try {
      const item = await repo.create(type, patch);
      save(id, { status: "success", azureId: item.id });
      return item.id;
    } catch (e) {
      const definite =
        e instanceof ApiError && e.status >= 400 && e.status < 500;
      save(id, {
        status: definite ? "failed" : "uncertain",
        message: e instanceof Error ? e.message : "Creation failed",
      });
      return;
    }
  }
  return { create, getResults: () => results };
}

function createTaskPatch(
  task: TaskDraft,
  defaults: Pick<
    Draft,
    "assignee" | "taskAssignees" | "taskTitles" | "taskEstimates"
  >,
  iteration: string,
  area: string,
  parentUrl: string,
  taskFields: string[],
): Patch {
  const patch = createPatch(
    effectiveTitle(task, defaults),
    effectiveAssignee(task, defaults),
    iteration,
    area,
    parentUrl,
  );
  if (taskFields.includes(fields.estimate))
    patch.push({
      op: "add",
      path: `/fields/${fields.estimate}`,
      value: effectiveHours(task, defaults),
    });
  return patch;
}

/** Adds only children; the existing story is never created or updated. */
export async function submitExistingStoryTasks(
  story: WorkItem,
  tasks: TaskDraft[],
  meta: Metadata,
  repo: Repository,
  previous: Results,
  onChange: (results: Results) => void,
): Promise<Results> {
  const resolved = tasks.map((task) =>
    taskSchema.parse({
      ...task,
      title: effectiveTitle(task, {}),
      hours: effectiveHours(task, {}),
    }),
  );
  if (!resolved.length) throw new Error("Add at least one task.");
  if (story.iteration !== meta.backlogPath)
    throw new Error("Choose a story in the project backlog.");
  const { create, getResults } = resultCreator(
    `story-${story.id}`,
    repo,
    previous,
    onChange,
  );
  for (const task of resolved) {
    await create(
      task.id,
      meta.taskType,
      createTaskPatch(
        task,
        { assignee: story.assignedTo },
        story.iteration,
        story.areaPath || meta.areaPath,
        repo.parentUrl(story.id),
        meta.taskFields,
      ),
    );
  }
  return getResults();
}
