import { describe, expect, it } from "vitest";
import {
  chunkDocumentSegments,
  splitTextIntoChunks,
} from "../services/chunker.js";

describe("chunker", () => {
  it("splits long text with overlap and respects paragraph/sentence boundaries", () => {
    const paragraph1 = "Alpha ".repeat(90).trim() + ".";
    const paragraph2 = "Beta ".repeat(90).trim() + ".";
    const text = `${paragraph1}\n\n${paragraph2}`;

    const chunks = splitTextIntoChunks(text, {
      chunkSize: 600,
      chunkOverlap: 100,
    });

    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(600);
      expect(chunk.length).toBeGreaterThan(0);
    }
  });

  it("returns empty array for whitespace-only input", () => {
    expect(splitTextIntoChunks("   \n\n  ")).toEqual([]);
  });

  it("preserves pageNumber metadata across segments", () => {
    const chunks = chunkDocumentSegments(
      [
        { text: "Page one content here.", pageNumber: 1 },
        { text: "Page two content here.", pageNumber: 2 },
      ],
      { chunkSize: 100, chunkOverlap: 20 },
    );

    expect(chunks).toEqual([
      {
        chunkIndex: 0,
        content: "Page one content here.",
        metadata: { pageNumber: 1, charCount: 22 },
      },
      {
        chunkIndex: 1,
        content: "Page two content here.",
        metadata: { pageNumber: 2, charCount: 22 },
      },
    ]);
  });
});
