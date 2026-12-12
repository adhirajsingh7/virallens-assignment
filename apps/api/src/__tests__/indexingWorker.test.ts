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

const oldPath = `${userId}/${documentId}/old`;

function createQueue(discardRequested = false, obsoletePath = "") {
  const rpc = vi.fn(async (name: string, args: { p_start: number; p_chunks: unknown[] }) => {
    if (name === "claim_document_indexing") {
      return {
        data: [{
          document_id: documentId,
          user_id: userId,
          snapshot_hash: snapshotHash,
          discard_requested: discardRequested,
          file_path: `${userId}/${documentId}/example.txt`,
          file_name: "example.txt",
          mime_type: "text/plain",
          chunk_count: 1,
        }],
        error: null,
      };
    }
    if (name === "checkpoint_document_indexing") {
      const final = args.p_start + args.p_chunks.length === chunks.length;
      return { data: final ? obsoletePath : "", error: null };
    }
    return { data: false, error: null };
  });
  const remove = vi.fn(async (_paths: string[]) => ({ error: null }));
  const supabase = {
    rpc,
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

  it("removes older versions and their owned files after the final checkpoint", async () => {
    const { supabase, rpc, remove } = createQueue(false, oldPath);
    await indexNextDocument(supabase, createProvider);
    expect(remove.mock.invocationCallOrder[0]).toBeGreaterThan(rpc.mock.invocationCallOrder.at(-1)!);
    expect(remove).toHaveBeenCalledExactlyOnceWith([oldPath]);
  });

  it("never removes a path outside the claimed document", async () => {
    const { supabase, remove } = createQueue(false, "other-user/document/file");
    await indexNextDocument(supabase, createProvider);
    expect(remove).not.toHaveBeenCalled();
  });

  it("keeps the replacement ready if storage cleanup fails", async () => {
    const { supabase, rpc, remove } = createQueue(false, oldPath);
    remove.mockRejectedValueOnce(new Error("Storage unavailable"));
    await indexNextDocument(supabase, createProvider);
    expect(remove).toHaveBeenCalledOnce();
    expect(rpc.mock.calls.some(([name]) => name === "update_indexing_job")).toBe(false);
  });

  it("defers a rate-limited job without resubmitting the saved chunks", async () => {
    const { supabase, rpc, remove } = createQueue(false, oldPath);
    const provider = createProvider();
    provider.embedTexts.mockRejectedValueOnce(new AppError(429, "EMBEDDING_RATE_LIMITED", "Try later."));

    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("update_indexing_job", expect.objectContaining({
      p_id: documentId, p_action: "retry",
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
    expect(rpc).toHaveBeenCalledWith("update_indexing_job", expect.objectContaining({
      p_id: documentId, p_action: "discard",
    }));
  });

  it("removes the rejected file and finishes cleanup without requesting embeddings", async () => {
    const { supabase, rpc, remove } = createQueue(true);
    const provider = createProvider();

    expect(await indexNextDocument(supabase, () => provider)).toBe(true);
    expect(remove).toHaveBeenCalledWith([`${userId}/${documentId}/example.txt`]);
    expect(rpc).toHaveBeenCalledWith("update_indexing_job", expect.objectContaining({
      p_id: documentId, p_action: "removed",
    }));
    expect(provider.embedTexts).not.toHaveBeenCalled();
  });
});
