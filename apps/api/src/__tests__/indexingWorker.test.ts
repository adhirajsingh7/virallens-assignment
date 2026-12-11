import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { AiProvider } from "../lib/ai.js";
import { AppError } from "../lib/errors.js";
import type { AppSupabaseClient } from "../lib/supabase.js";
import { chunkDocumentSegments } from "../services/chunker.js";
import { indexNextDocument } from "../services/indexingWorker.js";

const documentId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const contents = Array.from({ length: 180 }, (_, index) => `Line ${index}: Document text.`).join("\n");
const chunks = chunkDocumentSegments([{ text: contents }]);
const snapshotHash = createHash("sha256").update(JSON.stringify([
  "gemini", "test-embedding", chunks,
])).digest("hex");

function createQueue(discardRequested = false) {
  const rpc = vi.fn(async (name: string, _args: unknown) => {
    if (name === "claim_document_indexing") {
      return {
        data: [{
          document_id: documentId,
          user_id: userId,
          snapshot_hash: snapshotHash,
          discard_requested: discardRequested,
        }],
        error: null,
      };
    }
    return { data: true, error: null };
  });
  const remove = vi.fn(async (_paths: string[]) => ({ error: null }));
  const supabase = {
    rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: {
              user_id: userId,
              file_path: `${userId}/${documentId}/example.txt`,
              file_name: "example.txt",
              mime_type: "text/plain",
              chunk_count: 1,
            },
            error: null,
          }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        download: async () => ({ data: new Blob([contents]), error: null }),
        remove,
      }),
    },
  } as unknown as AppSupabaseClient;
  return { supabase, rpc, remove };
}

function createProvider() {
  return {
    providerName: "gemini",
    embeddingModel: "test-embedding",
    chatModel: "test-chat",
    documentEmbeddingBatchSize: 2,
    embedTexts: vi.fn<AiProvider["embedTexts"]>().mockImplementation(
      async (texts) => texts.map(() => [1]),
    ),
    generateChatAnswer: vi.fn<AiProvider["generateChatAnswer"]>(),
    streamChatAnswer: vi.fn<AiProvider["streamChatAnswer"]>(),
  } satisfies AiProvider;
}

describe("background document indexing", () => {
  it("resumes at the first uncommitted chunk and checkpoints each batch", async () => {
    const { supabase, rpc } = createQueue();
    const provider = createProvider();
    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(provider.embedTexts.mock.calls.flatMap(([texts]) => texts)).toEqual(
      chunks.slice(1).map(({ content }) => content),
    );
    expect(rpc).toHaveBeenCalledWith("checkpoint_document_indexing", expect.objectContaining({
      p_start: 1, p_chunks: [],
    }));
    expect(rpc).toHaveBeenCalledWith("checkpoint_document_indexing", expect.objectContaining({
      p_start: 1,
      p_chunks: chunks.slice(1, 3).map(({ content, metadata }) => ({
        content, metadata, embedding: "[1]",
      })),
    }));
  });

  it("defers a rate-limited job without resubmitting the saved chunks", async () => {
    const { supabase, rpc } = createQueue();
    const provider = createProvider();
    provider.embedTexts.mockRejectedValueOnce(new AppError(429, "EMBEDDING_RATE_LIMITED", "Try later."));

    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("defer_document_indexing", expect.objectContaining({
      p_id: documentId, p_retry: true,
    }));
    expect(rpc.mock.calls.filter(([name]) => name === "checkpoint_document_indexing")).toHaveLength(1);
  });

  it("requests file cleanup when the daily quota is exhausted", async () => {
    const { supabase, rpc } = createQueue();
    const provider = createProvider();
    provider.embedTexts.mockRejectedValueOnce(new AppError(
      429, "EMBEDDING_RATE_LIMITED", "Daily quota reached.",
      {
        quotaIds: ["EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier"],
      },
    ));

    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(rpc).toHaveBeenCalledWith("discard_document_indexing", expect.objectContaining({
      p_id: documentId, p_file_removed: false,
    }));
    expect(rpc.mock.calls.some(([name]) => name === "defer_document_indexing")).toBe(false);
  });

  it("removes the rejected file and finishes cleanup without requesting embeddings", async () => {
    const { supabase, rpc, remove } = createQueue(true);
    const provider = createProvider();

    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(remove).toHaveBeenCalledWith([`${userId}/${documentId}/example.txt`]);
    expect(rpc).toHaveBeenCalledWith("discard_document_indexing", expect.objectContaining({
      p_id: documentId, p_file_removed: true,
    }));
    expect(provider.embedTexts).not.toHaveBeenCalled();
  });
});
