import { afterEach, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WorkspaceProvider } from "../../app/Workspace";
import { demoMetadata, demoRepository } from "../../shared/api/demo";
import { ApiError } from "../../shared/api/azure";
import { fields, type WorkItem } from "../../shared/api/types";
import { defaultTaskDefinitions } from "../bulk-create/model";
import { AddTasksPage } from "./AddTasksPage";

afterEach(() => vi.restoreAllMocks());
const story: WorkItem = {
  id: 3000,
  rev: 1,
  title: "Existing backlog story",
  type: "User Story",
  state: "New",
  assignedTo: "sara@example.com",
  iteration: "OMS",
  areaPath: "OMS\\Devices",
  project: "OMS",
};
async function setup(rows: WorkItem[] = [story]) {
  const list = vi.spyOn(demoRepository, "listMine").mockResolvedValue(rows);
  const create = vi
    .spyOn(demoRepository, "create")
    .mockImplementation(async (type) => ({ ...story, id: 4000, type }));
  const update = vi.spyOn(demoRepository, "update");
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <WorkspaceProvider repositoryOverride={demoRepository}>
        <AddTasksPage />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("option", { name: "OMS" });
  await user.selectOptions(
    screen.getByLabelText("Project for existing story"),
    "OMS",
  );
  await screen.findByRole("table", { name: "Backlog stories" });
  return { user, list, create, update };
}
async function chooseStory(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("checkbox", { name: /Select story #3000:/ }),
  );
}
async function createTasks(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  await user.click(screen.getByRole("button", { name: "Create tasks" }));
}

it("uses creation defaults and creates only children of the selected story after review", async () => {
  const { user, list, create, update } = await setup();
  await chooseStory(user);
  expect(list).toHaveBeenCalledWith(
    "all",
    expect.objectContaining({ backlogPath: "OMS" }),
  );
  for (const [index, definition] of defaultTaskDefinitions.entries()) {
    expect(screen.getByLabelText(`Shared task ${index + 1} title`)).toHaveValue(
      definition.title,
    );
    expect(screen.getByLabelText(`Shared task ${index + 1} hours`)).toHaveValue(
      definition.hours,
    );
  }
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  expect(create).not.toHaveBeenCalled();
  expect(
    screen.getByRole("region", { name: "Review tasks" }),
  ).toHaveTextContent("9 new tasks");
  await user.click(screen.getByRole("button", { name: "Create tasks" }));
  await screen.findByText("9 of 9 tasks created across 1 story.");
  expect(create).toHaveBeenCalledTimes(9);
  expect(update).not.toHaveBeenCalled();
  for (const [type, patch] of create.mock.calls) {
    expect(type).toBe(demoMetadata.taskType);
    expect(patch).toEqual(
      expect.arrayContaining([
        {
          op: "add",
          path: "/fields/System.AssignedTo",
          value: "sara@example.com",
        },
        { op: "add", path: "/fields/System.IterationPath", value: "OMS" },
        { op: "add", path: "/fields/System.AreaPath", value: "OMS\\Devices" },
        {
          op: "add",
          path: "/relations/-",
          value: {
            rel: "System.LinkTypes.Hierarchy-Reverse",
            url: demoRepository.parentUrl(3000),
          },
        },
      ]),
    );
    expect(
      patch.some(
        (operation) => operation.path === `/fields/${fields.remaining}`,
      ),
    ).toBe(false);
  }
  await user.click(screen.getByRole("button", { name: "Add more tasks" }));
  expect(
    screen.getByRole("checkbox", { name: /Select story #3000:/ }),
  ).toBeEnabled();
});

it("filters by project and backlog, searches title or ID, and shows existing task counts", async () => {
  const rows = [
    story,
    { ...story, id: 3001, iteration: "OMS\\Sprint 12" },
    { ...story, id: 3002, project: "Other" },
    {
      ...story,
      id: 3003,
      type: "Task",
      parentId: story.id,
      title: "Already linked",
    },
  ];
  const { user } = await setup(rows);
  expect(
    within(screen.getByRole("table", { name: "Backlog stories" })).getAllByRole(
      "checkbox",
    ),
  ).toHaveLength(2);
  await user.type(screen.getByLabelText("Search backlog stories"), "missing");
  expect(screen.getByText("No matching backlog stories")).toBeInTheDocument();
  await user.clear(screen.getByLabelText("Search backlog stories"));
  await user.type(screen.getByLabelText("Search backlog stories"), "3000");
  await chooseStory(user);
  expect(
    within(
      screen.getByRole("row", { name: /Existing backlog story/ }),
    ).getByRole("cell", { name: "1" }),
  ).toBeInTheDocument();
});

it("supports custom titles, assignees and estimates, removing defaults and adding custom tasks", async () => {
  const { user, create } = await setup();
  await chooseStory(user);
  for (let index = 9; index > 1; index--)
    await user.click(screen.getByLabelText(`Remove shared task ${index}`));
  await user.clear(screen.getByLabelText("Shared task 1 title"));
  await user.type(
    screen.getByLabelText("Shared task 1 title"),
    "Custom implementation",
  );
  await user.selectOptions(
    screen.getByLabelText("Shared task 1 assignee"),
    "omar@example.com",
  );
  await user.clear(screen.getByLabelText("Shared task 1 hours"));
  await user.type(screen.getByLabelText("Shared task 1 hours"), "2.5");
  await user.click(screen.getByRole("button", { name: "Add task" }));
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a task title");
  expect(create).not.toHaveBeenCalled();
  await user.type(
    screen.getByLabelText("Shared task 2 title"),
    "Custom follow-up",
  );
  await createTasks(user);
  await waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(create.mock.calls[0][1]).toEqual(
    expect.arrayContaining([
      {
        op: "add",
        path: "/fields/System.Title",
        value: "Custom implementation",
      },
      {
        op: "add",
        path: "/fields/System.AssignedTo",
        value: "omar@example.com",
      },
      { op: "add", path: `/fields/${fields.estimate}`, value: 2.5 },
    ]),
  );
});

it("locks the batch after partial failure and retries only failed tasks", async () => {
  const { user, create } = await setup();
  create.mockRejectedValueOnce(new ApiError("Invalid task", 400));
  await chooseStory(user);
  await createTasks(user);
  await screen.findByText("8 of 9 tasks created across 1 story.");
  expect(
    screen.getByRole("checkbox", { name: /Select story #3000:/ }),
  ).toBeDisabled();
  expect(screen.getByLabelText("Project for existing story")).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Retry unfinished tasks" }),
  );
  await screen.findByText("9 of 9 tasks created across 1 story.");
  expect(create).toHaveBeenCalledTimes(10);
});

const secondStory: WorkItem = {
  ...story,
  id: 3010,
  title: "Second story",
  assignedTo: "omar@example.com",
  areaPath: "OMS\\Backend",
};

it("adds shared tasks to every selected story with independent parents, assignees and areas", async () => {
  const { user, create, update } = await setup([story, secondStory]);
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  await user.clear(screen.getByLabelText("Shared task 1 title"));
  await user.type(
    screen.getByLabelText("Shared task 1 title"),
    "Shared implementation",
  );
  await user.selectOptions(
    screen.getByLabelText("Shared task 2 assignee"),
    "sara@example.com",
  );
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  expect(
    screen.getByRole("region", { name: "Review tasks" }),
  ).toHaveTextContent("9 tasks per story × 2 stories = 18 new tasks");
  expect(create).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Create tasks" }));
  await screen.findByText("18 of 18 tasks created across 2 stories.");
  expect(create).toHaveBeenCalledTimes(18);
  expect(update).not.toHaveBeenCalled();
  for (const [index, parent] of [story, secondStory].entries()) {
    const calls = create.mock.calls.slice(index * 9, (index + 1) * 9);
    for (const [, patch] of calls) {
      expect(patch).toEqual(
        expect.arrayContaining([
          {
            op: "add",
            path: "/fields/System.AreaPath",
            value: parent.areaPath,
          },
          {
            op: "add",
            path: "/fields/System.IterationPath",
            value: parent.iteration,
          },
          {
            op: "add",
            path: "/relations/-",
            value: {
              rel: "System.LinkTypes.Hierarchy-Reverse",
              url: demoRepository.parentUrl(parent.id),
            },
          },
        ]),
      );
    }
    expect(calls[0][1]).toEqual(
      expect.arrayContaining([
        {
          op: "add",
          path: "/fields/System.Title",
          value: "Shared implementation",
        },
        {
          op: "add",
          path: "/fields/System.AssignedTo",
          value: parent.assignedTo,
        },
      ]),
    );
    expect(calls[1][1]).toContainEqual({
      op: "add",
      path: "/fields/System.AssignedTo",
      value: "sara@example.com",
    });
  }
});

it("preserves hidden selections and drafts, selects only filtered stories, and invalidates review on selection changes", async () => {
  const { user } = await setup([story, secondStory]);
  await chooseStory(user);
  await user.clear(screen.getByLabelText("Shared task 1 title"));
  await user.type(
    screen.getByLabelText("Shared task 1 title"),
    "Keep this draft",
  );
  await user.type(screen.getByLabelText("Search backlog stories"), "Second");
  expect(screen.getByText(/1 selected outside search/)).toBeInTheDocument();
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  expect(screen.getByText("2 selected")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  expect(
    screen.queryByRole("button", { name: "Create tasks" }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("1 selected")).toBeInTheDocument();
  await user.clear(screen.getByLabelText("Search backlog stories"));
  expect(
    screen.getByRole("checkbox", { name: /Select story #3000:/ }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: /Select story #3010:/ }),
  ).not.toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  ).toBePartiallyChecked();
  await user.click(screen.getByRole("button", { name: "Clear selection" }));
  expect(
    screen.queryByRole("region", { name: "Shared tasks" }),
  ).not.toBeInTheDocument();
  await chooseStory(user);
  expect(screen.getByLabelText("Shared task 1 title")).toHaveValue(
    "Keep this draft",
  );
});

it("keeps results separate across stories and retries only the failed story/task pair", async () => {
  const { user, create } = await setup([story, secondStory]);
  create.mockRejectedValueOnce(new ApiError("Invalid task", 400));
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  await createTasks(user);
  await screen.findByText("17 of 18 tasks created across 2 stories.");
  expect(create).toHaveBeenCalledTimes(18);
  expect(
    screen.getByRole("checkbox", { name: /Select story #3010:/ }),
  ).toBeDisabled();
  expect(screen.getByLabelText("Shared task 1 title")).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Retry unfinished tasks" }),
  );
  await screen.findByText("18 of 18 tasks created across 2 stories.");
  expect(create).toHaveBeenCalledTimes(19);
  expect(create.mock.calls[18][1]).toContainEqual({
    op: "add",
    path: "/relations/-",
    value: {
      rel: "System.LinkTypes.Hierarchy-Reverse",
      url: demoRepository.parentUrl(story.id),
    },
  });
});

it("does not blindly retry an uncertain task while retrying definite failures", async () => {
  const { user, create } = await setup([story, secondStory]);
  create.mockRejectedValueOnce(new TypeError("Connection interrupted"));
  create.mockRejectedValueOnce(new ApiError("Invalid task", 400));
  vi.spyOn(demoRepository, "findByMarker").mockResolvedValue(undefined);
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  await createTasks(user);
  await screen.findByText("16 of 18 tasks created across 2 stories.");
  await user.click(
    screen.getByRole("button", { name: "Retry unfinished tasks" }),
  );
  await screen.findByText("17 of 18 tasks created across 2 stories.");
  expect(create).toHaveBeenCalledTimes(19);
  expect(
    screen.getByRole("button", { name: "Retry unfinished tasks" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "I verified it was not created" }),
  ).toBeEnabled();
});

it("virtualizes large backlogs while select-all includes unmounted rows", async () => {
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    ...story,
    id: 5000 + index,
    title: `Story ${index}`,
  }));
  const { user } = await setup(rows);
  const table = screen.getByRole("table", { name: "Backlog stories" });
  expect(table).toHaveAttribute("aria-rowcount", "1001");
  expect(within(table).getAllByRole("row").length).toBeLessThan(30);
  await user.click(
    screen.getByRole("checkbox", { name: "Select all filtered stories" }),
  );
  expect(screen.getByText("1000 selected")).toBeInTheDocument();
  await user.type(screen.getByLabelText("Search backlog stories"), "5999");
  expect(
    screen.getByRole("checkbox", { name: /Select story #5999:/ }),
  ).toBeChecked();
});
