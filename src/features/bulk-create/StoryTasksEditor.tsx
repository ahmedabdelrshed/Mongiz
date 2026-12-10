import { Copy, Plus, Trash2 } from "lucide-react";
import type { Person } from "../../shared/api/types";
import {
  copyTasks,
  newTask,
  effectiveAssignee,
  effectiveHours,
  effectiveTitle,
  type Draft,
  type StoryDraft,
  type Results,
} from "./model";

export function StoryTasksEditor({
  story,
  index,
  people,
  assignee,
  taskAssignees,
  taskEstimates,
  taskTitles,
  results,
  disabled,
  onChange,
  firstTasks = [],
  labelPrefix = `Story ${index + 1}`,
  inheritAssigneeLabel,
}: {
  story: StoryDraft;
  index: number;
  people: Person[];
  assignee: string;
  taskAssignees?: Draft["taskAssignees"];
  taskEstimates?: Draft["taskEstimates"];
  taskTitles?: Draft["taskTitles"];
  results: Results;
  disabled: boolean;
  onChange: (story: StoryDraft) => void;
  firstTasks?: StoryDraft["tasks"];
  labelPrefix?: string;
  inheritAssigneeLabel?: string;
}) {
  return (
    <>
      <div className="task-labels">
        <span>Task title</span>
        <span>Assigned to</span>
        <span>Hours</span>
        <span />
      </div>
      {story.tasks.map((task, i) => (
        <div key={task.id}>
          <div className="task-row">
            <div className="task-title-editor">
              <input
                aria-label={`${labelPrefix} task ${i + 1} title`}
                disabled={disabled}
                placeholder="Task title"
                value={effectiveTitle(task, { taskTitles })}
                onChange={(e) =>
                  onChange({
                    ...story,
                    tasks: story.tasks.map((t) =>
                      t.id === task.id
                        ? {
                            ...t,
                            title: e.target.value,
                            inheritTitle: false,
                          }
                        : t,
                    ),
                  })
                }
              />
              {task.defaultTaskKey && (
                <button
                  type="button"
                  className="estimate-inheritance"
                  disabled={disabled || task.inheritTitle === true}
                  aria-label={`Restore shared title for ${labelPrefix.toLowerCase()} task ${i + 1}`}
                  onClick={() =>
                    onChange({
                      ...story,
                      tasks: story.tasks.map((t) =>
                        t.id === task.id ? { ...t, inheritTitle: true } : t,
                      ),
                    })
                  }
                >
                  {task.inheritTitle === true ? "Shared" : "Reset"}
                </button>
              )}
            </div>
            <select
              aria-label={`${labelPrefix} task ${i + 1} assignee`}
              disabled={disabled}
              value={task.assignee}
              onChange={(e) =>
                onChange({
                  ...story,
                  tasks: story.tasks.map((t) =>
                    t.id === task.id ? { ...t, assignee: e.target.value } : t,
                  ),
                })
              }
            >
              <option value="inherit">
                {inheritAssigneeLabel ?? (
                  <>
                    {task.defaultTaskKey
                      ? "Shared task assignee"
                      : "Same assignee"}{" "}
                    ·{" "}
                    {people.find(
                      (p) =>
                        p.identity ===
                        effectiveAssignee(
                          { ...task, assignee: "inherit" },
                          { assignee, taskAssignees },
                        ),
                    )?.name ||
                      effectiveAssignee(
                        { ...task, assignee: "inherit" },
                        { assignee, taskAssignees },
                      ) ||
                      "Unassigned"}
                  </>
                )}
              </option>
              <option value="">Unassigned</option>
              {people.map((p) => (
                <option value={p.identity} key={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <div className="task-estimate">
              <input
                type="number"
                min="0"
                max="10000"
                step="0.1"
                disabled={disabled}
                aria-label={`${labelPrefix} task ${i + 1} hours`}
                value={effectiveHours(task, { taskEstimates })}
                onChange={(e) =>
                  onChange({
                    ...story,
                    tasks: story.tasks.map((t) =>
                      t.id === task.id
                        ? {
                            ...t,
                            inheritEstimate: false,
                            hours:
                              e.target.value === ""
                                ? 0
                                : Number(e.target.value),
                          }
                        : t,
                    ),
                  })
                }
              />
              {task.defaultTaskKey && (
                <button
                  type="button"
                  className="estimate-inheritance"
                  disabled={disabled || task.inheritEstimate === true}
                  aria-label={`Restore shared estimate for ${labelPrefix.toLowerCase()} task ${i + 1}`}
                  onClick={() =>
                    onChange({
                      ...story,
                      tasks: story.tasks.map((t) =>
                        t.id === task.id ? { ...t, inheritEstimate: true } : t,
                      ),
                    })
                  }
                >
                  {task.inheritEstimate === true ? "Shared" : "Reset"}
                </button>
              )}
            </div>
            <button
              className="icon danger"
              type="button"
              disabled={disabled}
              aria-label={`Remove ${labelPrefix.toLowerCase()} task ${i + 1}`}
              onClick={() =>
                onChange({
                  ...story,
                  tasks: story.tasks.filter((t) => t.id !== task.id),
                })
              }
            >
              <Trash2 size={15} />
            </button>
          </div>
          {results[task.id] && (
            <p className={`task-result result ${results[task.id].status}`}>
              {results[task.id].status === "success"
                ? `Created #${results[task.id].azureId}`
                : (results[task.id].message ?? results[task.id].status)}
            </p>
          )}
        </div>
      ))}
      <div className="story-actions">
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            onChange({ ...story, tasks: [...story.tasks, newTask()] })
          }
        >
          <Plus size={15} />
          Add task
        </button>
        {index > 0 && (
          <button
            type="button"
            disabled={disabled || !firstTasks.length}
            onClick={() =>
              onChange({
                ...story,
                tasks: [...story.tasks, ...copyTasks(firstTasks)],
              })
            }
          >
            <Copy size={15} />
            Copy tasks from first story
          </button>
        )}
      </div>
    </>
  );
}
