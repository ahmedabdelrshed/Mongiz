import { useEffect, useRef } from "react";
import { List, type RowComponentProps } from "react-window";
import type { Person, WorkItem } from "../../shared/api/types";
import type { Results } from "../bulk-create/model";

type RowProps = {
  stories: WorkItem[];
  selected: Set<number>;
  people: Person[];
  taskCounts: Map<number, number>;
  results: Record<number, Results>;
  tasksPerStory: number;
  disabled: boolean;
  onToggle: (id: number, checked: boolean) => void;
};

function StoryRow({ index, style, ...props }: RowComponentProps<RowProps>) {
  const story = props.stories[index];
  const results = props.results[story.id];
  const successes = Object.values(results ?? {}).filter(
    (result) => result.status === "success",
  ).length;
  const failures = Object.values(results ?? {}).filter(
    (result) => result.status !== "success",
  ).length;
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      className="add-tasks-table-row"
      data-selected={props.selected.has(story.id)}
      style={style}
    >
      <div role="cell">
        <input
          type="checkbox"
          aria-label={`Select story #${story.id}: ${story.title}`}
          checked={props.selected.has(story.id)}
          disabled={props.disabled}
          onChange={(event) => props.onToggle(story.id, event.target.checked)}
        />
      </div>
      <div role="cell" className="add-tasks-story-title" title={story.title}>
        <span className="muted">#{story.id}</span>
        <strong>{story.title}</strong>
      </div>
      <div role="cell">{story.state}</div>
      <div role="cell" className="add-tasks-assignee" title={story.assignedTo}>
        {props.people.find((person) => person.identity === story.assignedTo)
          ?.name ||
          story.assignedTo ||
          "Unassigned"}
      </div>
      <div role="cell">{props.taskCounts.get(story.id) ?? 0}</div>
      <div role="cell">
        {results
          ? `${successes}/${props.tasksPerStory} created${failures ? " · Needs attention" : ""}`
          : "—"}
      </div>
    </div>
  );
}

export function StoriesTable({
  onSelectFiltered,
  ...props
}: RowProps & { onSelectFiltered: (checked: boolean) => void }) {
  const selectAll = useRef<HTMLInputElement>(null);
  const selectedCount = props.stories.filter((story) =>
    props.selected.has(story.id),
  ).length;
  useEffect(() => {
    if (selectAll.current)
      selectAll.current.indeterminate =
        selectedCount > 0 && selectedCount < props.stories.length;
  }, [selectedCount, props.stories.length]);
  return (
    <div className="add-tasks-table-scroll">
      <div
        role="table"
        aria-label="Backlog stories"
        aria-rowcount={props.stories.length + 1}
        aria-colcount={6}
        className="add-tasks-table"
      >
        <div role="rowgroup">
          <div role="row" className="add-tasks-table-row add-tasks-table-head">
            <div role="columnheader">
              <input
                ref={selectAll}
                type="checkbox"
                aria-label="Select all filtered stories"
                checked={
                  props.stories.length > 0 &&
                  selectedCount === props.stories.length
                }
                disabled={props.disabled || !props.stories.length}
                onChange={(event) => onSelectFiltered(event.target.checked)}
              />
            </div>
            <div role="columnheader">Story</div>
            <div role="columnheader">State</div>
            <div role="columnheader">Assigned to</div>
            <div role="columnheader">Existing tasks</div>
            <div role="columnheader">New tasks</div>
          </div>
        </div>
        <List
          role="rowgroup"
          aria-label="Backlog story rows"
          className="add-tasks-table-body"
          style={{ height: Math.min(456, props.stories.length * 76) }}
          defaultHeight={456}
          rowCount={props.stories.length}
          rowHeight={76}
          overscanCount={4}
          rowComponent={StoryRow}
          rowProps={props}
        />
      </div>
    </div>
  );
}
