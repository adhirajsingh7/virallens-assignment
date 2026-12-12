import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { notifyIndexingResults } from "../lib/indexingToasts";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn() } }));

const ready = {
  id: "a", version_number: 1, status: "ready", file_name: "guide.pdf",
  chunk_count: 1, error_message: null,
};

describe("indexing notifications", () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it("announces each completed upload or replacement in the same poll", () => {
    notifyIndexingResults(
      [{ id: "a", version_number: 0 }, { id: "b", version_number: 1 }],
      [ready, { ...ready, id: "b", file_name: "notes.txt", version_number: 2, chunk_count: 3 }],
    );
    expect(toast.success).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith("guide.pdf is ready to search",
      { id: "indexed-a-1", description: "1 chunk embedded." });
    expect(toast.success).toHaveBeenCalledWith("notes.txt is ready to search",
      { id: "indexed-b-2", description: "3 chunks embedded." });
  });

  it("skips existing, unfinished, failed and rolled-back versions", () => {
    notifyIndexingResults([], [ready]);
    for (const status of ["pending", "processing", "failed"]) {
      notifyIndexingResults([{ id: "a", version_number: 0 }], [{ ...ready, status }]);
    }
    notifyIndexingResults([ready], [{ ...ready, error_message: "Replacement failed" }]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("retains the quota warning when a pending upload disappears", () => {
    notifyIndexingResults([ready], []);
    expect(toast.warning).toHaveBeenCalledOnce();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
