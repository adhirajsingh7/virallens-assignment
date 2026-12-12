"use client";

import { useEffect, useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { toast, Toaster } from "sonner";
import type { DocumentRow } from "@/lib/api";

interface DeleteDocumentDialogProps {
  document: DocumentRow;
  onCancel: () => void;
  onConfirm: (id: string) => Promise<void>;
}

export function DeleteDocumentDialog({
  document,
  onCancel,
  onConfirm,
}: DeleteDocumentDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [deleting, setDeleting] = useState(false);
  const errorToastId = useId();

  useEffect(() => {
    const dialog = dialogRef.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  async function confirmDelete() {
    if (deleting) return;
    setDeleting(true);
    toast.dismiss(errorToastId);
    try {
      await onConfirm(document.id);
    } catch (err) {
      toast.error("Could not delete document", {
        toasterId: errorToastId,
        id: errorToastId,
        description: err instanceof Error ? err.message : "Please try again.",
      });
      setDeleting(false);
      return;
    }

    toast.success("Document deleted successfully", {
      description: `${document.file_name} has been removed from your library.`,
    });
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (!deleting) onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-zinc-800 bg-zinc-900 p-6 text-zinc-100 shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-xs"
    >
      <div className="flex items-center gap-3">
        <span className="rounded-full bg-red-500/10 p-2 text-red-400">
          <TriangleAlert className="size-5" aria-hidden="true" />
        </span>
        <h2 id={titleId} className="text-lg font-semibold">Delete document?</h2>
      </div>
      <p id={descriptionId} className="mt-4 text-sm leading-6 text-zinc-300">
        This will permanently delete <strong className="wrap-anywhere text-white">{document.file_name}</strong>
        {" "}and remove it from search. This can’t be undone.
      </p>
      {/* Native modal dialogs sit above the global toaster. */}
      <Toaster id={errorToastId} theme="dark" position="top-right" richColors closeButton />
      <div className="mt-6 flex flex-wrap justify-end gap-3 text-sm font-medium">
        <button
          type="button"
          disabled={deleting}
          onClick={onCancel}
          className="rounded-lg border border-zinc-700 px-4 py-2 hover:bg-zinc-800 disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={deleting}
          onClick={confirmDelete}
          className="rounded-lg bg-red-600 px-4 py-2 text-white hover:bg-red-500 disabled:opacity-60"
        >
          {deleting ? "Deleting…" : "Delete document"}
        </button>
      </div>
    </dialog>
  );
}
