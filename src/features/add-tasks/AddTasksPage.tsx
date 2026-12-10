import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { StoriesTable } from "./StoriesTable";

export function AddTasksPage() {
  const w = useWorkspace();
  const [locked, setLocked] = useState(false);
  useEffect(() => () => w.setTargetProject(""), []);
  return (
    <>
      <PageTitle
        title="Add tasks"
        subtitle="Select backlog stories and add the same shared tasks to each one."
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

const sharedDraft = (): StoryDraft => ({
  ...newStory(),
  title: "Shared tasks",
  tasks: defaultTasks(),
});

function BacklogStories({
  meta,
  onLocked,
}: {
  meta: Metadata;
  onLocked: (locked: boolean) => void;
}) {
  const w = useWorkspace();
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [draft, setDraft] = useState(sharedDraft);
  const [results, setResults] = useState<Record<number, Results>>({});
  const [busy, setBusy] = useState(false);
  const [reviewStories, setReviewStories] = useState<WorkItem[] | null>(null);
  const [error, setError] = useState("");
  const submitting = useRef(false);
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
  const stories = useMemo(
    () =>
      (items.data ?? []).filter(
        (item) =>
          (!item.project || item.project === project?.name) &&
          isStory(item, config) &&
          item.iteration === meta.backlogPath,
      ),
    [items.data, project?.name, config, meta.backlogPath],
  );
  const taskCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const item of items.data ?? []) {
      if (item.parentId && isTask(item, config))
        counts.set(item.parentId, (counts.get(item.parentId) ?? 0) + 1);
    }
    return counts;
  }, [items.data, config]);
  const selected = stories.filter((story) => selectedIds.has(story.id));
  const term = search.trim().toLowerCase();
  const shown = useMemo(
    () =>
      stories.filter(
        (story) =>
          String(story.id).includes(term) ||
          story.title.toLowerCase().includes(term),
      ),
    [stories, term],
  );
  const shownIds = useMemo(
    () => new Set(shown.map((story) => story.id)),
    [shown],
  );
  const started = Object.keys(results).length > 0;
  const locked = busy || started;
  const batchStories = reviewStories ?? selected;
  const total = batchStories.length * draft.tasks.length;
  const successes = Object.values(results).reduce(
    (sum, storyResults) =>
      sum +
      Object.values(storyResults).filter(
        (result) => result.status === "success",
      ).length,
    0,
  );
  const complete = started && successes === total;
  const retryable = batchStories.some((story) =>
    draft.tasks.some(
      (task) =>
        !results[story.id]?.[task.id] ||
        results[story.id][task.id].status === "failed",
    ),
  );
  const hoursPerStory = draft.tasks.reduce(
    (sum, task) => sum + effectiveHours(task, {}),
    0,
  );
  const hours = Math.round(hoursPerStory * batchStories.length * 10000) / 10000;
  useEffect(() => {
    onLocked(locked);
  }, [locked, onLocked]);
  useEffect(() => () => onLocked(false), [onLocked]);

  const toggle = useCallback((id: number, checked: boolean) => {
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
    setReviewStories(null);
    setError("");
  }, []);
  const validate = () => {
    if (!batchStories.length) {
      setError("Select at least one story.");
      return false;
    }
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
    if (submitting.current || !reviewStories || !validate()) return;
    submitting.current = true;
    setBusy(true);
    let latest = { ...results };
    try {
      for (const story of reviewStories) {
        const next = await submitExistingStoryTasks(
          story,
          draft.tasks,
          meta,
          w.creationRepo,
          latest[story.id] ?? {},
          (storyResults) => {
            latest = { ...latest, [story.id]: storyResults };
            setResults(latest);
          },
        );
        latest = { ...latest, [story.id]: next };
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add tasks.");
    } finally {
      if (
        Object.values(latest).some((storyResults) =>
          Object.values(storyResults).some(
            (result) => result.status === "success",
          ),
        )
      ) {
        for (const key of [
          "work",
          "hours-work",
          "add-tasks-stories",
          "move-stories-items",
          "story-points-items",
        ])
          void client.invalidateQueries({ queryKey: [key, w.scope] });
      }
      submitting.current = false;
      setBusy(false);
    }
  };
  if (items.isPending) return <Loading label="Loading backlog stories…" />;
  if (items.error && !items.data)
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
        <h2>Choose backlog stories</h2>
        <p className="muted">
          Stories from all assignees in {meta.backlogPath}. Select stories to
          add shared tasks to each one.
        </p>
        <label>
          Search stories
          <input
            aria-label="Search backlog stories"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Story title or ID"
          />
        </label>
        <div className="selection-controls add-tasks-selection-controls">
          <strong>{selected.length} selected</strong>
          <button
            disabled={locked || !selectedIds.size}
            onClick={() => {
              setSelectedIds(new Set());
              setReviewStories(null);
            }}
          >
            Clear selection
          </button>
          <span className="muted">
            {shown.length} of {stories.length} stories ·{" "}
            {selected.filter((story) => !shownIds.has(story.id)).length}{" "}
            selected outside search
          </span>
        </div>
        <StoriesTable
          stories={shown}
          selected={selectedIds}
          people={meta.people}
          taskCounts={taskCounts}
          results={results}
          tasksPerStory={draft.tasks.length}
          disabled={locked}
          onToggle={toggle}
          onSelectFiltered={(checked) => {
            setSelectedIds((previous) => {
              const next = new Set(previous);
              for (const story of shown) {
                if (checked) next.add(story.id);
                else next.delete(story.id);
              }
              return next;
            });
            setReviewStories(null);
            setError("");
          }}
        />
        {!shown.length && (
          <Empty title="No matching backlog stories">
            Try another search or check this project's backlog in Azure.
          </Empty>
        )}
      </section>
      {items.error && (
        <Notice tone="error">
          Could not refresh stories: {items.error.message}
          <button onClick={() => void items.refetch()}>
            Retry loading stories
          </button>
        </Notice>
      )}
      {batchStories.length > 0 ? (
        <section className="story-card" aria-label="Shared tasks">
          <header className="story-head">
            <h2>Shared tasks</h2>
          </header>
          <div className="story-body">
            <p className="muted">
              Each selected story gets a copy of these tasks. By default, each
              copy uses its parent story's assignee, iteration and area.
            </p>
            <StoryTasksEditor
              story={draft}
              index={0}
              people={meta.people}
              assignee={
                batchStories.length === 1 ? batchStories[0].assignedTo : ""
              }
              inheritAssigneeLabel="Each story's assignee"
              labelPrefix="Shared"
              results={{}}
              disabled={locked}
              onChange={(next) => {
                setDraft(next);
                setReviewStories(null);
                setError("");
              }}
            />
          </div>
        </section>
      ) : (
        <section className="panel">
          <p className="muted">
            Select one or more stories above to configure shared tasks.
          </p>
        </section>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {reviewStories && !started && (
        <section className="panel review" aria-label="Review tasks">
          <h2>Review tasks</h2>
          <p>
            {draft.tasks.length} tasks per story × {reviewStories.length}{" "}
            stories = {total} new tasks · {hours} estimated hours
          </p>
          <p>Backlog: {meta.backlogPath}</p>
          <details>
            <summary>{reviewStories.length} selected stories</summary>
            <ul>
              {reviewStories.map((story) => (
                <li key={story.id}>
                  #{story.id} · {story.title}
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
      {started && (
        <Notice tone={complete ? "success" : "info"}>
          {successes} of {total} tasks created across {batchStories.length}{" "}
          {batchStories.length === 1 ? "story" : "stories"}.
        </Notice>
      )}
      {started &&
        batchStories.flatMap((story) =>
          draft.tasks
            .filter(
              (task) =>
                results[story.id]?.[task.id]?.status !== "success" &&
                results[story.id]?.[task.id],
            )
            .map((task) => {
              const result = results[story.id][task.id];
              return (
                <Notice
                  key={`${story.id}-${task.id}`}
                  tone={result.status === "failed" ? "error" : "info"}
                >
                  Story #{story.id} · {effectiveTitle(task, {})}:{" "}
                  {result.message ?? result.status}{" "}
                  {result.status === "uncertain" && (
                    <ConfirmButton
                      disabled={busy}
                      title="Allow this task to be retried?"
                      description="Check Azure and confirm this task was not created before retrying, to avoid duplicates."
                      confirmLabel="Confirm and allow retry"
                      onConfirm={() =>
                        setResults((previous) => ({
                          ...previous,
                          [story.id]: {
                            ...previous[story.id],
                            [task.id]: {
                              status: "failed",
                              message: "Confirmed not created.",
                            },
                          },
                        }))
                      }
                    >
                      I verified it was not created
                    </ConfirmButton>
                  )}
                </Notice>
              );
            }),
        )}
      {batchStories.length > 0 && (
        <footer className="batch-footer">
          <strong>
            {batchStories.length}{" "}
            {batchStories.length === 1 ? "story" : "stories"} · {total} tasks ·{" "}
            {hours} estimated hours
          </strong>
          <div className="actions">
            {complete ? (
              <button
                onClick={() => {
                  setDraft(sharedDraft());
                  setResults({});
                  setReviewStories(null);
                  setError("");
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
            ) : reviewStories ? (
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
                disabled={busy}
                onClick={() => {
                  if (validate()) setReviewStories([...selected]);
                }}
              >
                Review tasks
              </button>
            )}
          </div>
        </footer>
      )}
    </>
  );
}
