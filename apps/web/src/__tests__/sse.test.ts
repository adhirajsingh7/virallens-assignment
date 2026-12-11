import { describe, expect, it } from "vitest";
import { parseSseBuffer } from "../lib/sse";

describe("parseSseBuffer", () => {
  it("parses complete SSE JSON events and retains incomplete tail", () => {
    const chunk =
      'data: {"type":"meta","conversationId":"c1","citations":[]}\n\n' +
      'data: {"type":"delta","text":"Hello"}\n\n' +
      'data: {"type":"delta","text":" partial';

    const { events, remainder } = parseSseBuffer(chunk);

    expect(events).toEqual([
      { type: "meta", conversationId: "c1", citations: [] },
      { type: "delta", text: "Hello" },
    ]);
    expect(remainder).toBe('data: {"type":"delta","text":" partial');
  });

  it("handles CRLF delimiters and skips malformed JSON frames", () => {
    const chunk =
      'data: {not-valid-json}\r\n\r\ndata: {"type":"delta","text":"ok"}\r\n\r\n';

    const { events, remainder } = parseSseBuffer(chunk);

    expect(events).toEqual([{ type: "delta", text: "ok" }]);
    expect(remainder).toBe("");
  });
});
