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
  await screen.findByLabelText("Backlog story");
  return { user, list, create, update };
}
async function chooseStory(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(
    screen.getByLabelText("Backlog story"),
    String(story.id),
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
    expect(
      screen.getByLabelText(`Story 1 task ${index + 1} title`),
    ).toHaveValue(definition.title);
    expect(
      screen.getByLabelText(`Story 1 task ${index + 1} hours`),
    ).toHaveValue(definition.hours);
  }
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  expect(create).not.toHaveBeenCalled();
  expect(
    screen.getByRole("region", { name: "Review tasks" }),
  ).toHaveTextContent("9 new tasks");
  await user.click(screen.getByRole("button", { name: "Create tasks" }));
  await screen.findByText("9 of 9 tasks created under story #3000.");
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
  expect(screen.getByLabelText("Backlog story")).toBeEnabled();
});

it("filters by project and backlog, searches title or ID, and shows existing tasks", async () => {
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
    within(screen.getByLabelText("Backlog story")).getAllByRole("option"),
  ).toHaveLength(2);
  await user.type(screen.getByLabelText("Search backlog stories"), "missing");
  expect(screen.getByText("No matching backlog stories")).toBeInTheDocument();
  await user.clear(screen.getByLabelText("Search backlog stories"));
  await user.type(screen.getByLabelText("Search backlog stories"), "3000");
  await chooseStory(user);
  expect(screen.getByText("1 existing tasks")).toBeInTheDocument();
  expect(screen.getByText(/Already linked/)).toBeInTheDocument();
});

it("supports custom titles, assignees and estimates, removing defaults and adding custom tasks", async () => {
  const { user, create } = await setup();
  await chooseStory(user);
  for (let index = 9; index > 1; index--)
    await user.click(screen.getByLabelText(`Remove story 1 task ${index}`));
  await user.clear(screen.getByLabelText("Story 1 task 1 title"));
  await user.type(
    screen.getByLabelText("Story 1 task 1 title"),
    "Custom implementation",
  );
  await user.selectOptions(
    screen.getByLabelText("Story 1 task 1 assignee"),
    "omar@example.com",
  );
  await user.clear(screen.getByLabelText("Story 1 task 1 hours"));
  await user.type(screen.getByLabelText("Story 1 task 1 hours"), "2.5");
  await user.click(screen.getByRole("button", { name: "Add task" }));
  await user.click(screen.getByRole("button", { name: "Review tasks" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a task title");
  expect(create).not.toHaveBeenCalled();
  await user.type(
    screen.getByLabelText("Story 1 task 2 title"),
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
  await screen.findByText("8 of 9 tasks created under story #3000.");
  expect(screen.getByLabelText("Backlog story")).toBeDisabled();
  expect(screen.getByLabelText("Project for existing story")).toBeDisabled();
  await user.click(
    screen.getByRole("button", { name: "Retry unfinished tasks" }),
  );
  await screen.findByText("9 of 9 tasks created under story #3000.");
  expect(create).toHaveBeenCalledTimes(10);
});
