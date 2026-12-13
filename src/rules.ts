import type {
  PingSlot,
  PlannedPing,
  TaskEvaluation,
  TaskState,
  WardenTask,
} from "./types.js";

export const MAX_EVENTS_PER_DAY = 4;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseYmdUtcMs(ymd: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date: "${ymd}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Date.UTC(year, month - 1, day);
}

/**
 * Returns today's date as YYYY-MM-DD in the given IANA timezone (default Asia/Kolkata).
 */
export function getLocalDateYmd(now: Date = new Date(), timeZone = "Asia/Kolkata"): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(now);
}

export function diffDaysYmd(todayYmd: string, dueYmd: string): number {
  return Math.round((parseYmdUtcMs(todayYmd) - parseYmdUtcMs(dueYmd)) / MS_PER_DAY);
}

export function isTaskDone(task: WardenTask): boolean {
  return task.status.trim().toLowerCase() === "done";
}

function buildGuidance(task: WardenTask, state: TaskState): string {
  const firstStepLine = task.firstStep
    ? `Use your first step: "${task.firstStep}".`
    : "Generate one concrete first action from title and description.";

  switch (state) {
    case "on_track":
      return `Due today or upcoming. Name the task and its first step. ${firstStepLine}`;
    case "skipped_1_day":
      return `Overdue 1 day. Specific wording: exact file/tool to open and for how long. ${firstStepLine}`;
    case "skipped_2_days":
      return "Overdue 2 days. Give a 10-minute version derived from title and description.";
    case "skipped_3_plus_days":
      return 'Overdue 3+ days. Smallest possible start ("open the file") plus flag: task is too big or being avoided — split it or kill it.';
  }
}

export function evaluateTask(task: WardenTask, todayYmd: string): TaskEvaluation | null {
  if (isTaskDone(task) || !task.dueDate) {
    return null;
  }

  const overdueDays = diffDaysYmd(todayYmd, task.dueDate);
  let state: TaskState;

  if (overdueDays <= 0) {
    state = "on_track";
  } else if (overdueDays === 1) {
    state = "skipped_1_day";
  } else if (overdueDays === 2) {
    state = "skipped_2_days";
  } else {
    state = "skipped_3_plus_days";
  }

  return {
    task,
    state,
    overdueDays,
    guidance: buildGuidance(task, state),
  };
}

function slotsForOverdueDays(overdueDays: number): PingSlot[] {
  if (overdueDays === 0) {
    return ["morning", "evening"];
  }
  if (overdueDays === 1) {
    return ["morning", "afternoon", "evening"];
  }
  return ["morning", "midday", "afternoon", "evening"];
}

/**
 * Evaluates all open tasks and plans up to `maxEvents` calendar pings for today.
 * Only tasks due today (overdueDays === 0) or overdue (overdueDays > 0) receive pings.
 */
export function planDailyPings(
  tasks: WardenTask[],
  todayYmd: string,
  maxEvents: number = MAX_EVENTS_PER_DAY,
): { evaluations: TaskEvaluation[]; pings: PlannedPing[] } {
  const evaluations = tasks
    .map((task) => evaluateTask(task, todayYmd))
    .filter((item): item is TaskEvaluation => item !== null)
    .sort((a, b) => b.overdueDays - a.overdueDays);

  // Only ping tasks due today or overdue; prioritize most overdue first.
  const actionable = evaluations.filter((item) => item.overdueDays >= 0);

  const pings: PlannedPing[] = [];
  for (const item of actionable) {
    if (pings.length >= maxEvents) break;

    for (const slot of slotsForOverdueDays(item.overdueDays)) {
      if (pings.length >= maxEvents) break;
      pings.push({
        task: item.task,
        state: item.state,
        overdueDays: item.overdueDays,
        slot,
        guidance: item.guidance,
        dedupeKey: `warden:${item.task.id}:${todayYmd}:${slot}`,
      });
    }
  }

  return { evaluations, pings };
}
