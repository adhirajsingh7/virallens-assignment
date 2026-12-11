import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createGeminiAiProvider } from "../lib/ai.js";

vi.mock("node:timers/promises", () => ({
  setTimeout: vi.fn().mockResolvedValue(undefined),
}));

function quotaResponse(retryDelay?: string) {
  return Response.json({
    error: {
      code: 429,
      status: "RESOURCE_EXHAUSTED",
      details: retryDelay ? [{
        "@type": "type.googleapis.com/google.rpc.RetryInfo",
        retryDelay,
      }] : [],
    },
  }, { status: 429 });
}

const createProvider = () => createGeminiAiProvider({
  apiKey: "test-key",
  embeddingModel: "gemini-embedding-001",
  chatModel: "test-model",
});

beforeEach(() => {
  let now = 0;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.mocked(delay).mockImplementation(async (ms = 0) => {
    now += ms;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe("Gemini embedding quota", () => {
  it("retries the rejected batch after the provider's cooldown", async () => {
    const provider = createProvider();
    const values = [1, ...Array<number>(1535).fill(0)];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(quotaResponse("45s"))
      .mockResolvedValueOnce(Response.json({ embeddings: [{ values }] }));
    vi.stubGlobal("fetch", fetchMock);
    const observe = vi.fn();

    await expect(provider.embedTexts(["sample"], "RETRIEVAL_DOCUMENT", observe))
      .resolves.toEqual([values]);
    expect(delay).toHaveBeenCalledWith(46_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(observe.mock.calls).toEqual([["request"], ["rate_limit"], ["request"]]);
  });

  it("returns an actionable 429 after the retry is exhausted", async () => {
    const provider = createProvider();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(quotaResponse("45s"))
      .mockResolvedValueOnce(quotaResponse("45s"));
    vi.stubGlobal("fetch", fetchMock);

    await expect(provider.embedTexts(["sample"], "RETRIEVAL_DOCUMENT"))
      .rejects.toMatchObject({ statusCode: 429, code: "EMBEDDING_RATE_LIMITED" });
    expect(delay).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("paces a 216-chunk document across quota windows", async () => {
    const provider = createProvider();
    const batches: Array<{ time: number; size: number }> = [];
    const values = [1, ...Array<number>(1535).fill(0)];
    vi.stubGlobal("fetch", vi.fn(async (_url, init: RequestInit) => {
      const { requests } = JSON.parse(String(init.body)) as { requests: unknown[] };
      batches.push({ time: Date.now(), size: requests.length });
      return Response.json({ embeddings: requests.map(() => ({ values })) });
    }));

    const embeddings = await provider.embedTexts(
      Array<string>(216).fill("sample"),
      "RETRIEVAL_DOCUMENT",
    );

    expect(embeddings).toHaveLength(216);
    expect(batches.map(({ size }) => size)).toEqual([
      ...Array<number>(21).fill(10), 6,
    ]);
    expect(batches.map(({ time }) => time)).toEqual([
      ...Array<number>(8).fill(0),
      ...Array<number>(8).fill(60_000),
      ...Array<number>(6).fill(120_000),
    ]);
  });
});

describe("Gemini chat availability", () => {
  const input = { systemPrompt: "Help the user", history: [], userMessage: "Hello" };
  const unavailable = { error: { code: 503, status: "UNAVAILABLE" } };
  const answer = { candidates: [{ content: { parts: [{ text: "Hello!" }], role: "model" } }] };

  function streamResponse(...events: unknown[]) {
    return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
      headers: { "Content-Type": "text/event-stream" },
    });
  }

  it("retries a stream that reports a 503 before the first answer text", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(streamResponse(unavailable))
      .mockResolvedValueOnce(streamResponse(answer));
    vi.stubGlobal("fetch", fetchMock);

    const received: string[] = [];
    for await (const text of createProvider().streamChatAnswer(input)) {
      received.push(text);
    }
    expect(received).toEqual(["Hello!"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports an interrupted reply when a stream has already emitted text", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(streamResponse(answer, unavailable));
    vi.stubGlobal("fetch", fetchMock);

    const stream = createProvider().streamChatAnswer(input)[Symbol.asyncIterator]();
    await expect(stream.next()).resolves.toEqual({ value: "Hello!", done: false });
    await expect(stream.next()).rejects.toMatchObject({
      statusCode: 503,
      message: "Gemini stopped responding before the answer was complete. Please try again.",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
