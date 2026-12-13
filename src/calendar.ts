import type { GeneratedPingMessage, PingSlot, PlannedPing } from "./types.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_API = "https://www.googleapis.com/calendar/v3";
export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

const SLOT_WALL_TIMES: Record<PingSlot, { hour: number; minute: number }> = {
  morning: { hour: 8, minute: 30 },
  midday: { hour: 12, minute: 30 },
  afternoon: { hour: 16, minute: 0 },
  evening: { hour: 20, minute: 0 },
};

export interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type: string;
}

export interface CalendarEventInput {
  summary: string;
  description: string;
  startIso: string;
  endIso: string;
  timeZone: string;
  privateMetadata?: Record<string, string>;
}

export interface CreatedCalendarEvent {
  id: string;
  htmlLink?: string;
  summary?: string;
  start?: { dateTime?: string; timeZone?: string };
}

export function buildGoogleAuthUrl(clientId: string, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

async function postFormTokenRequest(
  params: Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleTokenResponse> {
  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Google OAuth token request failed (${response.status}): ${body}`);
  }

  return (await response.json()) as GoogleTokenResponse;
}

export async function exchangeCodeForTokens(
  opts: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<GoogleTokenResponse> {
  return postFormTokenRequest(
    {
      code: opts.code,
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      redirect_uri: opts.redirectUri,
      grant_type: "authorization_code",
    },
    fetchImpl,
  );
}

export async function refreshGoogleAccessToken(
  opts: {
    clientId: string;
    clientSecret: string;
    refreshToken: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const data = await postFormTokenRequest(
    {
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      refresh_token: opts.refreshToken,
      grant_type: "refresh_token",
    },
    fetchImpl,
  );

  if (!data.access_token) {
    throw new Error("Google OAuth refresh response did not include an access_token.");
  }
  return data.access_token;
}

export function buildTestEventInput(
  now: Date = new Date(),
  timeZone = "Asia/Kolkata",
): CalendarEventInput {
  const start = new Date(now.getTime() + 2 * 60 * 1000);
  const end = new Date(start.getTime() + 15 * 60 * 1000);

  return {
    summary: "Warden test ping: verify phone notification",
    description: "Step 3 Google Calendar OAuth test event from Warden Worker.",
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    timeZone,
    privateMetadata: {
      wardenTest: "true",
    },
  };
}

function getZonedWallParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const byType = Object.fromEntries(parts.map((p) => [p.type, Number(p.value)]));
  return {
    year: byType.year,
    month: byType.month,
    day: byType.day,
    hour: byType.hour,
    minute: byType.minute,
    second: byType.second,
  };
}

/**
 * Converts a YYYY-MM-DD + local wall-clock hour/minute in `timeZone` to a UTC Date.
 */
export function zonedWallTimeToDate(
  ymd: string,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date: "${ymd}"`);
  }
  const targetUtcAsWall = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    hour,
    minute,
    0,
  );

  let guessMs = targetUtcAsWall;
  for (let i = 0; i < 2; i++) {
    const actual = getZonedWallParts(new Date(guessMs), timeZone);
    const actualAsWall = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    guessMs += targetUtcAsWall - actualAsWall;
  }
  return new Date(guessMs);
}

export function buildPingEventInput(opts: {
  ping: PlannedPing;
  message: GeneratedPingMessage;
  todayYmd: string;
  timeZone: string;
  now?: Date;
  slotIndexOffsetMinutes?: number;
}): CalendarEventInput {
  const { hour, minute } = SLOT_WALL_TIMES[opts.ping.slot];
  let start = zonedWallTimeToDate(opts.todayYmd, hour, minute, opts.timeZone);

  const now = opts.now ?? new Date();
  const minStart = new Date(now.getTime() + (2 + (opts.slotIndexOffsetMinutes ?? 0)) * 60 * 1000);
  if (start.getTime() < minStart.getTime()) {
    start = minStart;
  }
  const end = new Date(start.getTime() + 15 * 60 * 1000);

  const description = opts.ping.task.url
    ? `${opts.message.description}\n\nNotion: ${opts.ping.task.url}`
    : opts.message.description;

  return {
    summary: opts.message.title,
    description,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    timeZone: opts.timeZone,
    privateMetadata: {
      wardenKey: opts.ping.dedupeKey,
      wardenTaskId: opts.ping.task.id,
      wardenDate: opts.todayYmd,
      wardenSlot: opts.ping.slot,
    },
  };
}

export async function listExistingWardenTaskIdsForDate(
  opts: {
    accessToken: string;
    dateYmd: string;
    calendarId?: string;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<Set<string>> {
  const calendarId = encodeURIComponent(opts.calendarId || "primary");
  const params = new URLSearchParams({
    privateExtendedProperty: `wardenDate=${opts.dateYmd}`,
    singleEvents: "true",
    maxResults: "100",
  });

  const response = await fetchImpl(
    `${GOOGLE_CALENDAR_API}/calendars/${calendarId}/events?${params.toString()}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${opts.accessToken}`,
      },
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Google Calendar event lookup failed (${response.status}): ${body}`);
  }

  const data = (await response.json()) as {
    items?: Array<{ extendedProperties?: { private?: Record<string, string> } }>;
  };

  const taskIds = new Set<string>();
  for (const item of data.items ?? []) {
    const taskId = item.extendedProperties?.private?.wardenTaskId;
    if (taskId) taskIds.add(taskId);
  }
  return taskIds;
}

export async function createCalendarEvent(
  opts: {
    accessToken: string;
    calendarId?: string;
    event: CalendarEventInput;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<CreatedCalendarEvent> {
  const calendarId = encodeURIComponent(opts.calendarId || "primary");
  const response = await fetchImpl(`${GOOGLE_CALENDAR_API}/calendars/${calendarId}/events`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      summary: opts.event.summary,
      description: opts.event.description,
      start: {
        dateTime: opts.event.startIso,
        timeZone: opts.event.timeZone,
      },
      end: {
        dateTime: opts.event.endIso,
        timeZone: opts.event.timeZone,
      },
      reminders: {
        useDefault: false,
        overrides: [{ method: "popup", minutes: 0 }],
      },
      ...(opts.event.privateMetadata
        ? { extendedProperties: { private: opts.event.privateMetadata } }
        : {}),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Google Calendar event creation failed (${response.status}): ${body}`);
  }

  return (await response.json()) as CreatedCalendarEvent;
}
