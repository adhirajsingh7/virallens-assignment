import type OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import type { Citation, Database } from "@ask-my-docs/shared";
import { AppError, NotFoundError } from "../lib/errors.js";
import { embedTexts, formatVectorForPg } from "../lib/openai.js";
import type { AppSupabaseClient } from "../lib/supabase.js";

type MatchedChunkRow =
  Database["public"]["Functions"]["match_document_chunks"]["Returns"][number];

export interface RetrievedContext {
  chunks: MatchedChunkRow[];
  citations: Citation[];
}

export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

const MAX_HISTORY_MESSAGES = 10;

export function buildConversationTitle(message: string): string {
  const compact = message.replace(/\s+/g, " ").trim();
  if (compact.length <= 60) {
    return compact || "New Chat";
  }
  return `${compact.slice(0, 57)}...`;
}

export function extractPageNumber(metadata: unknown): number | null {
  if (
    metadata &&
    typeof metadata === "object" &&
    "pageNumber" in metadata &&
    typeof (metadata as { pageNumber?: unknown }).pageNumber === "number"
  ) {
    return (metadata as { pageNumber: number }).pageNumber;
  }
  return null;
}

export function toCitations(rows: MatchedChunkRow[]): Citation[] {
  return rows.map((row, idx) => {
    const pageNumber = extractPageNumber(row.metadata);
    const snippet =
      row.content.length > 240
        ? `${row.content.slice(0, 237).trimEnd()}...`
        : row.content;

    return {
      index: idx + 1,
      chunkId: row.id,
      documentId: row.document_id,
      documentTitle: row.document_title,
      chunkIndex: row.chunk_index,
      ...(pageNumber !== null ? { pageNumber } : {}),
      similarity: Number(row.similarity.toFixed(4)),
      snippet,
    };
  });
}

export function buildRagMessages(
  history: ChatHistoryMessage[],
  chunks: MatchedChunkRow[],
  userMessage: string,
): ChatCompletionMessageParam[] {
  const contextBlock =
    chunks.length > 0
      ? chunks
          .map((chunk, idx) => {
            const page = extractPageNumber(chunk.metadata);
            const location = page !== null ? `, p. ${page}` : "";
            return `[${idx + 1}] Source: "${chunk.document_title}"${location}\n${chunk.content}`;
          })
          .join("\n\n---\n\n")
      : "No matching document excerpts were retrieved for this query.";

  const systemPrompt = [
    "You are Ask My Docs, a helpful document question-answering assistant.",
    "Answer the user's question using ONLY the provided document excerpts below.",
    "When citing facts from an excerpt, include inline source citations like [1] or [2] matching the excerpt numbers.",
    "If the excerpts do not contain enough information to answer the question, state that clearly instead of guessing or fabricating details.",
    "Keep your answer clear, accurate, and well-structured.",
    "",
    "Retrieved Document Excerpts:",
    contextBlock,
  ].join("\n");

  const recentHistory = history.slice(-MAX_HISTORY_MESSAGES).map(
    (msg): ChatCompletionMessageParam => ({
      role: msg.role,
      content: msg.content,
    }),
  );

  return [
    { role: "system", content: systemPrompt },
    ...recentHistory,
    { role: "user", content: userMessage },
  ];
}

export async function retrieveRelevantChunks(params: {
  supabase: AppSupabaseClient;
  openai: OpenAI;
  query: string;
  topK: number;
  documentIds?: string[] | null;
  embeddingModel?: string;
}): Promise<RetrievedContext> {
  const {
    supabase,
    openai,
    query,
    topK,
    documentIds,
    embeddingModel = "text-embedding-3-small",
  } = params;

  const [queryEmbedding] = await embedTexts(openai, [query], embeddingModel);

  const { data, error } = await supabase.rpc("match_document_chunks", {
    query_text: query,
    query_embedding: formatVectorForPg(queryEmbedding!),
    match_count: topK,
    similarity_threshold: 0.2,
    ...(documentIds && documentIds.length > 0
      ? { filter_document_ids: documentIds }
      : {}),
  });

  if (error) {
    throw new AppError(
      500,
      "RETRIEVAL_FAILED",
      `Failed to search document chunks: ${error.message}`,
    );
  }

  const rows = data ?? [];
  return {
    chunks: rows,
    citations: toCitations(rows),
  };
}

export async function ensureConversation(params: {
  supabase: AppSupabaseClient;
  userId: string;
  conversationId?: string;
  documentIds?: string[];
  firstMessage: string;
}): Promise<{ id: string; documentIds: string[] | null }> {
  const { supabase, userId, conversationId, documentIds, firstMessage } =
    params;

  if (conversationId) {
    const { data: existing, error } = await supabase
      .from("conversations")
      .select("id, document_ids")
      .eq("id", conversationId)
      .maybeSingle();

    if (error) {
      throw new AppError(
        500,
        "CONVERSATION_FETCH_FAILED",
        `Failed to load conversation: ${error.message}`,
      );
    }

    if (!existing) {
      throw new NotFoundError("Conversation not found");
    }

    return {
      id: existing.id,
      documentIds: documentIds ?? existing.document_ids,
    };
  }

  const { data: created, error } = await supabase
    .from("conversations")
    .insert({
      user_id: userId,
      title: buildConversationTitle(firstMessage),
      document_ids: documentIds && documentIds.length > 0 ? documentIds : null,
    })
    .select("id, document_ids")
    .single();

  if (error || !created) {
    throw new AppError(
      500,
      "CONVERSATION_CREATE_FAILED",
      `Failed to create conversation: ${error?.message ?? "Unknown error"}`,
    );
  }

  return {
    id: created.id,
    documentIds: created.document_ids,
  };
}

export async function loadConversationHistory(
  supabase: AppSupabaseClient,
  conversationId: string,
): Promise<ChatHistoryMessage[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("role, content")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .limit(MAX_HISTORY_MESSAGES);

  if (error) {
    throw new AppError(
      500,
      "MESSAGES_FETCH_FAILED",
      `Failed to load conversation history: ${error.message}`,
    );
  }

  return (data ?? []).map((row) => ({
    role: row.role === "assistant" ? "assistant" : "user",
    content: row.content,
  }));
}

export async function persistMessage(params: {
  supabase: AppSupabaseClient;
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
}): Promise<string> {
  const {
    supabase,
    conversationId,
    userId,
    role,
    content,
    citations = [],
  } = params;

  const { data, error } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      user_id: userId,
      role,
      content,
      citations,
    })
    .select("id")
    .single();

  if (error || !data) {
    throw new AppError(
      500,
      "MESSAGE_PERSIST_FAILED",
      `Failed to save message: ${error?.message ?? "Unknown error"}`,
    );
  }

  // Touch conversation updated_at so recent chats bubble to the top.
  await supabase
    .from("conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", conversationId);

  return data.id;
}
