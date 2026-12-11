"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertCircle,
  ArrowUp,
  FileSearch,
  Loader2,
  Menu,
  Sparkles,
  X,
} from "lucide-react";
import type { Citation } from "@ask-my-docs/shared";
import {
  deleteConversation,
  deleteDocument,
  fetchConversationMessages,
  fetchConversations,
  fetchDocuments,
  streamChat,
  uploadDocument,
  type ConversationRow,
  type DocumentRow,
  type MessageRow,
} from "@/lib/api";
import { createClient } from "@/lib/supabase/client";
import { CitationPills } from "./CitationPills";
import { DocumentSidebar } from "./DocumentSidebar";
import { MarkdownMessage } from "./MarkdownMessage";

interface ChatWorkspaceProps {
  userEmail: string;
}

interface UiMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  streaming?: boolean;
}

const STARTER_PROMPTS = [
  "Summarize the main takeaways across my uploaded documents.",
  "What key deadlines, action items, or numbers are mentioned?",
  "Compare the main topics covered in these files.",
];

export function ChatWorkspace({ userEmail }: ChatWorkspaceProps) {
  const supabase = useMemo(() => createClient(), []);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const documentMutation = useRef(0);

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null);
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [input, setInput] = useState("");

  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadToast, setUploadToast] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const getFreshToken = useCallback(async (): Promise<string> => {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.access_token) {
      throw new Error("Your session has expired. Please sign in again.");
    }
    setAccessToken(data.session.access_token);
    return data.session.access_token;
  }, [supabase]);

  const loadWorkspaceData = useCallback(async (token: string) => {
    const [docs, convs] = await Promise.all([
      fetchDocuments(token),
      fetchConversations(token),
    ]);
    setDocuments(docs);
    setConversations(convs);
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      try {
        const token = await getFreshToken();
        if (!active) return;
        await loadWorkspaceData(token);
      } catch (err) {
        if (active) {
          setChatError(
            err instanceof Error ? err.message : "Failed to load workspace",
          );
        }
      } finally {
        if (active) {
          setInitializing(false);
        }
      }
    }

    void init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setAccessToken(session?.access_token ?? null);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [getFreshToken, loadWorkspaceData, supabase]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    const activeDocuments = documents.filter((doc) =>
      doc.indexing_total_chunks != null &&
      (doc.status === "pending" || doc.status === "processing"),
    );
    if (!accessToken || activeDocuments.length === 0) return;

    let active = true;
    let timer: number;
    async function refresh() {
      const mutation = documentMutation.current;
      try {
        const token = await getFreshToken();
        const latest = await fetchDocuments(token);
        if (!active || mutation !== documentMutation.current) return;

        const latestReadyByGroup = new Map(latest
          .filter((doc) => doc.is_latest && doc.status === "ready")
          .map((doc) => [doc.version_group_id, doc.id]));
        const replacements = new Map(documents
          .map((doc) => [doc.id, latestReadyByGroup.get(doc.version_group_id)]));
        const visibleIds = new Set(latest.map((doc) => doc.id));
        if (activeDocuments.some((doc) => !visibleIds.has(doc.id))) {
          setUploadToast(true);
        }
        setSelectedDocumentIds((selected) => [...new Set(selected
          .map((id) => replacements.get(id) ?? id)
          .filter((id) => visibleIds.has(id)))]);
        setDocuments(latest);
      } catch {
        // Keep the last known progress through temporary network errors.
      } finally {
        if (active) timer = window.setTimeout(refresh, 3000);
      }
    }
    timer = window.setTimeout(refresh, 3000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [accessToken, documents, getFreshToken]);

  async function handleUploadFile(file: File, replaceDocumentId?: string) {
    setUploadError(null);
    setUploading(true);
    try {
      const token = accessToken ?? (await getFreshToken());
      const { document: uploaded, supersededDocumentId } = await uploadDocument(
        token,
        file,
        replaceDocumentId ? { replaceDocumentId } : undefined,
      );
      documentMutation.current++;
      setDocuments((prev) => [
        uploaded,
        ...prev.filter((d) => d.id !== supersededDocumentId && d.id !== uploaded.id),
      ]);
      if (supersededDocumentId) {
        setSelectedDocumentIds((prev) =>
          prev.map((id) => (id === supersededDocumentId ? uploaded.id : id)),
        );
      }
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to upload document",
      );
    } finally {
      setUploading(false);
    }
  }

  function handleToggleDocument(documentId: string) {
    setSelectedDocumentIds((prev) =>
      prev.includes(documentId)
        ? prev.filter((id) => id !== documentId)
        : [...prev, documentId],
    );
  }

  async function handleDeleteDocument(documentId: string) {
    setUploadError(null);
    try {
      const token = accessToken ?? (await getFreshToken());
      await deleteDocument(token, documentId);
      documentMutation.current++;
      const deleted = documents.find((doc) => doc.id === documentId);
      const deletesGroup = deleted?.is_latest || deleted?.status === "ready";
      const deletedIds = new Set(documents.filter((doc) => doc.id === documentId ||
        (deletesGroup && doc.version_group_id === deleted?.version_group_id))
        .map((doc) => doc.id));
      setDocuments((prev) => prev.filter((doc) => doc.id !== documentId &&
        !(deletesGroup && doc.version_group_id === deleted?.version_group_id)));
      setSelectedDocumentIds((prev) => prev.filter((id) => !deletedIds.has(id)));
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : "Failed to delete document",
      );
    }
  }

  async function handleSelectConversation(conversationId: string) {
    setChatError(null);
    setMobileSidebarOpen(false);
    try {
      const token = accessToken ?? (await getFreshToken());
      const { conversation, messages: history } =
        await fetchConversationMessages(token, conversationId);

      setActiveConversationId(conversation.id);
      setSelectedDocumentIds(conversation.document_ids ?? []);
      setMessages(
        history.map((m: MessageRow) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          citations: Array.isArray(m.citations) ? m.citations : [],
        })),
      );
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Failed to load chat history",
      );
    }
  }

  function handleNewChat() {
    abortControllerRef.current?.abort();
    setActiveConversationId(null);
    setMessages([]);
    setChatError(null);
    setStreaming(false);
    setMobileSidebarOpen(false);
  }

  async function handleDeleteConversation(conversationId: string) {
    setChatError(null);
    try {
      const token = accessToken ?? (await getFreshToken());
      await deleteConversation(token, conversationId);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      if (activeConversationId === conversationId) {
        setActiveConversationId(null);
        setMessages([]);
      }
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Failed to delete conversation",
      );
    }
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming) {
      return;
    }

    setChatError(null);
    setInput("");
    setStreaming(true);

    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-assistant-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      {
        id: tempUserId,
        role: "user",
        content: trimmed,
        citations: [],
      },
      {
        id: tempAssistantId,
        role: "assistant",
        content: "",
        citations: [],
        streaming: true,
      },
    ]);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const token = accessToken ?? (await getFreshToken());
      let resolvedConversationId = activeConversationId;

      await streamChat(
        token,
        {
          ...(activeConversationId
            ? { conversationId: activeConversationId }
            : {}),
          message: trimmed,
          ...(selectedDocumentIds.length > 0
            ? { documentIds: selectedDocumentIds }
            : {}),
          topK: 8,
        },
        (event) => {
          if (event.type === "meta") {
            resolvedConversationId = event.conversationId;
            setActiveConversationId(event.conversationId);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, citations: event.citations }
                  : m,
              ),
            );
          } else if (event.type === "delta") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? { ...m, content: m.content + event.text }
                  : m,
              ),
            );
          } else if (event.type === "done") {
            resolvedConversationId = event.conversationId;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId
                  ? {
                      ...m,
                      id: event.messageId,
                      citations: event.citations,
                      streaming: false,
                    }
                  : m,
              ),
            );
          } else if (event.type === "error") {
            setChatError(event.message);
          }
        },
        controller.signal,
      );

      if (resolvedConversationId) {
        const updatedConvs = await fetchConversations(token);
        setConversations(updatedConvs);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setChatError(
          err instanceof Error ? err.message : "Failed to send message",
        );
        setMessages((prev) =>
          prev.filter(
            (m) => m.id !== tempAssistantId || m.content.trim().length > 0,
          ),
        );
      }
    } finally {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === tempAssistantId ? { ...m, streaming: false } : m,
        ),
      );
      setStreaming(false);
      abortControllerRef.current = null;
    }
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendMessage(input);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void sendMessage(input);
    }
  }

  const readyDocumentCount = documents.filter(
    (doc) => doc.status === "ready",
  ).length;

  const activeConversation = conversations.find(
    (c) => c.id === activeConversationId,
  );

  const scopeLabel =
    selectedDocumentIds.length > 0
      ? `Scoped to ${selectedDocumentIds.length} selected document${selectedDocumentIds.length === 1 ? "" : "s"}`
      : readyDocumentCount > 0
        ? `Searching all ${readyDocumentCount} ready document${readyDocumentCount === 1 ? "" : "s"}`
        : "Upload a document to begin";

  return (
    <div className="flex h-screen overflow-hidden bg-zinc-950 text-zinc-100">
      {uploadToast && (
        <div className="fixed right-4 bottom-4 left-4 z-[60] flex items-start gap-3 rounded-xl border border-amber-500/30 bg-zinc-900 p-4 shadow-xl sm:left-auto sm:w-96">
          <AlertCircle aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div role="alert" className="min-w-0 flex-1">
            <p className="text-sm font-medium text-zinc-100">Daily embedding quota reached</p>
            <p className="mt-1 text-sm text-zinc-300">
              This project has reached its daily Gemini embedding quota. Please try uploading again after the quota resets.
            </p>
          </div>
          <button
            type="button"
            aria-label="Dismiss upload notification"
            onClick={() => setUploadToast(false)}
            className="shrink-0 rounded-md p-1 text-zinc-400 hover:bg-zinc-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
      {/* Desktop Sidebar */}
      <div className="hidden w-80 shrink-0 lg:block">
        <DocumentSidebar
          userEmail={userEmail}
          documents={documents}
          selectedDocumentIds={selectedDocumentIds}
          conversations={conversations}
          activeConversationId={activeConversationId}
          uploading={uploading}
          uploadError={uploadError}
          onUploadFile={handleUploadFile}
          onToggleDocument={handleToggleDocument}
          onClearDocumentFilter={() => setSelectedDocumentIds([])}
          onDeleteDocument={handleDeleteDocument}
          onNewChat={handleNewChat}
          onSelectConversation={handleSelectConversation}
          onDeleteConversation={handleDeleteConversation}
        />
      </div>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative z-10 flex h-full w-80 max-w-[85vw] flex-col bg-zinc-950 shadow-2xl">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              className="absolute top-3 right-3 z-20 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100"
              aria-label="Close sidebar"
            >
              <X className="h-4 w-4" />
            </button>
            <DocumentSidebar
              userEmail={userEmail}
              documents={documents}
              selectedDocumentIds={selectedDocumentIds}
              conversations={conversations}
              activeConversationId={activeConversationId}
              uploading={uploading}
              uploadError={uploadError}
              onUploadFile={handleUploadFile}
              onToggleDocument={handleToggleDocument}
              onClearDocumentFilter={() => setSelectedDocumentIds([])}
              onDeleteDocument={handleDeleteDocument}
              onNewChat={handleNewChat}
              onSelectConversation={handleSelectConversation}
              onDeleteConversation={handleDeleteConversation}
            />
          </div>
        </div>
      )}

      {/* Main Chat Panel */}
      <main className="relative flex min-w-0 flex-1 flex-col bg-zinc-950">
        <header className="flex items-center justify-between border-b border-zinc-800/80 bg-zinc-950/80 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 lg:hidden"
              aria-label="Open documents and chats"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-white">
                {activeConversation?.title ?? "New Document Chat"}
              </h1>
              <p className="truncate text-xs text-zinc-400">{scopeLabel}</p>
            </div>
          </div>

          <span className="hidden items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-300 sm:inline-flex">
            <FileSearch className="h-3.5 w-3.5" />
            Hybrid RAG · Gemini 3.5 Flash Lite
          </span>
        </header>

        {/* Chat Feed */}
        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {initializing ? (
              <div className="flex items-center justify-center py-20 text-sm text-zinc-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-indigo-400" />
                Loading your workspace...
              </div>
            ) : messages.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-8 text-center shadow-lg shadow-black/20">
                <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-500/30 bg-indigo-500/10 text-indigo-400">
                  <Sparkles className="h-6 w-6" />
                </div>
                <h2 className="text-lg font-semibold text-white">
                  Ask questions about your documents
                </h2>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-zinc-400">
                  {readyDocumentCount > 0
                    ? "Your documents are indexed and ready. Ask anything below and click citations to inspect the exact source passages."
                    : "Upload a PDF, TXT, or DOCX file in the sidebar first, then ask questions grounded in your uploaded content."}
                </p>

                {readyDocumentCount > 0 && (
                  <div className="mt-6 grid gap-2.5 sm:grid-cols-3">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void sendMessage(prompt)}
                        className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-left text-xs leading-relaxed text-zinc-300 transition hover:border-indigo-500/50 hover:bg-indigo-500/10 hover:text-white"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${
                    message.role === "user" ? "justify-end" : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[80%] ${
                      message.role === "user"
                        ? "bg-indigo-600 text-white shadow-md shadow-indigo-950/50"
                        : "border border-zinc-800/90 bg-zinc-900/80 text-zinc-100 shadow-sm"
                    }`}
                  >
                    {message.role === "assistant" ? (
                      <div>
                        {message.content ? (
                          <MarkdownMessage content={message.content} />
                        ) : (
                          <span className="text-zinc-400">
                            {message.streaming ? "Searching documents..." : ""}
                          </span>
                        )}
                        {message.streaming && message.content && (
                          <span className="mt-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-indigo-400 align-middle" />
                        )}
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap">
                        {message.content}
                      </div>
                    )}

                    {message.role === "assistant" && (
                      <CitationPills citations={message.citations} />
                    )}
                  </div>
                </div>
              ))
            )}

            {chatError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-950/50 px-4 py-3 text-sm text-red-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{chatError}</span>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>
        </div>

        {/* Composer */}
        <div className="border-t border-zinc-800/80 bg-zinc-950/90 px-4 py-3 backdrop-blur-md sm:px-6">
          <form
            onSubmit={handleFormSubmit}
            className="mx-auto flex max-w-3xl items-end gap-2.5 rounded-2xl border border-zinc-800 bg-zinc-900/90 p-2 transition focus-within:border-indigo-500/70 focus-within:ring-2 focus-within:ring-indigo-500/20"
          >
            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                readyDocumentCount > 0
                  ? "Ask a question about your documents..."
                  : "Upload a document in the sidebar, or ask a question..."
              }
              className="max-h-40 min-h-[40px] flex-1 resize-none bg-transparent px-2.5 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-500"
            />

            <button
              type="submit"
              disabled={!input.trim() || streaming}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500 text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
            >
              {streaming ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-4 w-4" />
              )}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
