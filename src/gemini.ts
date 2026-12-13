import { GoogleGenAI } from "@google/genai";
import type { GeneratedPingMessage, PlannedPing } from "./types.js";

export const GEMINI_MODEL = "gemini-3.8-flash";

const SYSTEM_INSTRUCTION = `You write Google Calendar reminder notifications for Warden, a strict personal accountability agent.

Follow every rule:
- Name the exact task and one concrete first action.
- Short enough for a phone lock screen: the title carries the punch (max ~65 chars), the description is 1-2 short lines.
- Strict, direct, not motherly, no cheerleading or guilt-tripping fluff.
- Plain words that still make sense cold a week later; no inside references.
- Vary titles across slots and days so notifications never feel like wallpaper.
- If firstStep is provided, use that exact first action. If firstStep is null, invent one concrete start from title and description.
- Return valid JSON matching the requested schema with one item per input dedupeKey.`;

const MESSAGE_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          dedupeKey: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
        },
        required: ["dedupeKey", "title", "description"],
      },
    },
  },
  required: ["messages"],
};

export interface InteractionsClient {
  interactions: {
    create(params: {
      model: string;
      system_instruction: string;
      input: string;
      response_format: {
        type: "text";
        mime_type: "application/json";
        schema: Record<string, unknown>;
      };
      store: boolean;
    }): Promise<{ output_text?: string | null }>;
  };
}

export function buildFallbackMessage(ping: PlannedPing): GeneratedPingMessage {
  const action = ping.task.firstStep ?? `Open ${ping.task.title} for 10 minutes`;
  const prefix =
    ping.state === "skipped_3_plus_days"
      ? `Avoided ${ping.overdueDays}d — Start or kill`
      : ping.overdueDays > 0
        ? `Overdue ${ping.overdueDays}d`
        : ping.slot === "evening"
          ? "Check-in"
          : "Start now";

  const descriptionLines = [`First action: ${action}`];
  if (ping.task.description) {
    descriptionLines.push(ping.task.description.slice(0, 140));
  } else if (ping.state === "skipped_3_plus_days") {
    descriptionLines.push("Split this task smaller or delete it today.");
  }

  return {
    dedupeKey: ping.dedupeKey,
    title: `${prefix}: ${ping.task.title}`.slice(0, 80),
    description: descriptionLines.join("\n"),
  };
}

export function buildGeminiPromptInput(pings: PlannedPing[]): string {
  const payload = pings.map((ping) => ({
    dedupeKey: ping.dedupeKey,
    slot: ping.slot,
    state: ping.state,
    overdueDays: ping.overdueDays,
    title: ping.task.title,
    status: ping.task.status,
    description: ping.task.description || "(none)",
    dueDate: ping.task.dueDate,
    firstStep: ping.task.firstStep,
    ruleGuidance: ping.guidance,
  }));

  return `Generate lock-screen calendar reminder wording for these ${payload.length} planned Warden pings:\n${JSON.stringify(payload, null, 2)}`;
}

function parseGeneratedMessages(
  rawText: string | null | undefined,
): Map<string, GeneratedPingMessage> {
  const byKey = new Map<string, GeneratedPingMessage>();
  if (!rawText) return byKey;

  const parsed = JSON.parse(rawText) as { messages?: unknown[] };
  if (!Array.isArray(parsed.messages)) return byKey;

  for (const item of parsed.messages) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.dedupeKey === "string" &&
      typeof record.title === "string" &&
      typeof record.description === "string" &&
      record.title.trim() &&
      record.description.trim()
    ) {
      byKey.set(record.dedupeKey, {
        dedupeKey: record.dedupeKey,
        title: record.title.trim(),
        description: record.description.trim(),
      });
    }
  }
  return byKey;
}

export async function generatePingMessages(
  pings: PlannedPing[],
  apiKey: string,
  client?: InteractionsClient,
): Promise<Map<string, GeneratedPingMessage>> {
  const results = new Map<string, GeneratedPingMessage>();
  if (pings.length === 0) return results;

  const genai = client ?? new GoogleGenAI({ apiKey });
  const interaction = await genai.interactions.create({
    model: GEMINI_MODEL,
    system_instruction: SYSTEM_INSTRUCTION,
    input: buildGeminiPromptInput(pings),
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: MESSAGE_RESPONSE_SCHEMA,
    },
    store: false,
  });

  let generated = new Map<string, GeneratedPingMessage>();
  try {
    generated = parseGeneratedMessages(interaction.output_text);
  } catch (error) {
    console.warn("[Warden] Failed to parse Gemini JSON, falling back to deterministic text:", error);
  }

  for (const ping of pings) {
    results.set(ping.dedupeKey, generated.get(ping.dedupeKey) ?? buildFallbackMessage(ping));
  }

  return results;
}
