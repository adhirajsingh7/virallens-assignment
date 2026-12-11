import type { ChatStreamEvent } from "@ask-my-docs/shared";

export function parseSseBuffer(buffer: string): {
  events: ChatStreamEvent[];
  remainder: string;
} {
  const events: ChatStreamEvent[] = [];
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const remainder = blocks.pop() ?? "";

  for (const block of blocks) {
    const dataLines = block
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());

    if (dataLines.length === 0) {
      continue;
    }

    const payload = dataLines.join("\n").trim();
    if (!payload) {
      continue;
    }

    try {
      const parsed = JSON.parse(payload) as ChatStreamEvent;
      events.push(parsed);
    } catch {
      // Ignore malformed/partial SSE JSON frames safely.
    }
  }

  return { events, remainder };
}
