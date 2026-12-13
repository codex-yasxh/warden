import assert from "node:assert/strict";
import test from "node:test";
import { mapNotionPageToTask } from "../src/notion.ts";

test("mapNotionPageToTask extracts all Warden columns cleanly", () => {
  const task = mapNotionPageToTask({
    id: "page-123",
    url: "https://www.notion.so/page-123",
    properties: {
      Title: {
        type: "title",
        title: [{ plain_text: "Ship Step 1" }],
      },
      Status: {
        type: "select",
        select: { name: "In progress" },
      },
      Description: {
        type: "rich_text",
        rich_text: [{ plain_text: "Verify Notion API query from Worker" }],
      },
      "Due date": {
        type: "date",
        date: { start: "2026-12-10T09:00:00+05:30" },
      },
      "First step": {
        type: "rich_text",
        rich_text: [{ plain_text: "Open Notion integrations page" }],
      },
    },
  });

  assert.deepEqual(task, {
    id: "page-123",
    url: "https://www.notion.so/page-123",
    title: "Ship Step 1",
    status: "In progress",
    description: "Verify Notion API query from Worker",
    dueDate: "2026-12-10",
    firstStep: "Open Notion integrations page",
  });
});

test("mapNotionPageToTask supports Notion status property type and optional First step", () => {
  const task = mapNotionPageToTask({
    id: "page-456",
    properties: {
      title: {
        type: "title",
        title: [{ plain_text: "Minimal task" }],
      },
      status: {
        type: "status",
        status: { name: "Done" },
      },
    },
  });

  assert.equal(task.title, "Minimal task");
  assert.equal(task.status, "Done");
  assert.equal(task.description, "");
  assert.equal(task.dueDate, null);
  assert.equal(task.firstStep, null);
});

test("mapNotionPageToTask falls back to default Name title column when Title is empty rich_text", () => {
  const task = mapNotionPageToTask({
    id: "page-789",
    properties: {
      Name: {
        type: "title",
        title: [{ plain_text: "Warden spec" }],
      },
      Title: {
        type: "rich_text",
        rich_text: [],
      },
      "Due Date": {
        type: "date",
        date: { start: "2026-12-09" },
      },
    },
  });

  assert.equal(task.title, "Warden spec");
  assert.equal(task.dueDate, "2026-12-09");
});
