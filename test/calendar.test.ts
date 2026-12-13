import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGoogleAuthUrl,
  buildPingEventInput,
  buildTestEventInput,
  createCalendarEvent,
  GOOGLE_CALENDAR_SCOPE,
  listExistingWardenTaskIdsForDate,
  refreshGoogleAccessToken,
  zonedWallTimeToDate,
} from "../src/calendar.ts";

test("buildGoogleAuthUrl requests offline access and consent prompt", () => {
  const url = new URL(
    buildGoogleAuthUrl("client-123", "http://localhost:8787/oauth/callback", "state-1"),
  );

  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("client_id"), "client-123");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:8787/oauth/callback");
  assert.equal(url.searchParams.get("scope"), GOOGLE_CALENDAR_SCOPE);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
});

test("buildTestEventInput schedules a 15-minute event 2 minutes from now", () => {
  const now = new Date("2026-12-10T12:00:00.000Z");
  const event = buildTestEventInput(now, "Asia/Kolkata");

  assert.equal(event.startIso, "2026-12-10T12:02:00.000Z");
  assert.equal(event.endIso, "2026-12-10T12:17:00.000Z");
  assert.equal(event.timeZone, "Asia/Kolkata");
  assert.equal(event.privateMetadata?.wardenTest, "true");
});

test("refreshGoogleAccessToken posts refresh grant and returns access token", async () => {
  let capturedUrl = "";
  let capturedBody = "";

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({ access_token: "ya29.test", expires_in: 3600, token_type: "Bearer" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const token = await refreshGoogleAccessToken(
    {
      clientId: "cid",
      clientSecret: "csecret",
      refreshToken: "rtok",
    },
    mockFetch,
  );

  assert.equal(token, "ya29.test");
  assert.equal(capturedUrl, "https://oauth2.googleapis.com/token");
  assert.match(capturedBody, /grant_type=refresh_token/);
  assert.match(capturedBody, /refresh_token=rtok/);
});

test("createCalendarEvent sends popup reminder and extendedProperties", async () => {
  let capturedAuth = "";
  let capturedPayload: Record<string, unknown> = {};

  const mockFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    capturedAuth = headers.Authorization;
    capturedPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(JSON.stringify({ id: "evt-1", htmlLink: "https://calendar.google.com/e" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const created = await createCalendarEvent(
    {
      accessToken: "ya29.test",
      event: buildTestEventInput(new Date("2026-12-10T12:00:00.000Z"), "Asia/Kolkata"),
    },
    mockFetch,
  );

  assert.equal(created.id, "evt-1");
  assert.equal(capturedAuth, "Bearer ya29.test");
  assert.deepEqual(capturedPayload.reminders, {
    useDefault: false,
    overrides: [{ method: "popup", minutes: 0 }],
  });
});

test("zonedWallTimeToDate converts IST wall clock to UTC accurately", () => {
  const dt = zonedWallTimeToDate("2026-12-13", 8, 30, "Asia/Kolkata");
  assert.equal(dt.toISOString(), "2026-12-13T03:00:00.000Z");
});

test("buildPingEventInput tags dedupe metadata and uses slot wall time when in future", () => {
  const event = buildPingEventInput({
    ping: {
      task: {
        id: "task-1",
        url: "https://app.notion.com/task-1",
        title: "styx geofence engine",
        status: "Not started",
        description: "",
        dueDate: "2026-12-07",
        firstStep: null,
      },
      state: "skipped_3_plus_days",
      overdueDays: 6,
      slot: "evening",
      guidance: "Overdue 3+ days.",
      dedupeKey: "warden:task-1:2026-12-13:evening",
    },
    message: {
      dedupeKey: "warden:task-1:2026-12-13:evening",
      title: "Start styx geofence engine",
      description: "Open repo and run test suite.",
    },
    todayYmd: "2026-12-13",
    timeZone: "Asia/Kolkata",
    now: new Date("2026-12-13T02:30:00.000Z"), // 08:00 IST
  });

  assert.equal(event.startIso, "2026-12-13T14:30:00.000Z"); // 20:00 IST
  assert.equal(event.privateMetadata?.wardenTaskId, "task-1");
  assert.equal(event.privateMetadata?.wardenDate, "2026-12-13");
});

test("listExistingWardenTaskIdsForDate extracts wardenTaskId values for dedupe", async () => {
  let capturedUrl = "";
  const mockFetch = (async (input: RequestInfo | URL) => {
    capturedUrl = String(input);
    return new Response(
      JSON.stringify({
        items: [
          { extendedProperties: { private: { wardenTaskId: "task-1", wardenDate: "2026-12-13" } } },
          { extendedProperties: { private: { wardenTaskId: "task-2", wardenDate: "2026-12-13" } } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const ids = await listExistingWardenTaskIdsForDate(
    { accessToken: "ya29.test", dateYmd: "2026-12-13" },
    mockFetch,
  );

  assert.match(capturedUrl, /privateExtendedProperty=wardenDate%3D2026-12-13/);
  assert.deepEqual([...ids], ["task-1", "task-2"]);
});
