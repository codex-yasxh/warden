import type { WardenTask } from "./types.js";

const NOTION_API_BASE = "https://api.notion.com/v1";
const NOTION_VERSION = "2025-09-03";

interface NotionRichTextItem {
  plain_text?: string;
}

interface NotionProperty {
  type?: string;
  title?: NotionRichTextItem[];
  rich_text?: NotionRichTextItem[];
  select?: { name?: string } | null;
  status?: { name?: string } | null;
  date?: { start?: string | null } | null;
}

interface NotionPage {
  id: string;
  url?: string;
  properties?: Record<string, NotionProperty>;
}

interface NotionDatabaseResponse {
  data_sources?: Array<{ id: string; name?: string }>;
}

interface NotionQueryResponse {
  results?: NotionPage[];
  has_more?: boolean;
  next_cursor?: string | null;
}

function notionHeaders(token: string): HeadersInit {
  return {
    Authorization: `Bearer ${token}`,
    "Notion-Version": NOTION_VERSION,
    "Content-Type": "application/json",
  };
}

function extractPlainText(items?: NotionRichTextItem[]): string {
  if (!items || items.length === 0) return "";
  return items.map((item) => item.plain_text ?? "").join("").trim();
}

function getPropertyCaseInsensitive(
  properties: Record<string, NotionProperty> | undefined,
  expectedName: string,
): NotionProperty | undefined {
  if (!properties) return undefined;
  if (properties[expectedName]) return properties[expectedName];

  const target = expectedName.toLowerCase();
  for (const [key, value] of Object.entries(properties)) {
    if (key.toLowerCase() === target) {
      return value;
    }
  }
  return undefined;
}

function parseStatus(prop?: NotionProperty): string {
  if (!prop) return "Not started";
  if (prop.type === "select") return prop.select?.name ?? "Not started";
  if (prop.type === "status") return prop.status?.name ?? "Not started";
  return prop.select?.name ?? prop.status?.name ?? "Not started";
}

function parseDateOnly(prop?: NotionProperty): string | null {
  const raw = prop?.date?.start;
  if (!raw) return null;
  // Normalize ISO timestamps like 2026-12-10T09:00:00.000+05:30 to YYYY-MM-DD
  return raw.slice(0, 10);
}

function parseTitle(properties?: Record<string, NotionProperty>): string {
  const titleProp = getPropertyCaseInsensitive(properties, "Title");
  const fromTitleProp = extractPlainText(titleProp?.title ?? titleProp?.rich_text);
  if (fromTitleProp) return fromTitleProp;

  if (properties) {
    for (const prop of Object.values(properties)) {
      if (prop.type === "title") {
        const text = extractPlainText(prop.title);
        if (text) return text;
      }
    }
  }
  return "(Untitled task)";
}

export function mapNotionPageToTask(page: NotionPage): WardenTask {
  const props = page.properties;
  const title = parseTitle(props);
  const status = parseStatus(getPropertyCaseInsensitive(props, "Status"));
  const description = extractPlainText(
    getPropertyCaseInsensitive(props, "Description")?.rich_text,
  );
  const dueDate = parseDateOnly(getPropertyCaseInsensitive(props, "Due date"));
  const firstStepText = extractPlainText(
    getPropertyCaseInsensitive(props, "First step")?.rich_text,
  );

  return {
    id: page.id,
    url: page.url ?? "",
    title,
    status,
    description,
    dueDate,
    firstStep: firstStepText || null,
  };
}

async function resolveDataSourceId(token: string, databaseId: string): Promise<string> {
  const response = await fetch(`${NOTION_API_BASE}/databases/${databaseId}`, {
    method: "GET",
    headers: notionHeaders(token),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Notion database lookup failed (${response.status}): ${body}`);
  }

  const data = (await response.json()) as NotionDatabaseResponse;
  const dataSourceId = data.data_sources?.[0]?.id;
  if (!dataSourceId) {
    throw new Error(
      `No data sources found on Notion database ${databaseId}. Confirm the database is shared with your Warden integration.`,
    );
  }
  return dataSourceId;
}

export async function fetchWardenTasks(
  token: string,
  databaseId: string,
): Promise<WardenTask[]> {
  const dataSourceId = await resolveDataSourceId(token, databaseId);
  const tasks: WardenTask[] = [];
  let cursor: string | undefined;

  do {
    const response = await fetch(`${NOTION_API_BASE}/data_sources/${dataSourceId}/query`, {
      method: "POST",
      headers: notionHeaders(token),
      body: JSON.stringify({
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      }),
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Notion data source query failed (${response.status}): ${body}`);
    }

    const data = (await response.json()) as NotionQueryResponse;
    for (const page of data.results ?? []) {
      tasks.push(mapNotionPageToTask(page));
    }

    cursor = data.has_more && data.next_cursor ? data.next_cursor : undefined;
  } while (cursor);

  return tasks;
}
