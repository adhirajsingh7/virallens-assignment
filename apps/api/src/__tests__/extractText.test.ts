import { describe, expect, it } from "vitest";
import { BadRequestError } from "../lib/errors.js";
import {
  convertDocxHtmlToMarkdown,
  extractDocumentSegments,
  resolveDocumentKind,
  sanitizeExtractedText,
} from "../services/extractText.js";

describe("extractText", () => {
  it("resolves supported pdf, txt, and docx extensions", () => {
    expect(resolveDocumentKind("report.pdf", "application/pdf")).toBe("pdf");
    expect(resolveDocumentKind("notes.txt", "text/plain")).toBe("txt");
    expect(
      resolveDocumentKind(
        "spec.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe("docx");
  });

  it("rejects unsupported file extensions", () => {
    expect(() => resolveDocumentKind("image.png", "image/png")).toThrowError(
      BadRequestError,
    );
  });

  it("strips null bytes and normalizes line breaks", () => {
    const cleaned = sanitizeExtractedText("Hello\u0000\r\n\r\n\r\nWorld   \n");
    expect(cleaned).toBe("Hello\n\nWorld");
  });

  it("extracts text segments from plain text buffers", async () => {
    const { kind, segments } = await extractDocumentSegments(
      Buffer.from("Line 1\r\nLine 2\u0000", "utf8"),
      "readme.txt",
      "text/plain",
    );

    expect(kind).toBe("txt");
    expect(segments).toEqual([{ text: "Line 1\nLine 2" }]);
  });

  it("throws BadRequestError on empty text file", async () => {
    await expect(
      extractDocumentSegments(
        Buffer.from("   \n  ", "utf8"),
        "empty.txt",
        "text/plain",
      ),
    ).rejects.toThrowError(BadRequestError);
  });

  it("converts DOCX HTML tables into Markdown tables", () => {
    const html =
      "<p>Summary</p><table><tr><th>Term</th><th>Value</th></tr><tr><td>Duration</td><td>12 months</td></tr></table>";
    const md = convertDocxHtmlToMarkdown(html);

    expect(md).toContain("Summary");
    expect(md).toContain("| Term | Value |");
    expect(md).toContain("| --- | --- |");
    expect(md).toContain("| Duration | 12 months |");
  });
});
