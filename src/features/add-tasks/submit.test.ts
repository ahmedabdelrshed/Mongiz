import { expect, it, vi } from "vitest";
import { submitExistingStoryTasks } from "../bulk-create/submit";
import { defaultTasks } from "../bulk-create/model";
import { demoMetadata, demoRepository } from "../../shared/api/demo";
import { fields, type WorkItem } from "../../shared/api/types";

const story: WorkItem = {
  id: 3,
  rev: 1,
  title: "Story",
  type: "User Story",
  state: "New",
  assignedTo: "",
  iteration: "OMS",
};

it("omits unsupported estimates and falls back to the project's area", async () => {
  const create = vi.fn().mockResolvedValue({ id: 4 });
  await submitExistingStoryTasks(
    story,
    defaultTasks().slice(0, 1),
    { ...demoMetadata, taskFields: [] },
    { ...demoRepository, create },
    {},
    () => {},
  );
  expect(create.mock.calls[0][1]).toContainEqual({
    op: "add",
    path: "/fields/System.AreaPath",
    value: "OMS",
  });
  expect(
    create.mock.calls[0][1].some(
      (operation: { path: string }) =>
        operation.path === `/fields/${fields.estimate}`,
    ),
  ).toBe(false);
});

it("validates every task and the backlog destination before creating anything", async () => {
  const create = vi.fn();
  const tasks = defaultTasks();
  tasks[8] = { ...tasks[8], title: "", inheritTitle: false };
  await expect(
    submitExistingStoryTasks(
      story,
      tasks,
      demoMetadata,
      { ...demoRepository, create },
      {},
      () => {},
    ),
  ).rejects.toThrow();
  await expect(
    submitExistingStoryTasks(
      { ...story, iteration: "OMS\\Sprint 12" },
      defaultTasks(),
      demoMetadata,
      { ...demoRepository, create },
      {},
      () => {},
    ),
  ).rejects.toThrow("Choose a story in the project backlog");
  expect(create).not.toHaveBeenCalled();
});

it("keeps ambiguous network failures uncertain and never blindly recreates them", async () => {
  const create = vi
    .fn()
    .mockRejectedValue(new TypeError("Network interrupted"));
  const findByMarker = vi.fn().mockResolvedValue(undefined);
  const repo = { ...demoRepository, create, findByMarker };
  const tasks = defaultTasks().slice(0, 1);
  const previous = await submitExistingStoryTasks(
    story,
    tasks,
    demoMetadata,
    repo,
    {},
    () => {},
  );
  expect(previous[tasks[0].id].status).toBe("uncertain");
  const retried = await submitExistingStoryTasks(
    story,
    tasks,
    demoMetadata,
    repo,
    previous,
    () => {},
  );
  expect(retried[tasks[0].id].status).toBe("uncertain");
  expect(create).toHaveBeenCalledOnce();
});
