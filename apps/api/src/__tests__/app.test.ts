import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import type { Env } from "../config/env.js";
import type { AiProvider } from "../lib/ai.js";

const testEnv: Env = {
  NODE_ENV: "test",
  PORT: 4000,
  CORS_ORIGIN: "http://localhost:3000",
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test_key",
  AI_PROVIDER: "gemini",
  GEMINI_API_KEY: "gemini-test",
  GEMINI_EMBEDDING_MODEL: "gemini-embedding-001",
  GEMINI_CHAT_MODEL: "gemini-3.5-flash-lite",
  OPENAI_API_KEY: "",
  OPENAI_EMBEDDING_MODEL: "text-embedding-3-small",
  OPENAI_CHAT_MODEL: "gpt-4o-mini",
  MAX_FILE_SIZE_MB: 25,
};

function createFakeSupabase(overrides: Record<string, unknown> = {}) {
  const defaultRows = {
    documents: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        user_id: "user-123",
        title: "Guide",
        file_name: "guide.txt",
        file_path: "user-123/11111111-1111-4111-8111-111111111111/guide.txt",
        mime_type: "text/plain",
        size_bytes: 120,
        status: "ready",
        chunk_count: 1,
        error_message: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ],
    conversations: [],
    messages: [],
  };

  return {
    from(table: keyof typeof defaultRows) {
      if (overrides[table]) {
        return overrides[table];
      }
      return {
        select() {
          return {
            order: async () => ({ data: defaultRows[table], error: null }),
            eq() {
              return {
                maybeSingle: async () => ({
                  data: defaultRows[table][0] ?? null,
                  error: null,
                }),
              };
            },
          };
        },
        insert(payload: Record<string, unknown>) {
          return {
            select() {
              return {
                single: async () => ({
                  data: {
                    id: "22222222-2222-4222-8222-222222222222",
                    ...payload,
                  },
                  error: null,
                }),
              };
            },
          };
        },
        update() {
          return {
            eq: async () => ({ data: null, error: null }),
          };
        },
      };
    },
    rpc: async () => ({
      data: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          document_id: "11111111-1111-4111-8111-111111111111",
          document_title: "Guide",
          chunk_index: 0,
          content: "Ask My Docs uses pgvector with Gemini embeddings.",
          metadata: { charCount: 49 },
          similarity: 0.92,
          score: 0.04,
        },
      ],
      error: null,
    }),
  };
}

describe("Express API", () => {
  it("returns health status without authentication", async () => {
    const app = createApp({ env: testEnv });
    const res = await request(app).get("/health");

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("ask-my-docs-api");
  });

  it("rejects unauthenticated requests to protected routes", async () => {
    const app = createApp({ env: testEnv });

    const docsRes = await request(app).get("/api/documents");
    expect(docsRes.status).toBe(401);
    expect(docsRes.body.error.code).toBe("UNAUTHORIZED");

    const chatRes = await request(app)
      .post("/api/chat")
      .send({ message: "hello" });
    expect(chatRes.status).toBe(401);
  });

  it("lists authenticated user documents and validates upload input", async () => {
    const mockAuth: RequestHandler = (req, _res, next) => {
      req.auth = {
        user: { id: "user-123" } as never,
        accessToken: "token",
        supabase: createFakeSupabase() as never,
      };
      next();
    };

    const app = createApp({ env: testEnv, authMiddleware: mockAuth });

    const listRes = await request(app).get("/api/documents");
    expect(listRes.status).toBe(200);
    expect(listRes.body.documents).toHaveLength(1);
    expect(listRes.body.documents[0].title).toBe("Guide");

    const uploadRes = await request(app).post("/api/documents/upload");
    expect(uploadRes.status).toBe(400);
    expect(uploadRes.body.error.code).toBe("BAD_REQUEST");

    const badIdRes = await request(app).get("/api/documents/not-a-uuid");
    expect(badIdRes.status).toBe(400);
    expect(badIdRes.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("runs non-streaming RAG chat and returns grounded answer with citations", async () => {
    const mockAuth: RequestHandler = (req, _res, next) => {
      req.auth = {
        user: { id: "user-123" } as never,
        accessToken: "token",
        supabase: createFakeSupabase() as never,
      };
      next();
    };

    const fakeAi: AiProvider = {
      providerName: "gemini",
      chatModel: "gemini-2.5-flash",
      embeddingModel: "gemini-embedding-001",
      embedTexts: vi
        .fn()
        .mockResolvedValue([new Array(1536).fill(0.01)]),
      generateChatAnswer: vi
        .fn()
        .mockResolvedValue(
          "Ask My Docs uses pgvector with Gemini embeddings [1].",
        ),
      streamChatAnswer: vi.fn(),
    };

    const app = createApp({
      env: testEnv,
      authMiddleware: mockAuth,
      getAiProvider: () => fakeAi,
    });

    const res = await request(app).post("/api/chat").send({
      message: "What vector store does Ask My Docs use?",
      stream: false,
    });

    expect(res.status).toBe(200);
    expect(res.body.answer).toContain("[1]");
    expect(res.body.citations).toHaveLength(1);
    expect(res.body.citations[0].documentTitle).toBe("Guide");
    expect(fakeAi.embedTexts).toHaveBeenCalledWith(
      ["What vector store does Ask My Docs use?"],
      "RETRIEVAL_QUERY",
    );
    expect(fakeAi.generateChatAnswer).toHaveBeenCalledOnce();
  });

  it("streams SSE events when stream=true", async () => {
    const mockAuth: RequestHandler = (req, _res, next) => {
      req.auth = {
        user: { id: "user-123" } as never,
        accessToken: "token",
        supabase: createFakeSupabase() as never,
      };
      next();
    };

    const fakeAi: AiProvider = {
      providerName: "gemini",
      chatModel: "gemini-2.5-flash",
      embeddingModel: "gemini-embedding-001",
      embedTexts: vi
        .fn()
        .mockResolvedValue([new Array(1536).fill(0.01)]),
      generateChatAnswer: vi.fn(),
      streamChatAnswer: vi.fn().mockImplementation(async function* () {
        yield "Hello ";
        yield "world [1].";
      }),
    };

    const app = createApp({
      env: testEnv,
      authMiddleware: mockAuth,
      getAiProvider: () => fakeAi,
    });

    const res = await request(app).post("/api/chat").send({
      message: "Summarize the guide",
      stream: true,
    });

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain('"type":"meta"');
    expect(res.text).toContain('"type":"delta","text":"Hello "');
    expect(res.text).toContain('"type":"delta","text":"world [1]."');
    expect(res.text).toContain('"type":"done"');
  });
});
