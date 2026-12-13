# Warden

An accountability agent with no custom UI. Warden reads tasks from a single Notion database once a day, applies deterministic skip/escalation rules, writes strict lock-screen wording with Gemini, and schedules timed Google Calendar popup notifications straight to your phone.

## How it works

1. **Cron (`30 2 * * *` UTC / 8:00 AM IST)** triggers the Cloudflare Worker (`warden-app`).
2. **Notion reader** (`src/notion.ts`) queries your database read-only (`Notion-Version: 2025-09-03`).
3. **Decision rules** (`src/rules.ts`) classify open tasks by overdue days (`on_track`, `skipped_1_day`, `skipped_2_days`, `skipped_3_plus_days`) and cap reminders at **4 events/day**:
   - Due today: 2 pings (`08:30`, `20:00` IST)
   - Overdue 1 day: 3 pings (`08:30`, `16:00`, `20:00` IST)
   - Overdue 2+ days: 4 pings (`08:30`, `12:30`, `16:00`, `20:00` IST)
4. **Dedupe check** (`src/calendar.ts`) skips any task that already has an event tagged for today (`wardenTaskId` + `wardenDate` in `extendedProperties.private`).
5. **Gemini wording** (`src/gemini.ts`) uses `gemini-3.8-flash` (`@google/genai`) in one batch call to write short, direct titles and descriptions (with a deterministic fallback).
6. **Google Calendar** (`src/calendar.ts`) inserts events with a `0`-minute popup reminder. Only you mark tasks `Done` in Notion.

## Notion database columns

| Column | Type | Notes |
| --- | --- | --- |
| `Name` / `Title` | Title | Task title (`src/notion.ts` checks `Title` and falls back to Notion's built-in `title` column `Name`) |
| `Status` | Status or Select | `Not started` / `In progress` / `Done` |
| `Description` | Text | Context used to write concrete nudges |
| `Due date` | Date | Drives overdue classification |
| `First step` | Text (optional) | Your own strict starting action |

## Local setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.dev.vars.example` to `.dev.vars` and fill in your secrets:
   - `NOTION_TOKEN`, `NOTION_DATABASE_ID`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`
   - `GEMINI_API_KEY`
3. Start the local Worker:
   ```bash
   npm run dev
   ```

### Localhost-only helper routes

- `GET /` — Dry-run: reads Notion and logs planned pings
- `GET /?ai=1` — Dry-run with Gemini wording preview
- `GET /oauth/start` — Starts local Google OAuth flow to get `GOOGLE_REFRESH_TOKEN`
- `GET /test-calendar` — Creates one test popup event ~2 minutes from now
- `GET /run` — Executes the full pipeline end-to-end

## Checks & deploy

```bash
npm run typecheck
npm test
npx wrangler secret bulk .dev.vars
npm run deploy
```
