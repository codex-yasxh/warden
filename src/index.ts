import {
  buildGoogleAuthUrl,
  buildPingEventInput,
  buildTestEventInput,
  createCalendarEvent,
  exchangeCodeForTokens,
  listExistingWardenTaskIdsForDate,
  refreshGoogleAccessToken,
} from "./calendar.js";
import { buildFallbackMessage, generatePingMessages } from "./gemini.js";
import { fetchWardenTasks } from "./notion.js";
import { getLocalDateYmd, planDailyPings } from "./rules.js";
import type { Env, GeneratedPingMessage } from "./types.js";

function isLocalHost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1";
}

function assertNotionEnv(env: Env): void {
  if (!env.NOTION_TOKEN || !env.NOTION_DATABASE_ID) {
    throw new Error("Missing NOTION_TOKEN or NOTION_DATABASE_ID secret/var.");
  }
}

function assertGoogleEnv(env: Env): {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
} {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_REFRESH_TOKEN) {
    throw new Error(
      "Missing GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, or GOOGLE_REFRESH_TOKEN secret.",
    );
  }
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    refreshToken: env.GOOGLE_REFRESH_TOKEN,
  };
}

async function runDryCheck(env: Env, includeAiPreview: boolean) {
  assertNotionEnv(env);

  const timeZone = env.TIMEZONE || "Asia/Kolkata";
  const todayYmd = getLocalDateYmd(new Date(), timeZone);
  const tasks = await fetchWardenTasks(env.NOTION_TOKEN, env.NOTION_DATABASE_ID);
  const plan = planDailyPings(tasks, todayYmd);

  let messages: Record<string, GeneratedPingMessage> | undefined;
  if (includeAiPreview && plan.pings.length > 0) {
    if (!env.GEMINI_API_KEY) {
      throw new Error("Missing GEMINI_API_KEY in .dev.vars for AI preview.");
    }
    const generated = await generatePingMessages(plan.pings, env.GEMINI_API_KEY);
    messages = Object.fromEntries(generated.entries());
  }

  console.log(
    `[Warden] Dry-run Date=${todayYmd} (${timeZone}) | Tasks=${tasks.length} | PlannedPings=${plan.pings.length}`,
  );
  return { todayYmd, timeZone, tasks, ...plan, ...(messages ? { messages } : {}) };
}

