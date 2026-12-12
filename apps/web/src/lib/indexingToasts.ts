import { toast } from "sonner";
import type { DocumentRow } from "./api";

type IndexingResult = Pick<DocumentRow,
  "id" | "version_number" | "status" | "file_name" | "chunk_count" | "error_message"
>;

export function notifyIndexingResults(
  active: Pick<DocumentRow, "id" | "version_number">[],
  latest: IndexingResult[],
) {
  const byId = new Map(latest.map((doc) => [doc.id, doc]));
  for (const previous of active) {
    const doc = byId.get(previous.id);
    if (!doc) {
      toast.warning("Daily embedding quota reached", {
        id: "embedding-quota",
        description: "Try uploading again after the daily Gemini quota resets.",
        duration: Infinity,
      });
      continue;
    }

    // A failed replacement also restores "ready", but keeps the old version.
    if (doc.status === "ready" && doc.version_number > previous.version_number &&
        doc.chunk_count > 0 && !doc.error_message) {
      toast.success(`${doc.file_name} is ready to search`, {
        id: `indexed-${doc.id}-${doc.version_number}`,
        description: `${doc.chunk_count} ${doc.chunk_count === 1 ? "chunk" : "chunks"} embedded.`,
      });
    }
  }
}
