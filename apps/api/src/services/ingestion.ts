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
  supersededDocumentId: string | null;
}

interface PreviousVersionInfo {
  id: string;
  version_group_id: string;
  version_number: number;
}

async function resolvePreviousVersion(
  supabase: AppSupabaseClient,
  safeName: string,
  docTitle: string,
  replaceDocumentId?: string,
): Promise<PreviousVersionInfo | null> {
  if (replaceDocumentId) {
    const { data: target, error } = await supabase
      .from("documents")
      .select("id, version_group_id, version_number, is_latest")
      .eq("id", replaceDocumentId)
      .maybeSingle();

    if (error) {
      throw new AppError(
        500,
        "DOCUMENT_FETCH_FAILED",
        `Failed to fetch document to replace: ${error.message}`,
      );
    }

    if (!target) {
      throw new NotFoundError("Document to replace not found");
    }

    if (target.is_latest) {
      return {
        id: target.id,
        version_group_id: target.version_group_id,
        version_number: target.version_number,
      };
    }

    const { data: latestInGroup, error: latestError } = await supabase
      .from("documents")
      .select("id, version_group_id, version_number")
      .eq("version_group_id", target.version_group_id)
      .eq("is_latest", true)
      .maybeSingle();

    if (latestError) {
      throw new AppError(
        500,
        "DOCUMENT_FETCH_FAILED",
        `Failed to fetch latest document version: ${latestError.message}`,
      );
    }

    return latestInGroup ?? {
      id: target.id,
      version_group_id: target.version_group_id,
      version_number: target.version_number,
    };
  }

  const { data: latestDocs, error } = await supabase
    .from("documents")
    .select("id, version_group_id, version_number, title, file_name")
    .eq("is_latest", true);

  if (error || !latestDocs) {
    return null;
  }

  const normalizedTitle = docTitle.trim().toLowerCase();
  const match = latestDocs.find(
    (d) =>
      d.file_name === safeName ||
      d.title.trim().toLowerCase() === normalizedTitle,
  );

  if (!match) {
    return null;
  }

  return {
    id: match.id,
    version_group_id: match.version_group_id,
    version_number: match.version_number,
  };
}

export function sanitizeFileName(fileName: string): string {
  const base = path.basename(fileName).trim() || "document";
  return base === "." || base === ".." ? "document" : base.replace(/[^a-zA-Z0-9._-]/g, "_");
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

  const documentId = randomUUID();
  const safeName = sanitizeFileName(file.originalname);
  const filePath = `${userId}/${documentId}/${safeName}`;
  const docTitle = deriveDocumentTitle(file.originalname, title);

  const previousVersion = await resolvePreviousVersion(
    supabase,
    safeName,
    docTitle,
    replaceDocumentId,
  );
  const versionGroupId = previousVersion
    ? previousVersion.version_group_id
    : randomUUID();
  const versionNumber = previousVersion
    ? previousVersion.version_number + 1
    : 1;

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
      status: "pending",
      indexing_total_chunks: 0,
      version_group_id: versionGroupId,
      version_number: versionNumber,
      // Keep previous version active until the new version finishes indexing.
      is_latest: previousVersion ? false : true,
    })
    .select()
    .single();

  if (insertDocError || !createdDoc) {
    await supabase.storage.from(STORAGE_BUCKET).remove([filePath]);
    if (insertDocError?.code === "23505" &&
        insertDocError.message.includes("document_indexing_jobs")) {
      throw new AppError(
        409,
        "DOCUMENT_INDEXING_IN_PROGRESS",
        "A version of this document is already queued or indexing.",
      );
    }
    throw new AppError(
      500,
      "DOCUMENT_CREATE_FAILED",
      `Failed to create document record: ${insertDocError?.message ?? "Unknown error"}`,
    );
  }

  return { document: createdDoc, supersededDocumentId: null };
}

export async function deleteDocumentAndAssets(
  supabase: AppSupabaseClient,
  documentId: string,
): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from("documents")
    .select("id, file_path, version_group_id, is_latest, status")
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

  if (!existing.is_latest && existing.status !== "ready") {
    const result = await supabase.from("documents").delete()
      .eq("id", documentId).eq("is_latest", false).select("id");
    if (result.error) {
      throw new AppError(500, "DOCUMENT_DELETE_FAILED", "Failed to delete the queued document.");
    }
    if (!result.data.length) {
      throw new AppError(409, "DOCUMENT_STATUS_CHANGED", "The document just became ready. Refresh the library before deleting it.");
    }
    await supabase.storage.from(STORAGE_BUCKET).remove([existing.file_path]);
    return;
  }

  // Delete all versions in the same version group so no superseded files or chunks linger.
  const { data: groupDocs } = await supabase
    .from("documents")
    .select("id, file_path")
    .eq("version_group_id", existing.version_group_id);

  const filePaths = (groupDocs && groupDocs.length > 0
    ? groupDocs
    : [existing]
  ).map((d) => d.file_path);

  const { error: deleteError } = await supabase
    .from("documents")
    .delete()
    .eq("version_group_id", existing.version_group_id);

  if (deleteError) {
    throw new AppError(
      500,
      "DOCUMENT_DELETE_FAILED",
      `Failed to delete document: ${deleteError.message}`,
    );
  }

  const { error: storageError } = await supabase.storage
    .from(STORAGE_BUCKET)
    .remove(filePaths);

  if (storageError) {
    console.warn(
      `Deleted DB record(s) for document ${documentId}, but storage cleanup failed:`,
      storageError.message,
    );
  }
}
