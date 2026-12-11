import { describe, expect, it } from "vitest";
import {
  buildConversationTitle,
  buildRagMessages,
  toCitations,
} from "../services/rag.js";

describe("rag helpers", () => {
  it("formats citations with optional pageNumber and truncated snippet", () => {
    const longContent = "A".repeat(260);
    const citations = toCitations([
      {
        id: "chunk-1",
        document_id: "doc-1",
        document_title: "Architecture Spec",
        chunk_index: 2,
        content: longContent,
        metadata: { pageNumber: 4 },
        similarity: 0.87654,
        score: 0.03,
      },
    ]);

    expect(citations).toEqual([
      {
        index: 1,
        chunkId: "chunk-1",
        documentId: "doc-1",
        documentTitle: "Architecture Spec",
        chunkIndex: 2,
        pageNumber: 4,
        similarity: 0.8765,
        snippet: `${"A".repeat(237)}...`,
      },
    ]);
  });

  it("builds grounded system prompt with numbered excerpts and history", () => {
    const messages = buildRagMessages(
      [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello!" },
      ],
      [
        {
          id: "chunk-1",
          document_id: "doc-1",
          document_title: "Handbook",
          chunk_index: 0,
          content: "Vacation policy provides 20 days per year.",
          metadata: { pageNumber: 3 },
          similarity: 0.91,
          score: 0.04,
        },
      ],
      "How many vacation days do we get?",
    );

    expect(messages).toHaveLength(4);
    expect(messages[0]?.role).toBe("system");
    expect(String(messages[0]?.content)).toContain('[1] Source: "Handbook", p. 3');
    expect(String(messages[0]?.content)).toContain(
      "Vacation policy provides 20 days per year.",
    );
    expect(messages[3]).toEqual({
      role: "user",
      content: "How many vacation days do we get?",
    });
  });

  it("truncates long conversation titles cleanly", () => {
    expect(buildConversationTitle("Short question")).toBe("Short question");
    expect(buildConversationTitle("x".repeat(80))).toHaveLength(60);
  });
});
