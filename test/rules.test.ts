import assert from "node:assert/strict";
import test from "node:test";
import { diffDaysYmd, evaluateTask, planDailyPings } from "../src/rules.ts";
import type { WardenTask } from "../src/types.ts";

function makeTask(overrides: Partial<WardenTask> = {}): WardenTask {
  return {
    id: "task-1",
    url: "https://notion.so/task-1",
    title: "Write Warden Notion reader",
    status: "Not started",
    description: "Query database and log tasks",
    dueDate: "2026-12-10",
    firstStep: null,
    ...overrides,
  };
}

test("diffDaysYmd computes positive overdue days and negative upcoming days", () => {
  assert.equal(diffDaysYmd("2026-12-10", "2026-12-10"), 0);
  assert.equal(diffDaysYmd("2026-12-11", "2026-12-10"), 1);
  assert.equal(diffDaysYmd("2026-12-09", "2026-12-10"), -1);
});

test("evaluateTask ignores Done tasks and tasks without due date", () => {
  assert.equal(evaluateTask(makeTask({ status: "Done" }), "2026-12-15"), null);
  assert.equal(evaluateTask(makeTask({ dueDate: null }), "2026-12-15"), null);
});

test("evaluateTask classifies on_track and skipped states by overdue days", () => {
  const dueDec10 = makeTask({ dueDate: "2026-12-10", firstStep: "Open src/notion.ts" });

  const upcoming = evaluateTask(dueDec10, "2026-12-08");
  assert.equal(upcoming?.state, "on_track");
  assert.equal(upcoming?.overdueDays, -2);
  assert.match(upcoming?.guidance ?? "", /Open src\/notion\.ts/);

  const dueToday = evaluateTask(dueDec10, "2026-12-10");
  assert.equal(dueToday?.state, "on_track");
  assert.equal(dueToday?.overdueDays, 0);

  const day1 = evaluateTask(dueDec10, "2026-12-11");
  assert.equal(day1?.state, "skipped_1_day");
  assert.equal(day1?.overdueDays, 1);

  const day2 = evaluateTask(dueDec10, "2026-12-12");
  assert.equal(day2?.state, "skipped_2_days");
  assert.equal(day2?.overdueDays, 2);

  const day3Plus = evaluateTask(dueDec10, "2026-12-15");
  assert.equal(day3Plus?.state, "skipped_3_plus_days");
  assert.equal(day3Plus?.overdueDays, 5);
});

test("planDailyPings skips future tasks, prioritizes overdue, and enforces daily cap", () => {
  const tasks: WardenTask[] = [
    makeTask({ id: "future", title: "Future task", dueDate: "2026-12-12" }),
    makeTask({ id: "today", title: "Due today", dueDate: "2026-12-10" }),
    makeTask({ id: "overdue-2", title: "Two days late", dueDate: "2026-12-08" }),
    makeTask({ id: "done", title: "Already done", status: "Done", dueDate: "2026-12-01" }),
  ];

  const { evaluations, pings } = planDailyPings(tasks, "2026-12-10");

  assert.equal(evaluations.length, 3);
  assert.equal(pings.length, 4);
  assert.ok(pings.every((p) => p.task.id === "overdue-2"));
  assert.deepEqual(
    pings.map((p) => p.slot),
    ["morning", "midday", "afternoon", "evening"],
  );
});

test("planDailyPings schedules morning and evening for a single task due today", () => {
  const tasks = [makeTask({ id: "today", dueDate: "2026-12-10" })];
  const { pings } = planDailyPings(tasks, "2026-12-10");

  assert.equal(pings.length, 2);
  assert.deepEqual(
    pings.map((p) => p.slot),
    ["morning", "evening"],
  );
  assert.equal(pings[0].dedupeKey, "warden:today:2026-12-10:morning");
});