export async function runWarden(env: Env) {
  assertNotionEnv(env);
  const google = assertGoogleEnv(env);

  const timeZone = env.TIMEZONE || "Asia/Kolkata";
  const now = new Date();
  const todayYmd = getLocalDateYmd(now, timeZone);

  const tasks = await fetchWardenTasks(env.NOTION_TOKEN, env.NOTION_DATABASE_ID);
  const { evaluations, pings } = planDailyPings(tasks, todayYmd);

  if (pings.length === 0) {
    console.log(`[Warden] Date=${todayYmd} | No actionable pings today.`);
    return { todayYmd, timeZone, tasksCount: tasks.length, skippedExisting: 0, created: [] };
  }

  const accessToken = await refreshGoogleAccessToken(google);
  const existingTaskIds = await listExistingWardenTaskIdsForDate({
    accessToken,
    dateYmd: todayYmd,
    calendarId: env.GOOGLE_CALENDAR_ID,
  });

  const pingsToCreate = pings.filter((ping) => !existingTaskIds.has(ping.task.id));
  const skippedExisting = pings.length - pingsToCreate.length;

  if (pingsToCreate.length === 0) {
    console.log(
      `[Warden] Date=${todayYmd} | All ${pings.length} planned pings skipped (already scheduled today).`,
    );
    return {
      todayYmd,
      timeZone,
      tasksCount: tasks.length,
      evaluationsCount: evaluations.length,
      skippedExisting,
      created: [],
    };
  }

  const messages = env.GEMINI_API_KEY
    ? await generatePingMessages(pingsToCreate, env.GEMINI_API_KEY)
    : new Map(pingsToCreate.map((ping) => [ping.dedupeKey, buildFallbackMessage(ping)]));

  const created = [];
  for (let i = 0; i < pingsToCreate.length; i++) {
    const ping = pingsToCreate[i];
    const message = messages.get(ping.dedupeKey) ?? buildFallbackMessage(ping);
    const event = buildPingEventInput({
      ping,
      message,
      todayYmd,
      timeZone,
      now,
      slotIndexOffsetMinutes: i,
    });
    const result = await createCalendarEvent({
      accessToken,
      calendarId: env.GOOGLE_CALENDAR_ID,
      event,
    });
    created.push({
      id: result.id,
      summary: result.summary,
      start: result.start,
      htmlLink: result.htmlLink,
      dedupeKey: ping.dedupeKey,
    });
  }

  console.log(
    `[Warden] Date=${todayYmd} | Created=${created.length} | SkippedExisting=${skippedExisting}`,
  );
  return {
    todayYmd,
    timeZone,
    tasksCount: tasks.length,
    evaluationsCount: evaluations.length,
    skippedExisting,
    created,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/oauth/start") {
        if (!isLocalHost(url)) {
          return new Response("OAuth helper is only enabled on localhost.", { status: 403 });
        }
        if (!env.GOOGLE_CLIENT_ID) {
          return Response.json(
            { error: "Missing GOOGLE_CLIENT_ID in .dev.vars." },
            { status: 400 },
          );
        }
        const redirectUri = `${url.origin}/oauth/callback`;
        const authUrl = buildGoogleAuthUrl(env.GOOGLE_CLIENT_ID, redirectUri, "warden-local");
        return Response.redirect(authUrl, 302);
      }

      if (url.pathname === "/oauth/callback") {
        if (!isLocalHost(url)) {
          return new Response("OAuth helper is only enabled on localhost.", { status: 403 });
        }
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          return new Response(`Google OAuth error: ${oauthError}`, { status: 400 });
        }
        const code = url.searchParams.get("code");
        if (!code || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
          return new Response(
            "Missing code, GOOGLE_CLIENT_ID, or GOOGLE_CLIENT_SECRET.",
            { status: 400 },
          );
        }
        const tokens = await exchangeCodeForTokens({
          code,
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          redirectUri: `${url.origin}/oauth/callback`,
        });

        const text = tokens.refresh_token
          ? `Success! Add this line to .dev.vars:\n\nGOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n\nThen visit ${url.origin}/test-calendar to create a test event.`
          : "Google did not return a refresh_token. Revoke app access in your Google Account permissions or re-run /oauth/start with prompt=consent.";
        return new Response(text, {
          status: tokens.refresh_token ? 200 : 400,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }

      if (url.pathname === "/test-calendar") {
        if (!isLocalHost(url)) {
          return new Response("Test route is only enabled on localhost.", { status: 403 });
        }
        const google = assertGoogleEnv(env);
        const timeZone = env.TIMEZONE || "Asia/Kolkata";
        const accessToken = await refreshGoogleAccessToken(google);
        const event = buildTestEventInput(new Date(), timeZone);
        const created = await createCalendarEvent({
          accessToken,
          calendarId: env.GOOGLE_CALENDAR_ID,
          event,
        });
        return Response.json({ ok: true, created });
      }

      if (url.pathname === "/run") {
        if (!isLocalHost(url)) {
          return new Response("Manual run route is only enabled on localhost.", { status: 403 });
        }
        const result = await runWarden(env);
        return Response.json(result);
      }

      if (url.pathname === "/" || url.pathname === "/dry-run") {
        if (!isLocalHost(url)) {
          return Response.json({ ok: true, service: "warden" });
        }
        const includeAiPreview = url.searchParams.get("ai") === "1";
        const result = await runDryCheck(env, includeAiPreview);
        return Response.json(result);
      }

      return new Response("Not found", { status: 404 });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[Warden] Error:", message);
      return Response.json({ error: message }, { status: 500 });
    }
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    await runWarden(env);
  },
};
