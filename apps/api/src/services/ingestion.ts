import { randomUUID } from "node:crypto";
import path from "node:path";
import type { Database } from "@ask-my-docs/shared";
import { AppError, NotFoundError } from "../lib/errors.js";
import type { AppSupabaseClient } from "../lib/supabase.js";
import { resolveDocumentKind } from "./extractText.js";

export type DocumentRow = Database["public"]["Tables"]["documents"]["Row"];

const STORAGE_BUCKET = "documents";

export interface IngestDocumentParams {
  supabase: AppSupabaseClient;
  userId: string;
  file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  };
  title?: string;
  replaceDocumentId?: string;
}

export interface IngestDocumentResult {
  document: DocumentRow;
}

export function sanitizeFileName(fileName: string): string {
  const base = path.basename(fileName).trim() || "document";
  return base === "." || base === ".." ? "document" : base;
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
): Promise<IngestDocumentResult> {
  const { supabase, userId, file, title, replaceDocumentId } = params;
  resolveDocumentKind(file.originalname, file.mimetype);

  const safeName = sanitizeFileName(file.originalname);
  const query = supabase.from("documents").select("id");
  const { data: existing, error } = await (replaceDocumentId
    ? query.eq("id", replaceDocumentId)
    : query.eq("file_name", safeName)).maybeSingle();
  if (error) {
    throw new AppError(500, "DOCUMENT_FETCH_FAILED", "Failed to look up the document.");
  }
  if (replaceDocumentId && !existing) {
    throw new NotFoundError("Document to replace not found");
  }

  const documentId = existing?.id ?? randomUUID();
  const uploadId = randomUUID();
  const filePath = `${userId}/${documentId}/${uploadId}`;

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

  const { data: document, error: insertError } = await supabase.rpc("enqueue_document_indexing", {
    p_id: documentId,
    p_upload_id: uploadId,
    p_replace: !!existing,
    p_title: deriveDocumentTitle(file.originalname, title),
    p_file_name: safeName,
    p_mime_type: file.mimetype || "application/octet-stream",
    p_size_bytes: file.size,
  });

  if (insertError || !document) {
    await supabase.storage.from(STORAGE_BUCKET).remove([filePath]);
    if (insertError?.code === "23505") {
      throw new AppError(409, "DOCUMENT_INDEXING_IN_PROGRESS", "This filename is already in use or the document is being indexed.");
    }
    if (insertError?.code === "P0002") {
      throw new NotFoundError("Document to replace not found");
    }
    throw new AppError(500, "DOCUMENT_CREATE_FAILED", "Failed to queue the document.");
  }
  return { document };
}

export async function deleteDocumentAndAssets(
  supabase: AppSupabaseClient,
  documentId: string,
): Promise<void> {
  const { data: deleted, error } = await supabase.from("documents")
    .delete().eq("id", documentId).select("user_id, file_path").maybeSingle();
  if (error) {
    throw new AppError(500, "DOCUMENT_DELETE_FAILED", "Failed to delete the document.");
  }
  if (!deleted) throw new NotFoundError("Document not found");

  // Include any unpublished upload that was indexing when the document was deleted.
  const bucket = supabase.storage.from(STORAGE_BUCKET);
  const folder = `${deleted.user_id}/${documentId}`;
  const { data: files, error: listError } = await bucket.list(folder);
  const paths = new Set([deleted.file_path, ...(files ?? []).map((file) => `${folder}/${file.name}`)]);
  const removal = await bucket.remove([...paths]);
  if (listError || removal.error) {
    console.warn("Document storage cleanup failed", { documentId, error: listError ?? removal.error });
  }
}
