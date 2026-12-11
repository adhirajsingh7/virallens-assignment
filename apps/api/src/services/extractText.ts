import path from "node:path";
import mammoth from "mammoth";
import { extractText as extractPdfText } from "unpdf";
import { BadRequestError } from "../lib/errors.js";

export type SupportedDocumentKind = "pdf" | "txt" | "docx";

export interface ExtractedSegment {
  text: string;
  pageNumber?: number;
}

const MIME_TO_KIND: Record<string, SupportedDocumentKind> = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    "docx",
};

const EXT_TO_KIND: Record<string, SupportedDocumentKind> = {
  ".pdf": "pdf",
  ".txt": "txt",
  ".docx": "docx",
};

export function resolveDocumentKind(
  fileName: string,
  mimeType: string,
): SupportedDocumentKind {
  const ext = path.extname(fileName).toLowerCase();
  const kindFromExt = EXT_TO_KIND[ext];
  const normalizedMime = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  const kindFromMime = MIME_TO_KIND[normalizedMime];

  if (kindFromExt && (!kindFromMime || kindFromExt === kindFromMime)) {
    return kindFromExt;
  }

  if (kindFromMime && !kindFromExt) {
    return kindFromMime;
  }

  if (kindFromExt && kindFromMime && kindFromExt === kindFromMime) {
    return kindFromExt;
  }

  throw new BadRequestError(
    "Unsupported file type. Only PDF (.pdf), plain text (.txt), and Word (.docx) files are supported.",
  );
}

export function sanitizeExtractedText(raw: string): string {
  return raw
    .replaceAll("\u0000", "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractDocumentSegments(
  buffer: Buffer,
  fileName: string,
  mimeType: string,
): Promise<{ kind: SupportedDocumentKind; segments: ExtractedSegment[] }> {
  const kind = resolveDocumentKind(fileName, mimeType);
  let segments: ExtractedSegment[] = [];

  if (kind === "txt") {
    const cleaned = sanitizeExtractedText(buffer.toString("utf8"));
    if (cleaned) {
      segments = [{ text: cleaned }];
    }
  } else if (kind === "docx") {
    const result = await mammoth.extractRawText({ buffer });
    const cleaned = sanitizeExtractedText(result.value);
    if (cleaned) {
      segments = [{ text: cleaned }];
    }
  } else if (kind === "pdf") {
    const { text: pages } = await extractPdfText(new Uint8Array(buffer), {
      mergePages: false,
    });

    segments = pages
      .map((pageText, index) => ({
        text: sanitizeExtractedText(pageText),
        pageNumber: index + 1,
      }))
      .filter((segment) => segment.text.length > 0);
  }

  if (segments.length === 0) {
    throw new BadRequestError(
      "Could not extract any readable text from the uploaded document.",
    );
  }

  return { kind, segments };
}
