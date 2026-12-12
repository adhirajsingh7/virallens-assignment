"use client";

import { useRef, useState, type DragEvent } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { SUPPORTED_EXTENSIONS } from "@ask-my-docs/shared";
import type { ConversationRow, DocumentRow } from "@/lib/api";

interface DocumentSidebarProps {
  userEmail: string;
  documents: DocumentRow[];
  selectedDocumentIds: string[];
  conversations: ConversationRow[];
  activeConversationId: string | null;
  uploading: boolean;
  uploadError: string | null;
  onUploadFile: (file: File, replaceDocumentId?: string) => Promise<void>;
  onToggleDocument: (documentId: string) => void;
  onClearDocumentFilter: () => void;
  onRequestDelete: (documentId: string) => void;
  onNewChat: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DocumentSidebar({
  userEmail,
  documents,
  selectedDocumentIds,
  conversations,
  activeConversationId,
  uploading,
  uploadError,
  onUploadFile,
  onToggleDocument,
  onClearDocumentFilter,
  onRequestDelete,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
}: DocumentSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void onUploadFile(file);
    }
  }

  return (
    <aside className="flex h-full w-full flex-col border-r border-zinc-800/80 bg-zinc-950">
      {/* Brand + User */}
      <div className="flex items-center justify-between border-b border-zinc-800/80 px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500 text-white shadow-xs shadow-indigo-500/30">
            <FileText className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-white">
              Ask My Docs
            </p>
            <p className="truncate text-xs text-zinc-400">{userEmail}</p>
          </div>
        </div>

        <form action="/auth/signout" method="post">
          <button
            type="submit"
            title="Sign out"
            className="rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-900 hover:text-zinc-100"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </form>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
        {/* Upload Zone */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              Documents ({documents.length})
            </h2>
            {selectedDocumentIds.length > 0 && (
              <button
                type="button"
                onClick={onClearDocumentFilter}
                className="text-xs font-medium text-indigo-400 hover:text-indigo-300"
              >
                Use all
              </button>
            )}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border border-dashed p-3.5 text-center transition ${
              dragging
                ? "border-indigo-400 bg-indigo-500/10"
                : "border-zinc-800 bg-zinc-900/50 hover:border-indigo-500/60 hover:bg-zinc-900"
            } ${uploading ? "pointer-events-none opacity-75" : ""}`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={SUPPORTED_EXTENSIONS.join(",")}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) {
                  void onUploadFile(file);
                }
              }}
            />
            <input
              ref={versionInputRef}
              type="file"
              accept={SUPPORTED_EXTENSIONS.join(",")}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                const targetId = replaceTargetId;
                setReplaceTargetId(null);
                if (file && targetId) {
                  void onUploadFile(file, targetId);
                }
              }}
            />

            {uploading ? (
              <div className="flex flex-col items-center gap-1.5 py-1">
                <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
                <p className="text-xs font-medium text-zinc-200">
                  Extracting & indexing chunks...
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-1">
                <UploadCloud className="h-5 w-5 text-indigo-400" />
                <p className="text-xs font-medium text-zinc-200">
                  Drop file or click to upload
                </p>
                <p className="text-[11px] text-zinc-500">
                  PDF, TXT, DOCX · up to 25 MB
                </p>
              </div>
            )}
          </div>

          {uploadError && (
            <div className="mt-2 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-950/50 px-2.5 py-2 text-xs text-red-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          {/* Document List */}
          <div className="mt-2.5 space-y-1.5">
            {documents.length === 0 ? (
              <p className="px-2 py-2 text-xs text-zinc-500">
                No documents uploaded yet.
              </p>
            ) : (
              documents.map((doc) => {
                const isSelected = selectedDocumentIds.includes(doc.id);
                const isReady = doc.version_number > 0;
                return (
                  <div
                    key={doc.id}
                    className={`group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition ${
                      isSelected
                        ? "border-indigo-500/50 bg-indigo-500/10"
                        : "border-zinc-800/60 bg-zinc-900/50 hover:border-zinc-700 hover:bg-zinc-900"
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!isReady}
                      onClick={() => onToggleDocument(doc.id)}
                      title={
                        isReady
                          ? "Toggle document scope for chat"
                          : `Document is ${doc.status}`
                      }
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                        isSelected
                          ? "border-indigo-500 bg-indigo-500 text-white"
                          : "border-zinc-700 bg-zinc-950"
                      } disabled:opacity-40`}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-xs font-medium text-zinc-200">
                          {doc.title}
                        </p>
                        {doc.version_number > 1 && (
                          <span className="shrink-0 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                            v{doc.version_number}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-500">
                        {doc.status === "ready" ? (
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <CheckCircle2 className="h-3 w-3" />
                            Ready · {doc.chunk_count} chunks
                          </span>
                        ) : doc.status === "failed" ? (
                          <span
                            className="inline-flex items-center gap-1 text-red-400"
                            title={doc.error_message ?? "Processing failed"}
                          >
                            <AlertCircle className="h-3 w-3" />
                            Failed
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-amber-400">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            {doc.status === "pending" ? "Queued" : "Indexing"}
                            {!!doc.indexing_total_chunks &&
                              ` · ${doc.chunk_count} of ${doc.indexing_total_chunks} chunks`}
                          </span>
                        )}
                        <span>·</span>
                        <span>{formatBytes(doc.size_bytes)}</span>
                      </div>
                      {doc.error_message && (
                        <p className="mt-1 text-[11px] text-red-300">{isReady && "Replacement failed. "}{doc.error_message}</p>
                      )}
                    </div>

                    {doc.status === "ready" && (
                      <button
                        type="button"
                        disabled={uploading}
                        onClick={() => {
                          setReplaceTargetId(doc.id);
                          versionInputRef.current?.click();
                        }}
                        title="Upload new version (permanently deletes older versions once ready)"
                        className="rounded-md p-1 text-zinc-500 opacity-0 transition group-hover:opacity-100 hover:bg-indigo-950/60 hover:text-indigo-300 disabled:opacity-40"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onRequestDelete(doc.id)}
                      title="Delete document"
                      aria-label={`Delete ${doc.file_name}`}
                      className="rounded-md p-1 text-zinc-500 transition hover:bg-red-950/60 pointer-fine:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Conversations */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
              Chats
            </h2>
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20"
            >
              <Plus className="h-3.5 w-3.5" />
              New chat
            </button>
          </div>

          <div className="space-y-1">
            {conversations.length === 0 ? (
              <p className="px-2 py-2 text-xs text-zinc-500">
                Ask a question to start your first chat.
              </p>
            ) : (
              conversations.map((conv) => {
                const isActive = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-2 rounded-xl border px-2.5 py-2 transition ${
                      isActive
                        ? "border-indigo-500/30 bg-zinc-900 text-white"
                        : "border-transparent text-zinc-400 hover:bg-zinc-900/70 hover:text-zinc-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <MessageSquare
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isActive ? "text-indigo-400" : "text-zinc-500"
                        }`}
                      />
                      <span className="truncate text-xs font-medium">
                        {conv.title}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void onDeleteConversation(conv.id)}
                      title="Delete chat"
                      className={`rounded-md p-1 opacity-0 transition group-hover:opacity-100 ${
                        isActive
                          ? "text-zinc-400 hover:bg-zinc-800 hover:text-white"
                          : "text-zinc-500 hover:bg-red-950/60 hover:text-red-400"
                      }`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}
