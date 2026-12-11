import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { formatVectorForPg, type AiProvider } from "../lib/ai.js";
import { AppError } from "../lib/errors.js";
import type { AppSupabaseClient } from "../lib/supabase.js";
import { chunkDocumentSegments, type DocumentChunkInput } from "./chunker.js";
import { extractDocumentSegments } from "./extractText.js";

export async function indexNextDocument(
  supabase: AppSupabaseClient,
  getAiProvider: () => AiProvider,
): Promise<boolean> {
  const token = randomUUID();
  const claim = await supabase.rpc("claim_document_indexing", { p_lease_token: token });
  if (claim.error) throw claim.error;
  const job = claim.data[0];
  if (!job) return false;

  const documentId = job.document_id;
  let embeddingRequests = 0;
  let embeddingRateLimits = 0;
  const startedAt = performance.now();

  async function discardUpload(fileRemoved: boolean) {
    const result = await supabase.rpc("discard_document_indexing", {
      p_id: documentId,
      p_token: token,
      p_file_removed: fileRemoved,
    });
    if (result.error) throw result.error;
  }

  try {
    const { data: document, error } = await supabase.from("documents")
      .select("*").eq("id", documentId).maybeSingle();
    if (error) throw error;
    if (!document) return true;

    const fileName = document.file_path.split("/").at(-1);
    if (document.user_id !== job.user_id ||
        !fileName || !/^[a-zA-Z0-9._-]+$/.test(fileName) ||
        fileName === "." || fileName === ".." ||
        document.file_path !== `${job.user_id}/${documentId}/${fileName}`) {
      throw new AppError(422, "INVALID_DOCUMENT_PATH", "The stored document path is invalid.");
    }

    if (job.discard_requested) {
      const removal = await supabase.storage.from("documents").remove([document.file_path]);
      if (removal.error) throw removal.error;
      await discardUpload(true);
      return true;
    }

    const download = await supabase.storage.from("documents").download(document.file_path);
    if (download.error) throw download.error;
    const buffer = Buffer.from(await download.data.arrayBuffer());
    let chunks: DocumentChunkInput[];
    try {
      const { segments } = await extractDocumentSegments(
        buffer, document.file_name, document.mime_type,
      );
      chunks = chunkDocumentSegments(segments);
    } catch {
      throw new AppError(422, "DOCUMENT_EXTRACTION_FAILED", "Could not extract readable text from this file.");
    }

    const ai = getAiProvider();
    // Keep partially indexed documents in a single embedding space across restarts.
    const hash = createHash("sha256").update(JSON.stringify([
      ai.providerName, ai.embeddingModel, chunks,
    ])).digest("hex");

    if (job.snapshot_hash && job.snapshot_hash !== hash) {
      throw new AppError(422, "INDEXING_INPUT_CHANGED", "The file or embedding configuration changed. Upload the file again to reindex it.");
    }

    async function checkpoint(
      start: number,
      rows: Array<{ content: string; metadata: DocumentChunkInput["metadata"]; embedding: string }>,
    ) {
      const result = await supabase.rpc("checkpoint_document_indexing", {
        p_id: documentId,
        p_token: token,
        p_total: chunks.length,
        p_hash: hash,
        p_start: start,
        p_chunks: rows,
      });
      if (result.error) throw result.error;
      return result.data;
    }

    if (!await checkpoint(document.chunk_count, [])) return true;
    const batchSize = ai.documentEmbeddingBatchSize ?? 30;
    for (let start = document.chunk_count; start < chunks.length; start += batchSize) {
      const batch = chunks.slice(start, start + batchSize);
      const embeddings = await ai.embedTexts(
        batch.map(({ content }) => content),
        "RETRIEVAL_DOCUMENT",
        (event) => {
          if (event === "request") embeddingRequests++;
          else embeddingRateLimits++;
        },
      );
      if (!await checkpoint(start, batch.map(({ content, metadata }, index) => ({
        content,
        metadata,
        embedding: formatVectorForPg(embeddings[index]!),
      })))) return true;
    }

    console.info("document_indexing", {
      documentId,
      embeddingModel: ai.embeddingModel,
      chunkCount: chunks.length,
      embeddingRequests,
      embeddingRateLimits,
      elapsedMs: Math.round(performance.now() - startedAt),
      outcome: "ready",
    });
  } catch (error) {
    if (job.discard_requested) {
      await discardUpload(false);
      console.warn("Could not remove a rejected upload; cleanup will retry", { documentId });
      return true;
    }
    if (error instanceof AppError && error.code === "EMBEDDING_RATE_LIMITED") {
      const quota = error.details as { quotaIds: string[] } | undefined;
      if (quota?.quotaIds.some((id) => id.includes("PerDay"))) {
        await discardUpload(false);
        console.warn("Upload rejected because Gemini's daily embedding quota was reached", {
          documentId, quotaIds: quota.quotaIds,
        });
        return true;
      }
    }
    const status = error instanceof AppError
      ? error.statusCode
      : error && typeof error === "object" && "status" in error
        ? Number(error.status)
        : undefined;
    const retry = !status || status === 429 || status >= 500;
    const message = error instanceof AppError ? error.message : "The document could not be indexed.";
    const deferred = await supabase.rpc("defer_document_indexing", {
      p_id: documentId,
      p_token: token,
      p_retry: retry,
      p_message: message,
    });
    if (deferred.error) throw deferred.error;
    console.warn("document_indexing_attempt_failed", {
      documentId, embeddingRequests, embeddingRateLimits, retry, status,
      ...(error instanceof AppError && error.code === "EMBEDDING_RATE_LIMITED"
        ? { quota: error.details }
        : {}),
    });
  }
  return true;
}

export function startIndexingWorker(
  supabase: AppSupabaseClient,
  getAiProvider: () => AiProvider,
): () => void {
  let stopped = false;

  async function run() {
    while (!stopped) {
      try {
        if (await indexNextDocument(supabase, getAiProvider)) continue;
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
        console.warn("Could not advance document indexing queue", { code });
      }
      await delay(3000, undefined, { ref: false });
    }
  }

  void run();
  return () => { stopped = true; };
}
