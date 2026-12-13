export interface Env {
  NOTION_TOKEN: string;
  NOTION_DATABASE_ID: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
  GOOGLE_CALENDAR_ID?: string;
  GEMINI_API_KEY?: string;
  TIMEZONE?: string;
}

export type TaskStatus = "Not started" | "In progress" | "Done" | string;

export interface WardenTask {
  id: string;
  url: string;
  title: string;
  status: TaskStatus;
  description: string;
  dueDate: string | null; // YYYY-MM-DD
  firstStep: string | null;
}

export type TaskState =
  | "on_track"
  | "skipped_1_day"
  | "skipped_2_days"
  | "skipped_3_plus_days";

export type PingSlot = "morning" | "midday" | "afternoon" | "evening";

export interface TaskEvaluation {
  task: WardenTask;
  state: TaskState;
  overdueDays: number;
  guidance: string;
}

export interface PlannedPing {
  task: WardenTask;
  state: TaskState;
  overdueDays: number;
  slot: PingSlot;
  guidance: string;
  dedupeKey: string;
}

export interface GeneratedPingMessage {
  dedupeKey: string;
  title: string;
  description: string;
}
