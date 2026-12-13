import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFallbackMessage,
  buildGeminiPromptInput,
  GEMINI_MODEL,
  generatePingMessages,
  type InteractionsClient,
} from "../src/gemini.ts";
import type { PlannedPing } from "../src/types.ts";

function makePing(overrides: Partial<PlannedPing> = {}): PlannedPing {
  return {
    task: {
      id: "task-1",
      url: "https://app.notion.com/task-1",
      title: "styx geofence engine",
      status: "Not started",
      description: "Implement geofence boundary test",
      dueDate: "2026-12-07",
      firstStep: null,
    },
    state: "skipped_3_plus_days",
    overdueDays: 3,
    slot: "morning",
    guidance: "Overdue 3+ days.",
    dedupeKey: "warden:task-1:2026-12-10:morning",
    ...overrides,
  };
}

test("generatePingMessages calls Gemini Interactions API once and parses structured JSON", async () => {
  let capturedModel = "";
  let capturedStore: boolean | undefined;

  const mockClient: InteractionsClient = {
    interactions: {
      async create(params) {
        capturedModel = params.model;
        capturedStore = params.store;
        return {
          output_text: JSON.stringify({
            messages: [
              {
                dedupeKey: "warden:task-1:2026-12-10:morning",
                title: "Open styx geofence engine (3d late)",
                description: "Open the geofence test file and run one case. Split or kill if stuck.",
              },
            ],
          }),
        };
      },
    },
  };

  const result = await generatePingMessages([makePing()], "fake-key", mockClient);

  assert.equal(capturedModel, GEMINI_MODEL);
  assert.equal(capturedStore, false);
  assert.equal(
    result.get("warden:task-1:2026-12-10:morning")?.title,
    "Open styx geofence engine (3d late)",
  );
});

test("generatePingMessages falls back cleanly if Gemini returns invalid JSON", async () => {
  const mockClient: InteractionsClient = {
    interactions: {
      async create() {
        return { output_text: "not-json" };
      },
    },
  };

  const ping = makePing({
    task: {
      id: "task-2",
      url: "https://app.notion.com/task-2",
      title: "warden Spec",
      status: "Not started",
      description: "",
      dueDate: "2026-12-09",
      firstStep: "Open Warden v1 Spec.md",
    },
    dedupeKey: "warden:task-2:2026-12-10:morning",
  });

  const result = await generatePingMessages([ping], "fake-key", mockClient);
  const message = result.get("warden:task-2:2026-12-10:morning");

  assert.ok(message);
  assert.match(message.description, /Open Warden v1 Spec\.md/);
  assert.equal(buildFallbackMessage(ping).title, message.title);
});

test("buildGeminiPromptInput includes task context and rule guidance", () => {
  const prompt = buildGeminiPromptInput([makePing()]);
  assert.match(prompt, /styx geofence engine/);
  assert.match(prompt, /warden:task-1:2026-12-10:morning/);
});
