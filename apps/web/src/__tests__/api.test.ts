import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatStreamEvent } from "@ask-my-docs/shared";
import { ApiError, fetchDocuments, streamChat } from "../lib/api";

describe("web api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends Authorization Bearer token when fetching documents", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ documents: [{ id: "doc-1", title: "Spec" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const docs = await fetchDocuments("token-abc");

    expect(docs).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const headers = new Headers(init.headers);
    expect(headers.get("Authorization")).toBe("Bearer token-abc");
  });

  it("throws ApiError with backend message on failed responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: "UNAUTHORIZED", message: "Invalid session" },
          }),
          { status: 401 },
        ),
      ),
    );

    await expect(fetchDocuments("bad-token")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      code: "UNAUTHORIZED",
      message: "Invalid session",
    } satisfies Partial<ApiError>);
  });

  it("streams SSE ChatStreamEvent frames from /api/chat", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'data: {"type":"meta","conversationId":"conv-1","citations":[]}\n\n',
          ),
        );
        controller.enqueue(
          encoder.encode('data: {"type":"delta","text":"Answer"}\n\n'),
        );
        controller.enqueue(
          encoder.encode(
            'data: {"type":"done","conversationId":"conv-1","messageId":"msg-1","citations":[]}\n\n',
          ),
        );
        controller.close();
      },
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );

    const received: ChatStreamEvent[] = [];
    await streamChat("token-abc", { message: "Hi", topK: 8 }, (evt) => {
      received.push(evt);
    });

    expect(received).toEqual([
      { type: "meta", conversationId: "conv-1", citations: [] },
      { type: "delta", text: "Answer" },
      {
        type: "done",
        conversationId: "conv-1",
        messageId: "msg-1",
        citations: [],
      },
    ]);
  });
});
