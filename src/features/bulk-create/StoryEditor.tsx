import { StoryTasksEditor } from "./StoryTasksEditor";
import { ChevronDown, Trash2 } from "lucide-react";
import { useState } from "react";
import { motion } from "framer-motion";
import { Reveal, fade } from "../../shared/ui/Motion";
import type { Person } from "../../shared/api/types";
import { type Draft, type StoryDraft, type Results } from "./model";
export function StoryEditor({
  story,
  index,
  people,
  assignee,
  taskAssignees,
  taskEstimates,
  taskTitles,
  sprint,
  results,
  disabled,
  onChange,
  onRemove,
  firstTasks,
  pointsSupported,
}: {
  pointsSupported: boolean;
  story: StoryDraft;
  index: number;
  people: Person[];
  assignee: string;
  taskAssignees: Draft["taskAssignees"];
  taskEstimates: Draft["taskEstimates"];
  taskTitles: Draft["taskTitles"];
  sprint: string;
  results: Results;
  disabled: boolean;
  onChange: (s: StoryDraft) => void;
  onRemove: () => void;
  firstTasks: StoryDraft["tasks"];
}) {
  const [expanded, setExpanded] = useState(index === 0);
  const result = results[story.id];
  return (
    <motion.section
      className="story-card"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={fade}
    >
      <header className="story-head">
        <button
          type="button"
          className="icon"
          aria-label={`${expanded ? "Collapse" : "Expand"} story ${index + 1}`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown
            size={18}
            style={{ transform: expanded ? "none" : "rotate(-90deg)" }}
          />
        </button>
        <span className="type-badge">STORY {index + 1}</span>
        <input
          aria-label={`Story ${index + 1} title`}
          className="story-title"
          placeholder="What should the user be able to do?"
          value={story.title}
          disabled={disabled}
          onChange={(e) => onChange({ ...story, title: e.target.value })}
        />
        <button
          type="button"
          className="icon danger"
          disabled={disabled}
          aria-label={`Remove story ${index + 1}`}
          onClick={onRemove}
        >
          <Trash2 size={16} />
        </button>
      </header>
      <div className="story-meta">
        {people.find((p) => p.identity === assignee)?.name ||
          assignee ||
          "Unassigned"}{" "}
        <span>·</span> {sprint} <span>·</span> {story.tasks.length} tasks
        {result && (
          <span className={`result ${result.status}`}>
            {result.status === "success"
              ? `Created #${result.azureId}`
              : result.status}
          </span>
        )}
      </div>
      {result?.message && <p className="result-message">{result.message}</p>}
      <Reveal open={expanded}>
        <div className="story-body">
          <label>
            Story points
            <input
              type="number"
              min="0"
              max="10000"
              step="0.5"
              aria-label={`Story ${index + 1} points`}
              disabled={disabled || !pointsSupported}
              value={story.storyPoints ?? ""}
              onChange={(e) =>
                onChange({
                  ...story,
                  storyPoints:
                    e.target.value === "" ? undefined : Number(e.target.value),
                })
              }
            />
            {!pointsSupported && (
              <span className="muted">
                This process has no supported points field.
              </span>
            )}
          </label>
          <label className="criteria">
            Description / acceptance criteria
            <textarea
              rows={2}
              placeholder="What does successful completion look like?"
              disabled={disabled}
              value={story.criteria}
              onChange={(e) => onChange({ ...story, criteria: e.target.value })}
            />
          </label>
          <StoryTasksEditor
            story={story}
            index={index}
            people={people}
            assignee={assignee}
            taskAssignees={taskAssignees}
            taskEstimates={taskEstimates}
            taskTitles={taskTitles}
            results={results}
            disabled={disabled}
            onChange={onChange}
            firstTasks={firstTasks}
          />
        </div>
      </Reveal>
    </motion.section>
  );
}
