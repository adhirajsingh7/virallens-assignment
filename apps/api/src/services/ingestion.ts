import { randomUUID } from "node:crypto";
import path from "node:path";
import type OpenAI from "openai";
import type { Database } from "@ask-my-docs/shared";
import { AppError } from "../lib/errors.js";
import { embedTexts, formatVectorForPg } from "../lib/openai.js";
import type { AppSupabaseClient } from "../lib/supabase.js";
import { chunkDocumentSegments } from "./chunker.js";
import { extractDocumentSegments } from "./extractText.js";

export type DocumentRow = Database["public"]["Tables"]["documents"]["Row"];

const STORAGE_BUCKET = "documents";
const CHUNK_INSERT_BATCH_SIZE = 100;

export interface IngestDocumentParams {
  supabase: AppSupabaseClient;
  openai: OpenAI;
  userId: string;
  file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  };
  title?: string;
  embeddingModel?: string;
}

export function sanitizeFileName(fileName: string): string {
  const base = path.basename(fileName).trim() || "document";
  return base.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export function deriveDocumentTitle(fileName: string, customTitle?: string): string {
  const trimmed = customTitle?.trim();
  if (trimmed) {
    return trimmed.slice(0, 200);
  }

  const parsed = path.parse(fileName);
  return (parsed.name || fileName).slice(0, 200);
}

export async function ingestDocument(
  params: IngestDocumentParams,
): Promise<DocumentRow> {
  const {
    supabase,
    openai,
    userId,
    file,
    title,
    embeddingModel = "text-embedding-3-small",
  } = params;

  // Validate and extract text before storing so empty/unsupported files fail fast.
  const { segments } = await extractDocumentSegments(
    file.buffer,
    file.originalname,
    file.mimetype,
  );
  const chunks = chunkDocumentSegments(segments);

  const documentId = randomUUID();
  const safeName = sanitizeFileName(file.originalname);
  const filePath = `${userId}/${documentId}/${safeName}`;
  const docTitle = deriveDocumentTitle(file.originalname, title);

  const { error: uploadError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(filePath, file.buffer, {
      contentType: file.mimetype || "application/octet-stream",
      upsert: false,
    });

  if (uploadError) {
    throw new AppError(
      502,
      "STORAGE_UPLOAD_FAILED",
      `Failed to store uploaded file: ${uploadError.message}`,
    );
  }

  const { data: createdDoc, error: insertDocError } = await supabase
    .from("documents")
    .insert({
      id: documentId,
      user_id: userId,
      title: docTitle,
      file_name: safeName,
      file_path: filePath,
      mime_type: file.mimetype || "application/octet-stream",
      size_bytes: file.size,
      status: "processing",
    })
    .select()
    .single();

  if (insertDocError || !createdDoc) {
    await supabase.storage.from(STORAGE_BUCKET).remove([filePath]);
    throw new AppError(
      500,
      "DOCUMENT_CREATE_FAILED",
      `Failed to create document record: ${insertDocError?.message ?? "Unknown error"}`,
    );
  }

  try {
    const embeddings = await embedTexts(
      openai,
      chunks.map((chunk) => chunk.content),
      embeddingModel,
    );

    const rowsToInsert = chunks.map((chunk, index) => ({
      document_id: documentId,
      user_id: userId,
      chunk_index: chunk.chunkIndex,
      content: chunk.content,
      metadata: chunk.metadata,
      embedding: formatVectorForPg(embeddings[index]!),
    }));

    for (let i = 0; i < rowsToInsert.length; i += CHUNK_INSERT_BATCH_SIZE) {
      const batch = rowsToInsert.slice(i, i + CHUNK_INSERT_BATCH_SIZE);
      const { error: chunkError } = await supabase
        .from("document_chunks")
        .insert(batch);

      if (chunkError) {
        throw new Error(`Failed to store document chunks: ${chunkError.message}`);
      }
    }

    const { data: readyDoc, error: updateError } = await supabase
      .from("documents")
      .update({
        status: "ready",
        chunk_count: chunks.length,
        error_message: null,
      })
      .eq("id", documentId)
      .select()
      .single();

    if (updateError || !readyDoc) {
      throw new Error(
        `Failed to finalize document status: ${updateError?.message ?? "Unknown error"}`,
      );
    }

    return readyDoc;
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Document processing failed";

    await supabase
      .from("document_chunks")
      .delete()
      .eq("document_id", documentId);

    await supabase
      .from("documents")
      .update({
        status: "failed",
        error_message: message.slice(0, 500),
      })
      .eq("id", documentId);

    if (err instanceof AppError) {
      throw err;
    }

    throw new AppError(500, "DOCUMENT_INGESTION_FAILED", message);
  }
}

export async function deleteDocumentAndAssets(
  supabase: AppSupabaseClient,
  documentId: string,
): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from("documents")
    .select("id, file_path")
    .eq("id", documentId)
    .maybeSingle();

  if (fetchError) {
    throw new AppError(
      500,
      "DOCUMENT_FETCH_FAILED",
      `Failed to fetch document: ${fetchError.message}`,
    );
  }

  if (!existing) {
    throw new AppError(404, "NOT_FOUND", "Document not found");
  }

  const { error: deleteError } = await supabase
    .from("documents")
    .delete()
    .eq("id", documentId);

  if (deleteError) {
    throw new AppError(
      500,
      "DOCUMENT_DELETE_FAILED",
      `Failed to delete document: ${deleteError.message}`,
    );
  }

  const { error: storageError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove([existing.file_path]);

  if (storageError) {
    console.warn(
      `Deleted DB record for document ${documentId}, but storage cleanup failed:`,
      storageError.message,
    );
  }
}
