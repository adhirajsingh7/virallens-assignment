import type {
  ChatRequestInput,
  ChatStreamEvent,
  Citation,
  CreateConversationInput,
  Database,
  UpdateConversationInput,
} from "@ask-my-docs/shared";
import { parseSseBuffer } from "./sse";

export type DocumentRow = Database["public"]["Tables"]["documents"]["Row"];
export type ConversationRow =
  Database["public"]["Tables"]["conversations"]["Row"];

export interface MessageRow {
  id: string;
  conversation_id: string;
  user_id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  created_at: string;
}

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") ||
  "http://localhost:4000";

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function parseErrorResponse(res: Response): Promise<never> {
  let message = `Request failed (${res.status})`;
  let code: string | undefined;

  try {
    const body = (await res.json()) as {
      error?: { message?: string; code?: string };
    };
    if (body.error?.message) {
      message = body.error.message;
    }
    if (body.error?.code) {
      code = body.error.code;
    }
  } catch {
    // Response was not JSON.
  }

  throw new ApiError(res.status, message, code);
}

async function apiRequest<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);

  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

export async function fetchDocuments(token: string): Promise<DocumentRow[]> {
  const data = await apiRequest<{ documents: DocumentRow[] }>(
    "/api/documents",
    token,
  );
  return data.documents;
}

export interface UploadDocumentResult {
  document: DocumentRow;
  supersededDocumentId: string | null;
}

export async function uploadDocument(
  token: string,
  file: File,
  options?: { title?: string; replaceDocumentId?: string },
): Promise<UploadDocumentResult> {
  const formData = new FormData();
  formData.append("file", file);
  if (options?.title?.trim()) {
    formData.append("title", options.title.trim());
  }
  if (options?.replaceDocumentId) {
    formData.append("replaceDocumentId", options.replaceDocumentId);
  }

  const data = await apiRequest<{
    document: DocumentRow;
    supersededDocumentId?: string | null;
  }>("/api/documents/upload", token, {
    method: "POST",
    body: formData,
  });
  return {
    document: data.document,
    supersededDocumentId: data.supersededDocumentId ?? null,
  };
}

export async function fetchDocumentVersions(
  token: string,
  documentId: string,
): Promise<DocumentRow[]> {
  const data = await apiRequest<{ versions: DocumentRow[] }>(
    `/api/documents/${documentId}/versions`,
    token,
  );
  return data.versions;
}

export async function deleteDocument(
  token: string,
  documentId: string,
): Promise<void> {
  await apiRequest<void>(`/api/documents/${documentId}`, token, {
    method: "DELETE",
  });
}

export async function fetchConversations(
  token: string,
): Promise<ConversationRow[]> {
  const data = await apiRequest<{ conversations: ConversationRow[] }>(
    "/api/conversations",
    token,
  );
  return data.conversations;
}

export async function createConversation(
  token: string,
  input: CreateConversationInput = {},
): Promise<ConversationRow> {
  const data = await apiRequest<{ conversation: ConversationRow }>(
    "/api/conversations",
    token,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.conversation;
}

export async function fetchConversationMessages(
  token: string,
  conversationId: string,
): Promise<{ conversation: ConversationRow; messages: MessageRow[] }> {
  return apiRequest<{ conversation: ConversationRow; messages: MessageRow[] }>(
    `/api/conversations/${conversationId}/messages`,
    token,
  );
}

export async function updateConversation(
  token: string,
  conversationId: string,
  input: UpdateConversationInput,
): Promise<ConversationRow> {
  const data = await apiRequest<{ conversation: ConversationRow }>(
    `/api/conversations/${conversationId}`,
    token,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
  return data.conversation;
}

export async function deleteConversation(
  token: string,
  conversationId: string,
): Promise<void> {
  await apiRequest<void>(`/api/conversations/${conversationId}`, token, {
    method: "DELETE",
  });
}

export async function streamChat(
  token: string,
  input: Omit<ChatRequestInput, "stream">,
  onEvent: (event: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/chat`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ...input, stream: true }),
    signal,
  });

  if (!res.ok) {
    await parseErrorResponse(res);
  }

  if (!res.body) {
    throw new ApiError(500, "Server returned an empty response stream");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const { events, remainder } = parseSseBuffer(buffer);
    buffer = remainder;

    for (const event of events) {
      onEvent(event);
    }
  }

  buffer += decoder.decode();
  if (buffer.trim()) {
    const { events } = parseSseBuffer(`${buffer}\n\n`);
    for (const event of events) {
      onEvent(event);
    }
  }
}
