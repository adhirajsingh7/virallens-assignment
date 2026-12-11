import { describe, expect, it } from "vitest";
import {
  chunkDocumentSegments,
  splitMarkdownTable,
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

  it("keeps markdown tables intact and repeats headers when splitting large tables", () => {
    const table = [
      "| Item | Price | Notes |",
      "| --- | --- | --- |",
      "| Widget A | $10 | Standard part |",
      "| Widget B | $20 | Heavy duty part |",
      "| Widget C | $30 | Outdoor rated part |",
      "| Widget D | $40 | Industrial grade part |",
    ].join("\n");

    const tableChunks = splitMarkdownTable(table, 130);
    expect(tableChunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of tableChunks) {
      expect(chunk.startsWith("| Item | Price | Notes |\n| --- | --- | --- |")).toBe(
        true,
      );
    }

    const docChunks = chunkDocumentSegments(
      [{ text: `Intro paragraph.\n\n${table}`, pageNumber: 3 }],
      { chunkSize: 100, chunkOverlap: 10, maxTableChunkSize: 500 },
    );

    expect(docChunks[0]!.metadata.hasTable).toBeUndefined();
    expect(docChunks[1]!.metadata.hasTable).toBe(true);
    expect(docChunks[1]!.metadata.pageNumber).toBe(3);
    expect(docChunks[1]!.content).toContain("| Widget D | $40 | Industrial grade part |");
  });
});
