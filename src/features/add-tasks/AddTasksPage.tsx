import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { useWorkspace } from "../../app/Workspace";
import type { Metadata, WorkItem } from "../../shared/api/types";
import {
  BusyIndicator,
  Empty,
  Loading,
  Notice,
  PageTitle,
} from "../../shared/ui/Common";
import { ConfirmButton } from "../../shared/ui/Dialog";
import {
  defaultTasks,
  newStory,
  taskSchema,
  effectiveTitle,
  effectiveHours,
  type Results,
  type StoryDraft,
} from "../bulk-create/model";
import { StoryTasksEditor } from "../bulk-create/StoryTasksEditor";
import { submitExistingStoryTasks } from "../bulk-create/submit";
import { isStory, isTask } from "../move-stories/model";

export function AddTasksPage() {
  const w = useWorkspace();
  const [locked, setLocked] = useState(false);
  useEffect(() => () => w.setTargetProject(""), []);
  return (
    <>
      <PageTitle
        title="Add tasks"
        subtitle="Add tasks to an existing backlog story using the same defaults as Create stories."
      />
      <section className="panel creation-project">
        <label>
          Project
          <select
            aria-label="Project for existing story"
            value={w.targetProject}
            disabled={locked}
            onChange={(event) => w.setTargetProject(event.target.value)}
          >
            <option value="">Choose a project</option>
            {w.projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>
      </section>
      {w.creationError && (
        <Notice tone="error">
          {w.creationError.message}
          <button onClick={w.refresh}>Retry</button>
        </Notice>
      )}
      {w.targetProject &&
        (w.creationLoading ? (
          <Loading label="Loading project workspace…" />
        ) : w.creationMeta && !w.creationError ? (
          <BacklogStories
            key={w.targetProject}
            meta={w.creationMeta}
            onLocked={setLocked}
          />
        ) : null)}
    </>
  );
}

function BacklogStories({
  meta,
  onLocked,
}: {
  meta: Metadata;
  onLocked: (locked: boolean) => void;
}) {
  const w = useWorkspace();
  const [search, setSearch] = useState("");
  const [storyId, setStoryId] = useState("");
  const [locked, setLocked] = useState(false);
  const items = useQuery({
    queryKey: ["add-tasks-stories", w.scope, w.targetProject],
    queryFn: () => w.creationRepo.listMine("all", meta),
    retry: false,
    refetchOnWindowFocus: false,
  });
  const project = w.projects.find(
    (candidate) => candidate.id === w.targetProject,
  );
  const config = meta.projectConfigs?.[project?.name ?? ""] ?? meta;
  const stories = (items.data ?? []).filter(
    (item) =>
      (!item.project || item.project === project?.name) &&
      isStory(item, config) &&
      item.iteration === meta.backlogPath,
  );
  const term = search.trim().toLowerCase();
  const shown = stories.filter(
    (story) =>
      String(story.id).includes(term) ||
      story.title.toLowerCase().includes(term),
  );
  const selected = stories.find((story) => String(story.id) === storyId);
  const lock = useCallback(
    (value: boolean) => {
      setLocked(value);
      onLocked(value);
    },
    [onLocked],
  );
  useEffect(() => () => onLocked(false), [onLocked]);
  if (items.isPending) return <Loading label="Loading backlog stories…" />;
  if (items.error)
    return (
      <Notice tone="error">
        {items.error.message}
        <button onClick={() => void items.refetch()}>
          Retry loading stories
        </button>
      </Notice>
    );
  return (
    <>
      <section className="panel">
        <h2>Choose an existing story</h2>
        <p className="muted">
          Stories from all assignees in {meta.backlogPath}. Tasks inherit the
          selected story's assignee, iteration and area.
        </p>
        <label>
          Search stories
          <input
            aria-label="Search backlog stories"
            value={search}
            disabled={locked}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Story title or ID"
          />
        </label>
        <label>
          Backlog story
          <select
            aria-label="Backlog story"
            value={storyId}
            disabled={locked}
            onChange={(event) => setStoryId(event.target.value)}
          >
            <option value="">Choose a backlog story</option>
            {selected && !shown.some((story) => story.id === selected.id) && (
              <option value={selected.id}>
                #{selected.id} · {selected.title}
              </option>
            )}
            {shown.map((story) => (
              <option key={story.id} value={story.id}>
                #{story.id} · {story.title}
              </option>
            ))}
          </select>
        </label>
        {!shown.length && (
          <Empty title="No matching backlog stories">
            Try another search or check this project's backlog in Azure.
          </Empty>
        )}
      </section>
      {selected && (
        <ExistingStoryTasks
          key={selected.id}
          story={selected}
          meta={meta}
          existingTasks={(items.data ?? []).filter(
            (item) => item.parentId === selected.id && isTask(item, config),
          )}
          onLocked={lock}
        />
      )}
    </>
  );
}

function ExistingStoryTasks({
  story,
  meta,
  existingTasks,
  onLocked,
}: {
  story: WorkItem;
  meta: Metadata;
  existingTasks: WorkItem[];
  onLocked: (locked: boolean) => void;
}) {
  const w = useWorkspace();
  const client = useQueryClient();
  const [draft, setDraft] = useState<StoryDraft>(() => ({
    ...newStory(),
    title: story.title,
    tasks: defaultTasks(),
  }));
  const [results, setResults] = useState<Results>({});
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const started = Object.keys(results).length > 0;
  const successes = Object.values(results).filter(
    (result) => result.status === "success",
  ).length;
  const complete = started && successes === draft.tasks.length;
  useEffect(() => {
    onLocked(busy || (started && !complete));
  }, [busy, started, complete, onLocked]);
  const retryable = draft.tasks.some(
    (task) => !results[task.id] || results[task.id].status === "failed",
  );
  const hours =
    Math.round(
      draft.tasks.reduce((sum, task) => sum + effectiveHours(task, {}), 0) *
        10000,
    ) / 10000;
  const validate = () => {
    if (!draft.tasks.length) {
      setError("Add at least one task.");
      return false;
    }
    for (const task of draft.tasks) {
      const parsed = taskSchema.safeParse({
        ...task,
        title: effectiveTitle(task, {}),
        hours: effectiveHours(task, {}),
      });
      if (!parsed.success) {
        setError(parsed.error.issues.map((issue) => issue.message).join(" · "));
        return false;
      }
    }
    setError("");
    return true;
  };
  const submit = async () => {
    if (submitting.current || !validate()) return;
    submitting.current = true;
    setBusy(true);
    try {
      const latest = await submitExistingStoryTasks(
        story,
        draft.tasks,
        meta,
        w.creationRepo,
        results,
        setResults,
      );
      if (Object.values(latest).some((result) => result.status === "success")) {
        for (const key of [
          "work",
          "hours-work",
          "add-tasks-stories",
          "move-stories-items",
          "story-points-items",
        ]) {
          void client.invalidateQueries({ queryKey: [key, w.scope] });
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add tasks.");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <section className="story-card">
        <header className="story-head">
          <span className="type-badge">STORY #{story.id}</span>
          <h2>{story.title}</h2>
        </header>
        <div className="story-body">
          <details>
            <summary>{existingTasks.length} existing tasks</summary>
            <ul>
              {existingTasks.map((task) => (
                <li key={task.id}>
                  #{task.id} · {task.title}
                </li>
              ))}
            </ul>
          </details>
          <h3>New tasks</h3>
          <StoryTasksEditor
            story={draft}
            index={0}
            people={meta.people}
            assignee={story.assignedTo}
            results={results}
            disabled={busy || started}
            onChange={(next) => {
              setDraft(next);
              setReview(false);
              setError("");
            }}
          />
        </div>
      </section>
      {error && <Notice tone="error">{error}</Notice>}
      {review && !started && (
        <section className="panel review" aria-label="Review tasks">
          <h2>Review tasks</h2>
          <p>
            {draft.tasks.length} new tasks · {hours} estimated hours
          </p>
          <p>
            Parent: #{story.id} · {story.title}
          </p>
          <p>Backlog: {story.iteration}</p>
        </section>
      )}
      {started && (
        <Notice tone={complete ? "success" : "info"}>
          {successes} of {draft.tasks.length} tasks created under story #
          {story.id}.
        </Notice>
      )}
      {Object.entries(results)
        .filter(([, result]) => result.status === "uncertain")
        .map(([id, result]) => (
          <Notice key={id}>
            Uncertain task: {result.message}{" "}
            <ConfirmButton
              disabled={busy}
              title="Allow this task to be retried?"
              description="Check Azure and confirm this task was not created before retrying, to avoid duplicates."
              confirmLabel="Confirm and allow retry"
              onConfirm={() =>
                setResults((previous) => ({
                  ...previous,
                  [id]: { status: "failed", message: "Confirmed not created." },
                }))
              }
            >
              I verified it was not created
            </ConfirmButton>
          </Notice>
        ))}
      <footer className="batch-footer">
        <strong>
          {draft.tasks.length} tasks · {hours} estimated hours
        </strong>
        <div className="actions">
          {complete ? (
            <button
              onClick={() => {
                setDraft({
                  ...newStory(),
                  title: story.title,
                  tasks: defaultTasks(),
                });
                setResults({});
                setReview(false);
                onLocked(false);
              }}
            >
              Add more tasks
            </button>
          ) : started ? (
            <button
              className="primary"
              disabled={busy || !retryable}
              onClick={() => void submit()}
            >
              {busy ? <BusyIndicator /> : null}
              {busy ? "Creating…" : "Retry unfinished tasks"}
            </button>
          ) : review ? (
            <button
              className="primary"
              disabled={busy}
              onClick={() => void submit()}
            >
              <Plus size={15} />
              Create tasks
            </button>
          ) : (
            <button
              className="primary"
              onClick={() => {
                if (validate()) setReview(true);
              }}
            >
              Review tasks
            </button>
          )}
        </div>
      </footer>
    </>
  );
}
